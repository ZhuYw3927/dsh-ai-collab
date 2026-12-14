// measure-agents.mjs — AGENTS.md 常驻体量测量（只读）
//
// 用法：
//   node .ai/scripts/measure-agents.mjs [--root <dir>] [--all <parent>] [--json]
//
// 输出：总字节、generated/user 区、模板可控区（generated 去掉 §8）、各节字节、
//       纪律行数、内联纪律字节、断链清单、项目状态分类、预算判定。
//
// 项目状态（分类，而非一律判失败）：
//   current          新模板 + 本仓库预算内
//   user-heavy       user 区超预算（长文待在迁移）
//   legacy-template  旧模板（无 §6 触发表 / 仍含 IF:BUILD 等），体积不可比
//   frozen           无 generated/user 分区标记，自动流程不改写
//
// 预算：只认本项目 `.ai/agents-budget.json`（缺省则该维度不判）；
//       generated 里的 §8 由全局/项目纪律注册表驱动，单独用 §8 行数报告，
//       真正设预算的是"模板可控区" template_bytes = generated − §8。
// 退出码：0 通过；1 超预算；2 断链（断链优先）。
// 只读：不写任何文件。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

// 反引号里哪些才当"文件链接"检查：
// 省略号/通配写法、示例扩展名（.elf/.FLM/.h）、`.c\.h` 这类非路径写法都不算。
function isLinkCandidate(rel) {
  if (!rel) return false
  if (/\.\.\.|\*|\?/.test(rel)) return false
  if (!/\.(md|jsonl?|html|ps1|mjs|cjs|js|yml|yaml|cmd|bat|sh|svg|png|txt|toml|ini)$/i.test(rel)) return false
  if (/^\.(?![.\\/])/.test(rel)) return false
  return true
}

