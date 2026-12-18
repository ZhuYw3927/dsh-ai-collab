/**
 * Discipline registry: global modules + per-project rules.
 *
 * Two layers, deliberately separated:
 *
 * - **Global** (`$DSH_HOME\disciplines\`): modules that make up the user-level
 *   `$DSH_HOME\AGENTS.md`. DSH injects that file into every session, so a
 *   module can be enabled/disabled for all projects, but a single project
 *   cannot opt out of it (the injection is not mediated by this plugin).
 * - **Project** (`<root>\.ai\disciplines\`): rules that are rendered into the
 *   `generated` zone of the project `AGENTS.md` (§8). "Enabled" means the rule
 *   body is inlined there, so the discipline is actually in the prompt; a
 *   disabled rule is only listed by id and is not in effect.
 *
 * The global file is generated: a marker line says so, and every render backs
 * up the previous content first. The plugin never rewrites a global file that
 * was not produced by this renderer unless the caller explicitly migrates it.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { backupFile, readText, fileStamp, writeFileAtomic } from './atomic.js'

export const GLOBAL_MARK = 'dsh-ai-collab:global:generated'
export const PROJECT_RULE_RE = /<!-- dsh-ai-collab:discipline:([a-z0-9][a-z0-9-]*):start -->\n?([\s\S]*?)<!-- dsh-ai-collab:discipline:\1:end -->/g
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/
export const DISTRIBUTIONS = ['core', 'optional', 'embedded']

export function globalHome() {
  const env = process.env.DSH_HOME
  if (env) return env
  return join(homedir(), '.dsh')
}

export function globalDir() { return join(globalHome(), 'disciplines') }
export function globalAgentsPath() { return join(globalHome(), 'AGENTS.md') }
export function globalRegistryPath() { return join(globalDir(), 'disciplines.json') }
export function projectDir(root) { return join(root, '.ai', 'disciplines') }
export function projectRegistryPath(root) { return join(projectDir(root), 'disciplines.json') }
export function projectRulesDir(root) { return join(projectDir(root), 'rules') }

/** Package root (package.json / Project / Runtime live here). */
export function packageRoot() {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..')
}
/** Where the plugin ships its bundled global-discipline templates. */
export function bundledDir() { return join(packageRoot(), 'Project', 'template', 'global-disciplines') }
export function bundledVersionPath(dir = globalDir()) { return join(dir, '.bundled-version') }

export function hashText(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 16)
}

function readJson(path) {
  try { return JSON.parse(readText(path)) } catch { return null }
}

function asArray(value) { return Array.isArray(value) ? value : [] }

/** Validate/normalise a registry object read from disk; never throws on bad rows. */
export function normaliseRegistry(raw, kind) {
  const listKey = kind === 'global' ? 'modules' : 'rules'
  const rows = asArray(raw?.[listKey]).map((r, index) => {
    const id = String(r?.id ?? '').trim()
    if (!ID_RE.test(id)) return null
    const file = String(r?.file ?? `${id}.md`).replace(/\\/g, '/')
    if (file.includes('..') || file.startsWith('/') || /^[a-zA-Z]:/.test(file)) return null
    const row = {
      id,
      title: String(r?.title ?? id).trim() || id,
      enabled: r?.enabled !== false,
      priority: Number.isFinite(Number(r?.priority)) ? Number(r.priority) : index * 10,
      file,
      description: String(r?.description ?? '').trim(),
      // 项目纪律两种呈现：inline 正文进 §8；indexed 只留索引行，正文按触发条件查阅。
      mode: r?.mode === 'indexed' ? 'indexed' : 'inline',
      trigger: String(r?.trigger ?? '').trim(),
    }
    if (kind === 'global') {
      // bundled = shipped by the plugin (global-sync 管理)；缺省 user 保持旧行为。
      row.origin = r?.origin === 'bundled' ? 'bundled' : 'user'
      row.distribution = DISTRIBUTIONS.includes(r?.distribution)
        ? r.distribution
        : (row.origin === 'bundled' ? 'optional' : '')
      row.tags = asArray(r?.tags).map((t) => String(t).trim()).filter(Boolean)
      row.version = String(r?.version ?? '').trim()
      row.installedHash = String(r?.installedHash ?? '').trim()
      row.forked = r?.forked === true
      row.removed = r?.removed === true
    }
    return row
  }).filter(Boolean)
  // Stable order: priority, then id. Keep duplicate ids out (first wins).
  const seen = new Set()
  const unique = rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
  unique.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
  return { version: raw?.version === 2 ? 2 : 1, [listKey]: unique }
}

