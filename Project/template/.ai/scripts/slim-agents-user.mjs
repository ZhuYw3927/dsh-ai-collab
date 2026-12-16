#!/usr/bin/env node
// slim-agents-user.mjs — 把 AGENTS.md 的 user 区"瘦身"为事实卡，原文迁入 .ai/docs/project-overview.md
//
// 安全：默认 dry-run（只打印前后字节，不写文件）；加 --apply 才落盘，且先备份 AGENTS.md。
// 范围：只处理 <!-- dsh-ai-collab:user:start --> 与 ...:user:end --> 之间，其余字节原样保留。
// 保护段：user 区内 <!-- dsh-ai-collab:user-contract:start --> 与 ...:user-contract:end --> 之间的内容
//         在 --apply 时逐字节保留，只迁移保护段以外的长文。
// overview：已存在且非空时默认拒绝（exit 5）；加 --append-overview 在末尾追加带时间戳的新段（旧内容不动），
//          或加 --replace-overview 备份后整写替换。
// 用法：
//   node .ai/scripts/slim-agents-user.mjs [--root <项目根>] [--apply] [--append-overview | --replace-overview]
// 退出码：0 成功/dry-run；2 未找到 AGENTS.md；3 缺 user 分区标记；4 保护段标记不成对或参数冲突；
//         5 overview 已存在且未指定处理方式；6 写后自检失败（已回滚）。
// 授权：本脚本不改 generated 区、不改其他文件；请在用户明确授权后对目标工作区执行。

import fs from 'node:fs'
import path from 'node:path'

const USER_START = '<!-- dsh-ai-collab:user:start -->'
const USER_END = '<!-- dsh-ai-collab:user:end -->'
const CONTRACT_START = '<!-- dsh-ai-collab:user-contract:start -->'
const CONTRACT_END = '<!-- dsh-ai-collab:user-contract:end -->'
const KEEP_LIMIT = 1000
const RULE_RE = /必须|禁止|不得|红线/

function parseArgs() {
  const out = { root: process.cwd(), apply: false, appendOverview: false, replaceOverview: false }
  const a = process.argv.slice(2)
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--root') out.root = a[++i]
    else if (a[i] === '--apply') out.apply = true
    else if (a[i] === '--append-overview') out.appendOverview = true
    else if (a[i] === '--replace-overview') out.replaceOverview = true
  }
  return out
}

const bytes = (s) => Buffer.byteLength(s, 'utf8')

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null }
}

function factCard(root) {
  const ph = readJson(path.join(root, '.ai', 'placeholders.json')) || {}
  const v = (k, d = '（待补）') => (ph[k] == null || String(ph[k]).trim() === '' ? d : String(ph[k]).trim())
  return [
    '## 1. 项目事实',
    '',
    '| 项 | 值 |',
    '|---|---|',
    `| 项目 | ${v('PROJECT_NAME', path.basename(root))}（${v('PROJECT_CODE', '—')}） |`,
    `| 根目录 | \`${path.resolve(root)}\` |`,
    `| 摘要 | ${v('PROJECT_SUMMARY')} |`,
    `| MCU / 工具链 | ${v('MCU')} / ${v('TOOLCHAIN')} |`,
    `| 版本控制 | ${v('VCS')} |`,
    '| 日志 / 状态 | `.ai\\log.jsonl`（只追加）/ `.ai\\status.json`（先读） |',
    '',
    '> 项目事实、采样数据、决策与约束集中在 `.ai\\docs\\project-overview.md`；',
    '> 本节只保留"接手第一眼"要用的字段。补充项目专属内容时先追加到 overview，再在此加链接。'
  ].join('\n')
}

