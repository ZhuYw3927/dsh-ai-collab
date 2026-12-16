// W1: slim-agents-user.mjs 的行为测试（纯 Node，不依赖 PowerShell）。
// 覆盖：无需瘦身跳转、保护段逐字节保留、overview 已存在时拒绝覆盖、
// --append-overview / --replace-overview、标记错误退出码、规则句告警、dry-run 不写盘。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { __internals } from '../Runtime/index.js'

const SCRIPT = fileURLToPath(new URL('../Project/template/.ai/scripts/slim-agents-user.mjs', import.meta.url))
const USER_START = '<!-- dsh-ai-collab:user:start -->'
const USER_END = '<!-- dsh-ai-collab:user:end -->'
const C_START = '<!-- dsh-ai-collab:user-contract:start -->'
const C_END = '<!-- dsh-ai-collab:user-contract:end -->'

const GEN = [
  '<!-- dsh-ai-collab:generated:start -->',
  '# AGENTS.md — demo',
  '',
  '## 2. 开工 / 收工（强制）',
  '## 3. 目录与权限',
  '## 4. 构建与验证',
  '- 改完执行：npm test',
  '<!-- dsh-ai-collab:generated:end -->'
].join('\n')

function makeProject(userInner, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-slim-'))
  const src = `${GEN}\n\n${USER_START}\n${userInner}\n${USER_END}\n`
  writeFileSync(join(dir, 'AGENTS.md'), src, 'utf8')
  mkdirSync(join(dir, '.ai'), { recursive: true })
  writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify({
    PROJECT_NAME: 'demo', PROJECT_CODE: 'DEMO', PROJECT_SUMMARY: '测试项目', MCU: 'N/A', TOOLCHAIN: 'node 20', VCS: 'git', ...extra
  }), 'utf8')
  return dir
}

function run(dir, ...args) {
  return spawnSync(process.execPath, [SCRIPT, '--root', dir, ...args], { encoding: 'utf8' })
}

const read = (dir, ...parts) => readFileSync(join(dir, ...parts), 'utf8')
const backups = (dir) => (existsSync(join(dir, '.ai', 'backups')) ? readdirSync(join(dir, '.ai', 'backups')) : [])

const BIG = ['## 采样数据', ...Array.from({ length: 40 }, (_, i) => `- 采样点 ${i}：mcu 电压与电流读数的一段长文本`), ''].join('\n')

