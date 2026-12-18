import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  normaliseRegistry, mergeBundledRows, loadBundledManifest, syncGlobalBundled,
  loadGlobal, renderGlobalFile, removeGlobalModule, restoreGlobalModule, readBundledVersion,
} from '../Runtime/lib/disciplines.js'

const temp = (prefix) => mkdtempSync(join(tmpdir(), `dsh-ai-${prefix}-`))

/** Build a bundled template directory: manifest.json + _preamble.md + module bodies. */
function makeBundle(root, { version = '1.0.0', g0 = '## 0. 先跑第 0 步\n\nrun ensure\n', extra = [] } = {}) {
  const dir = join(root, 'global-disciplines')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '_preamble.md'), '# 全局协作纪律（DSH 用户级）\n\n> 模板声明\n', 'utf8')
  writeFileSync(join(dir, 'g0.md'), g0, 'utf8')
  writeFileSync(join(dir, 'g8.md'), '## 8. 不得擅自扩权\n\ndon\'t add\n', 'utf8')
  const modules = [
    { id: 'g0', title: '0. 先跑第 0 步', file: 'g0.md', distribution: 'core', priority: 0, version },
    { id: 'g8', title: '8. 不得擅自扩权', file: 'g8.md', distribution: 'optional', priority: 80, version },
  ]
  for (const e of extra) {
    writeFileSync(join(dir, e.file), e.body, 'utf8')
    modules.push(e.meta)
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 2, modules }, null, 2), 'utf8')
  return dir
}

/** Run `fn` with DSH_HOME pointing at an isolated temp home. */
function withHome(fn) {
  const home = temp('dsh')
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try { return fn(home) } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    rmSync(home, { recursive: true, force: true })
  }
}

test('mergeBundledRows 只在 core 上默认启用，并保留用户既有开关', () => {
  const merged = mergeBundledRows([
    { id: 'g0', title: '0. 先跑第 0 步', file: 'g0.md', priority: 0, distribution: 'core', tags: [], version: '1.0.0', mode: 'inline', trigger: '', description: '' },
    { id: 'g7', title: '7. 参照工程优先', file: 'g7.md', priority: 70, distribution: 'optional', tags: ['ref'], version: '1.0.0', mode: 'inline', trigger: '', description: '' },
    { id: 'g8', title: '8. 不得擅自扩权', file: 'g8.md', priority: 80, distribution: 'optional', tags: [], version: '1.0.0', mode: 'inline', trigger: '', description: '' },
  ], { version: 2, modules: [
    { id: 'g8', title: 'old', enabled: true, origin: 'bundled', distribution: 'optional', version: '0.9.0' },
    { id: 'g0', title: '0. 先跑第 0 步', enabled: false, origin: 'bundled', distribution: 'core', mode: 'inline', trigger: '', version: '0.9.0' },
    { id: 'g99', title: 'user row', enabled: true, origin: 'user' },
  ] })
  const byId = Object.fromEntries(merged.registry.modules.map((m) => [m.id, m]))
  assert.equal(byId.g0.enabled, false, '用户关闭过的 core 不被强制打开')
  assert.equal(byId.g0.version, '1.0.0', 'bundled 元数据随包刷新')
  assert.equal(byId.g8.enabled, true, '用户启用过的 optional 保持启用')
  assert.equal(byId.g7.enabled, false, '新 optional 默认停用')
  assert.equal(byId.g99.origin, 'user', '用户自建行不动')
  assert.deepEqual(merged.added.sort(), ['g7'])
  assert.deepEqual(merged.kept, [], '用户自建行不参与 bundled 合并')
})

