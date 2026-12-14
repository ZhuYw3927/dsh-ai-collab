import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomic } from '../Runtime/lib/atomic.js'
import { withLock } from '../Runtime/lib/lock.js'
import {
  normaliseRegistry, migrateGlobal, loadGlobal, renderGlobalFile, setGlobalEnabled,
  renderProjectSection, auditProject, loadProject,
} from '../Runtime/lib/disciplines.js'
import { writeSessionBoot, buildHandoff } from '../Runtime/lib/handoff.js'

const temp = (prefix) => mkdtempSync(join(tmpdir(), `dsh-ai-${prefix}-`))

test('writeFileAtomic 写入完整内容且不残留临时文件', () => {
  const dir = temp('atomic')
  const file = join(dir, 'a.json')
  writeFileAtomic(file, '{"x":1}\n')
  assert.equal(readFileSync(file, 'utf8'), '{"x":1}\n')
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.tmp')), [])
})

test('withLock 在成功与抛错后都释放锁', () => {
  const dir = temp('lock')
  const lock = join(dir, '.lock')
  assert.equal(withLock(lock, () => 42), 42)
  assert.equal(existsSync(lock), false)
  assert.throws(() => withLock(lock, () => { throw new Error('boom') }), /boom/)
  assert.equal(existsSync(lock), false)
})

test('normaliseRegistry 过滤非法 id 并按 priority 排序', () => {
  const out = normaliseRegistry({
    rules: [
      { id: 'b-rule', title: 'B', priority: 20 },
      { id: 'a-rule', title: 'A', priority: 10 },
      { id: 'Bad Id', title: 'bad' },
      { id: 'a-rule', title: 'dup' },
    ],
  }, 'project')
  assert.deepEqual(out.rules.map((r) => r.id), ['a-rule', 'b-rule'])
})

test('migrateGlobal 备份并保留原文字节，可停用再启用模块', () => {
  const home = temp('dsh')
  const original = '# 纪律\n\n## 0. 第 0 步\n\nrun ensure\n\n## 1. 对齐\n\nask first\n'
  writeFileSync(join(home, 'AGENTS.md'), original, 'utf8')
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const r = migrateGlobal()
    assert.equal(r.modules.length, 2)
    const after = readFileSync(join(home, 'AGENTS.md'), 'utf8')
    assert.ok(after.startsWith('<!-- dsh-ai-collab:global:generated'))
    assert.ok(after.endsWith(original))
    assert.equal(loadGlobal().modules.length, 2)

    setGlobalEnabled('g1', false)
    const rendered = renderGlobalFile()
    assert.equal(rendered.disabled, 1)
    assert.ok(!readFileSync(join(home, 'AGENTS.md'), 'utf8').includes('ask first'))

    setGlobalEnabled('g1', true)
    renderGlobalFile()
    assert.ok(readFileSync(join(home, 'AGENTS.md'), 'utf8').includes('ask first'))

    // force 重跑不得叠加 marker
    migrateGlobal({ force: true })
    const forced = readFileSync(join(home, 'AGENTS.md'), 'utf8')
    assert.equal((forced.match(/dsh-ai-collab:global:generated/g) || []).length, 1)
    assert.equal(loadGlobal().modules.length, 2)
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
  }
})

test('项目纪律启用才内联，停用只列表；audit 能发现漂移', () => {
  const root = temp('proj')
  mkdirSync(join(root, '.ai', 'disciplines', 'rules'), { recursive: true })
  writeFileSync(join(root, '.ai', 'disciplines', 'disciplines.json'), JSON.stringify({
    version: 1,
    rules: [
      { id: 'on-rule', title: '启用规则', file: 'on-rule.md', enabled: true },
      { id: 'off-rule', title: '停用规则', file: 'off-rule.md', enabled: false },
    ],
  }), 'utf8')
  writeFileSync(join(root, '.ai', 'disciplines', 'rules', 'on-rule.md'), '## 启用规则\n\n必须这样做。\n', 'utf8')
  writeFileSync(join(root, '.ai', 'disciplines', 'rules', 'off-rule.md'), '## 停用规则\n\n不要执行。\n', 'utf8')

  const section = renderProjectSection(root)
  assert.ok(section.table.includes('P-on-rule'))
  assert.ok(section.table.includes('P-off-rule'))
  assert.ok(section.rules.includes('必须这样做'))
  assert.ok(!section.rules.includes('不要执行'))
  assert.ok(!section.rules.includes('## 启用规则'))

  const clean = `${section.table}\n${section.rules}`
  assert.deepEqual(auditProject(root, clean), [])

  const missingEnabled = `${section.table}\n`
  const drift1 = auditProject(root, missingEnabled)
  assert.ok(drift1.some((e) => e.includes('on-rule')), drift1.join('; '))

  const disabledInline = `${clean}\n<!-- dsh-ai-collab:discipline:off-rule:start -->\n不要执行。\n<!-- dsh-ai-collab:discipline:off-rule:end -->\n`
  const drift2 = auditProject(root, disabledInline)
  assert.ok(drift2.some((e) => e.includes('off-rule')), drift2.join('; '))
})

