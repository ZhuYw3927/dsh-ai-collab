#!/usr/bin/env node
// scan-pack.mjs — 发布门禁：npm pack 文件清单白名单 + 实际 tarball 解包敏感串复扫
//
// 用法（在项目根执行）：
//   node scripts/scan-pack.mjs [--deny <正则>]... [--keep]
//     --deny <正则>  额外禁止的串（可多次；例如私有仓库名、内网域名）
//     --keep         保留临时解包目录（排查用；默认结束即删）
// 退出码：0 通过；1 发现禁止路径或疑似敏感串；2 运行环境错误（npm/tar 不可用、包解析失败）。
//
// 只读扫描：不改仓库文件；临时目录建在 os.tmpdir()，结束清理。
// 不打印命中的敏感串本身，只打印「文件: 规则名」。

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)
const PKG_ROOT = path.resolve(path.dirname(SCRIPT), '..')

/** 发布包内禁止出现的路径：工作区自用的协作层/工作记录与生成物。模板自带的 `Project/template/.ai/` 不算。 */
export function checkFileList(files) {
  const bad = []
  for (const f of files) {
    const p = String(f || '').replace(/\\/g, '/').replace(/^\.\//, '')
    if (p.startsWith('.ai/') || p === '.ai') { bad.push({ path: p, why: '工作区 .ai/ 不应进发布包' }); continue }
    if (p.startsWith('worklog/') || p === 'worklog') { bad.push({ path: p, why: 'worklog/ 不应进发布包' }); continue }
    if (p === 'AGENTS.md') { bad.push({ path: p, why: '工作区 AGENTS.md 不应进发布包' }); continue }
    if (p === 'TASKS.html') { bad.push({ path: p, why: '生成物 TASKS.html 不应进发布包' }); continue }
    if (p === 'disciplines.json' || p.endsWith('/disciplines.json')) { bad.push({ path: p, why: '纪律注册表 disciplines.json 不应进发布包' }); continue }
  }
  return bad
}

/**
 * 生成扫描规则：本机路径/主机名/DSH_HOME/仓库根（含 JSON 转义与正斜杠写法）+ 令牌/私钥正则 + 自定义 --deny 正则。
 * 规则只在内存里，不落盘。
 */
export function createRules(opts = {}) {
  const env = opts.env || process.env
  const home = opts.home || os.homedir()
  const host = opts.hostname || os.hostname()
  const cwd = opts.cwd || process.cwd()
  const deny = opts.deny || []
  const rules = []
  const seen = new Set()
  const addNeedle = (label, value) => {
    const v = String(value || '')
    if (v.length < 4) return
    const variants = new Set([v, v.replace(/\\/g, '/'), JSON.stringify(v).slice(1, -1)])
    for (const n of variants) {
      const key = label + '\u0000' + n
      if (seen.has(key)) continue
      seen.add(key)
      rules.push({ label, needle: n })
    }
  }
  addNeedle('本机用户目录', home)
  addNeedle('本机主机名', host)
  addNeedle('仓库根路径', cwd)
  addNeedle('DSH_HOME 真实值', env.DSH_HOME)
  rules.push({ label: 'npm 令牌', re: /\bnpm_[A-Za-z0-9]{20,}\b/ })
  rules.push({ label: 'GitHub 令牌', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/ })
  rules.push({ label: '私钥块', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ })
  for (const src of deny) rules.push({ label: `自定义禁止串 /${src}/`, re: new RegExp(src) })
  return rules
}

/** 扫描一段文本，返回命中的规则名（去重）。 */
export function scanText(text, rules) {
  const hits = []
  for (const r of rules) {
    if (r.re) {
      if (r.re.test(text)) hits.push(r.label)
    } else if (r.needle && text.includes(r.needle)) {
      hits.push(r.label)
    }
  }
  return [...new Set(hits)]
}

function run(cmd) {
  return spawnSync(cmd, { cwd: PKG_ROOT, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 })
}

function parsePackJson(stdout) {
  const text = String(stdout || '').replace(/^\uFEFF/, '').trim()
  const start = text.indexOf(text.startsWith('[') ? '[' : '{')
  const end = text.lastIndexOf(text.startsWith('[') ? ']' : '}')
  if (start < 0 || end <= start) throw new Error('npm pack --json 输出不是 JSON')
  const raw = JSON.parse(text.slice(start, end + 1))
  const list = Array.isArray(raw) ? raw : Object.values(raw)
  if (!list.length || !list[0].files) throw new Error('npm pack --json 输出缺少 files 字段')
  return list[0]
}

function walk(dir, base = dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) walk(full, base, acc)
    else if (ent.isFile()) acc.push(full)
  }
  return acc
}

