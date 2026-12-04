import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  activeRiskTitles, addRisk, addTodo, readTodos, removeRisk, removeTodo, setRiskStatus, setTodoStatus,
  todoCounts, todosPath, updateTodo,
} from '../Runtime/lib/todos.js'
import { deriveTodos, renderTasksHtml, renderTasksMarkdown, visibleRecords } from '../Runtime/lib/render.js'

const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), `dsh-todo-${prefix}-`))
  mkdirSync(join(dir, '.ai'), { recursive: true })
  return dir
}

test('readTodos returns empty list when file missing', () => {
  const dir = temp('missing')
  const todos = readTodos(dir)
  assert.deepEqual(todos.items, [])
  rmSync(dir, { recursive: true, force: true })
})

test('addTodo assigns sequential ids and persists', () => {
  const dir = temp('add')
  const a = addTodo(dir, { title: '写单元测试', owner: 'ai', due: '2026-12-01' }, 'now')
  const b = addTodo(dir, { title: '更新 README' }, 'now')
  assert.equal(a.id, 't1')
  assert.equal(b.id, 't2')
  assert.equal(a.status, 'todo')
  const todos = readTodos(dir)
  assert.equal(todos.items.length, 2)
  assert.equal(todos.items[1].title, '更新 README')
  assert.ok(existsSync(todosPath(dir)))
  rmSync(dir, { recursive: true, force: true })
})

test('addTodo rejects empty title', () => {
  const dir = temp('empty')
  assert.throws(() => addTodo(dir, { title: '   ' }, 'now'), /title/)
  rmSync(dir, { recursive: true, force: true })
})

test('setTodoStatus / updateTodo / removeTodo work by id', () => {
  const dir = temp('mutate')
  const a = addTodo(dir, { title: 'A' }, 'now')
  setTodoStatus(dir, a.id, 'doing', 'now2')
  assert.equal(readTodos(dir).items[0].status, 'doing')
  updateTodo(dir, a.id, { title: 'A2', note: '细节写日志' }, 'now3')
  const item = readTodos(dir).items[0]
  assert.equal(item.title, 'A2')
  assert.equal(item.note, '细节写日志')
  assert.equal(item.status, 'doing')
  removeTodo(dir, a.id, 'now4')
  assert.deepEqual(readTodos(dir).items, [])
  assert.throws(() => setTodoStatus(dir, 't9', 'done', 'now'), /找不到/)
  rmSync(dir, { recursive: true, force: true })
})

test('todoCounts counts by status', () => {
  const dir = temp('counts')
  const a = addTodo(dir, { title: 'A' }, 'now')
  addTodo(dir, { title: 'B' }, 'now')
  setTodoStatus(dir, a.id, 'done', 'now2')
  const counts = todoCounts(readTodos(dir))
  assert.deepEqual(counts, { total: 2, todo: 1, doing: 0, done: 1 })
  rmSync(dir, { recursive: true, force: true })
})

test('readTodos tolerates corrupt json', () => {
  const dir = temp('corrupt')
  writeFileSync(todosPath(dir), '{ not json', 'utf8')
  assert.deepEqual(readTodos(dir).items, [])
  rmSync(dir, { recursive: true, force: true })
})

test('visibleRecords keeps only the head of an updates chain', () => {
  const records = [
    { id: 'id-old-1', summary: 'first' },
    { id: 'id-mid-2', summary: 'second', updates: 'id-old-1' },
    { id: 'id-new-3', summary: 'third', updates: 'id-mid-2' },
    { id: 'id-keep-4', summary: 'unrelated' },
  ]
  const { rows, hidden } = visibleRecords(records)
  assert.deepEqual(rows.map((r) => r.id), ['id-new-3', 'id-keep-4'])
  assert.equal(hidden, 2)
})

test('renderTasksHtml renders todo section and hides superseded rows', () => {
  const records = [
    { ts: '2026-11-30T10:00:00+08:00', action: 'task_start', status: 'todo', summary: 'OLD-STATE', id: 'id-old-1' },
    { ts: '2026-11-30T11:00:00+08:00', action: 'task_done', status: 'ok', summary: 'NEW-STATE', id: 'id-new-2', updates: 'id-old-1' },
  ]
  const todos = { version: 2, items: [{ id: 't1', title: '写文档', status: 'todo', owner: 'ai', due: '', note: '' }], risks: [] }
  const html = renderTasksHtml('/root', records, 'now', 'P', todos)
  assert.ok(html.includes('📌 待办事项'))
  assert.ok(html.includes('写文档'))
  assert.ok(html.includes('NEW-STATE'))
  assert.ok(!html.includes('OLD-STATE'))
  assert.ok(html.includes('1 条旧状态已折叠'))
})