test('syncGlobalBundled 首次种子写入、幂等、正文未改随包更新、改动后保留 fork', () => {
  const bundleRoot = temp('bundle')
  const dir = makeBundle(bundleRoot)
  withHome((home) => {
    const first = syncGlobalBundled({ bundled: dir })
    assert.equal(first.changed, true)
    assert.deepEqual(first.added.sort(), ['g0', 'g8'])
    assert.equal(existsSync(join(home, 'disciplines', 'g0.md')), true)
    assert.equal(existsSync(join(home, 'disciplines', 'g8.md')), true)
    assert.equal(existsSync(join(home, 'disciplines', '_preamble.md')), true)
    const agents1 = readFileSync(join(home, 'AGENTS.md'), 'utf8')
    assert.ok(agents1.includes('run ensure'), 'core 默认启用，正文进全局 AGENTS.md')
    assert.ok(!agents1.includes("don't add"), 'optional 默认停用，正文不注入')
    assert.equal(readBundledVersion(join(home, 'disciplines')), loadBundledManifest(dir).hash)

    const second = syncGlobalBundled({ bundled: dir })
    assert.equal(second.changed, false, '无变化时不写文件')
    assert.equal(readFileSync(join(home, 'AGENTS.md'), 'utf8'), agents1)

    // 包内 g0 更新：本地未改过 → 跟随更新。
    makeBundle(bundleRoot, { version: '1.1.0', g0: '## 0. 先跑第 0 步\n\nrun ensure v2\n' })
    const third = syncGlobalBundled({ bundled: dir })
    assert.equal(third.changed, true)
    assert.ok(existsSync(join(third.backup, 'g0.md')), '替换前已备份旧正文')
    assert.equal(readFileSync(join(third.backup, 'g0.md'), 'utf8'), '## 0. 先跑第 0 步\n\nrun ensure\n')
    assert.ok(readFileSync(join(home, 'AGENTS.md'), 'utf8').includes('run ensure v2'))

    // 用户改了本地正文 → 再次 sync 不得覆盖，只标记 forked。
    const g0path = join(home, 'disciplines', 'g0.md')
    writeFileSync(g0path, '## 0. 先跑第 0 步\n\n本地定制\n', 'utf8')
    makeBundle(bundleRoot, { version: '1.2.0', g0: '## 0. 先跑第 0 步\n\nrun ensure v3\n' })
    const fourth = syncGlobalBundled({ bundled: dir })
    assert.equal(readFileSync(g0path, 'utf8'), '## 0. 先跑第 0 步\n\n本地定制\n', 'fork 正文不被覆盖')
    assert.equal(fourth.bodies.find((b) => b.id === 'g0')?.action, 'kept-forked')
    const state = loadGlobal()
    assert.equal(state.registry.modules.find((m) => m.id === 'g0').forked, true)
    assert.ok(readFileSync(join(home, 'AGENTS.md'), 'utf8').includes('本地定制'))
    assert.equal(fourth.bodies.find((b) => b.id === 'g0')?.action, 'kept-forked')
  })
  rmSync(bundleRoot, { recursive: true, force: true })
})

test('bundled 模块移除留墓碑：不再渲染、sync 不复活、可 restore', () => {
  const bundleRoot = temp('bundle')
  const dir = makeBundle(bundleRoot)
  withHome((home) => {
    syncGlobalBundled({ bundled: dir })
    const removed = removeGlobalModule({ id: 'g0' })
    assert.equal(removed.removed, true)
    const state = loadGlobal()
    const row = state.registry.modules.find((m) => m.id === 'g0')
    assert.equal(row.removed, true)
    assert.equal(row.enabled, false)
    renderGlobalFile()
    const agents = readFileSync(join(home, 'AGENTS.md'), 'utf8')
    assert.ok(!agents.includes('run ensure'), '墓碑模块不进全局 AGENTS.md')

    const after = syncGlobalBundled({ bundled: dir })
    assert.ok(!after.added.includes('g0'), 'sync 不复活墓碑模块')
    assert.equal(loadGlobal().registry.modules.find((m) => m.id === 'g0').removed, true)

    const restored = restoreGlobalModule('g0', { bundled: dir })
    assert.equal(restored.removed, false)
    assert.equal(restored.enabled, true)
    renderGlobalFile()
    assert.ok(readFileSync(join(home, 'AGENTS.md'), 'utf8').includes('run ensure'))
  })
  rmSync(bundleRoot, { recursive: true, force: true })
})

