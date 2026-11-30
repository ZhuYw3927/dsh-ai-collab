import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { __internals } from '../Runtime/index.js'

const { appendRecord, recordErrors, readLines, nowIso, newId, syncArtifacts } = __internals

test('nowIso 带时区偏移', () => {
  assert.match(nowIso(), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
})

test('newId 唯一且足够长', () => {
  const ids = new Set(Array.from({ length: 200 }, () => newId()))
  assert.equal(ids.size, 200)
  for (const id of ids) assert.ok(id.length >= 8)
})

test('appendRecord 写入一行合法 JSONL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-'))
  try {
    const rec = appendRecord(dir, { summary: '测试记录', status: 'ok', action: 'doc' })
    const lines = readLines(join(dir, '.ai', 'log.jsonl'))
    assert.equal(lines.length, 1)
    const parsed = JSON.parse(lines[0])
    assert.equal(parsed.id, rec.id)
    assert.equal(parsed.summary, '测试记录')
    assert.equal(parsed.status, 'ok')
    assert.equal(parsed.tool, 'deepseek-harness')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('blocked 缺少 issue 时拒绝写入', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-'))
  try {
    assert.throws(() => appendRecord(dir, { summary: '阻塞但没原因', status: 'blocked' }), /issue/)
    assert.equal(existsSync(join(dir, '.ai', 'log.jsonl')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('appendRecord 同步刷新 status.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-'))
  try {
    mkdirSync(join(dir, '.ai'), { recursive: true })
    writeFileSync(join(dir, '.ai', 'status.json'), JSON.stringify({ project: 'T', blockers: [] }), 'utf8')
    appendRecord(dir, { summary: '阻塞记录', status: 'blocked', issue: '硬件未到' })
    const st = JSON.parse(readFileSync(join(dir, '.ai', 'status.json'), 'utf8'))
    assert.deepEqual(st.blockers, ['硬件未到'])
    assert.ok(st.last_log_ts)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('recordErrors 能识别非法枚举与时区缺失', () => {
  const bad = recordErrors({ id: 'x'.repeat(8), ts: '2026-01-01T00:00:00', tool: 't', summary: 's', status: 'weird' }, 3)
  assert.ok(bad.some((e) => e.includes('status 非法')))
  assert.ok(bad.some((e) => e.includes('ts')))
  assert.ok(bad.every((e) => e.startsWith('第 3 行')))
})
test('syncArtifacts 依 .ai/tasks-enabled 标记生成根 TASKS.html 与 .ai/TASKS.md', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-sync-'))
  try {
    mkdirSync(join(dir, '.ai'), { recursive: true })
    writeFileSync(join(dir, '.ai', 'log.jsonl'), '{"id":"a","ts":"2026-11-27T10:00:00+08:00","tool":"t","actor":"ai","status":"ok","summary":"自动生成"}\n', 'utf8')
    // K6：渲染由 `.ai/tasks-enabled` 标记按需开启，不再首次自动创建。
    assert.equal(syncArtifacts(dir, { force: true }), true)
    assert.equal(existsSync(join(dir, 'TASKS.html')), false)
    writeFileSync(join(dir, '.ai', 'tasks-enabled'), '', 'utf8')
    assert.equal(syncArtifacts(dir, { force: true }), true)
    assert.equal(existsSync(join(dir, 'TASKS.html')), true)
    assert.equal(existsSync(join(dir, '.ai', 'TASKS.md')), true)
    assert.equal(existsSync(join(dir, 'TASKS.md')), false)
    assert.ok(readFileSync(join(dir, 'TASKS.html'), 'utf8').includes('自动生成'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('syncArtifacts 对未接入目录保持无操作', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-sync-'))
  try {
    assert.equal(syncArtifacts(dir, { force: true }), false)
    assert.equal(existsSync(join(dir, 'TASKS.html')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('newId 使用 UTC 时间戳 + 6 位十六进制（与 llm.ps1 对齐）', () => {
  const id = newId()
  assert.match(id, /^\d{8}T\d{9}-[0-9a-f]{6}$/)
  const stamp = (() => {
    const [date, time] = id.split('T')
    return Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), +time.slice(0, 2), +time.slice(2, 4), +time.slice(4, 6))
  })()
  assert.ok(Math.abs(Date.now() - stamp) < 60_000, `id 时间戳应接近当前 UTC 时间: ${id}`)
  assert.equal(new Set(Array.from({ length: 500 }, () => newId())).size, 500)
})

test('appendRecord 在写入前拒绝超长记录与敏感值', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-collab-guard-'))
  try {
    mkdirSync(join(dir, '.ai'), { recursive: true })
    assert.throws(() => appendRecord(dir, { summary: 'x'.repeat(2500) }), /summary 超过 600/)
    assert.throws(() => appendRecord(dir, { summary: 'ok', files_modified: ['x'.repeat(1500), 'y'.repeat(1500)] }), /超过 2000 上限/)
    assert.throws(() => appendRecord(dir, { summary: 'password=hunter2' }), /敏感值/)
    const rec = appendRecord(dir, { summary: '正常记录' })
    assert.equal(readLines(join(dir, '.ai', 'log.jsonl')).length, 1)
    assert.equal(rec.summary, '正常记录')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('sensitive 两级匹配：严格只抓真值，宽模式覆盖关键词', async () => {
  const { strictSensitiveHits, broadSensitiveHits } = await import('../Runtime/lib/sensitive.js')
  assert.equal(strictSensitiveHits('token=abc123'), true)
  assert.equal(strictSensitiveHits('https://u:p@example.com'), true)
  assert.equal(strictSensitiveHits('减少固定 Token 税'), false)
  assert.equal(broadSensitiveHits('减少固定 Token 税'), true)
  assert.equal(broadSensitiveHits('密码放在 .ai/private/'), true)
  assert.equal(broadSensitiveHits('普通文本'), false)
})