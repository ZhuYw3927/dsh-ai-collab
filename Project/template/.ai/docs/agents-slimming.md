# AGENTS.md user 区瘦身指导（按需查阅，不自动执行）

> 常驻提示词每多 1 KB，**每个会话**都要付一次。generated 区由模板控制，user 区由项目自己写，
> 常见问题是 user 区越写越长（采样数据、历史决策、路径清单），把 prompt 撑大。
>
> 本文件只给**脚本与模板**；是否对某个工作区执行，由用户逐个授权，**不跨项目自动改**。

## 1. 什么时候做

- user 区 > 1,000 B，或 `AGENTS.md` 的 generated 区超过预算（读 `.ai\agents-budget.json` 的 `template_bytes` / `user_bytes`；未提供预算文件时只报告不判定。用 `node .ai\scripts\measure-agents.mjs --root .` 量）。
- 接手时发现 user 区里粘贴了长表格、日志片段、历史版本说明。

## 2. 做法（每步可停）

1. 量：`node .ai\scripts\measure-agents.mjs --root <项目根>`
2. 预演：`node .ai\scripts\slim-agents-user.mjs --root <项目根>`
   - 只打印 `user 区 A B → C B`、常驻总量与 overview 处理方式；会列出「将保留（保护段）」和「将迁走」的二级标题；不动文件。
3. 落盘：`node .ai\scripts\slim-agents-user.mjs --root <项目根> --apply`
   - 自动备份 `AGENTS.md`（若 overview 已存在也先备份）到 `.ai\backups\`；
   - 原文迁入 `.ai\docs\project-overview.md`；user 区换成事实卡（保护段逐字节保留）；
   - 写后自检（user 标记、generated 区未变且无未替换 `{{...}}`、保护段原样），失败自动回滚（exit 6）；
   - 结束后重跑 `measure-agents.mjs` 复核，并 `& .ai\llm.cmd add` 记一条（`action: doc`）。

> 只处理 `<!-- dsh-ai-collab:user:start -->` 与 `...:user:end -->` 之间，generated 区与其他文件字节不变。
> 没有分区标记的 AGENTS.md 会被拒绝（脚本 exit 3），不会被误改。
> **不会覆盖已有的 overview**：`.ai\docs\project-overview.md` 已存在且非空时默认拒绝（exit 5），必须显式选一种处理方式：
> `--append-overview`（末尾追加带时间戳的新段，旧内容不动）或 `--replace-overview`（先备份后整写替换，旧内容只留在备份里）。

### 2.1 退出码

| 退出码 | 含义 |
|---|---|
| 0 | 成功（或 dry-run 完成、user 区已 ≤ 1,000 B 无需瘦身） |
| 2 | 未找到 `AGENTS.md` |
| 3 | 缺少 user 分区标记 |
| 4 | 保护段标记不成对 / 顺序错，或 `--append-overview` 与 `--replace-overview` 同时给出 |
| 5 | `project-overview.md` 已存在且非空，未指定 `--append-overview` 或 `--replace-overview` |
| 6 | `--apply` 写后自检失败，已用备份回滚 |

### 2.2 保护段（必须常驻的红线）

user 区里确有项目特有的红线必须常驻时，用一对标记把这段包起来：

```markdown
<!-- dsh-ai-collab:user-contract:start -->
- 禁止在中断上下文调用会阻塞的接口
<!-- dsh-ai-collab:user-contract:end -->
```

- `--apply` 时保护段**逐字节保留**在 user 区，只有保护段以外的长文被迁入 overview。
- 只认第一对标记；`start` / `end` 必须成对（否则 exit 4）。
- 通用规则、红线、门禁优先放进 §8 项目纪律（`ai_discipline add`），保护段只用于确实必须常驻 user 区的项目特有句。
- 待迁移正文里出现「必须/禁止/不得/红线」时脚本只打印 ⚠ 告警、不自动删改判断（要不要常驻由人确认）。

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

> 脚本生成的事实卡取自 `.ai\placeholders.json` 的 `PROJECT_NAME`/`PROJECT_CODE`/`PROJECT_SUMMARY`/`MCU`/`TOOLCHAIN`/`VCS`；缺的写「（待补）」。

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
