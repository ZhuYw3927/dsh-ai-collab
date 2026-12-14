# AGENTS.md user 区瘦身指导（按需查阅，不自动执行）

> 常驻提示词每多 1 KB，**每个会话**都要付一次。generated 区由模板控制，user 区由项目自己写，
> 常见问题是 user 区越写越长（采样数据、历史决策、路径清单），把 prompt 撑大。
>
> 本文件只给**脚本与模板**；是否对某个工作区执行，由用户逐个授权，**不跨项目自动改**。

## 1. 什么时候做

- user 区 > 1,000 B，或 `AGENTS.md` 总量超过预算（读 `.ai\agents-budget.json` 的 `total_bytes` / `template_bytes` / `user_bytes`；未提供预算文件时只报告不判定。用 `node .ai\scripts\measure-agents.mjs --root .` 量）。
- 接手时发现 user 区里粘贴了长表格、日志片段、历史版本说明。

## 2. 做法（三步，每步可停）

1. 量：`node .ai\scripts\measure-agents.mjs --root <项目根>`
2. 预演：`node .ai\scripts\slim-agents-user.mjs --root <项目根>`
   - 只打印 `user 区 A B → C B` 与迁入目标，不动文件。
3. 落盘：`node .ai\scripts\slim-agents-user.mjs --root <项目根> --apply`
   - 自动备份 `AGENTS.md` 与旧 `project-overview.md` 到 `.ai\backups\`；
   - 原文迁入 `.ai\docs\project-overview.md`；user 区换成事实卡；
   - 结束后重跑 `measure-agents.mjs` 复核，并 `& .ai\llm.cmd add` 记一条（`action: doc`）。

> 只处理 `<!-- dsh-ai-collab:user:start -->` 与 `...:user:end -->` 之间，generated 区与其他文件字节不变。
> 没有分区标记的 AGENTS.md 会被拒绝（脚本 exit 3），不会被误改。

## 3. 瘦身模板（事实卡，≤1,000 B）

```markdown
<!-- dsh-ai-collab:user:start -->
## 1. 项目事实

| 项 | 值 |
|---|---|
| 项目 | <名称>（<代号>） |
| 根目录 | `<绝对路径>` |
| 摘要 | <一句话：做什么、给谁用> |
| MCU / 工具链 | <芯片> / <编译器与版本> |
| 版本控制 | <git 远端> |
| 日志 / 状态 | `.ai\log.jsonl`（只追加）/ `.ai\status.json`（先读） |

> 项目事实、采样数据、决策与约束集中在 `.ai\docs\project-overview.md`；
> 本节只保留"接手第一眼"要用的字段。补充项目专属内容时先追加到 overview，再在此加链接。

<!-- dsh-ai-collab:user:end -->
```

## 4. 什么该搬到哪

| 内容 | 去处 |
|---|---|
| 采样数据、分析过程、历史决策、长清单 | `.ai\docs\project-overview.md` |
| 可执行的规则、红线、门禁 | §8 项目纪律（`ai_discipline add`，内联或按需索引） |
| 当前任务、阻塞、下一步 | `.ai\status.json` / `.ai\todos.json` |
| 版本级根因与验证数据 | `.ai\changelog\` |
| 只给某类任务看的操作细节 | `.ai\docs\` 下的按需手册（§6 触发表里挂一行） |

## 5. 授权句（对其他工作区执行前，先让用户确认这一句）

> "确认对 `<工作区路径>` 执行 user 区瘦身：迁移原文到 `.ai\docs\project-overview.md`，user 区改为事实卡，先 dry-run 给我看。"

拿到确认后再加 `--apply`；未确认只跑 dry-run。