function classify(r, budget) {
  if (!r.markers.generated && !r.markers.user) return 'frozen'
  const gen = r.generated_text || ''
  if (!r.markers.generated || !/##\s*6\.\s*触发表/.test(gen) || gen.includes('IF:BUILD')) return 'legacy-template'
  if (budget && typeof budget.user_bytes === 'number' && r.user_bytes > budget.user_bytes) return 'user-heavy'
  if (!budget && r.user_bytes > 3000) return 'user-heavy'
  return 'current'
}

export function measure(root, budget = budgetOf(root)) {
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

  const sec8 = sections.find((s) => /^8\./.test(s.title))
  const disciplineBytes = sec8 ? sec8.bytes : 0

  const inline = (src.match(/<!-- dsh-ai-collab:discipline:[^\s]+:start -->[\s\S]*?<!-- dsh-ai-collab:discipline:[^\s]+:end -->/g) || [])
    .reduce((n, x) => n + bytes(x), 0)

  // 断链：只检查"相对本项目的路径"
  const ON_DEMAND = [
    '.ai\\dist\\', '.ai\\private\\', '.ai\\todos.json', '.ai\\SESSION_BOOT.md',
    '.ai\\TASKS.md', '.ai\\status.json', '.ai\\log.jsonl'
  ]
  const links = new Set()
  for (const m of src.matchAll(/`([^`\n]+)`/g)) {
    const raw = m[1].trim()
    if (!raw || raw.includes('{{') || raw.startsWith('$DSH_HOME')) continue
    if (raw.includes('~') || raw.includes('://') || raw.includes(' ')) continue
    if (!/^[.\w\\/-]+$/.test(raw)) continue
    if (!raw.startsWith('.') || !/[\\/]/.test(raw)) continue
    if (!isLinkCandidate(raw)) continue
    const rel = raw.replace(/\//g, path.sep)
    if (ON_DEMAND.some((x) => rel.toLowerCase().startsWith(x.toLowerCase()))) continue
    if (/^[A-Za-z0-9_-]+\\(CLAUDE\.md|GEMINI\.md)$/i.test(rel)) continue
    links.add(rel)
  }
  const broken = []
  for (const rel of links) {
    const abs = path.isAbsolute(rel) ? rel : path.join(root, rel)
    if (!fs.existsSync(abs)) broken.push(rel)
  }

  const r = {
    root,
    total_bytes: bytes(src),
    generated_bytes: bytes(gen),
    user_bytes: bytes(user),
    template_bytes: Math.max(0, bytes(gen) - disciplineBytes),
    discipline_bytes: disciplineBytes,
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
    },
    generated_text: gen
  }
  r.state = classify(r, budget)
  delete r.generated_text
  return r
}

// 只有项目自带预算文件才判预算；返回 null 表示"不设预算"
function budgetOf(root) {
  const p = path.join(root, '.ai', 'agents-budget.json')
  try {
    const b = JSON.parse(fs.readFileSync(p, 'utf8'))
    return typeof b === 'object' && b ? b : null
  } catch {
    return null
  }
}

function overBudget(r, b) {
  if (!b) return false
  const over = (v, k) => typeof b[k] === 'number' && v > b[k]
  return over(r.total_bytes, 'total_bytes') ||
    over(r.template_bytes, 'template_bytes') ||
    over(r.generated_bytes, 'generated_bytes') ||
    over(r.user_bytes, 'user_bytes')
}

function print(r) {
  const b = budgetOf(r.root)
  const show = (k) => (b && typeof b[k] === 'number' ? `   (budget ${b[k]})` : '')
  console.log(`AGENTS.md  ${r.root}   [${r.state}]`)
  console.log(`  total        ${r.total_bytes} B${show('total_bytes')}`)
  console.log(`  generated    ${r.generated_bytes} B${show('generated_bytes')}`)
  console.log(`  模板可控区   ${r.template_bytes} B${show('template_bytes')}   (§8 注册表驱动 ${r.discipline_bytes} B)`)
  console.log(`  user         ${r.user_bytes} B${show('user_bytes')}`)
  console.log(`  §8 rows      global=${r.discipline_rows.global} project=${r.discipline_rows.project}  inline=${r.inline_rule_bytes} B`)
  console.log('  sections:')
  for (const s of r.sections) console.log(`    ${String(s.bytes).padStart(6)}  ${s.title.slice(0, 64)}`)
  console.log(`  broken links: ${r.broken_links.length ? r.broken_links.join(', ') : 'none'}`)
  const gated = r.state === 'current' || r.state === 'user-heavy'
  const pass = r.broken_links.length === 0 && (!gated || !overBudget(r, b))
  const why = r.broken_links.length ? 'broken links' : (gated && overBudget(r, b) ? 'over budget' : '')
  console.log(`  PASS: ${pass ? 'yes' : 'no'}${why ? ` (${why})` : ''}${gated ? '' : '  [体积不参与判定: ' + r.state + ']'}`)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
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
    console.log('project'.padEnd(32) + p('bytes', 8) + p('gen', 8) + p('user', 8) + p('G', 4) + p('P', 4) + p('inline', 8) + '  state')
    for (const r of rows) {
      const n = path.basename(r.root)
      console.log(n.padEnd(32) + p(r.total_bytes, 8) + p(r.generated_bytes, 8) + p(r.user_bytes, 8) +
        p(r.discipline_rows.global, 4) + p(r.discipline_rows.project, 4) + p(r.inline_rule_bytes, 8) + '  ' + r.state)
    }
    const sum = rows.reduce((n, r) => n + r.total_bytes, 0)
    console.log(`TOTAL ${sum} B over ${rows.length} projects (avg ${Math.round(sum / Math.max(1, rows.length))})`)
    console.log('跨项目只比体积与分类，不套用任何项目的预算；单项目预算用 --root 查看。')
    if (opt.json) console.log(JSON.stringify(rows, null, 2))
  } else {
    const r = measure(opt.root)
    if (opt.json) console.log(JSON.stringify(r, null, 2))
    else print(r)
    const b = budgetOf(r.root)
    const gated = r.state === 'current' || r.state === 'user-heavy'
    process.exitCode = r.broken_links.length ? 2 : (gated && overBudget(r, b) ? 1 : 0)
  }
}
