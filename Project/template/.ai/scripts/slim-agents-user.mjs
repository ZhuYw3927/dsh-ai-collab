#!/usr/bin/env node
// slim-agents-user.mjs — 把 AGENTS.md 的 user 区"瘦身"为事实卡，原文迁入 .ai/docs/project-overview.md
//
// 安全：默认 dry-run（只打印前后字节，不写文件）；加 --apply 才落盘，且先备份 AGENTS.md。
// 范围：只处理 <!-- dsh-ai-collab:user:start --> 与 ...:user:end --> 之间，其余字节原样保留。
// 用法：
//   node .ai/scripts/slim-agents-user.mjs [--root <项目根>] [--apply]
// 授权：本脚本不改 generated 区、不改其他文件；请在用户明确授权后对目标工作区执行。

import fs from 'node:fs'
import path from 'node:path'

const USER_START = '<!-- dsh-ai-collab:user:start -->'
const USER_END = '<!-- dsh-ai-collab:user:end -->'
const KEEP_LIMIT = 1000

function parseArgs() {
  const out = { root: process.cwd(), apply: false }
  const a = process.argv.slice(2)
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--root') out.root = a[++i]
    else if (a[i] === '--apply') out.apply = true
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

function main() {
  const opt = parseArgs()
  const root = path.resolve(opt.root)
  const agents = path.join(root, 'AGENTS.md')
  if (!fs.existsSync(agents)) {
    console.error(`未找到 ${agents}`)
    process.exit(2)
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

  const card = factCard(root)
  const rebuilt = src.slice(0, i + USER_START.length) + '\n' + card + '\n' + src.slice(j)
  const overview = path.join(root, '.ai', 'docs', 'project-overview.md')
  const oldBody = before.trim()
  const overviewText = [
    '# 项目事实与决策（自 AGENTS.md user 区迁入）',
    '',
    `> 迁入时间：${new Date().toISOString()}；来源：\`AGENTS.md\` user 区。`,
    '> 本文件按需查阅，不进常驻提示词；新增项目事实请追加到这里。',
    '',
    oldBody
  ].join('\n')

  console.log(`user 区：${bytes(before)} B → ${bytes(card)} B（-${bytes(before) - bytes(card)} B）`)
  console.log(`常驻总量：${bytes(src)} B → ${bytes(rebuilt)} B`)
  console.log(`迁入目标：${overview}`)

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
  if (fs.existsSync(overview)) {
    fs.writeFileSync(path.join(bakDir, `project-overview.${stamp}.bak`), fs.readFileSync(overview))
  }
  fs.writeFileSync(overview, overviewText + '\n', 'utf8')
  fs.writeFileSync(agents, rebuilt, 'utf8')
  console.log(`已写入；备份：${bak}`)
}

main()
