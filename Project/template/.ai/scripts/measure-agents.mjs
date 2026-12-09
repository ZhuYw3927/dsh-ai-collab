// measure-agents.mjs — AGENTS.md 常驻体量测量（只读）
//
// 用法：
//   node .ai/scripts/measure-agents.mjs [--root <dir>] [--all <parent>] [--json]
//
// 输出：总字节、generated/user 区、各节字节、纪律行数、内联纪律字节、
//       断链清单（§6/§8 反引号路径）、预算判定（按 .ai/agents-budget.json 或内置阈值）。
//       退出码：0 通过；1 超预算；2 断链（断链优先）。
// 只读：不写任何文件。

import fs from 'node:fs'
import path from 'node:path'

const MARKS = {
  genStart: '<!-- dsh-ai-collab:generated:start -->',
  genEnd: '<!-- dsh-ai-collab:generated:end -->',
  userStart: '<!-- dsh-ai-collab:user:start -->',
  userEnd: '<!-- dsh-ai-collab:user:end -->'
}

function args() {
  const out = { root: process.cwd(), all: '', json: false }
  const a = process.argv.slice(2)
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--root') out.root = a[++i]
    else if (a[i] === '--all') out.all = a[++i]
    else if (a[i] === '--json') out.json = true
  }
  return out
}

const bytes = (s) => Buffer.byteLength(s, 'utf8')

function slice(src, a, b) {
  const i = src.indexOf(a)
  const j = src.indexOf(b)
  return i >= 0 && j > i ? src.slice(i, j) : ''
}

export function measure(root) {
  const file = path.join(root, 'AGENTS.md')
  const src = fs.readFileSync(file, 'utf8')
  const gen = slice(src, MARKS.genStart, MARKS.genEnd)
  const user = slice(src, MARKS.userStart, MARKS.userEnd)

  const sections = []
  let title = null
  let buf = []
  const flush = () => {
    if (title !== null) sections.push({ title, bytes: bytes(buf.join('\n')) })
    buf = []
  }
  for (const line of src.split(/\r?\n/)) {
    const m = /^##\s+(.+?)\s*$/.exec(line)
    if (m) {
      flush()
      title = m[1]
    } else if (title !== null) {
      buf.push(line)
    }
  }
  flush()

  const inline = (src.match(/<!-- dsh-ai-collab:discipline:[^\s]+:start -->[\s\S]*?<!-- dsh-ai-collab:discipline:[^\s]+:end -->/g) || [])
    .reduce((n, x) => n + bytes(x), 0)

  // 断链：只检查"相对本项目的路径"；按需生成物与外部仓库名不算断链
  const ON_DEMAND = [
    '.ai\\dist\\', '.ai\\private\\', '.ai\\todos.json', '.ai\\SESSION_BOOT.md',
    '.ai\\TASKS.md', '.ai\\status.json', '.ai\\log.jsonl', '.ai\\plan.json'
  ]
  const links = new Set()
  for (const m of src.matchAll(/`([^`\n]+)`/g)) {
    const raw = m[1].trim()
    if (!raw || raw.includes('{{') || raw.startsWith('$DSH_HOME')) continue
    if (raw.includes('~') || raw.includes('://') || raw.includes(' ')) continue
    if (!/^[.\w\\/-]+$/.test(raw)) continue
    if (!raw.startsWith('.') || !/[\\/]/.test(raw)) continue
    const rel = raw.replace(/\//g, path.sep)
    if (ON_DEMAND.includes(rel)) continue
    if (/^[A-Za-z0-9_-]+\\(CLAUDE\.md|GEMINI\.md)$/i.test(rel)) continue
    links.add(rel)
  }
  const broken = []
  for (const rel of links) {
    const abs = path.isAbsolute(rel) ? rel : path.join(root, rel)
    if (!fs.existsSync(abs)) broken.push(rel)
  }

  return {
    root,
    total_bytes: bytes(src),
    generated_bytes: bytes(gen),
    user_bytes: bytes(user),
    sections,
    discipline_rows: {
      global: (src.match(/^\| G\d+/gm) || []).length,
      project: (src.match(/^\| P-/gm) || []).length
    },
    inline_rule_bytes: inline,
    broken_links: broken,
    markers: {
      generated: Boolean(gen),
      user: Boolean(user)
    }
  }
}

function budgetOf(root) {
  const p = path.join(root, '.ai', 'agents-budget.json')
  const fallback = { total_bytes: 6500, generated_bytes: 5000, user_bytes: 1000 }
  try {
    return { ...fallback, ...JSON.parse(fs.readFileSync(p, 'utf8')) }
  } catch {
    return fallback
  }
}

function print(r) {
  const b = budgetOf(r.root)
  console.log(`AGENTS.md  ${r.root}`)
  console.log(`  total      ${r.total_bytes} B   (budget ${b.total_bytes})`)
  console.log(`  generated  ${r.generated_bytes} B   (budget ${b.generated_bytes})`)
  console.log(`  user       ${r.user_bytes} B   (budget ${b.user_bytes})`)
  console.log(`  §8 rows    global=${r.discipline_rows.global} project=${r.discipline_rows.project}  inline=${r.inline_rule_bytes} B`)
  console.log('  sections:')
  for (const s of r.sections) console.log(`    ${String(s.bytes).padStart(6)}  ${s.title.slice(0, 64)}`)
  console.log(`  broken links: ${r.broken_links.length ? r.broken_links.join(', ') : 'none'}`)
  const pass = r.total_bytes <= b.total_bytes && r.generated_bytes <= b.generated_bytes && r.user_bytes <= b.user_bytes && r.broken_links.length === 0
  console.log(`  PASS: ${pass ? 'yes' : 'no'}`)
}

const opt = args()
if (opt.all) {
  const rows = []
  for (const name of fs.readdirSync(opt.all)) {
    const dir = path.join(opt.all, name)
    try {
      if (!fs.statSync(dir).isDirectory()) continue
      if (!fs.existsSync(path.join(dir, 'AGENTS.md'))) continue
      rows.push(measure(dir))
    } catch {}
  }
  rows.sort((a, b) => b.total_bytes - a.total_bytes)
  const p = (v, n) => String(v).padStart(n)
  console.log('project'.padEnd(32) + p('bytes', 8) + p('gen', 8) + p('user', 8) + p('G', 4) + p('P', 4) + p('inline', 8))
  for (const r of rows) {
    const n = path.basename(r.root)
    console.log(n.padEnd(32) + p(r.total_bytes, 8) + p(r.generated_bytes, 8) + p(r.user_bytes, 8) +
      p(r.discipline_rows.global, 4) + p(r.discipline_rows.project, 4) + p(r.inline_rule_bytes, 8))
  }
  const sum = rows.reduce((n, r) => n + r.total_bytes, 0)
  console.log(`TOTAL ${sum} B over ${rows.length} projects (avg ${Math.round(sum / Math.max(1, rows.length))})`)
  if (opt.json) console.log(JSON.stringify(rows, null, 2))
} else {
  const r = measure(opt.root)
  if (opt.json) console.log(JSON.stringify(r, null, 2))
  else print(r)
  const b = budgetOf(r.root)
  const over = r.total_bytes > b.total_bytes || r.generated_bytes > b.generated_bytes || r.user_bytes > b.user_bytes
  process.exitCode = r.broken_links.length ? 2 : (over ? 1 : 0)
}