test('slim: user 区 ≤1000 B 时直接跳过、不改文件', () => {
  const dir = makeProject('## 1. 项目事实\n\n- 小卡')
  try {
    const before = read(dir, 'AGENTS.md')
    const r = run(dir)
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /无需瘦身/)
    assert.equal(read(dir, 'AGENTS.md'), before)
    assert.equal(existsSync(join(dir, '.ai', 'docs', 'project-overview.md')), false)
    assert.deepEqual(backups(dir), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: 保护段逐字节保留，保护段以外的长文迁入 overview，generated 区不变', () => {
  const contract = `${C_START}\n- 禁止在中断上下文调用阻塞接口\n- 禁止修改链接脚本\n${C_END}`
  const user = `## 采样数据\n${BIG}${contract}\n`
  const dir = makeProject(user)
  try {
    const src = read(dir, 'AGENTS.md')
    const prefix = src.slice(0, src.indexOf(USER_START) + USER_START.length)
    const r = run(dir, '--apply')
    assert.equal(r.status, 0, r.stderr + r.stdout)
    assert.match(r.stdout, /将保留（保护段）：/)
    assert.match(r.stdout, /将迁走（保护段以外）：采样数据/)
    const after = read(dir, 'AGENTS.md')
    assert.ok(after.startsWith(prefix), 'generated 区与 user:start 标记前缀应逐字节不变')
    assert.ok(after.includes(contract), '保护段应逐字节保留在 AGENTS.md')
    assert.ok(after.includes('## 1. 项目事实'))
    assert.ok(!after.includes('采样点 39'), '保护段以外的长文应已迁走')
    assert.ok(after.includes(USER_END))
    const ov = read(dir, '.ai', 'docs', 'project-overview.md')
    assert.ok(ov.includes('采样点 39') && ov.includes('采样数据'), '长文应进入 overview')
    assert.ok(!ov.includes('禁止在中断上下文调用阻塞接口'), '保护段不应进入 overview')
    // 备份：内容为迁移前的 AGENTS.md；overview 原本不存在，不应产生 overview 备份
    const b = backups(dir).filter((n) => n.startsWith('AGENTS.'))
    assert.equal(b.length, 1)
    assert.equal(read(dir, join('.ai', 'backups', b[0])), src)
    assert.equal(backups(dir).filter((n) => n.startsWith('project-overview.')).length, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: overview 已存在且非空时默认拒绝（exit 5），不加 flag 不覆盖任何文件', () => {
  const dir = makeProject(`## 采样数据\n${BIG}`)
  try {
    mkdirSync(join(dir, '.ai', 'docs'), { recursive: true })
    writeFileSync(join(dir, '.ai', 'docs', 'project-overview.md'), 'OLD OVERVIEW\n', 'utf8')
    const before = read(dir, 'AGENTS.md')
    const r = run(dir)
    assert.equal(r.status, 5)
    assert.match(r.stderr, /overview 已存在且非空/)
    assert.equal(read(dir, 'AGENTS.md'), before)
    assert.equal(read(dir, '.ai', 'docs', 'project-overview.md'), 'OLD OVERVIEW\n')
    assert.deepEqual(backups(dir), [])
    const r2 = run(dir, '--apply')
    assert.equal(r2.status, 5)
    assert.equal(read(dir, 'AGENTS.md'), before)
    assert.equal(read(dir, '.ai', 'docs', 'project-overview.md'), 'OLD OVERVIEW\n')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: --append-overview 在末尾追加带时间戳的新段，旧内容不动', () => {
  const dir = makeProject(`## 采样数据\n${BIG}`)
  try {
    mkdirSync(join(dir, '.ai', 'docs'), { recursive: true })
    writeFileSync(join(dir, '.ai', 'docs', 'project-overview.md'), 'OLD OVERVIEW\n结论 A\n', 'utf8')
    const r = run(dir, '--apply', '--append-overview')
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const ov = read(dir, '.ai', 'docs', 'project-overview.md')
    assert.ok(ov.startsWith('OLD OVERVIEW\n结论 A'), '旧内容应保持不动')
    assert.match(ov, /\n## 追加（\d{4}-\d{2}-\d{2}T/)
    assert.ok(ov.includes('采样点 39'))
    assert.equal(backups(dir).filter((n) => n.startsWith('project-overview.')).length, 1)
    assert.equal(read(dir, '.ai', 'backups', backups(dir).find((n) => n.startsWith('project-overview.'))), 'OLD OVERVIEW\n结论 A\n')
    assert.ok(!read(dir, 'AGENTS.md').includes('采样点 39'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: --replace-overview 先备份旧 overview 再整写', () => {
  const dir = makeProject(`## 采样数据\n${BIG}`)
  try {
    mkdirSync(join(dir, '.ai', 'docs'), { recursive: true })
    writeFileSync(join(dir, '.ai', 'docs', 'project-overview.md'), 'OLD OVERVIEW\n', 'utf8')
    const r = run(dir, '--apply', '--replace-overview')
    assert.equal(r.status, 0, r.stderr + r.stdout)
    const ov = read(dir, '.ai', 'docs', 'project-overview.md')
    assert.ok(ov.startsWith('# 项目事实与决策'))
    assert.ok(ov.includes('采样点 39'))
    assert.ok(!ov.includes('OLD OVERVIEW'))
    const ob = backups(dir).filter((n) => n.startsWith('project-overview.'))
    assert.equal(ob.length, 1)
    assert.equal(read(dir, '.ai', 'backups', ob[0]), 'OLD OVERVIEW\n')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: 保护段标记不成对 → exit 4，不改文件', () => {
  const dir = makeProject(`## 采样数据\n${BIG}\n${C_START}\n- 禁止 xx\n`)
  try {
    const before = read(dir, 'AGENTS.md')
    const r = run(dir, '--apply')
    assert.equal(r.status, 4)
    assert.equal(read(dir, 'AGENTS.md'), before)
    assert.deepEqual(backups(dir), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: --append-overview 与 --replace-overview 互斥 → exit 4', () => {
  const dir = makeProject(`## 采样数据\n${BIG}`)
  try {
    const r = run(dir, '--append-overview', '--replace-overview')
    assert.equal(r.status, 4)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: 待迁移正文含规则句时只告警不阻塞（dry-run 不写盘）', () => {
  const dir = makeProject(`## 约束\n- 禁止未授权修改只读文件\n- 更多说明……\n${BIG}`)
  try {
    const before = read(dir, 'AGENTS.md')
    const r = run(dir)
    assert.equal(r.status, 0, r.stderr)
    assert.ok(r.stdout.includes('⚠'), '应打印 ⚠ 告警')
    assert.match(r.stdout, /dry-run：未写任何文件/)
    assert.equal(read(dir, 'AGENTS.md'), before)
    assert.equal(existsSync(join(dir, '.ai', 'docs', 'project-overview.md')), false)
    assert.deepEqual(backups(dir), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('slim: 缺少 user 标记 / AGENTS.md → exit 3 / exit 2', () => {
  const d1 = mkdtempSync(join(tmpdir(), 'ai-collab-slim-'))
  const d2 = mkdtempSync(join(tmpdir(), 'ai-collab-slim-'))
  try {
    writeFileSync(join(d1, 'AGENTS.md'), '# no markers\n', 'utf8')
    assert.equal(run(d1).status, 3)
    assert.equal(run(d2).status, 2)
  } finally {
    rmSync(d1, { recursive: true, force: true })
    rmSync(d2, { recursive: true, force: true })
  }
})

test('slim: 写后自检失败会回滚 AGENTS.md 与新建的 overview（模拟：generated 区缺 §4 标题）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-slim-'))
  try {
    const genNoH4 = GEN.replace('## 4. 构建与验证\n', '')
    const src = `${genNoH4}\n\n${USER_START}\n## 采样数据\n${BIG}\n${USER_END}\n`
    writeFileSync(join(dir, 'AGENTS.md'), src, 'utf8')
    mkdirSync(join(dir, '.ai'), { recursive: true })
    writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify({ PROJECT_NAME: 'demo' }), 'utf8')
    const r = run(dir, '--apply')
    assert.equal(r.status, 6, r.stdout + r.stderr)
    assert.match(r.stderr, /已回滚/)
    assert.equal(read(dir, 'AGENTS.md'), src, '失败后 AGENTS.md 应被恢复')
    assert.equal(existsSync(join(dir, '.ai', 'docs', 'project-overview.md')), false, '失败后新建的 overview 应被删除')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// ---- W2: 占位符台账（ai_check 调用的 auditPlaceholders）----

function phProject(ph) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-ph-'))
  writeFileSync(join(dir, 'AGENTS.md'), '# demo\n\n## 1. 项目事实\n', 'utf8')
  mkdirSync(join(dir, '.ai'), { recursive: true })
  if (ph !== undefined) {
    writeFileSync(join(dir, '.ai', 'placeholders.json'), typeof ph === 'string' ? ph : JSON.stringify(ph), 'utf8')
  }
  return dir
}

test('占位符台账: 模板与 placeholders 对齐时无 errors/warnings，并列出 used', () => {
  const dir = phProject()
  try {
    const a = __internals.auditPlaceholders(dir)
    assert.equal(a.report.template, 'ok')
    assert.equal(a.report.placeholders, 'missing')
    assert.deepEqual(a.errors, [])
    assert.ok(a.report.used.length >= 8)
    const ph = Object.fromEntries(a.report.used.map((k) => [k, 'v']))
    ph.BUILD_VERIFY = 'npm test'
    writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify(ph), 'utf8')
    const b = __internals.auditPlaceholders(dir)
    assert.deepEqual(b.errors, [])
    assert.deepEqual(b.warnings, [])
    assert.deepEqual(b.report.missing, [])
    assert.deepEqual(b.report.unused, [])
    assert.deepEqual(b.report.unresolved, [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('占位符台账: AGENTS.md 残留 {{X}} → errors', () => {
  const dir = phProject()
  try {
    const used = __internals.auditPlaceholders(dir).report.used
    const ph = Object.fromEntries(used.map((k) => [k, 'v']))
    ph.BUILD_VERIFY = 'npm test'
    writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify(ph), 'utf8')
    writeFileSync(join(dir, 'AGENTS.md'), '# demo\n\n- 版本文件：{{VERSION_FILE}}\n', 'utf8')
    const a = __internals.auditPlaceholders(dir)
    assert.ok(a.errors.includes('AGENTS.md 仍有未替换占位符: {{VERSION_FILE}}'))
    assert.deepEqual(a.report.unresolved, ['VERSION_FILE'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('占位符台账: BUILD_VERIFY 缺失/为空 → errors；仍是默认句 → warnings', () => {
  const dir = phProject()
  try {
    const used = __internals.auditPlaceholders(dir).report.used
    const ph = Object.fromEntries(used.map((k) => [k, 'v']))
    delete ph.BUILD_VERIFY
    writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify(ph), 'utf8')
    let a = __internals.auditPlaceholders(dir)
    assert.ok(a.errors.includes('BUILD_VERIFY 缺失或为空（§4 构建验证命令未配置）'))
    ph.BUILD_VERIFY = '   '
    writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify(ph), 'utf8')
    a = __internals.auditPlaceholders(dir)
    assert.ok(a.errors.some((e) => e.includes('BUILD_VERIFY 缺失或为空')))
    ph.BUILD_VERIFY = __internals.BUILD_VERIFY_DEFAULT
    writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify(ph), 'utf8')
    a = __internals.auditPlaceholders(dir)
    assert.deepEqual(a.errors, [])
    assert.ok(a.warnings.some((w) => w.includes('BUILD_VERIFY 仍是安装器默认句')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('占位符台账: 缺键 → warnings(missing)；多余键 → report.unused；非法 JSON → errors', () => {
  const dir = phProject()
  try {
    const used = __internals.auditPlaceholders(dir).report.used
    const ph = Object.fromEntries(used.map((k) => [k, 'v']))
    ph.BUILD_VERIFY = 'npm test'
    delete ph.MCU
    ph.EXTRA_KEY = 'x'
    writeFileSync(join(dir, '.ai', 'placeholders.json'), JSON.stringify(ph), 'utf8')
    const a = __internals.auditPlaceholders(dir)
    assert.ok(a.warnings.some((w) => w.includes('placeholders.json 缺少模板引用的键: MCU')))
    assert.ok(a.report.unused.includes('EXTRA_KEY'))
    assert.ok(a.report.unused.includes('MCU') === false)
    writeFileSync(join(dir, '.ai', 'placeholders.json'), '{ not json', 'utf8')
    const b = __internals.auditPlaceholders(dir)
    assert.ok(b.errors.includes('placeholders.json 不可解析或不是 JSON 对象'))
    assert.equal(b.report.placeholders, 'invalid')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