test('writeSessionBoot 生成接棒提示词并带最近记录', () => {
  const root = temp('boot')
  mkdirSync(join(root, '.ai'), { recursive: true })
  writeFileSync(join(root, '.ai', 'status.json'), JSON.stringify({ project: 'demo', phase: 'dev' }), 'utf8')
  const rec = { id: '20260101T000000000-abcdef', ts: '2026-01-01T00:00:00+08:00', tool: 'test', status: 'ok', action: 'fix', summary: '修好了' }
  writeFileSync(join(root, '.ai', 'log.jsonl'), JSON.stringify(rec) + '\n', 'utf8')

  writeSessionBoot(root, { maxTail: 5 })
  const text = readFileSync(join(root, '.ai', 'SESSION_BOOT.md'), 'utf8')
  assert.match(text, /接棒提示词/)
  assert.match(text, /修好了/)
  assert.match(text, /继承摘要/)
  assert.equal(buildHandoff(root, { maxTail: 5 }).recent.length, 1)
})

test('indexed 纪律只进索引、不内联正文；audit 能发现内联与缺触发句', () => {
  const root = temp('indexed')
  mkdirSync(join(root, '.ai', 'disciplines', 'rules'), { recursive: true })
  writeFileSync(join(root, '.ai', 'disciplines', 'rules', 'indexed-rule.md'), '# 按需规则\n\n发布前脱敏。\n', 'utf8')
  const registry = {
    rules: [
      { id: 'inline-rule', title: '常驻规则', enabled: true, mode: 'inline', priority: 1, body: '# 常驻规则\n\n始终生效。\n' },
      { id: 'indexed-rule', title: '按需规则', enabled: true, mode: 'indexed', trigger: '发布 / 打包 / 写 README', priority: 2, body: '# 按需规则\n\n发布前脱敏。\n' }
    ]
  }
  writeFileSync(join(root, '.ai', 'disciplines', 'disciplines.json'), JSON.stringify(registry), 'utf8')
  const sec = renderProjectSection(root)
  assert.match(sec.table, /\| P-indexed-rule \| 项目 \| 按需规则 \| 启用·按需 \|/)
  assert.match(sec.table, /\| P-inline-rule \| 项目 \| 常驻规则 \| 启用 \|/)
  assert.ok(sec.rules.includes('discipline:inline-rule:start'), '常驻规则应内联')
  assert.ok(!sec.rules.includes('discipline:indexed-rule:start'), '按需规则不应内联')
  const TITLE = '### 按需纪律（触发前必读，正文不常驻）'
  assert.ok(sec.rules.includes(TITLE), '按需纪律标题')
  assert.match(sec.table, /\| 编号 \| 范围 \| 纪律 \| 状态 \| 来源 \|/)
  assert.match(sec.table, /\| P-indexed-rule \| 项目 \| 按需规则 \| 启用·按需 \| indexed-rule\.md \|/)
  const installPs = readFileSync(new URL('../Project/install.ps1', import.meta.url), 'utf8')
  assert.ok(installPs.includes(TITLE), 'install.ps1 的按需标题必须与 JS 渲染逐字一致')
  assert.ok(installPs.includes("'| 编号 | 范围 | 纪律 | 状态 | 来源 |'"), 'install.ps1 表头必须与 JS 渲染一致')
  assert.match(sec.rules, /发布 \/ 打包 \/ 写 README前必读/)
  assert.deepEqual(auditProject(root, sec.table + '\n' + sec.rules), [])

  const inlined = sec.table + '\n' + sec.rules + '\n<!-- dsh-ai-collab:discipline:indexed-rule:start -->\nX\n<!-- dsh-ai-collab:discipline:indexed-rule:end -->\n'
  assert.ok(auditProject(root, inlined).some((e) => e.includes('indexed-rule')), 'indexed 规则被内联应报错')

  const noTrigger = JSON.parse(JSON.stringify(registry))
  delete noTrigger.rules[1].trigger
  writeFileSync(join(root, '.ai', 'disciplines', 'disciplines.json'), JSON.stringify(noTrigger), 'utf8')
  const sec2 = renderProjectSection(root)
  assert.ok(auditProject(root, sec2.table + '\n' + sec2.rules).some((e) => e.includes('indexed-rule')), '按需规则缺 trigger 应报错')
})
