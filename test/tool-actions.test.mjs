import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { __internals } from '../Runtime/index.js'

const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), `dsh-tools-${prefix}-`))
  mkdirSync(join(dir, '.ai'), { recursive: true })
  return dir
}

/** Build the registered tool objects with a fake ctx (same code path as apply()). */
function captureTools(dshHome) {
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  const tools = []
  try {
    const ctx = { tools: { register: (t) => { tools.push(t) } }, get: () => undefined, logger: { warn() {} } }
    __internals.registerTools(ctx, { maxTail: 5 }, (t) => t, 'test')
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
  return tools
}

test('every declared action of a dispatch-style tool appears in its execute source', () => {
  const home = temp('home')
  const tools = captureTools(home)
  assert.equal(tools.length, 8)
  const dispatch = tools.filter((t) => String(t.execute).includes('未知 action'))
  assert.ok(dispatch.length >= 2, 'expected action-dispatch tools (ai_todo, ai_discipline, ai_handoff)')
  for (const tool of dispatch) {
    const enumVals = tool.parameters?.action?.enum || []
    assert.ok(enumVals.length > 0, `${tool.name} has action enum`)
    const src = String(tool.execute)
    for (const a of enumVals) {
      // enum value must be produced by a dispatch branch (or handled before dispatch, like list/risk-list)
      const handled = src.includes(`'${a}'`)
      assert.ok(handled, `${tool.name}: declared action "${a}" has no handler in execute`)
    }
  }
  rmSync(home, { recursive: true, force: true })
})

test('ai_todo handles risk-list / risk-done / risk-remove and writes maintenance records', async () => {
  const home = temp('home')
  const dir = temp('todo')
  const tools = captureTools(home)
  const todo = tools.find((t) => t.name === 'ai_todo')
  assert.ok(todo)
  const discipline = tools.find((t) => t.name === 'ai_discipline')
  assert.ok(!(discipline.parameters.action.enum || []).some((a) => String(a).startsWith('risk-')), 'ai_discipline must not declare risk-* actions')
  const exec = { agent: null }
  const call = (args) => todo.execute({ root: dir, allowOutsideWorkspace: true, ...args }, exec)

  const added = await call({ action: 'risk-add', risk: '并发写丢数据', impact: '高', mitigation: '加锁' })
  assert.equal(added.ok, true)
  assert.equal(added.item.id, 'r1')
  assert.deepEqual(added.active, ['并发写丢数据'])

  const listed = await call({ action: 'risk-list' })
  assert.equal(listed.risks.length, 1)
  assert.equal(listed.risks[0].id, 'r1')
  assert.equal(listed.counts.total, 0)

  const done = await call({ action: 'risk-done', id: 'r1' })
  assert.equal(done.ok, true)
  assert.equal(done.item.status, 'resolved')
  assert.ok(done.record, 'risk-done returns the appended record id')
  assert.deepEqual(done.active, [])

  const again = await call({ action: 'risk-add', risk: '旧构建产物污染', impact: '中' })
  assert.equal(again.item.id, 'r2')
  const removed = await call({ action: 'risk-remove', id: 'r2' })
  assert.equal(removed.ok, true)
  assert.ok(removed.record, 'risk-remove returns the appended record id')
  assert.deepEqual(removed.active, [])

  const records = readFileSync(join(dir, '.ai', 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const texts = records.map((r) => r.summary)
  assert.ok(texts.some((t) => t.includes('新增风险: 并发写丢数据')))
  assert.ok(texts.some((t) => t.includes('风险已解决: 并发写丢数据')))
  assert.ok(texts.some((t) => t.includes('移除风险: 旧构建产物污染')))
  for (const r of records) assert.equal(r.action, 'maintenance')
  assert.ok(records.every((r) => (r.tags || []).includes('risk')))

  await assert.rejects(() => call({ action: 'risk-done', id: 'r9' }), /找不到风险/)
  await assert.rejects(() => call({ action: 'risk-remove' }), /需要 id/)
  rmSync(dir, { recursive: true, force: true })
  rmSync(home, { recursive: true, force: true })
})

test('ai_discipline rejects unknown actions instead of silently accepting', async () => {
  const home = temp('home')
  const tools = captureTools(home)
  const discipline = tools.find((t) => t.name === 'ai_discipline')
  const src = String(discipline.execute)
  assert.ok(src.includes("throw new Error(`未知 action: ${action}`)"))
  assert.ok(!src.includes("'risk-done'"))
  assert.ok(!src.includes("'risk-remove'"))
  rmSync(home, { recursive: true, force: true })
})

test('H3′：blockers 重算 = 人工条目 ∪ active 风险；resolved/移除 的风险标题被剔除', async () => {
  const home = temp('home')
  const dir = temp('blockers')
  const tools = captureTools(home)
  const todo = tools.find((t) => t.name === 'ai_todo')
  const exec = { agent: null }
  const call = (args) => todo.execute({ root: dir, allowOutsideWorkspace: true, ...args }, exec)
  const statusPath = join(dir, '.ai', 'status.json')
  writeFileSync(statusPath, JSON.stringify({
    version: 2, project: 'x', phase: 'review', focus: 't',
    blockers: ['人工阻塞 A'], next: [], rev: 1,
  }, null, 2) + '\n', 'utf8')
  const blockers = () => JSON.parse(readFileSync(statusPath, 'utf8')).blockers

  await call({ action: 'risk-add', risk: '并发写丢数据', impact: '高' })
  assert.deepEqual(blockers(), ['人工阻塞 A', '并发写丢数据'])
  await call({ action: 'risk-add', risk: '旧构建产物污染', impact: '中' })
  assert.deepEqual(blockers(), ['人工阻塞 A', '并发写丢数据', '旧构建产物污染'])

  await call({ action: 'risk-done', id: 'r1' })
  assert.deepEqual(blockers(), ['人工阻塞 A', '旧构建产物污染'], 'resolved 的风险标题不再阻塞')

  await call({ action: 'risk-remove', id: 'r2' })
  assert.deepEqual(blockers(), ['人工阻塞 A'], '已移除的风险标题不再阻塞（即便 todos 里已无该条）')

  __internals.appendRecord(dir, { tool: 'test', action: 'fix', status: 'blocked', issue: '外部阻塞 X', summary: '等待外部依赖' })
  assert.deepEqual(blockers().slice().sort(), ['人工阻塞 A', '外部阻塞 X'].sort(), 'blocked 的 issue 进入 blockers')
  await call({ action: 'risk-add', risk: '新风险 C', impact: '低' })
  assert.deepEqual(blockers().slice().sort(), ['人工阻塞 A', '外部阻塞 X', '新风险 C'].sort(), '人工条目与 blocked issue 保留')

  rmSync(dir, { recursive: true, force: true })
  rmSync(home, { recursive: true, force: true })
})