test('global indexed 只留索引行；registry v2 保留新字段', () => {
  const raw = normaliseRegistry({
    version: 2,
    modules: [{
      id: 'g8', title: '8. 不得擅自扩权', enabled: true, origin: 'bundled', distribution: 'optional',
      version: '1.0.0', mode: 'indexed', trigger: '新增变量/文件/API前', file: 'g8.md',
      tags: ['scope'], installedHash: 'abc', forked: false, removed: false,
    }],
  }, 'global')
  assert.equal(raw.version, 2)
  assert.equal(raw.modules[0].origin, 'bundled')
  assert.equal(raw.modules[0].mode, 'indexed')
  assert.equal(raw.modules[0].distribution, 'optional')
  assert.equal(raw.modules[0].installedHash, 'abc')

  withHome((home) => {
    mkdirSync(join(home, 'disciplines'), { recursive: true })
    writeFileSync(join(home, 'disciplines', 'disciplines.json'), `${JSON.stringify({ version: 2, modules: [] })}\n`, 'utf8')
    const bundleRoot = temp('bundle')
    const dir = makeBundle(bundleRoot)
    syncGlobalBundled({ bundled: dir })
    const reg = JSON.parse(readFileSync(join(home, 'disciplines', 'disciplines.json'), 'utf8'))
    const g8 = reg.modules.find((m) => m.id === 'g8')
    assert.equal(g8.origin, 'bundled')
    assert.equal(g8.version, '1.0.0')
    rmSync(bundleRoot, { recursive: true, force: true })
  })
})

test('v1 旧行（无 origin）被认领为 bundled：保留开关与 mode/trigger，装 installedHash', () => {
  const bundleRoot = temp('bundle')
  const dir = makeBundle(bundleRoot)
  withHome((home) => {
    mkdirSync(join(home, 'disciplines'), { recursive: true })
    // v1 注册表：无 origin 字段；g0 启用、g8 也已启用且 inline（旧用户自己开的）
    writeFileSync(join(home, 'disciplines', 'disciplines.json'), JSON.stringify({
      version: 1,
      modules: [
        { id: 'g0', title: '0. 旧标题', enabled: true, priority: 0, file: 'g0.md', description: '', mode: 'inline', trigger: '' },
        { id: 'g8', title: '8. 不得擅自扩权', enabled: true, priority: 80, file: 'g8.md', description: '', mode: 'inline', trigger: '' },
      ],
    }), 'utf8')
    writeFileSync(join(home, 'disciplines', 'g0.md'), '## 0. 先跑第 0 步\n\nrun ensure\n', 'utf8')
    writeFileSync(join(home, 'disciplines', 'g8.md'), '## 8. 不得擅自扩权\n\ndon\'t add\n', 'utf8')
    writeFileSync(join(home, 'AGENTS.md'), '# old\n', 'utf8')

    const r = syncGlobalBundled({ bundled: dir })
    assert.deepEqual(r.adopted.sort(), ['g0', 'g8'])
    const rows = JSON.parse(readFileSync(join(home, 'disciplines', 'disciplines.json'), 'utf8')).modules
    const g0 = rows.find((m) => m.id === 'g0')
    const g8 = rows.find((m) => m.id === 'g8')
    assert.equal(g0.origin, 'bundled')
    assert.equal(g0.enabled, true, '旧用户已启用的保持启用')
    assert.equal(g0.title, '0. 先跑第 0 步', 'title 随 manifest 刷新')
    assert.equal(g0.mode, 'inline')
    assert.ok(g0.installedHash, 'adoption 写入 installedHash')
    assert.equal(g8.enabled, true)
    assert.equal(g8.mode, 'inline', '旧用户的 mode 不被 manifest 的 indexed 覆盖')
    assert.equal(readBundledVersion(join(home, 'disciplines')), loadBundledManifest(dir).hash)

    const second = syncGlobalBundled({ bundled: dir })
    assert.equal(second.changed, false, '认领后再次 sync 幂等')
  })
  rmSync(bundleRoot, { recursive: true, force: true })
})

