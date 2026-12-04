/**
 * 待办与风险：`.ai/todos.json`（version 2，`items[]` + `risks[]`）。
 *
 * 日志是“发生过什么”的历史，待办是“还没做完什么”。两者分开存：
 * 待办可改状态、可删除，日志永远只追加。
 *
 * 0.9.0 起原 `ai_plan` 的 plan/checklist 由 `items` 承担，`risks` 吸收进来：
 * 风险不再单独维护一份 `.ai/plan.json`，active 风险会并入 status.blockers。
 *
 * 结构：
 *   { "version": 2, "updated_at": "2026-11-30T...+08:00",
 *     "items": [{ "id": "t1", "title": "...", "status": "todo|doing|done",
 *                 "owner": "", "due": "", "note": "", "updated_at": "..." }],
 *     "risks": [{ "id": "r1", "risk": "...", "impact": "高|中|低",
 *                 "mitigation": "...", "status": "active|resolved", "updated_at": "..." }] }
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic.js'
import { withLock } from './lock.js'

export const TODO_STATUSES = ['todo', 'doing', 'done']
export const RISK_STATUSES = ['active', 'resolved']
export const RISK_IMPACTS = ['高', '中', '低']
const MAX_ITEMS = 200
const MAX_RISKS = 100
const MAX_TITLE = 200

export function todosPath(root) {
  return join(root, '.ai', 'todos.json')
}

function todosLockPath(root) {
  return join(root, '.ai', '.todos.lock')
}

export function emptyTodos(now = '') {
  return { version: 2, updated_at: now, items: [], risks: [] }
}

function normalizeRisk(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id ?? '').trim()
  const risk = String(raw.risk ?? '').trim().slice(0, MAX_TITLE)
  if (!id || !risk) return null
  const status = RISK_STATUSES.includes(String(raw.status ?? '')) ? String(raw.status) : 'active'
  const impact = RISK_IMPACTS.includes(String(raw.impact ?? '')) ? String(raw.impact) : ''
  return {
    id,
    risk,
    impact,
    mitigation: String(raw.mitigation ?? '').trim(),
    status,
    updated_at: String(raw.updated_at ?? ''),
  }
}

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id ?? '').trim()
  const title = String(raw.title ?? '').trim().slice(0, MAX_TITLE)
  if (!id || !title) return null
  const status = TODO_STATUSES.includes(String(raw.status ?? '')) ? String(raw.status) : 'todo'
  return {
    id,
    title,
    status,
    owner: String(raw.owner ?? '').trim(),
    due: String(raw.due ?? '').trim(),
    note: String(raw.note ?? '').trim(),
    updated_at: String(raw.updated_at ?? ''),
  }
}

/** 读取待办；文件缺失或损坏时返回空清单（不抛错，渲染不能因此挂掉）。 */
export function readTodos(root) {
  const path = todosPath(root)
  if (!existsSync(path)) return emptyTodos()
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    const items = Array.isArray(raw?.items) ? raw.items : []
    const risks = Array.isArray(raw?.risks) ? raw.risks : []
    return {
      version: 2,
      updated_at: String(raw?.updated_at ?? ''),
      items: items.map(normalizeItem).filter(Boolean).slice(0, MAX_ITEMS),
      risks: risks.map(normalizeRisk).filter(Boolean).slice(0, MAX_RISKS),
    }
  } catch {
    return emptyTodos()
  }
}

/** 写待办（原子写 + 跨进程锁）。 */
export function writeTodos(root, todos, now) {
  const next = {
    version: 2,
    updated_at: now || String(todos.updated_at ?? ''),
    items: (todos.items || []).map(normalizeItem).filter(Boolean).slice(0, MAX_ITEMS),
    risks: (todos.risks || []).map(normalizeRisk).filter(Boolean).slice(0, MAX_RISKS),
  }
  mkdirSync(join(root, '.ai'), { recursive: true })
  return withLock(todosLockPath(root), () => {
    writeFileAtomic(todosPath(root), JSON.stringify(next, null, 2) + '\n')
    return next
  })
}

function nextId(items) {
  let n = 0
  for (const it of items) {
    const m = /^t(\d+)$/.exec(it.id)
    if (m) n = Math.max(n, Number(m[1]))
  }
  return `t${n + 1}`
}

