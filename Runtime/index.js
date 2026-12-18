/**
 * dsh-ai-collab — AI 协作层 v2 的 DSH 插件。
 *
 * 作用：把 .ai/ 协作层的常用动作暴露成原生工具，并在需要时自动为工作区接入骨架。
 *      纪律本身仍由 $DSH_HOME/AGENTS.md 全局注入，本插件只补“能力”和“自动化”。
 *
 * 配置（Runtime/cordis.patch.yml）：
 *   autoInit: true   出厂即开启——会话工作区缺 .ai/ 时自动跑一次 Project/ai-ensure.ps1。
 *                    脚本本身会跳过临时目录/非项目目录，但“任意项目 cwd 首次被访问时
 *                    会在该目录写 .ai/ 与 AGENTS.md”是这条默认值的预期副作用；
 *                    不希望自动接入时把它改成 false（config 归一化默认值仍为 false）。
 *   maxTail: 10      ai_status 返回的最近记录条数。
 *   initScript: ''   自定义接入脚本（必须是存在的 .ps1；越界/不存在会被忽略并告警）。
 *
 * defineTool 的 output.render 返回内容块数组；`tools` 是 ctx.tools 的注入名。
 */
import { existsSync, mkdirSync, appendFileSync, readFileSync, readdirSync, renameSync, statSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname, basename, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { normalizeConfig } from './lib/config.js'
import { writeTasks } from './lib/tasks.js'
import { appendFileAtomic, writeFileAtomic, readText, backupFile } from './lib/atomic.js'
import { withLock } from './lib/lock.js'
import { broadSensitiveHits, strictSensitiveHits } from './lib/sensitive.js'
import {
  addGlobalModule, auditProject, listProject, loadGlobal, loadProject, migrateGlobal,
  normaliseRegistry, projectDir, projectRegistryPath, projectRulesDir, removeGlobalModule,
  renderGlobalFile, renderProjectSection, setGlobalEnabled, restoreGlobalModule,
  syncGlobalBundled, loadBundledManifest, readBundledVersion, ID_RE,
} from './lib/disciplines.js'
import { buildHandoff, inheritPrompt, writeSessionBoot } from './lib/handoff.js'
import { addRisk, addTodo, activeRiskTitles, readTodos, removeRisk, removeTodo, setRiskStatus, setTodoStatus, TODO_STATUSES, todoCounts, updateTodo } from './lib/todos.js'
import { writeDashboard } from './lib/dashboard.js'

export const name = 'ai-collab'
// Only `tools` is required. `workingDirectory` is used when present
// (`ctx.workingDirectory?.ensure` at call time) but must not gate activation:
// a static inject of a service a host does not provide leaves the plugin
// pending forever, and the tools would never register.
export const inject = ['tools']

/** Scaffolding runs packaged PowerShell 5.1 scripts, which are Windows-only. */
const SCAFFOLD_SUPPORTED = process.platform === 'win32'

// 源码在 Runtime/ 下，包根（package.json、Project/、locale/ 所在处）是它的上一级。
const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const PKG_VERSION = (() => {
  try { return JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version || 'unknown' } catch { return 'unknown' }
})()

// ---------------------------------------------------------------- host plumbing

/**
 * 解析 $DSH_HOME。GUI 启动（explorer → app.exe）时宿主环境里可能没有 DSH_HOME，
 * 此时退回 ~/.dsh；否则心跳与工具日志会静默不写，重启后无法验证插件是否加载。
 */
function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (fromEnv) return { home: fromEnv, source: 'env' }
  try {
    const guess = join(homedir(), '.dsh')
    return { home: guess, source: existsSync(guess) ? 'homedir' : 'homedir-missing' }
  } catch {
    return { home: '', source: 'none' }
  }
}

const LOG_ROTATE_BYTES = 256 * 1024

/** Best-effort rotation: `name` becomes `name.1` once it exceeds the cap. */
function rotateLog(path) {
  try {
    if (!existsSync(path) || statSync(path).size < LOG_ROTATE_BYTES) return
    const previous = `${path}.1`
    if (existsSync(previous)) rmSync(previous, { force: true })
    renameSync(path, previous)
  } catch { /* rotation is best effort; appending still works */ }
}