test('renderTasksHtml shows todo hint when list empty', () => {
  const html = renderTasksHtml('/root', [], 'now', 'P', undefined)
  assert.ok(html.includes('📌 待办事项'))
  assert.ok(html.includes('暂无待办'))
})

test('renderTasksMarkdown hides superseded and renders todos', () => {
  const records = [
    { ts: '2026-11-30T10:00:00+08:00', action: 'task_start', status: 'todo', summary: 'OLD-STATE', id: 'id-old-1' },
    { ts: '2026-11-30T11:00:00+08:00', action: 'task_done', status: 'ok', summary: 'NEW-STATE', id: 'id-new-2', updates: 'id-old-1' },
  ]
  const todos = { version: 2, items: [{ id: 't1', title: '写文档', status: 'doing', owner: 'ai', due: '2026-12-02', note: '' }], risks: [] }
  const md = renderTasksMarkdown('/root', records, 'now', todos)
  assert.ok(md.includes('## 待办事项'))
  assert.ok(md.includes('写文档'))
  assert.ok(md.includes('进行中'))
  assert.ok(md.includes('NEW-STATE'))
  assert.ok(!md.includes('OLD-STATE'))
  assert.ok(md.includes('1 条旧状态已折叠'))
})

test('writeAllRenders picks up .ai/todos.json', async () => {
  const { writeAllRenders } = await import('../Runtime/lib/render.js')
  const dir = temp('render-todos')
  writeFileSync(join(dir, '.ai', 'log.jsonl'), '', 'utf8')
  addTodo(dir, { title: '来自 todos.json 的待办' }, 'now')
  writeAllRenders(dir, [], 'now', 'Proj')
  const html = readFileSync(join(dir, 'TASKS.html'), 'utf8')
  const md = readFileSync(join(dir, '.ai', 'TASKS.md'), 'utf8')
  assert.ok(html.includes('来自 todos.json 的待办'))
  assert.ok(md.includes('来自 todos.json 的待办'))
  rmSync(dir, { recursive: true, force: true })
})

test('deriveTodos merges log, status and manual sources', () => {
  const manual = { items: [{ id: 't1', title: '手工项', status: 'todo', owner: '', due: '', note: '' }], risks: [] }
  const records = [{ id: 'r1', status: 'todo', summary: '日志待办' }, { id: 'r2', status: 'ok', summary: '普通记录' }]
  const items = deriveTodos(manual, records, { next: ['状态下一步'] })
  const titles = items.map((it) => it.title)
  assert.ok(titles.includes('手工项'))
  assert.ok(titles.includes('日志待办'))
  assert.ok(titles.includes('状态下一步'))
  assert.ok(!titles.includes('普通记录'))
  assert.equal(items[0].source, 'log')
  assert.equal(new Set(items.map((it) => it.title)).size, items.length)
})

test('risks round-trip and render in TASKS.md / TASKS.html', () => {
  const dir = temp('risks')
  const a = addRisk(dir, { risk: '锁文件残留', impact: '中', mitigation: 'stale 抢占' }, 'now')
  assert.equal(a.id, 'r1')
  assert.equal(a.status, 'active')
  assert.deepEqual(activeRiskTitles(readTodos(dir)), ['锁文件残留'])
  assert.deepEqual(readTodos(dir).risks.map((r) => r.id), ['r1'])
  const md = renderTasksMarkdown(dir, [], 'now', readTodos(dir))
  const html = renderTasksHtml(dir, [], 'now', 'P', readTodos(dir))
  assert.ok(md.includes('风险与应对'))
  assert.ok(md.includes('锁文件残留'))
  assert.ok(html.includes('⚠️ 风险与应对'))
  assert.ok(html.includes('锁文件残留'))
  setRiskStatus(dir, a.id, 'resolved', 'now2')
  assert.deepEqual(activeRiskTitles(readTodos(dir)), [])
  removeRisk(dir, a.id, 'now3')
  assert.deepEqual(readTodos(dir).risks, [])
  rmSync(dir, { recursive: true, force: true })
})

test('derived todos drop a log todo once a later record updates it', () => {
  const records = [
    { id: 'old-1', status: 'todo', summary: '待办记录' },
    { id: 'new-1', status: 'ok', summary: '做完了', updates: 'old-1' },
  ]
  const { rows } = visibleRecords(records)
  const items = deriveTodos({ items: [] }, rows, null)
  assert.equal(items.length, 0)
})