/** 新增一条待办，返回新条目。 */
export function addTodo(root, input, now) {
  const title = String(input.title ?? '').trim()
  if (!title) throw new Error('title 不能为空')
  const todos = readTodos(root)
  const item = normalizeItem({
    id: nextId(todos.items),
    title: title.slice(0, MAX_TITLE),
    status: TODO_STATUSES.includes(input.status) ? input.status : 'todo',
    owner: input.owner,
    due: input.due,
    note: input.note,
    updated_at: now,
  })
  const next = writeTodos(root, { ...todos, items: [...todos.items, item] }, now)
  return findItem(next, item.id)
}

function findItem(todos, id) {
  const item = todos.items.find((it) => it.id === id)
  if (!item) throw new Error(`找不到待办 id: ${id}`)
  return item
}

/** 改状态（todo / doing / done）。 */
export function setTodoStatus(root, id, status, now) {
  if (!TODO_STATUSES.includes(status)) throw new Error(`status 非法: ${status}`)
  const todos = readTodos(root)
  findItem(todos, id)
  const items = todos.items.map((it) => (it.id === id ? { ...it, status, updated_at: now } : it))
  const next = writeTodos(root, { ...todos, items }, now)
  return findItem(next, id)
}

/** 改标题/负责人/截止/备注（status 用 setTodoStatus）。 */
export function updateTodo(root, id, patch, now) {
  const todos = readTodos(root)
  findItem(todos, id)
  const items = todos.items.map((it) => {
    if (it.id !== id) return it
    const merged = { ...it, updated_at: now }
    for (const key of ['title', 'owner', 'due', 'note']) {
      if (patch[key] !== undefined && patch[key] !== null) merged[key] = String(patch[key]).trim()
    }
    return normalizeItem(merged) || it
  })
  const next = writeTodos(root, { ...todos, items }, now)
  return findItem(next, id)
}

/** 删除一条待办，返回被删条目。 */
export function removeTodo(root, id, now) {
  const todos = readTodos(root)
  const item = findItem(todos, id)
  writeTodos(root, { ...todos, items: todos.items.filter((it) => it.id !== id) }, now)
  return item
}

/** 未完成的待办（todo + doing），供仪表盘/交接摘要使用。 */
export function activeTodos(todos) {
  return (todos.items || []).filter((it) => it.status !== 'done')
}

export function todoCounts(todos) {
  const counts = { total: (todos.items || []).length, todo: 0, doing: 0, done: 0 }
  for (const it of todos.items || []) counts[it.status] = (counts[it.status] || 0) + 1
  return counts
}

// ---------------------------------------------------------------- risks

function nextRiskId(risks) {
  let n = 0
  for (const r of risks) {
    const m = /^r(\d+)$/.exec(r.id)
    if (m) n = Math.max(n, Number(m[1]))
  }
  return `r${n + 1}`
}

/** 新增一条风险，返回新条目。 */
export function addRisk(root, input, now) {
  const risk = String(input.risk ?? '').trim()
  if (!risk) throw new Error('risk 不能为空')
  const todos = readTodos(root)
  const item = normalizeRisk({
    id: nextRiskId(todos.risks),
    risk: risk.slice(0, MAX_TITLE),
    impact: input.impact,
    mitigation: input.mitigation,
    status: RISK_STATUSES.includes(input.status) ? input.status : 'active',
    updated_at: now,
  })
  const next = writeTodos(root, { ...todos, risks: [...todos.risks, item] }, now)
  return next.risks.find((r) => r.id === item.id)
}

/** 改风险状态（active / resolved）。 */
export function setRiskStatus(root, id, status, now) {
  if (!RISK_STATUSES.includes(status)) throw new Error(`风险状态非法: ${status}`)
  const todos = readTodos(root)
  if (!todos.risks.some((r) => r.id === id)) throw new Error(`找不到风险 id: ${id}`)
  const risks = todos.risks.map((r) => (r.id === id ? { ...r, status, updated_at: now } : r))
  const next = writeTodos(root, { ...todos, risks }, now)
  return next.risks.find((r) => r.id === id)
}

/** 删除一条风险，返回被删条目。 */
export function removeRisk(root, id, now) {
  const todos = readTodos(root)
  const item = todos.risks.find((r) => r.id === id)
  if (!item) throw new Error(`找不到风险 id: ${id}`)
  writeTodos(root, { ...todos, risks: todos.risks.filter((r) => r.id !== id) }, now)
  return item
}

/** 当前 active 风险标题（用于联动 status.json.blockers）。 */
export function activeRiskTitles(todos) {
  return (todos?.risks || []).filter((r) => r.status === 'active').map((r) => r.risk)
}