/** 追加一行到 $DSH_HOME/logs/<name>；失败不抛，返回是否写入。 */
function appendLog(name, line) {
  const { home } = dshHome()
  if (!home) return false
  try {
    const dir = join(home, 'logs')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, name)
    rotateLog(file)
    appendFileSync(file, `${new Date().toISOString()} pid=${process.pid} ${line}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * dsh-tools 随宿主打包在 app.asar 内；插件装在 asar 之外（F:\... 或 profile 外链）时
 * 裸包名解析不到，必须按宿主实际位置以绝对 file URL 加载。
 */
function asarRoots() {
  const roots = new Set()
  const take = (candidate) => {
    if (!candidate) return
    const m = String(candidate).match(/^(.*[\\/]app\.asar)(?:[\\/]dsh)?[\\/]?$/i)
    if (m) roots.add(m[1])
  }
  if (process.resourcesPath) take(join(process.resourcesPath, 'app.asar'))
  try { take(join(dirname(process.execPath), 'resources', 'app.asar')) } catch { /* 取不到就跳过 */ }
  for (const arg of process.argv.slice(1)) take(arg)
  return [...roots]
}

function toolsCandidates() {
  const specs = ['@deepseek-ai/dsh-tools']
  for (const root of asarRoots()) {
    specs.push(pathToFileURL(join(root, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib', 'index.js')).href)
  }
  return [...new Set(specs)]
}

/** 按候选顺序加载 dsh-tools，返回命中的 spec 与失败明细（失败明细会落盘）。 */
async function loadToolsApi() {
  const tried = []
  for (const spec of toolsCandidates()) {
    try {
      const api = await import(spec)
      if (typeof api.defineTool === 'function') return { api, spec, tried }
      tried.push(`${spec} (no defineTool export)`)
    } catch (error) {
      tried.push(`${spec} -> ${error.code || error.name}: ${String(error.message).split('\n')[0]}`)
    }
  }
  return { api: null, spec: '', tried }
}

const STATUSES = ['ok', 'partial', 'blocked', 'todo', 'failed']
const ACTIONS = [
  'task_start', 'task_done', 'fix', 'diagnosis', 'build', 'commit',
  'doc', 'review', 'rollback', 'correction', 'maintenance', 'handoff'
]
/** 单条 summary 上限（字符）；细节放 .ai/changelog/，用 refs 指过去。 */
const SUMMARY_MAX = 600
/** 单条记录（含 JSON 包装）上限（字符），与 llm.ps1 的 2000 保持一致。 */
const LINE_MAX = 2000

// ---------------------------------------------------------------- helpers

function nowIso() {
  const d = new Date()
  const pad = (n, w = 2) => String(Math.abs(n)).padStart(w, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`
}

/**
 * 记录 id：`YYYYMMDDTHHMMSSmmm-xxxxxx`（UTC 时间戳 + 6 位十六进制随机）。
 * 与 `Project/template/.ai/llm.ps1` 的 `New-RecordId` 同一格式、同一时区，
 * 保证 JS 工具与 llm.cmd 写出的 id 可比较、可排序（schema 也只要求 minLength，
 * 但两端格式必须一致，否则看板/去重逻辑的排序会错乱）。
 */
function newId() {
  const d = new Date()
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}${pad(d.getUTCMilliseconds(), 3)}`
  const hex = '0123456789abcdef'
  let rnd = ''
  for (let i = 0; i < 6; i += 1) rnd += hex[Math.floor(Math.random() * 16)]
  return `${stamp}-${rnd}`
}

function aiDir(root) { return join(root, '.ai') }
function logPath(root) { return join(aiDir(root), 'log.jsonl') }
function statusPath(root) { return join(aiDir(root), 'status.json') }
function hasFramework(root) { return existsSync(logPath(root)) || existsSync(join(aiDir(root), 'llm.ps1')) }

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

function readLines(path) {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0)
}

/** `Project/install.ps1` 注入的默认 §4 文案（无 BUILD_VERIFY 时）；本仓自检据此提示"仍是默认句"。 */
const BUILD_VERIFY_DEFAULT = '先跑项目自带的检查命令（如 npm run check 或编译），再跑全量测试并记录用例数'
/** 安装器自己注入、不来自 placeholders 的 token（与 Project/install.ps1 对应，出现漏项时在此补）。 */
const INSTALLER_TOKENS = new Set(['DISCIPLINE_TABLE', 'DISCIPLINE_RULES', 'NOW'])

/**
 * 占位符台账（只读）：对比插件模板 `Project/AGENTS.template.md` 的 token 与项目 `.ai/placeholders.json` 的键。
 * - AGENTS.md 里残留的 `{{X}}` → errors；
 * - BUILD_VERIFY 缺失/为空 → errors；仍是安装器默认句 → warnings；
 * - 模板用到而 placeholders 没有的键 → warnings（模板对应位置会保留 `{{X}}`）；
 * - placeholders 有但模板没用的键 → warnings（unused）。
 * 不写任何文件。
 */
function auditPlaceholders(root) {
  const errors = []
  const warnings = []
  const agents = readText(join(root, 'AGENTS.md')) || ''
  const tpl = readText(join(PKG_ROOT, 'Project', 'AGENTS.template.md')) || ''
  const phPath = join(aiDir(root), 'placeholders.json')
  const phExists = existsSync(phPath)
  const ph = readJson(phPath)
  const hasPh = !!ph && typeof ph === 'object' && !Array.isArray(ph)
  if (phExists && !hasPh) errors.push('placeholders.json 不可解析或不是 JSON 对象')
  const tokens = [...new Set([...tpl.matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)].map((m) => m[1]))]
  const used = tokens.filter((t) => !INSTALLER_TOKENS.has(t)).sort()
  const keys = hasPh ? Object.keys(ph) : []
  const unresolved = [...new Set([...agents.matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)].map((m) => m[1]))].sort()
  for (const t of unresolved) errors.push(`AGENTS.md 仍有未替换占位符: {{${t}}}`)
  const missing = hasPh ? used.filter((t) => !keys.includes(t)) : used.slice()
  const unused = hasPh ? keys.filter((k) => !tokens.includes(k)).sort() : []
  if (!hasPh && phExists) { /* 已报 error */ }
  if (hasPh) {
    if (missing.length) warnings.push(`placeholders.json 缺少模板引用的键: ${missing.join(', ')}（模板对应位置会保留 {{...}}）`)
    const bv = ph.BUILD_VERIFY
    if (bv == null || String(bv).trim() === '') {
      errors.push('BUILD_VERIFY 缺失或为空（§4 构建验证命令未配置）')
    } else if (String(bv).trim() === BUILD_VERIFY_DEFAULT) {
      warnings.push('BUILD_VERIFY 仍是安装器默认句，建议在 .ai/placeholders.json 填真实构建/测试命令')
    }
  }
  return {
    report: {
      template: tpl ? 'ok' : 'missing',
      placeholders: hasPh ? 'ok' : (phExists ? 'invalid' : 'missing'),
      tokens: used.length,
      used, unused, missing, unresolved
    },
    errors,
    warnings
  }
}

function recordErrors(rec, lineNo) {
  const out = []
  const push = (m) => out.push(lineNo > 0 ? `第 ${lineNo} 行: ${m}` : m)
  if (!rec || typeof rec !== 'object') { push('不是 JSON 对象'); return out }
  if (typeof rec.id !== 'string' || rec.id.length < 8) push('缺少 id 或过短')
  if (typeof rec.ts !== 'string' || !/[+-]\d{2}:\d{2}$|Z$/.test(rec.ts)) push('ts 缺少时区或格式非法')
  if (typeof rec.tool !== 'string' || !rec.tool.trim()) push('缺少 tool')
  if (typeof rec.summary !== 'string' || !rec.summary.trim()) push('缺少 summary')
  if (typeof rec.summary === 'string' && rec.summary.length > SUMMARY_MAX) {
    push(`summary 超过 ${SUMMARY_MAX} 字符：细节请写进 .ai/changelog/ 或改放 refs`)
  }
  if (!STATUSES.includes(rec.status)) push(`status 非法: ${rec.status}`)
  if (rec.action !== undefined && !ACTIONS.includes(rec.action)) push(`action 非法: ${rec.action}`)
  if ((rec.status === 'blocked' || rec.status === 'failed') && !rec.issue) push('blocked/failed 必须带 issue')
  if (rec.updates !== undefined && (typeof rec.updates !== 'string' || !/^[A-Za-z0-9_-]{6,}$/.test(rec.updates))) {
    push('updates 必须是被覆盖记录的 id')
  }
  return out
}

/**
 * Blocker reconciliation (H3′): `status.blockers = manual entries ∪ active risk titles`.
 * A title that was ever registered as a risk (still in todos.json, or recorded in a
 * `tags:['risk']` log line with the 新增/解决/移除 prefix) but is not active any more is
 * dropped from the old blockers; everything else is treated as a manual entry and kept.
 */
function riskTitleFromSummary(summary) {
  const text = String(summary ?? '')
  let m = /^新增风险: ([\s\S]+)（影响 [^（）]*）$/.exec(text)
  if (m) return m[1]
  m = /^移除风险: ([\s\S]+)（影响 [^（）]*）$/.exec(text)
  if (m) return m[1]
  m = /^风险已解决: ([\s\S]+)$/.exec(text)
  return m ? m[1] : ''
}

function computeBlockers(st, root, rec) {
  const active = new Set(activeRiskTitles(readTodos(root)))
  const ever = new Set(active)
  for (const r of readTodos(root).risks || []) if (r.risk) ever.add(r.risk)
  for (const line of readLines(logPath(root))) {
    let parsed
    try { parsed = JSON.parse(line) } catch { continue }
    if (!parsed || !Array.isArray(parsed.tags) || !parsed.tags.includes('risk')) continue
    const title = riskTitleFromSummary(parsed.summary)
    if (title) ever.add(title)
  }
  const out = []
  for (const raw of Array.isArray(st.blockers) ? st.blockers : []) {
    const b = String(raw ?? '').trim()
    if (!b || out.includes(b)) continue
    if (ever.has(b) && !active.has(b)) continue // resolved / removed risk title → drop
    out.push(b)
  }
  for (const t of active) if (!out.includes(t)) out.push(t)
  if ((rec.status === 'blocked' || rec.status === 'failed') && rec.issue && !out.includes(rec.issue)) out.push(rec.issue)
  return out
}

function appendRecord(root, input) {
  const rec = {
    id: input.id || newId(),
    ts: input.ts || nowIso(),
    tool: input.tool || 'deepseek-harness',
    actor: input.actor || 'ai',
    status: input.status || 'ok',
    summary: input.summary || ''
  }
  if (input.action) rec.action = input.action
  for (const key of ['files_modified', 'files_read', 'issue', 'next', 'verification', 'build', 'tests', 'commands', 'firmware_version', 'vcs_rev', 'refs', 'tags', 'corrects', 'updates', 'agent']) {
    if (input[key] !== undefined && input[key] !== null) rec[key] = input[key]
  }
  const errors = recordErrors(rec, 0)
  if (errors.length > 0) throw new Error(`记录校验失败，未写入: ${errors.join('; ')}`)

  // Enforce the line budget at write time (not only in ai_check): a record that
  // would make the file unreadable by `check` must never be appended.
  const line = JSON.stringify(rec)
  if (line.length > LINE_MAX) {
    throw new Error(`单条记录 ${line.length} 字符，超过 ${LINE_MAX} 上限；请精简 summary，细节放 .ai/changelog/`)
  }
  if (strictSensitiveHits(line)) {
    throw new Error('记录疑似含敏感值（password=/secret=/私钥/带口令 URL）；请改放 .ai/private/ 并只引用键名')
  }

  // One writer at a time per project: append + status read-modify-write must be
  // a unit, otherwise two sessions overwrite each other's status fields.
  const lockPath = join(aiDir(root), '.log.lock')
  return withLock(lockPath, () => {
    mkdirSync(aiDir(root), { recursive: true })
    appendFileAtomic(logPath(root), line + '\n')

    const st = readJson(statusPath(root))
    if (st) {
      st.rev = Number.isInteger(st.rev) ? st.rev + 1 : 1
      st.last_log_ts = rec.ts
      st.last_log_id = rec.id
      st.updated_at = nowIso()
      if (rec.next) st.next = [rec.next]
      if (rec.status === 'blocked' || rec.status === 'failed') {
        const list = Array.isArray(st.blockers) ? st.blockers : []
        st.blockers = [...new Set([rec.issue, ...list].filter(Boolean))]
      }
      // 重算 blockers：人工条目 ∪ active 风险标题；已 resolved/移除 的风险标题从旧 blockers 中剔除
      try {
        st.blockers = computeBlockers(st, root, rec)
      } catch { /* todos.json / 日志不可读时不阻塞状态更新，保留原 blockers */ }
      writeFileAtomic(statusPath(root), JSON.stringify(st, null, 2) + '\n')
    }
    return rec
  })
}

function spawnEnsure(root, config, extraArgs = []) {
  const script = config.initScript || join(PKG_ROOT, 'Project', 'ai-ensure.ps1')
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Root', root, ...extraArgs]
  if (!existsSync(script)) return { started: false, reason: `找不到同步脚本: ${script}` }
  if (!SCAFFOLD_SUPPORTED) {
    appendLog('ai-collab-ensure.log', `root=${root} skipped=unsupported-platform(${process.platform})`)
    return { started: false, reason: `unsupported-platform: ${process.platform}` }
  }
  // 注意：这里不能加 detached —— 在 Electron/无控制台的宿主里 detached 子进程会立刻消失，
  // ai-ensure 根本不执行（表现为 ai_init/autoInit “静默无效”）。同步取回输出才能验证结果。
  // 超时与输出上限：脚本卡住/刷屏时不能让工具调用无限 await 或把内存吃满。
  const timeoutMs = 60_000
  const outputCap = 64 * 1024
  try {
    const child = spawn('powershell.exe', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    let err = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill() } catch { /* already gone */ }
    }, timeoutMs)
    child.stdout?.on('data', (d) => { if (out.length < outputCap) out += d })
    child.stderr?.on('data', (d) => { if (err.length < outputCap) err += d })
    const done = new Promise((resolveDone) => {
      child.on('error', (e) => {
        clearTimeout(timer)
        resolveDone({ ok: false, error: `${e.code || e.name}: ${e.message}` })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (timedOut) {
          resolveDone({ ok: false, code, timedOut: true, error: `timeout after ${timeoutMs}ms`, out: out.trim(), err: err.trim().slice(0, 500) })
          return
        }
        resolveDone({ ok: code === 0, code, out: out.trim(), err: err.trim().slice(0, 500) })
      })
    })
    done.then((r) => {
      appendLog('ai-collab-ensure.log', `root=${root} code=${r.code ?? '-'} ${r.ok ? 'ok' : 'fail'}${r.timedOut ? ' timeout' : ''} ${(r.out || r.err || r.error || '').slice(0, 300)}`)
    })
    return { started: true, script, pid: child.pid, done }
  } catch (error) {
    appendLog('ai-collab-ensure.log', `root=${root} spawn-throw ${error?.message || error}`)
    return { started: false, reason: String(error?.message || error) }
  }
}

/** 从 ai-ensure 的输出里取最后一行 JSON（其余是 PowerShell 噪声）。 */
function parseEnsureOutput(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]) } catch { /* 继续往前找 */ }
  }
  return null
}

const lastRefresh = new Map()

/** Coalesce repeated refreshes of the same root (two sessions can log at once). */
function recentlyRefreshed(root, key, windowMs) {
  const id = `${root}::${key}`
  const now = Date.now()
  const last = lastRefresh.get(id) || 0
  if (now - last < windowMs) return true
  lastRefresh.set(id, now)
  return false
}

// 写日志后顺带刷新看板 + 仪表盘（仅当上级目录已有 .ai\board.md；走包内 ai-ensure，不执行工作区脚本）
function maybeRefreshBoard(root) {
  try {
    if (!existsSync(join(dirname(root), '.ai', 'board.md'))) return
    if (recentlyRefreshed(root, 'board', 3000)) return
    spawnEnsure(root, {}, ['-NoAgents'])
    // 仪表盘与看板同频刷新（3s 节流，不阻塞记录写入）
    try { writeDashboard(root) } catch (e) { appendLog('ai-collab-dashboard.log', `root=${root} throw ${e?.message || e}`) }
  } catch { /* 看板刷新失败不影响记录 */ }
}

/**
 * 写日志后刷新任务清单（.ai/TASKS.md + 根 TASKS.html）。
 * 仅在 `.ai\tasks-enabled` 存在时渲染：该标记由 ai-ensure 在接入时按需创建
 * （默认工作区自动启用），删掉它即可真正关掉渲染 —— 渲染不再自己创建标记，
 * 否则这个开关永远关不掉。
 * 进程内渲染：不执行工作区自带的 .ai/llm.ps1，避免仓库脚本被插件执行。
 */
function refreshTasks(root) {
  try {
    const marker = join(root, '.ai', 'tasks-enabled')
    if (!existsSync(marker)) return
    const st = readJson(statusPath(root))
    const projectName = (st && st.project) || basename(root)
    const result = withLock(join(root, '.ai', '.tasks.lock'), () => writeTasks(root, nowIso(), projectName))
    if (!result.written) return
    if (result.count === 0) appendLog('ai-collab-tasks.log', `root=${root} count=0`)
  } catch (error) {
    appendLog('ai-collab-tasks.log', `root=${root} throw ${error?.message || error}`)
  }
}

/**
 * 重新生成所有可视化产物（`.ai/TASKS.md` + 根 `TASKS.html`
 * + 父目录 `.ai/dashboard.html`）。工具调用与会话活动都会走这里，
 * 保证「插件刚装好/刚重启」时文件也能自动出现，不需要用户手动 log 一次。
 *
 * 8s 内同一项目只渲染一次（会话事件很密，避免重复写盘）；`force` 跳过节流。
 */
function syncArtifacts(root, { force = false } = {}) {
  try {
    if (!root || !existsSync(join(root, '.ai'))) return false
    if (!force && recentlyRefreshed(root, 'artifacts', 8000)) return false
    refreshTasks(root)
    try { writeDashboard(root) } catch (error) {
      appendLog('ai-collab-dashboard.log', `sync root=${root} throw ${error?.message || error}`)
    }
    return true
  } catch (error) {
    appendLog('ai-collab-artifacts.log', `sync root=${root} throw ${error?.message || error}`)
    return false
  }
}

/**
 * Rebuild `.ai\SESSION_BOOT.md` after every record. It is derived data
 * (status + last N records), so a stale boot file is worse than a small write.
 */
function refreshSessionBoot(root) {
  try {
    if (!existsSync(join(root, '.ai'))) return
    writeSessionBoot(root, { maxTail: 10 })
  } catch (error) {
    appendLog('ai-collab-handoff.log', `root=${root} throw ${error?.message || error}`)
  }
}

// ---------------------------------------------------------------- plugin

export function apply(ctx, config = {}) {
  const { autoInit, maxTail, initScript, warnings } = normalizeConfig(config)
  const opts = { autoInit, maxTail, initScript }
  if (warnings.length > 0) {
    appendLog('ai-collab-config.log', warnings.join(' | '))
    for (const warning of warnings) ctx.logger?.warn?.(`ai-collab config: ${warning}`)
  }

  // 启动心跳：确认插件是否被 Host 加载（$DSH_HOME/logs/ai-collab-boot.log）
  // DSH_HOME 缺失时退回 ~/.dsh，保证 GUI 启动方式下也有可验证的落盘信号。
  const homeInfo = dshHome()
  const beat = appendLog('ai-collab-boot.log', `version=${PKG_VERSION} autoInit=${opts.autoInit} home=${homeInfo.source}`)
  if (!beat) ctx.logger?.warn?.('ai-collab: 心跳写入失败（找不到可写的 $DSH_HOME）', homeInfo)

  // 1) 会话创建时按需接入工作区（默认关闭，只有 config.autoInit=true 才写盘）
  ctx.effect(() => {
    if (!opts.autoInit) return () => {}
    const inFlight = new Set()
    const handler = async (session) => {
      let root = ''
      try {
        root = session?.cwd || session?.workspace
        if (!root) return
        if (!SCAFFOLD_SUPPORTED) {
          appendLog('ai-collab-ensure.log', `root=${root} skipped=unsupported-platform(${process.platform})`)
          return
        }
        if (inFlight.has(root)) return
        inFlight.add(root)
        // 是否接入由 ai-ensure 判断（排除临时/系统目录），此处不再重复过滤
        const result = spawnEnsure(root, opts)
        if (result.done) {
          const finished = await result.done
          if (finished.ok) {
            try { writeSessionBoot(root, { maxTail: opts.maxTail }) } catch (error) {
              appendLog('ai-collab-handoff.log', `autoInit root=${root} throw ${error?.message || error}`)
            }
            // 会话一建立就补齐可视化产物（TASKS.html / dashboard.html），避免重启后文件不存在
            syncArtifacts(root, { force: true })
          }
          ctx.logger?.info?.('ai-collab autoInit', { root, ok: finished.ok, parsed: parseEnsureOutput(finished.out) })
        }
      } catch (error) {
        // 任何异常都不能抛回 Host，否则会影响会话创建
        appendLog('ai-collab-ensure.log', `autoInit-throw root=${root} ${error?.message || error}`)
        ctx.logger?.warn?.('ai-collab autoInit failed', error)
      } finally {
        if (root) inFlight.delete(root)
      }
    }
    try {
      const off = ctx.on('session/created', handler, { global: true })
      return typeof off === 'function' ? off : () => {}
    } catch (error) {
      ctx.logger?.warn?.('ai-collab: session/created hook unavailable', error)
      return () => {}
    }
  })

  // 1b) 会话活动兜底：`session/created` 只覆盖新建会话，重启后恢复的旧会话不会触发；
  // 而 `session/event` 在每个 turn/step 都会发一次，用它把「恢复会话」也纳入自动渲染。
  // 走 syncArtifacts 的 8s 节流，密集事件不会重复写盘。
  ctx.effect(() => {
    const handler = (session) => {
      try {
        const root = session?.cwd || session?.workspace
        if (!root) return
        syncArtifacts(root)
      } catch (error) {
        appendLog('ai-collab-artifacts.log', `session-event throw ${error?.message || error}`)
      }
    }
    try {
      const off = ctx.on('session/event', handler, { global: true })
      return typeof off === 'function' ? off : () => {}
    } catch (error) {
      ctx.logger?.warn?.('ai-collab: session/event hook unavailable', error)
      return () => {}
    }
  })

  // 2) 工具：加载 dsh-tools 后注册；失败要落盘，不能只留一条 warn
  ctx.effect(() => {
    let disposed = false
    loadToolsApi().then(({ api, spec, tried }) => {
      if (disposed) return
      if (!api) {
        appendLog('ai-collab-tools.log', `load-failed tried=${tried.join(' | ')}`)
        ctx.logger?.warn?.('ai-collab: 未能加载 @deepseek-ai/dsh-tools，工具未注册', tried)
        return
      }
      try {
        registerTools(ctx, opts, api.defineTool, spec)
      } catch (error) {
        appendLog('ai-collab-tools.log', `register-failed spec=${spec} ${error?.message || error}`)
        ctx.logger?.warn?.('ai-collab: 工具注册失败', error)
      }
    }).catch((error) => {
      appendLog('ai-collab-tools.log', `load-error ${error?.message || error}`)
      ctx.logger?.warn?.('ai-collab: 工具加载异常', error)
    })
    return () => { disposed = true }
  })
}

function readdirSafe(dir) {
  try { return readdirSync(dir) } catch { return [] }
}

function logToolRegistration(names, spec) {
  appendLog('ai-collab-tools.log', `tools=${names.join(',')} spec=${spec} version=${PKG_VERSION}`)
}

function registerTools(ctx, opts, defineTool, spec) {
  const registered = []
  // workingDirectory is read loosely so a host without the service still
  // activates the plugin (ctx.get(name, false) returns undefined instead of
  // throwing); resolution then falls back to the process cwd.
  const workingDirectory = () => {
    try {
      if (typeof ctx.get === 'function') return ctx.get('workingDirectory', false)
    } catch { /* fall through */ }
    try { return ctx.workingDirectory } catch { return undefined }
  }
  // 会话工作区：优先用 workingDirectory 服务按 agent 解析，缺省回退到进程 cwd
  const rootOf = async (exec) => {
    try {
      const wd = workingDirectory()
      if (exec?.agent && wd?.ensure) {
        const dir = await wd.ensure(exec.agent, exec.signal)
        if (typeof dir === 'string' && dir.length > 0) return dir
      }
    } catch { /* 服务不可用时回退 */ }
    return process.cwd()
  }
  /** `child` 是否位于 `parent` 之内（含相等）；用于工作区边界判断。 */
  const inside = (child, parent) => {
    const rel = relative(parent, child)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  }
  // 显式 root 默认只允许落在会话工作区内。否则被注入的会话可以让
  // ai_init/ai_log 在任意可写目录里建 .ai/、重写 AGENTS.md —— "工作区之外不接入"
  // 就成了空话。跨工作区（汇总多个项目）是真实需求，所以保留逃生口，但必须显式。
  const targetRoot = async (args, exec, { mutating = true } = {}) => {
    const cwd = await rootOf(exec)
    if (!args?.root) return cwd
    const target = resolve(String(args.root))
    if (!mutating || args?.allowOutsideWorkspace === true) return target
    if (inside(target, cwd)) return target
    throw new Error(`拒绝写工作区之外的目录: ${target}（会话工作区 ${cwd}）。确需跨工作区操作请显式传 allowOutsideWorkspace: true。`)
  }
  // DSH 契约：output.render 必须返回内容块数组；schema 用值 schema DSL 的 json 节点
  const output = { schema: { type: 'json' }, render: (args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] }

  /** Re-render AGENTS.md §8 (and the boot file) after a discipline change. */
  const resyncProject = async (root) => {
    if (!SCAFFOLD_SUPPORTED) return { started: false, reason: `unsupported-platform: ${process.platform}` }
    const handle = spawnEnsure(root, opts, ['-Force'])
    if (!handle.started) return { started: false, reason: handle.reason }
    const finished = await handle.done
    let boot = null
    try { boot = writeSessionBoot(root, { maxTail: opts.maxTail }) } catch (error) {
      boot = { ok: false, error: String(error?.message || error) }
    }
    return { started: true, exit: finished.code ?? null, ok: finished.ok === true, result: parseEnsureOutput(finished.out), boot }
  }

  registered.push('ai_status')
  ctx.tools.register(defineTool({
    name: 'ai_status',
    description: '读取 .ai/status.json 与最近日志，用于接手项目（开工第一步）。',
    parameters: {},
    output,
    async execute(args, exec) {
      const r = await rootOf(exec)
      // 开工第一步就把可视化产物补齐（重启/新装/恢复会话后第一次 ai_status 即可见）
      syncArtifacts(r)
      const st = readJson(statusPath(r))
      const lines = readLines(logPath(r))
      return {
        root: r,
        hasFramework: hasFramework(r),
        status: st,
        todos: todoCounts(readTodos(r)),
        recent: lines.slice(-opts.maxTail).map((l) => { try { return JSON.parse(l) } catch { return { raw: l } } })
      }
    }
  }))

  registered.push('ai_log')
  ctx.tools.register(defineTool({
    name: 'ai_log',
    description: '向 .ai/log.jsonl 追加一条记录（只追加；blocked/failed 必须给 issue）。',
    parameters: {
      summary: { type: 'string', description: '一句话结论（做了什么 + 结果）', required: true },
      action: { type: 'string', enum: ACTIONS },
      status: { type: 'string', enum: STATUSES },
      tool: { type: 'string' },
      issue: { type: 'string', description: 'blocked/failed 必填' },
      next: { type: 'string' },
      verification: { type: 'string' },
      files_modified: { type: 'array', items: { type: 'string' } },
      tags: { type: 'array', items: { type: 'string' } },
      updates: { type: 'string', description: '被本记录取代的旧记录 id；任务清单只显示最新状态' }
    },
    output,
    async execute(args, exec) {
      const r = await rootOf(exec)
      const rec = appendRecord(r, args)
      syncArtifacts(r)
      refreshSessionBoot(r)
      maybeRefreshBoard(r)
      return rec
    }
  }))

  registered.push('ai_check')
  ctx.tools.register(defineTool({
    name: 'ai_check',
    description: '校验 .ai/log.jsonl（必填字段/枚举/ts 单调/id 唯一）与 status.json 的可解析性；审计 §8 纪律漂移与占位符台账（AGENTS.md 残留 {{...}}、BUILD_VERIFY 缺失或仍是默认句、模板 token 与 .ai/placeholders.json 键对照）；sensitive=true 时按 SECURITY.md 规则扫描疑似敏感信息。',
    parameters: { sensitive: { type: 'boolean', description: '同时扫描日志/status/AGENTS.md/TASKS.md/todos.json 中的疑似敏感信息（提交前用）' } },
    output,
    async execute(args, exec) {
      const r = await rootOf(exec)
      const errors = []
      const ids = new Set()
      let prev = null
      readLines(logPath(r)).forEach((line, index) => {
        let rec
        try { rec = JSON.parse(line) } catch { errors.push(`第 ${index + 1} 行: 不是合法 JSON`); return }
        if (line.length > LINE_MAX) {
          errors.push(`第 ${index + 1} 行: 单条记录 ${line.length} 字符，超过 ${LINE_MAX}（细节请写进 .ai/changelog/ 并用 refs 指过去）`)
        }
        for (const e of recordErrors(rec, index + 1)) errors.push(e)
        // A `null`/array line has no id: report it and move on instead of
        // throwing a TypeError that hides the remaining problems.
        if (!rec || typeof rec !== 'object') return
        if (ids.has(rec.id)) errors.push(`第 ${index + 1} 行: id 重复`)
        ids.add(rec.id)
        if (args?.sensitive === true && broadSensitiveHits(line)) {
          errors.push(`第 ${index + 1} 行: 疑似敏感信息（password/token/私钥/凭据 URL）；确认后改为 .ai/private/ 键名引用`)
        }
        const t = Date.parse(rec.ts)
        if (!Number.isNaN(t)) {
          if (prev !== null && t < prev) errors.push(`第 ${index + 1} 行: ts 倒退`)
          prev = t
        }
      })
      if (!readJson(statusPath(r))) errors.push('status.json 缺失或不可解析')
      if (args?.sensitive === true) {
        // SECURITY.md 承诺"日志、状态、AGENTS.md 可随时分享"，所以这三处都要扫；
        // TASKS.md 由日志派生、todos.json 也是对外可见的渲染来源，一并覆盖。
        for (const file of [statusPath(r), join(r, 'AGENTS.md'), join(aiDir(r), 'TASKS.md'), join(aiDir(r), 'todos.json')]) {
          const text = readText(file)
          if (!text) continue
          if (broadSensitiveHits(text)) errors.push(`疑似敏感信息: ${relative(r, file)}`)
        }
      }
      try {
        for (const drift of auditProject(r, readText(join(r, 'AGENTS.md')))) errors.push(`§8 漂移: ${drift}`)
      } catch (error) {
        errors.push(`§8 审计失败: ${error?.message || error}`)
      }
      const phAudit = auditPlaceholders(r)
      for (const e of phAudit.errors) errors.push(`占位符: ${e}`)
      return { root: r, records: readLines(logPath(r)).length, errors, warnings: phAudit.warnings, placeholders: phAudit.report }
    }
  }))

  registered.push('ai_board')
  ctx.tools.register(defineTool({
    name: 'ai_board',
    description: '汇总同级项目的 .ai/status.json（只读，不写 board.md）。',
    parameters: {},
    output,
    async execute(args, exec) {
      const root = await rootOf(exec)
      const parent = dirname(root)
      const rows = []
      for (const entry of readdirSafe(parent)) {
        if (entry.startsWith('.') || entry.startsWith('_')) continue
        const st = readJson(join(parent, entry, '.ai', 'status.json'))
        if (!st) continue
        rows.push({
          project: st.project || entry,
          dir: entry,
          phase: st.phase || '',
          focus: st.focus || '',
          blockers: st.blockers || [],
          next: st.next || [],
          updated_at: st.updated_at || ''
        })
      }
      const projects = rows.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      // 仪表盘与本工具同频刷新（board.md 由 ai-ensure 维护，这里只写 dashboard.html + TASKS.html）
      syncArtifacts(root, { force: true })
      return { scanned: parent, projects }
    }
  }))

  registered.push('ai_init')
  ctx.tools.register(defineTool({
    name: 'ai_init',
    description: '接入并同步当前工作区：缺 .ai 则创建，框架副本/AGENTS.md 过期则更新，看板过期则刷新（幂等）。',
    parameters: {
      root: { type: 'string', description: '目标工作区，缺省为会话 cwd' },
      allowOutsideWorkspace: { type: 'boolean', description: '允许 root 落在会话工作区之外（跨工作区接入时用）' },
    },
    output,
    async execute(args, exec) {
      const target = await targetRoot(args, exec)
      if (!SCAFFOLD_SUPPORTED) {
        return { root: target, started: false, reason: `unsupported-platform: ${process.platform}` }
      }
      // 总是跑一次 ensure：已接入时它会同步过期文件/AGENTS/看板，未接入时创建骨架
      const handle = spawnEnsure(target, opts)
      if (!handle.started) return { root: target, started: false, reason: handle.reason }
      const finished = await handle.done
      // 只返回可 JSON 无损序列化的字段（undefined 会让工具结果校验失败）
      const payload = {
        root: target,
        started: true,
        script: handle.script,
        exit: finished.code ?? null,
        ok: finished.ok === true,
        result: parseEnsureOutput(finished.out),
      }
      if (finished.err) payload.stderr = finished.err.slice(0, 500)
      if (finished.error) payload.error = finished.error
      if (finished.ok) {
        try { payload.boot = writeSessionBoot(target, { maxTail: opts.maxTail }) } catch (error) {
          payload.boot = { ok: false, error: String(error?.message || error) }
        }
        // 接入/同步完成后补齐可视化产物（TASKS.html / dashboard.html）
        payload.artifacts = syncArtifacts(target, { force: true })
      }
      return payload
    }
  }))

  registered.push('ai_discipline')
  ctx.tools.register(defineTool({
    name: 'ai_discipline',
    description: '纪律清单：列出/新增/启用/停用/删除项目纪律（渲染进 AGENTS.md §8），或管理全局纪律模块（重写 $DSH_HOME\\AGENTS.md，自动备份）。',
    parameters: {
      action: {
        type: 'string', required: true,
        enum: [
          'list', 'add', 'update', 'enable', 'disable', 'remove',
          'global-list', 'global-migrate', 'global-add', 'global-enable', 'global-disable', 'global-remove',
          'global-sync', 'global-restore',
        ],
            description: '项目动作直接改 .ai\\disciplines\\ 并重渲染 §8；global-* 动作改 $DSH_HOME\\disciplines\\ 并重写全局 AGENTS.md。global-sync 只显式地把随包 bundled 纪律同步进 $DSH_HOME（种子首次写入、未改动正文随包更新、用户改动保留为 forked；若全局 AGENTS.md 被改坏或删除，重渲染修复）；global-restore 撤销随包模块的移除墓碑（默认优先复用 _archive 最新归档正文并保留 forked，没有才用随包正文；resetBody:true 才强制用随包正文覆盖并清 forked）。',
      },
      id: { type: 'string', description: '纪律 id（2–41 位小写字母/数字/连字符）' },
      title: { type: 'string', description: 'add / global-add 的标题' },
      body: { type: 'string', description: 'add / global-add 的规则正文（Markdown）' },
      priority: { type: 'number', description: '排序权重，越小越靠前' },
      mode: { type: 'string', enum: ['inline', 'indexed'], description: 'add / update：inline（默认）正文进 §8；indexed 只留索引行，正文按触发条件查阅' },
      trigger: { type: 'string', description: 'indexed 模式必填：什么场景/task 前必须读该纪律正文' },
      force: { type: 'boolean', description: 'global-migrate 时重建已存在的模块（先备份）' },
      resetBody: { type: 'boolean', description: 'global-restore 时强制用随包正文覆盖并清除 forked（默认复用归档正文）' },
      root: { type: 'string', description: '目标工作区，缺省为会话 cwd' },
      allowOutsideWorkspace: { type: 'boolean', description: '允许 root 落在会话工作区之外（跨工作区汇总用；写入类操作默认拒绝）' },
    },
    output,
    async execute(args, exec) {
      const action = String(args?.action || '')
      const mutating = action !== 'list' && action !== 'global-list' && !action.startsWith('global-')
      const r = await targetRoot(args, exec, { mutating })
      const id = String(args?.id || '').trim()

      if (action === 'list') {
        let counts = null
        try { counts = renderProjectSection(r).counts } catch { /* 注册表不可读时只返回原始列表 */ }
        return { root: r, ...listProject(r), counts }
      }

      // ---------- project rules ----------
      if (['add', 'update', 'enable', 'disable', 'remove'].includes(action)) {
        const registry = normaliseRegistry(readJson(projectRegistryPath(r)) ?? {}, 'project')
        const rules = registry.rules
        let target = null
        const wantMode = args?.mode === 'indexed' ? 'indexed' : args?.mode === 'inline' ? 'inline' : ''
        const wantTrigger = String(args?.trigger ?? '').trim()

        if (action === 'add') {
          if (!ID_RE.test(id)) throw new Error('id 必须为 2–41 位小写字母/数字/连字符')
          if (!String(args?.title ?? '').trim()) throw new Error('add 需要 title')
          if (!String(args?.body ?? '').trim()) throw new Error('add 需要 body')
          if (rules.some((x) => x.id === id)) throw new Error(`项目纪律已存在: ${id}`)
          if (wantMode === 'indexed' && !wantTrigger) throw new Error('indexed 模式必须同时给 trigger（什么任务前必读）')
          mkdirSync(projectRulesDir(r), { recursive: true })
          writeFileAtomic(join(projectRulesDir(r), `${id}.md`), `${String(args.body).trim()}\n`)
          target = {
            id, title: String(args.title).trim(), enabled: true,
            priority: Number.isFinite(Number(args?.priority)) ? Number(args.priority) : rules.length * 10,
            file: `${id}.md`, description: '',
            mode: wantMode || 'inline', trigger: wantTrigger,
          }
          rules.push(target)
        } else if (action === 'update') {
          target = rules.find((x) => x.id === id)
          if (!target) throw new Error(`项目纪律不存在: ${id}`)
          if (String(args?.title ?? '').trim()) target.title = String(args.title).trim()
          if (Number.isFinite(Number(args?.priority))) target.priority = Number(args.priority)
          if (wantMode) target.mode = wantMode
          if (wantTrigger) target.trigger = wantTrigger
          if (target.mode === 'indexed' && !String(target.trigger ?? '').trim()) throw new Error('indexed 模式必须同时给 trigger')
          if (String(args?.body ?? '').trim()) writeFileAtomic(join(projectRulesDir(r), target.file), `${String(args.body).trim()}\n`)
        } else {
          target = rules.find((x) => x.id === id)
          if (!target) throw new Error(`项目纪律不存在: ${id}`)
          if (action === 'remove') {
            const src = join(projectRulesDir(r), target.file)
            if (existsSync(src)) {
              const destDir = join(projectDir(r), '_archive')
              mkdirSync(destDir, { recursive: true })
              renameSync(src, join(destDir, `${id}.${Date.now()}.md`))
            }
            registry.rules = rules.filter((x) => x.id !== id)
          } else {
            target.enabled = action === 'enable'
          }
        }
        writeFileAtomic(projectRegistryPath(r), `${JSON.stringify(registry, null, 2)}\n`)
        const sync = await resyncProject(r)
        return { ok: true, action, id, rule: target, sync }
      }

      // ---------- global modules ----------
      if (action === 'global-list') {
        const state = loadGlobal()
        const bundled = loadBundledManifest()
        const synced = readBundledVersion(state.dir)
        let embeddedHint = null
        try {
          const ph = readJson(join(r, '.ai', 'placeholders.json')) || {}
          const looksMc = (v) => {
            const s = String(v ?? '').trim()
            return s !== '' && !/^(n\/a|none|无|-|—)$/i.test(s)
          }
          if (looksMc(ph.MCU) || looksMc(ph.TOOLCHAIN)) {
            const embedded = (state.modules.length ? state.modules : state.fallback)
              .filter((m) => m.distribution === 'embedded' && !m.enabled && !m.removed)
              .map((m) => m.id)
            if (embedded.length > 0) {
              embeddedHint = `检测到项目使用 MCU/工具链，可按需启用 embedded 纪律: ${embedded.join(', ')}（ai_discipline action:"global-enable", id:"<id>"）`
            }
          }
        } catch { /* 提示是 best-effort，读不到 placeholders 时忽略 */ }
        return {
          root: r,
          home: state.dir,
          agents: state.agentsPath,
          generated: state.generated,
          modules: (state.modules.length ? state.modules : state.fallback).map((m) => ({
            id: m.id, title: m.title, enabled: m.enabled, file: m.file, priority: m.priority, hash: m.hash,
            origin: m.origin || 'user', distribution: m.distribution || '', version: m.version || '',
            mode: m.mode || 'inline', trigger: m.trigger || '', forked: m.forked === true, removed: m.removed === true,
          })),
          bundled: bundled
            ? { present: true, manifestVersion: bundled.manifestVersion, hash: bundled.hash, synced: Boolean(synced), pendingUpdate: synced !== bundled.hash }
            : { present: false, hash: '', synced: Boolean(synced), pendingUpdate: true },
          embeddedHint,
        }
      }
      if (action === 'global-migrate') {
        return { ok: true, ...migrateGlobal({ force: args?.force === true }) }
      }
      if (action === 'global-sync') {
        return { ok: true, action, ...syncGlobalBundled() }
      }
          if (action === 'global-restore') {
            const module = restoreGlobalModule(id, { resetBody: Boolean(args?.resetBody) })
            return { ok: true, action, id, module: { id: module.id, title: module.title, enabled: module.enabled, forked: Boolean(module.forked), bodySource: module.bodySource }, render: renderGlobalFile() }
          }
      if (action === 'global-add') {
        const module = addGlobalModule({ id, title: args?.title, body: args?.body, priority: args?.priority })
        return { ok: true, module, render: renderGlobalFile() }
      }
      if (action === 'global-enable' || action === 'global-disable') {
        const module = setGlobalEnabled(id, action === 'global-enable')
        return { ok: true, module: { id: module.id, title: module.title, enabled: module.enabled }, render: renderGlobalFile() }
      }
      if (action === 'global-remove') {
        const removed = removeGlobalModule({ id })
        return { ok: true, removed: { id: removed.id, title: removed.title }, render: renderGlobalFile() }
      }

      throw new Error(`未知 action: ${action}`)
    }
  }))

  registered.push('ai_handoff')
  ctx.tools.register(defineTool({
    name: 'ai_handoff',
    description: '跨会话交接：生成/读取 .ai/SESSION_BOOT.md（接棒提示词，含必读顺序、当前状态、最近记录、纪律清单与继承摘要要求）。',
    parameters: {
      action: { type: 'string', enum: ['read', 'write', 'inherit'], description: 'read 只返回内容；write 重新生成；inherit 生成并返回给新会话的提示语' },
      maxTail: { type: 'number', description: '摘录最近多少条记录（默认 10，最大 50）' },
      root: { type: 'string', description: '目标工作区，缺省为会话 cwd' },
      allowOutsideWorkspace: { type: 'boolean', description: '允许 root 落在会话工作区之外（跨工作区汇总用；写入类操作默认拒绝）' },
    },
    output,
    async execute(args, exec) {
      const action = String(args?.action || 'read')
      const r = await targetRoot(args, exec, { mutating: action !== 'read' })
      const maxTail = Number.isFinite(Number(args?.maxTail)) ? Number(args.maxTail) : opts.maxTail
      let boot = null
      if (action !== 'read') boot = writeSessionBoot(r, { maxTail })
      const packet = buildHandoff(r, { maxTail })
      const payload = { action, root: r, boot, packet }
      if (action === 'read' || action === 'inherit') {
        const bootPath = join(r, '.ai', 'SESSION_BOOT.md')
        // read 必须返回可用的接棒提示词：文件缺失时先生成一次
        if (!existsSync(bootPath)) boot = writeSessionBoot(r, { maxTail })
        payload.content = readText(bootPath)
      }
      if (action === 'inherit') payload.prompt = inheritPrompt(r)
      return payload
    }
  }))

  registered.push('ai_todo')
  ctx.tools.register(defineTool({
    name: 'ai_todo',
    description: '管理待办与风险：数据存 .ai\\todos.json，渲染进 TASKS.md / TASKS.html。待办 list / add / done / update / remove；风险 risk-list / risk-add / risk-done / risk-remove（active 风险自动并入 status.blockers）。',
    parameters: {
      action: { type: 'string', required: true, enum: ['list', 'add', 'done', 'update', 'remove', 'risk-list', 'risk-add', 'risk-done', 'risk-remove'], description: '待办：list / add / done / update / remove；风险：risk-list / risk-add / risk-done / risk-remove' },
      id: { type: 'string', description: '待办 id（t3）或风险 id（r1）' },
      title: { type: 'string', description: 'add 时必填：待办标题' },
      status: { type: 'string', enum: TODO_STATUSES, description: 'update 时可改状态（todo / doing / done）' },
      owner: { type: 'string', description: '负责人' },
      due: { type: 'string', description: '截止时间或日期' },
      note: { type: 'string', description: '短提示（细节写日志或 changelog）' },
      risk: { type: 'string', description: 'risk-add 时必填：风险描述' },
      impact: { type: 'string', description: 'risk-add 时的风险影响（高 / 中 / 低）' },
      mitigation: { type: 'string', description: 'risk-add 时的应对措施' },
      root: { type: 'string', description: '目标工作区，缺省为会话 cwd' },
      allowOutsideWorkspace: { type: 'boolean', description: '允许 root 落在会话工作区之外（跨工作区汇总用；写入类操作默认拒绝）' },
    },
    output,
    async execute(args, exec) {
      const action = String(args?.action || 'list')
      const mutating = action !== 'list' && action !== 'risk-list'
      const r = await targetRoot(args, exec, { mutating })
      if (!existsSync(aiDir(r))) throw new Error(`未接入 .ai 协作层: ${r}`)
      const now = nowIso()

      if (action === 'list') {
        const todos = readTodos(r)
        return { root: r, path: join(aiDir(r), 'todos.json'), todos: todos.items, counts: todoCounts(todos) }
      }

      if (action === 'add') {
        const item = addTodo(r, { title: args?.title, owner: args?.owner, due: args?.due, note: args?.note, status: args?.status }, now)
        syncArtifacts(r, { force: true })
        return { root: r, ok: true, item, counts: todoCounts(readTodos(r)) }
      }

      if (action === 'risk-list') {
        const todos = readTodos(r)
        return { root: r, path: join(aiDir(r), 'todos.json'), risks: todos.risks, counts: todoCounts(todos) }
      }

      if (action === 'risk-add') {
        const item = addRisk(r, { risk: args?.risk, impact: args?.impact, mitigation: args?.mitigation }, now)
        const rec = appendRecord(r, {
          tool: 'ai_todo', action: 'maintenance', status: 'ok',
          summary: `新增风险: ${item.risk}（影响 ${item.impact || '未标注'}）`,
          tags: ['risk'],
        })
        syncArtifacts(r, { force: true })
        return { root: r, ok: true, item, record: rec.id, active: activeRiskTitles(readTodos(r)) }
      }

      const id = String(args?.id || '').trim()
      if (!id) throw new Error(`${action} 需要 id（先 ai_todo list 或 risk-list 查看）`)

      if (action === 'done') {
        const item = setTodoStatus(r, id, 'done', now)
        syncArtifacts(r, { force: true })
        refreshSessionBoot(r)
        return { root: r, ok: true, item, counts: todoCounts(readTodos(r)) }
      }

      if (action === 'update') {
        let item = updateTodo(r, id, { title: args?.title, owner: args?.owner, due: args?.due, note: args?.note }, now)
        if (args?.status) item = setTodoStatus(r, id, String(args.status), now)
        syncArtifacts(r, { force: true })
        return { root: r, ok: true, item, counts: todoCounts(readTodos(r)) }
      }

      if (action === 'remove') {
        const item = removeTodo(r, id, now)
        syncArtifacts(r, { force: true })
        return { root: r, ok: true, item, counts: todoCounts(readTodos(r)) }
      }

      if (action === 'risk-done') {
        const item = setRiskStatus(r, id, 'resolved', now)
        const rec = appendRecord(r, {
          tool: 'ai_todo', action: 'maintenance', status: 'ok',
          summary: `风险已解决: ${item.risk}`,
          tags: ['risk'],
        })
        syncArtifacts(r, { force: true })
        return { root: r, ok: true, item, record: rec.id, active: activeRiskTitles(readTodos(r)) }
      }

      if (action === 'risk-remove') {
        const item = removeRisk(r, id, now)
        const rec = appendRecord(r, {
          tool: 'ai_todo', action: 'maintenance', status: 'ok',
          summary: `移除风险: ${item.risk}（影响 ${item.impact || '未标注'}）`,
          tags: ['risk'],
        })
        syncArtifacts(r, { force: true })
        return { root: r, ok: true, item, record: rec.id, active: activeRiskTitles(readTodos(r)) }
      }

      throw new Error(`未知 action: ${action}`)
    }
  }))

  logToolRegistration(registered, spec)
}

// 仅供测试与调试：不要在插件内部依赖这些内部函数。
export const __internals = { recordErrors, appendRecord, readLines, nowIso, newId, refreshTasks, syncArtifacts, SCAFFOLD_SUPPORTED, auditPlaceholders, BUILD_VERIFY_DEFAULT, registerTools }