test('H4′：全局 AGENTS.md 被写坏或删除后 sync 重渲染修复，二次幂等（换行差异不算漂移）', () => {
  const bundleRoot = temp('bundle')
  const dir = makeBundle(bundleRoot)
  withHome((home) => {
    const first = syncGlobalBundled({ bundled: dir })
    assert.equal(first.changed, true)
    const agentsPath = join(home, 'AGENTS.md')
    const good = readFileSync(agentsPath, 'utf8')

    writeFileSync(agentsPath, '# 被改坏\n', 'utf8')
    const repaired = syncGlobalBundled({ bundled: dir })
    assert.equal(repaired.changed, true)
    assert.equal(repaired.agentsChanged, true)
    assert.equal(readFileSync(agentsPath, 'utf8'), good, '写坏后重渲染恢复')
    assert.ok(existsSync(join(repaired.backup, 'AGENTS.md')), '修复前已备份坏文件')
    assert.equal(readFileSync(join(repaired.backup, 'AGENTS.md'), 'utf8'), '# 被改坏\n')

    const again = syncGlobalBundled({ bundled: dir })
    assert.equal(again.changed, false, '修复后二次 sync 幂等')
    assert.equal(again.agentsChanged, false)

    rmSync(agentsPath)
    const recreated = syncGlobalBundled({ bundled: dir })
    assert.equal(recreated.changed, true)
    assert.equal(recreated.agentsChanged, true)
    assert.equal(readFileSync(agentsPath, 'utf8'), good, '删除后重渲染恢复')

    writeFileSync(agentsPath, good.replace(/\n/g, '\r\n'), 'utf8')
    const crlf = syncGlobalBundled({ bundled: dir })
    assert.equal(crlf.changed, false, '仅换行差异不触发重写')
  })
  rmSync(bundleRoot, { recursive: true, force: true })
})

test('H5′：restore 默认复用 _archive 正文并保留 forked；resetBody 才强制随包正文并清 forked', () => {
  const bundleRoot = temp('bundle')
  const dir = makeBundle(bundleRoot)
  const bundleG0 = '## 0. 先跑第 0 步\n\nrun ensure\n'
  withHome((home) => {
    syncGlobalBundled({ bundled: dir })
    const g0path = join(home, 'disciplines', 'g0.md')
    const custom = '## 0. 先跑第 0 步\n\n本地定制 fork\n'
    writeFileSync(g0path, custom, 'utf8')
    syncGlobalBundled({ bundled: dir }) // 标记 forked
    assert.equal(loadGlobal().registry.modules.find((m) => m.id === 'g0').forked, true)

    removeGlobalModule({ id: 'g0' })
    assert.equal(existsSync(g0path), false, 'remove 把正文移入 _archive')

    const restored = restoreGlobalModule('g0', { bundled: dir })
    assert.equal(restored.removed, false)
    assert.equal(restored.enabled, true)
    assert.equal(restored.bodySource, 'archive')
    assert.equal(readFileSync(g0path, 'utf8'), custom, '默认恢复归档正文，保留用户 fork')
    const row = loadGlobal().registry.modules.find((m) => m.id === 'g0')
    assert.equal(row.forked, true)
    assert.equal(row.removed, false)

    assert.throws(() => restoreGlobalModule('g0', { bundled: dir }), /未处于移除/, '非墓碑状态且不带 resetBody 时拒绝')

    const reset = restoreGlobalModule('g0', { bundled: dir, resetBody: true })
    assert.equal(reset.bodySource, 'bundle')
    assert.equal(readFileSync(g0path, 'utf8'), bundleG0, 'resetBody 用随包正文覆盖')
    assert.equal(loadGlobal().registry.modules.find((m) => m.id === 'g0').forked, false)

    // 没有归档文件时回退到随包正文。
    removeGlobalModule({ id: 'g0' })
    rmSync(join(home, 'disciplines', '_archive'), { recursive: true, force: true })
    const fallback = restoreGlobalModule('g0', { bundled: dir })
    assert.equal(fallback.bodySource, 'bundle')
    assert.equal(readFileSync(g0path, 'utf8'), bundleG0)
    assert.equal(loadGlobal().registry.modules.find((m) => m.id === 'g0').forked, false)
  })
  rmSync(bundleRoot, { recursive: true, force: true })
})