function headings(text) {
  return (text.match(/^## .+$/gm) || []).map((h) => h.slice(3).trim())
}

function main() {
  const opt = parseArgs()
  const root = path.resolve(opt.root)
  const agents = path.join(root, 'AGENTS.md')
  if (!fs.existsSync(agents)) {
    console.error(`未找到 ${agents}`)
    process.exit(2)
  }
  if (opt.appendOverview && opt.replaceOverview) {
    console.error('--append-overview 与 --replace-overview 只能用一个')
    process.exit(4)
  }
  const src = fs.readFileSync(agents, 'utf8')
  const i = src.indexOf(USER_START)
  const j = src.indexOf(USER_END)
  if (i < 0 || j < 0 || j < i) {
    console.error('AGENTS.md 缺少 user 区标记，拒绝处理')
    process.exit(3)
  }
  const before = src.slice(i + USER_START.length, j)
  if (bytes(before) <= KEEP_LIMIT) {
    console.log(`user 区已是 ${bytes(before)} B（≤ ${KEEP_LIMIT} B），无需瘦身。`)
    return
  }

  // 保护段：两个标记必须成对且顺序正确；只认第一对。
  const cs = before.indexOf(CONTRACT_START)
  const ce = before.indexOf(CONTRACT_END)
  if ((cs >= 0) !== (ce >= 0) || (cs >= 0 && ce < cs)) {
    console.error('user 区保护段标记（user-contract:start / end）不成对，拒绝处理')
    process.exit(4)
  }
  const contract = cs >= 0 ? before.slice(cs, ce + CONTRACT_END.length).trim() : ''
  const migrated = (cs >= 0
    ? before.slice(0, cs) + before.slice(ce + CONTRACT_END.length)
    : before).trim()
  if (RULE_RE.test(migrated)) {
    console.log('⚠ 待迁移正文含规则句（必须/禁止/不得/红线）：只告警，不自动判定为可迁移；请确认这些句子不需要常驻，或改用保护段包住。')
  }
  const keptHeads = headings(contract)
  const movedHeads = headings(migrated)
  console.log(`将保留（保护段）：${keptHeads.length ? keptHeads.join('；') : '（无保护段）'}`)
  console.log(`将迁走（保护段以外）：${movedHeads.length ? movedHeads.join('；') : '（无二级标题）'}`)

  const card = factCard(root)
  const userInner = [card, ...(contract ? [contract] : [])].join('\n\n')
  const newBefore = '\n' + userInner + '\n'
  const rebuilt = src.slice(0, i + USER_START.length) + newBefore + src.slice(j)

  const overview = path.join(root, '.ai', 'docs', 'project-overview.md')
  const existing = fs.existsSync(overview) ? fs.readFileSync(overview, 'utf8') : ''
  const hasExisting = existing.trim().length > 0
  const nowIso = new Date().toISOString()
  const header = [
    '# 项目事实与决策（自 AGENTS.md user 区迁入）',
    '',
    `> 迁入时间：${nowIso}；来源：\`AGENTS.md\` user 区。`,
    '> 本文件按需查阅，不进常驻提示词；新增项目事实请追加到这里。',
    ''
  ]
  let overviewText
  let overviewMode
  if (!hasExisting) {
    overviewMode = 'create'
    overviewText = [...header, migrated].join('\n') + '\n'
  } else if (opt.appendOverview) {
    overviewMode = 'append'
    overviewText = existing.replace(/\s*$/, '') + `\n\n## 追加（${nowIso}）\n\n${migrated}\n`
  } else if (opt.replaceOverview) {
    overviewMode = 'replace'
    overviewText = [...header, migrated].join('\n') + '\n'
  } else {
    console.error(`overview 已存在且非空：${overview}`)
    console.error('默认拒绝覆盖。要迁移请确认处理方式后加 --append-overview（末尾追加时间戳段，旧内容不动）或 --replace-overview（先备份后整写）。')
    process.exit(5)
  }

  console.log(`user 区：${bytes(before)} B → ${bytes(newBefore)} B（${bytes(newBefore) - bytes(before) >= 0 ? '+' : ''}${bytes(newBefore) - bytes(before)} B）`)
  console.log(`常驻总量：${bytes(src)} B → ${bytes(rebuilt)} B`)
  console.log(`overview：${overview}（${overviewMode === 'create' ? '不存在，将新建' : overviewMode === 'append' ? '已存在，将在末尾追加带时间戳的新段（旧内容不动）' : '已存在，将先备份再整写替换'}）`)

  if (!opt.apply) {
    console.log('dry-run：未写任何文件。确认后加 --apply 执行（会先备份 AGENTS.md）。')
    return
  }

  const bakDir = path.join(root, '.ai', 'backups')
  fs.mkdirSync(bakDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const bak = path.join(bakDir, `AGENTS.${stamp}.bak`)
  fs.copyFileSync(agents, bak)
  fs.mkdirSync(path.dirname(overview), { recursive: true })
  let overviewBak = null
  if (fs.existsSync(overview)) {
    overviewBak = path.join(bakDir, `project-overview.${stamp}.bak`)
    fs.copyFileSync(overview, overviewBak)
  }
  fs.writeFileSync(overview, overviewText, 'utf8')
  fs.writeFileSync(agents, rebuilt, 'utf8')

  // 写后自检：失败则用刚生成的备份回滚（overview 若原本不存在则删除新建的文件）。
  const after = fs.readFileSync(agents, 'utf8')
  const problems = []
  if (!after.includes(USER_START) || !after.includes(USER_END)) problems.push('user 区标记丢失')
  for (const h of ['## 2. ', '## 3. ', '## 4. ']) {
    if (!after.slice(0, i).includes(h)) problems.push(`generated 区缺少标题 ${h.trim()}`)
  }
  if (after.slice(0, i).includes('{{')) problems.push('generated 区仍有未替换的 {{...}}')
  if (!after.startsWith(src.slice(0, i))) problems.push('generated 区发生变化')
  if (contract && !after.includes(contract)) problems.push('保护段未逐字节保留')
  if (problems.length) {
    fs.copyFileSync(bak, agents)
    if (overviewBak) fs.copyFileSync(overviewBak, overview)
    else if (overviewMode === 'create') fs.rmSync(overview, { force: true })
    console.error(`写后自检失败，已回滚：${problems.join('；')}`)
    process.exit(6)
  }
  console.log(`已写入；校验通过（§2/§3/§4 存在、generated 区无未替换占位符${contract ? `、保护段逐字节保留 ${bytes(contract)} B` : ''}）；备份：${bak}${overviewBak ? `；overview 备份：${overviewBak}` : ''}`)
}

main()