function main(argv) {
  const opt = { deny: [], keep: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--deny') opt.deny.push(argv[++i])
    else if (argv[i] === '--keep') opt.keep = true
  }
  for (const d of opt.deny) { try { new RegExp(d) } catch { console.error(`--deny 不是合法正则: ${d}`); process.exitCode = 2; return } }

  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'))
  const label = `${pkg.name}@${pkg.version}`
  console.log(`[scan-pack] 包：${label}`)

  // 1) 清单检查（dry-run，不产生 tarball）
  const dry = run('npm pack --dry-run --json --ignore-scripts')
  if (dry.error || dry.status !== 0) {
    console.error(`[scan-pack] npm pack --dry-run 失败：${dry.error ? dry.error.message : (dry.stderr || '').split('\n').slice(0, 3).join(' | ')}`)
    process.exitCode = 2
    return
  }
  let meta
  try { meta = parsePackJson(dry.stdout) } catch (e) { console.error(`[scan-pack] ${e.message}`); process.exitCode = 2; return }
  const paths = meta.files.map((f) => f.path)
  const bad = checkFileList(paths)
  console.log(`[scan-pack] 清单：${paths.length} 个文件，禁止路径 ${bad.length} 个`)
  for (const b of bad) console.error(`  ✗ ${b.path}  (${b.why})`)

  // 2) 实际打包到临时目录 → 解包 → 扫文本
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-scanpack-'))
  let problems = bad.length
  try {
    const pack = run(`npm pack --pack-destination "${tmp}" --json --ignore-scripts`)
    if (pack.error || pack.status !== 0) {
      console.error(`[scan-pack] npm pack 失败：${pack.error ? pack.error.message : (pack.stderr || '').split('\n').slice(0, 3).join(' | ')}`)
      process.exitCode = 2
      return
    }
    let packed
    try { packed = parsePackJson(pack.stdout) } catch (e) { console.error(`[scan-pack] ${e.message}`); process.exitCode = 2; return }
    const tgz = path.join(tmp, path.basename(packed.filename || `${pkg.name}-${pkg.version}.tgz`))
    if (!fs.existsSync(tgz)) { console.error(`[scan-pack] 找不到实际 tarball：${tgz}`); process.exitCode = 2; return }
    const extract = path.join(tmp, 'x')
    fs.mkdirSync(extract, { recursive: true })
    const sysTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    const tarExe = process.platform === 'win32' && fs.existsSync(sysTar) ? sysTar : 'tar'
    const tar = spawnSync(tarExe, ['-xzf', tgz, '-C', extract], { encoding: 'utf8' })
    if (tar.error || tar.status !== 0) { console.error(`[scan-pack] 解包失败（需要 tar）：${tar.error ? tar.error.message : tar.stderr}`); process.exitCode = 2; return }

    const rules = createRules({ deny: opt.deny, home: os.homedir(), hostname: os.hostname(), cwd: PKG_ROOT, env: process.env })
    const files = walk(extract)
    let textFiles = 0
    for (const f of files) {
      const buf = fs.readFileSync(f)
      if (buf.includes(0)) continue // 二进制跳过
      textFiles += 1
      const hits = scanText(buf.toString('utf8'), rules)
      for (const h of hits) problems += 1
      if (hits.length) console.error(`  ✗ ${path.relative(extract, f)}  (${hits.join('、')})`)
    }
    console.log(`[scan-pack] 解包复扫：${files.length} 个文件（文本 ${textFiles} 个，规则 ${rules.length} 条）`)
    if (problems === 0) console.log('[scan-pack] 结果：通过（0 项问题）')
    else console.error(`[scan-pack] 结果：未通过（${problems} 项问题）——按 P-release-sanitized 修正后再发布`)
    process.exitCode = problems === 0 ? 0 : 1
  } finally {
    if (opt.keep) console.log(`[scan-pack] 临时目录保留：${tmp}`)
    else fs.rmSync(tmp, { recursive: true, force: true })
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SCRIPT)
if (isMain) main(process.argv.slice(2))