function writeRegistry(path, registry) {
  writeFileAtomic(path, `${JSON.stringify(registry, null, 2)}\n`)
}

/** Parse `## N. title` sections out of an AGENTS.md that has no registry yet. */
export function parseSections(text) {
  const starts = [...String(text ?? '').matchAll(/^##[ \t]+\S/gm)].map((m) => m.index)
  const sections = []
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i]
    const end = i + 1 < starts.length ? starts[i + 1] : text.length
    const body = text.slice(start, end)
    const heading = body.split('\n', 1)[0].replace(/^##\s+/, '').trim()
    const m = /^(\d+)[.、]/.exec(heading)
    sections.push({ id: m ? `g${m[1]}` : `g${i}`, title: heading, body })
  }
  return sections
}

/** Load the global registry and every module body. */
export function loadGlobal() {
  const dir = globalDir()
  const agentsPath = globalAgentsPath()
  const rawText = readText(agentsPath)
  const registryRaw = readJson(globalRegistryPath())
  const registry = normaliseRegistry(registryRaw ?? {}, 'global')
  const generated = rawText.includes(GLOBAL_MARK)
  const modules = registry.modules.map((row) => ({
    ...row,
    body: readText(join(dir, row.file)),
    hash: hashText(readText(join(dir, row.file))),
  }))
  let fallback = []
  if (!registryRaw && rawText) {
    fallback = parseSections(rawText).map((s) => ({
      id: s.id, title: s.title, enabled: true, priority: 0, file: '', body: s.body, hash: hashText(s.body),
    }))
  }
  return { dir, agentsPath, registry, modules, fallback, generated, exists: existsSync(agentsPath) }
}

/** Load project rules and bodies. */
export function loadProject(root) {
  const registry = normaliseRegistry(readJson(projectRegistryPath(root)) ?? {}, 'project')
  const rules = registry.rules.map((row) => {
    const body = readText(join(projectRulesDir(root), row.file))
    return { ...row, body, hash: hashText(body) }
  })
  return { registry, rules }
}

function normaliseManifest(raw) {
  const modules = asArray(raw?.modules).map((r, index) => {
    const id = String(r?.id ?? '').trim()
    if (!ID_RE.test(id)) return null
    const file = String(r?.file ?? `${id}.md`).replace(/\\/g, '/')
    if (file.includes('..') || file.startsWith('/') || /^[a-zA-Z]:/.test(file)) return null
    return {
      id,
      title: String(r?.title ?? id).trim() || id,
      file,
      priority: Number.isFinite(Number(r?.priority)) ? Number(r.priority) : index * 10,
      distribution: DISTRIBUTIONS.includes(r?.distribution) ? r.distribution : 'optional',
      tags: asArray(r?.tags).map((t) => String(t).trim()).filter(Boolean),
      version: String(r?.version ?? '').trim(),
      mode: r?.mode === 'indexed' ? 'indexed' : 'inline',
      trigger: String(r?.trigger ?? '').trim(),
      description: String(r?.description ?? '').trim(),
    }
  }).filter(Boolean)
  const seen = new Set()
  const unique = modules.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
  unique.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
  return {
    manifestVersion: Number.isFinite(Number(raw?.manifest_version)) ? Number(raw.manifest_version) : 1,
    modules: unique,
  }
}

/** Read the bundled manifest shipped inside the package (null when absent/invalid). */
export function loadBundledManifest(dir = bundledDir()) {
  const path = join(dir, 'manifest.json')
  const text = readText(path)
  if (!text) return null
  let raw
  try { raw = JSON.parse(text) } catch { return null }
  const parsed = normaliseManifest(raw)
  if (parsed.modules.length === 0) return null
  return { dir, path, hash: hashText(text), manifestVersion: parsed.manifestVersion, modules: parsed.modules }
}

/** Last synced bundled manifest hash ('' when never synced). */
export function readBundledVersion(dir = globalDir()) {
  const raw = readJson(bundledVersionPath(dir))
  return typeof raw?.hash === 'string' ? raw.hash : ''
}

/**
 * Pure registry merge: add missing bundled rows (enabled only for `core`),
 * refresh bundled metadata, keep the user's enabled/mode/trigger; user rows and
 * tombstones (`removed:true`) are left alone.
 */
export function mergeBundledRows(manifestModules, registry, { legacyIds = [] } = {}) {
  const modules = asArray(registry?.modules).map((m) => ({ ...m, tags: [...asArray(m.tags)] }))
  const legacy = new Set(legacyIds)
  const added = []
  const refreshed = []
  const adopted = []
  const kept = []
  const tombstoned = []
  for (const b of manifestModules) {
    const i = modules.findIndex((m) => m.id === b.id)
    if (i < 0) {
      modules.push({
        id: b.id, title: b.title, enabled: b.distribution === 'core', priority: b.priority,
        file: b.file, description: b.description, mode: b.mode, trigger: b.trigger,
        origin: 'bundled', distribution: b.distribution, tags: [...b.tags], version: b.version,
        installedHash: '', forked: false, removed: false,
      })
      added.push(b.id)
      continue
    }
    const row = modules[i]
    if (row.origin !== 'bundled') {
      // A v1 row has no origin field: adopt it as bundled (keep the user's enabled/mode/trigger).
      // A row explicitly marked origin:"user" is a user override — leave it alone.
      if (!legacy.has(b.id)) { kept.push(b.id); continue }
      row.origin = 'bundled'
      row.distribution = b.distribution
      adopted.push(b.id)
    }
    if (row.removed) { tombstoned.push(b.id); continue }
    let changed = false
    const set = (key, value) => {
      if (JSON.stringify(row[key]) !== JSON.stringify(value)) { row[key] = value; changed = true }
    }
    set('title', b.title)
    set('priority', b.priority)
    set('distribution', b.distribution)
    set('tags', [...b.tags])
    set('version', b.version)
    set('description', b.description)
    if (changed) refreshed.push(b.id)
  }
  const out = normaliseRegistry({ version: 2, modules }, 'global')
  out.version = 2
  return { registry: out, added, refreshed, adopted, kept, tombstoned }
}

/**
 * Align `$DSH_HOME\disciplines` with the bundled manifest (explicit action only).
 * - bodies are seeded once and only refreshed while untouched (`installedHash`);
 *   a user-modified body is marked `forked:true` and never overwritten;
 * - every write is preceded by a backup in `_backup\w5-<stamp>\`;
 * - second run with nothing new is a no-op (no write, no backup).
 */
export function syncGlobalBundled({ bundled = bundledDir() } = {}) {
  const bundle = loadBundledManifest(bundled)
  if (!bundle) throw new Error(`找不到随包全局纪律模板: ${join(bundled, 'manifest.json')}`)
  const dir = globalDir()
  const regPath = globalRegistryPath()
  const rawRegistry = readJson(regPath)
  const current = normaliseRegistry(rawRegistry ?? {}, 'global')
  const legacyIds = asArray(rawRegistry?.modules)
    .filter((r) => r && typeof r === 'object' && !Object.prototype.hasOwnProperty.call(r, 'origin') && typeof r.id === 'string')
    .map((r) => r.id)
  const merged = mergeBundledRows(bundle.modules, current, { legacyIds })
  const registry = merged.registry
  const bodyPlans = []

  for (const b of bundle.modules) {
    const row = registry.modules.find((m) => m.id === b.id)
    if (!row || row.origin !== 'bundled' || row.removed) continue
    const bundledText = readText(join(bundle.dir, b.file))
    if (!bundledText) throw new Error(`bundled 正文缺失: ${join(bundle.dir, b.file)}`)
    const bundledHash = hashText(bundledText)
    const localText = readText(join(dir, row.file))
    if (!localText) {
      row.installedHash = bundledHash
      row.forked = false
      bodyPlans.push({ id: row.id, file: row.file, action: 'seed', text: bundledText })
      continue
    }
    if (!row.installedHash) {
      // First sync (adoption): local equal to bundled = clean; different = user's fork.
      row.installedHash = bundledHash
      if (localText === bundledText) row.forked = false
      else { row.forked = true; bodyPlans.push({ id: row.id, file: row.file, action: 'kept-forked' }) }
      continue
    }
    if (hashText(localText) !== row.installedHash) {
      row.forked = true
      bodyPlans.push({ id: row.id, file: row.file, action: 'kept-forked' })
      continue
    }
    if (localText !== bundledText) {
      row.installedHash = bundledHash
      row.forked = false
      bodyPlans.push({ id: row.id, file: row.file, action: 'update', text: bundledText })
    } else if (row.forked) {
      row.forked = false
    }
  }

  const preamblePath = join(dir, '_preamble.md')
  let preambleText = ''
  if (!existsSync(preamblePath)) {
    const bundledPreamble = readText(join(bundle.dir, '_preamble.md'))
    if (bundledPreamble) preambleText = bundledPreamble
  }

  const registryText = `${JSON.stringify(registry, null, 2)}\n`
  const previousRegistryText = existsSync(regPath) ? readText(regPath) : ''
  const registryChanged = registryText !== previousRegistryText
  const previousHash = readBundledVersion(dir)
  const versionChanged = previousHash !== bundle.hash
  const pendingWrites = bodyPlans.filter((p) => p.action === 'seed' || p.action === 'update')
  // Expected AGENTS.md after this sync (line endings normalised for comparison).
  const pendingById = new Map(pendingWrites.map((p) => [p.id, p.text]))
  const expectedPreamble = readText(preamblePath) || preambleText || `<!-- ${GLOBAL_MARK} -->\n`
  const modulesForRender = registry.modules.map((m) => ({
    ...m,
    body: pendingById.has(m.id) ? pendingById.get(m.id) : readText(join(dir, m.file)) || '',
  }))
  const expectedAgents = renderGlobal(expectedPreamble, modulesForRender)
  const agentsPath = globalAgentsPath()
  const previousAgents = existsSync(agentsPath) ? readText(agentsPath) : null
  const normEol = (s) => String(s).replace(/\r\n/g, '\n')
  const agentsChanged = previousAgents === null || normEol(previousAgents) !== normEol(expectedAgents)
  const anyWrite = registryChanged || versionChanged || pendingWrites.length > 0 || Boolean(preambleText) || agentsChanged
  const summary = {
    ok: true,
    changed: anyWrite,
    agentsChanged,
    added: merged.added,
    refreshed: merged.refreshed,
    adopted: merged.adopted,
    kept: merged.kept,
    tombstoned: merged.tombstoned,
    bodies: bodyPlans.map(({ id, file, action }) => ({ id, file, action })),
    bundledHash: bundle.hash,
  }
  if (!anyWrite) return { ...summary, backup: null, rendered: null }

  // Back up everything we are about to replace.
  const backupDir = join(dir, '_backup', `w5-${fileStamp()}`)
  mkdirSync(backupDir, { recursive: true })
  const backupOne = (src, name) => {
    if (!existsSync(src)) return
    const dest = join(backupDir, name)
    mkdirSync(dirname(dest), { recursive: true })
    backupFileTo(src, dest)
  }
  backupOne(regPath, 'disciplines.json')
  backupOne(agentsPath, 'AGENTS.md')
  backupOne(bundledVersionPath(dir), '.bundled-version')
  for (const p of pendingWrites) backupOne(join(dir, p.file), p.file)

  writeRegistry(regPath, registry)
  for (const p of pendingWrites) writeFileAtomic(join(dir, p.file), p.text)
  if (preambleText) writeFileAtomic(preamblePath, preambleText)
  writeFileAtomic(bundledVersionPath(dir), `${JSON.stringify({ hash: bundle.hash, manifest_version: bundle.manifestVersion })}\n`)
  const rendered = renderGlobalFile()
  return { ...summary, backup: backupDir, rendered }
}

function backupFileTo(src, dest) {
  writeFileAtomic(dest, readText(src))
}

/** Undo a bundled `global-remove` tombstone (restores body from the bundle when missing). */
export function restoreGlobalModule(id, { bundled = bundledDir(), resetBody = false } = {}) {
  const state = loadGlobal()
  const target = state.registry.modules.find((m) => m.id === id)
  if (!target) throw new Error(`全局纪律不存在: ${id}`)
  if (!target.removed && !resetBody) throw new Error(`全局纪律未处于移除（墓碑）状态: ${id}`)
  const localPath = join(state.dir, target.file)
  const bundle = target.origin === 'bundled' ? loadBundledManifest(bundled) : null
  const bm = bundle?.modules.find((x) => x.id === id)
  const bundledText = bm ? readText(join(bundle.dir, bm.file)) : ''
  let bodySource = 'existing'
  target.removed = false
  target.enabled = true
  if (resetBody) {
    if (!bundledText) throw new Error(`找不到随包正文，无法 resetBody: ${id}`)
    writeFileAtomic(localPath, bundledText)
    target.installedHash = hashText(bundledText)
    target.forked = false
    bodySource = 'bundle'
  } else if (!existsSync(localPath)) {
    // Plan A: reuse the newest archived body (keeps the user's fork); only fall back to the bundle.
    const archived = latestArchivedBody(state.dir, target.file)
    if (archived !== null) {
      writeFileAtomic(localPath, archived)
      bodySource = 'archive'
    } else if (bundledText) {
      writeFileAtomic(localPath, bundledText)
      bodySource = 'bundle'
    }
    if (bodySource !== 'existing' && bundledText) {
      target.forked = bodySource === 'archive' ? hashText(archived) !== hashText(bundledText) : false
      target.installedHash = hashText(bundledText)
    }
  }
  writeRegistry(globalRegistryPath(), state.registry)
  return { ...target, bodySource }
}

/** Newest `_archive/<id>.<stamp>.md` written by `removeGlobalModule`; null when none. */
function latestArchivedBody(dir, file) {
  const archiveDir = join(dir, '_archive')
  if (!existsSync(archiveDir)) return null
  const prefix = `${basename(file).replace(/\.md$/i, '')}.`
  const names = readdirSync(archiveDir)
    .filter((n) => n.startsWith(prefix) && n.endsWith('.md'))
    .sort()
  if (names.length === 0) return null
  return readText(join(archiveDir, names[names.length - 1]))
}

export function renderGlobal(preamble, modules) {
  const active = modules.filter((m) => m.enabled && !m.removed && m.body)
  const inline = active.filter((m) => m.mode !== 'indexed')
  const indexed = active.filter((m) => m.mode === 'indexed')
  const body = inline.map((m) => m.body.replace(/\s+$/, '') + '\n').join('\n')
  let out = `${preamble.replace(/\s+$/, '')}\n\n${body}`
  if (indexed.length > 0) {
    const lines = indexed.map((m) => {
      const display = `G${m.id.replace(/^g/, '')}`
      const src = `$DSH_HOME\\disciplines\\${m.file.replace(/\//g, '\\')}`
      return `- **${display} · ${m.title}** — ${m.trigger || '相关任务'}前必读：\`${src}\``
    })
    out += `\n\n### 按需纪律（触发前必读，正文不常驻）\n\n${lines.join('\n')}`
  }
  return out
}

/**
 * One-time migration: split the current global AGENTS.md into modules.
 * Verifies that preamble + sections reproduce the original byte-for-byte
 * before writing anything; the only intended diff is the generated marker.
 */
export function migrateGlobal({ force = false } = {}) {
  const agentsPath = globalAgentsPath()
  if (!existsSync(agentsPath)) throw new Error(`找不到全局纪律文件: ${agentsPath}`)
  const dir = globalDir()
  if (existsSync(globalRegistryPath()) && !force) {
    throw new Error(`全局纪律模块已存在: ${globalRegistryPath()}（如需重建请传 force=true，会先备份）`)
  }
  const originalRaw = readText(agentsPath)
  // Re-running with force must not stack markers: strip the one we added last time.
  const hadMarker = originalRaw.startsWith(`<!-- ${GLOBAL_MARK}`)
  const original = hadMarker
    ? originalRaw.slice(originalRaw.indexOf('\n') + 1)
    : originalRaw
  const sections = parseSections(original)
  if (sections.length === 0) throw new Error('全局 AGENTS.md 中没有 “## ” 小节，无法模块化')

  const firstStart = original.indexOf(sections[0].body.slice(0, 40))
  const preambleRaw = firstStart > 0 ? original.slice(0, firstStart) : ''
  const rebuilt = preambleRaw + sections.map((s) => s.body).join('')
  if (rebuilt !== original) throw new Error('迁移自检失败：拆分后的内容无法逐字节还原原文件，已中止')

  const backupDir = join(dir, '_backup')
  const backup = backupFile(agentsPath, backupDir, { prefix: 'AGENTS', keep: 20 })
  mkdirSync(dir, { recursive: true })

  const marker = `<!-- ${GLOBAL_MARK}; 由 ai_discipline 管理，手改会在下次渲染时被覆盖 -->\n`
  const preamble = marker + preambleRaw
  const modules = sections.map((section, index) => {
    const id = `g${index}`
    const file = `${id}.md`
    writeFileAtomic(join(dir, file), section.body.replace(/\s+$/, '') + '\n')
    return { id, title: section.title, enabled: true, priority: index, file }
  })
  writeFileAtomic(join(dir, '_preamble.md'), preamble)
  writeRegistry(globalRegistryPath(), { version: 1, modules })
  // First migration writes the original text plus the marker only: no
  // re-serialisation difference, so `git diff` is exactly one added line.
  const rendered = marker + original
  writeFileAtomic(agentsPath, rendered)
  return {
    ok: true, dir, backup, agentsPath,
    modules: modules.map((m) => m.id),
    bytes: Buffer.byteLength(rendered, 'utf8'),
    sameAsOriginal: !hadMarker,
  }
}

/** Render the global AGENTS.md from its registry (backs up first). */
export function renderGlobalFile() {
  const state = loadGlobal()
  if (state.modules.length === 0) throw new Error('全局纪律模块为空或注册表不可读，拒绝重写 AGENTS.md')
  const preamble = readText(join(state.dir, '_preamble.md')) || `<!-- ${GLOBAL_MARK} -->\n`
  const rendered = renderGlobal(preamble, state.modules)
  const backup = backupFile(state.agentsPath, join(state.dir, '_backup'), { prefix: 'AGENTS', keep: 20 })
  writeFileAtomic(state.agentsPath, rendered)
  const live = state.modules.filter((m) => !m.removed)
  return { ok: true, path: state.agentsPath, backup, bytes: Buffer.byteLength(rendered, 'utf8'), enabled: live.filter((m) => m.enabled).length, disabled: live.filter((m) => !m.enabled).length }
}

export function setGlobalEnabled(id, enabled) {
  const state = loadGlobal()
  if (state.registry.modules.length === 0) throw new Error('全局纪律尚未模块化；请先执行 global-migrate')
  const target = state.registry.modules.find((m) => m.id === id)
  if (!target) throw new Error(`全局纪律不存在: ${id}`)
  if (target.removed) throw new Error(`全局纪律 ${id} 已移除（墓碑）；请先 global-restore`)
  target.enabled = Boolean(enabled)
  writeRegistry(globalRegistryPath(), state.registry)
  return target
}

export function addGlobalModule({ id, title, body, priority }) {
  if (!ID_RE.test(String(id ?? ''))) throw new Error('id 必须为 2–41 位小写字母/数字/连字符')
  if (!String(title ?? '').trim()) throw new Error('global-add 需要 title')
  if (!String(body ?? '').trim()) throw new Error('global-add 需要 body')
  const state = loadGlobal()
  if (state.registry.modules.some((m) => m.id === id)) throw new Error(`全局纪律已存在: ${id}`)
  if (state.registry.modules.length === 0) throw new Error('全局纪律尚未模块化；请先执行 global-migrate')
  const file = `${id}.md`
  const text = `## ${String(title).trim()}\n\n${String(body).trim()}\n`
  writeFileAtomic(join(state.dir, file), text)
  state.registry.modules.push({
    id, title: String(title).trim(), enabled: true,
    priority: Number.isFinite(Number(priority)) ? Number(priority) : state.registry.modules.length * 10,
    file, origin: 'user',
  })
  writeRegistry(globalRegistryPath(), state.registry)
  return { id, file, title: String(title).trim() }
}

export function removeGlobalModule({ id, archive = true }) {
  const state = loadGlobal()
  const target = state.registry.modules.find((m) => m.id === id)
  if (!target) throw new Error(`全局纪律不存在: ${id}`)
  if (target.origin === 'bundled') {
    // Bundled rows keep a tombstone so the next global-sync does not resurrect them.
    target.removed = true
    target.enabled = false
  } else {
    state.registry.modules = state.registry.modules.filter((m) => m.id !== id)
  }
  writeRegistry(globalRegistryPath(), state.registry)
  if (archive) {
    const src = join(state.dir, target.file)
    if (existsSync(src)) {
      const destDir = join(state.dir, '_archive')
      mkdirSync(destDir, { recursive: true })
      renameSync(src, join(destDir, `${basename(target.file, '.md')}.${fileStamp()}.md`))
    }
  }
  return target
}

/** Text fragments for AGENTS.md §8 (table + inlined enabled project rules). */
export function renderProjectSection(root) {
  const global = loadGlobal()
  const globals = (global.modules.length > 0 ? global.modules : global.fallback).filter((m) => !m.removed)
  const project = loadProject(root)

  const rows = ['| 编号 | 范围 | 纪律 | 状态 | 来源 |', '|---|---|---|---|---|']
  for (const m of globals) {
    const display = `G${m.id.replace(/^g/, '')}`
    const src = m.file || 'AGENTS.md'
    const gstate = !m.enabled ? '停用' : m.mode === 'indexed' ? '启用·按需' : '启用'
    rows.push(`| ${display} | 全局 | ${m.title.replace(/\|/g, '\\|')} | ${gstate} | ${src} |`)
  }
  for (const r of project.rules) {
    const display = `P-${r.id.replace(/^p-/, '')}`
    const state = !r.enabled ? '停用' : r.mode === 'indexed' ? '启用·按需' : '启用'
    rows.push(`| ${display} | 项目 | ${r.title.replace(/\|/g, '\\|')} | ${state} | ${r.file} |`)
  }
  if (globals.length === 0 && project.rules.length === 0) rows.push('| — | — | （暂无纪律清单） | — | — |')

  const blocks = []
  for (const r of project.rules) {
    if (!r.enabled || r.mode === 'indexed') continue
    const display = `P-${r.id.replace(/^p-/, '')}`
    const body = r.body.replace(/\s+$/, '').replace(/^#{1,3}\s+.*\n+/, '')
    blocks.push(`<!-- dsh-ai-collab:discipline:${r.id}:start -->\n### ${display} · ${r.title}\n\n${body}\n<!-- dsh-ai-collab:discipline:${r.id}:end -->`)
  }
  const indexed = project.rules.filter((r) => r.enabled && r.mode === 'indexed')
  if (indexed.length > 0) {
    const lines = indexed.map((r) => {
      const display = `P-${r.id.replace(/^p-/, '')}`
      const src = `.ai\\disciplines\\rules\\${r.file.replace(/\//g, '\\')}`
      return `- **${display} · ${r.title}** — ${r.trigger || '相关任务'}前必读：\`${src}\``
    })
    blocks.push(`### 按需纪律（触发前必读，正文不常驻）\n\n${lines.join('\n')}`)
  }
  return {
    table: rows.join('\n'),
    rules: blocks.length > 0 ? blocks.join('\n\n') : '（暂无启用的项目纪律）',
    counts: { global: globals.length, project: project.rules.length, enabled: project.rules.filter((r) => r.enabled).length },
    globals: globals.map((m) => ({ id: m.id, title: m.title, enabled: m.enabled, hash: m.hash || '' })),
    project: project.rules.map((r) => ({ id: r.id, title: r.title, enabled: r.enabled, mode: r.mode, hash: r.hash })),
  }
}

/** Compare AGENTS.md §8 against the registry; returns drift messages. */
export function auditProject(root, agentsText) {
  const drift = []
  const project = loadProject(root)
  const present = new Set([...String(agentsText ?? '').matchAll(PROJECT_RULE_RE)].map((m) => m[1]))
  for (const rule of project.rules) {
    if (!rule.enabled) {
      if (present.has(rule.id)) drift.push(`规则 ${rule.id} 已停用但仍内联在 AGENTS.md`)
      continue
    }
    if (rule.mode === 'indexed') {
      if (!rule.trigger) drift.push(`规则 ${rule.id} 为按需索引但未写 trigger`)
      if (!rule.body) drift.push(`规则 ${rule.id} 的正文文件缺失`)
      if (present.has(rule.id)) drift.push(`按需索引规则 ${rule.id} 不应内联进 AGENTS.md`)
      continue
    }
    if (!present.has(rule.id)) drift.push(`规则 ${rule.id} 已启用但未内联进 AGENTS.md`)
  }
  for (const id of present) {
    if (!project.rules.some((r) => r.id === id)) drift.push(`AGENTS.md 内联了注册表不存在的规则 ${id}`)
  }
  return drift
}

export function listProject(root) {
  const project = loadProject(root)
  const global = loadGlobal()
  return {
    project: project.rules.map((r) => ({ id: r.id, title: r.title, enabled: r.enabled, file: r.file, hash: r.hash })),
    global: (global.modules.length ? global.modules : global.fallback).filter((m) => !m.removed).map((m) => ({
      id: m.id, title: m.title, enabled: m.enabled, file: m.file, hash: m.hash || '',
      origin: m.origin || 'user', distribution: m.distribution || '', version: m.version || '',
      mode: m.mode || 'inline', trigger: m.trigger || '', forked: m.forked === true,
    })),
    globalGenerated: global.generated,
    globalRegistry: global.modules.length > 0,
  }
}
