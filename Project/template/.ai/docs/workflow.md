# 协作层工作流（按需查阅）

> 本文件是 `AGENTS.md` 的补充，不进常驻提示词。涉及接入、权限表、升级、迁移、回滚时查这里。
> 路径约定：`<项目根>` 指当前工作区；`$DSH_HOME` 指 DSH 用户数据目录（`$env:DSH_HOME`）。

## 1. 三个入口

| 场景 | 命令 | 说明 |
|---|---|---|
| 每个会话第 0 步 | `& "$env:DSH_HOME\tools\ai-ensure.ps1" -Root "<项目根>"` | 幂等：缺失则接入、模板有更新则升级、看板过期则刷新 |
| 首次接入 / 重新渲染 | `& "<框架目录>\install.ps1" -ProjectRoot "<项目根>" -Placeholders "<项目根>\.ai\placeholders.json"` | 不带 `-Force` 时内容未变的文件不动；`-WhatIf` 只演练 |
| 小步打补丁 | `& .ai\changelog\patches\apply_patches.ps1 -Root "<项目根>" -Patch <名>.json` | 补丁只作用于本项目 |

`ai-ensure` 输出一行 JSON：`adopted`（是否新建）、`changed`（刷新了哪些视图）、`reason`。
`{"adopted":false,"reason":"not-project"}` 表示临时/系统目录，不要接入。

## 2. 权限表（§3）

§3 是**默认只读**的例外清单：只有表里标为"可改"的路径允许写。

- 需要写未列出的初始文件时：先说明原因与影响范围 → 取得用户确认 → 把该路径加进 §3（或 `.ai\placeholders.json` 的 `PERM_TABLE`）→ 重渲染 → 再动手。
- 受委托的新文件（用户让你新建的）直接可写，但收工日志里要写明。
- `.ai\`、`AGENTS.md` 永远可改；`log.jsonl` 只追加，写错用 `action:"correction"` 新增一条。

## 3. 模板升级与 framework-hash

- `.ai\framework-hash` 记录**框架文件清单**（`.ai\llm.ps1`、`llm.cmd`、`LOG_FORMAT.md`、`SECURITY.md`、`schema\log.schema.json`、`docs\rules-full.md`、`docs\workflow.md`、`docs\build-release.md`、`docs\integrations.md`、`docs\agents-slimming.md`、`scripts\slim-agents-user.mjs`、`scripts\measure-agents.mjs`）、`AGENTS.template.md` 与全局纪律注册表（`$DSH_HOME\disciplines\disciplines.json`）的合并 hash——全局纪律变更也会触发项目 `§8` 重渲染。
- `ai-ensure` 发现 hash 不一致 → 重跑 install 只更新框架文件，**不动** `placeholders.json`、`log.jsonl`、`status.json`、`changelog/`。
- 升级后看 `AGENTS.md` 的 `框架版本` 行与 `git diff`；有疑问用 `.ai\backups\` 里最近的 AGENTS 备份对比。

## 4. 两区约定

- `generated` 区由模板渲染，**手改会被下次覆盖**；要改模板内容，改 `install.ps1` / `AGENTS.template.md` 后再渲染。
- `user` 区由项目自己维护（项目事实、约束、决策），自动化只保留、不改写、不删除；合并写入保留原文件换行风格（CRLF 文件仍是 CRLF），user 区逐字节不变。
- 没有分区标记的 AGENTS.md 视为项目自有文件，自动化只写 `.ai\AGENTS.generated.md` 作参考。

## 5. 迁移与回滚

- 目录重排（把源码/文档移进 `Project/`、`docs/` 之类的归档目录）后必须同步：`package.json` 的 `files`/`main`、入口脚本对包根的定位、README 链接、CI 路径、测试 import。
- 回滚：单个提交用 `git revert <sha>`；整体回滚前先 `git bundle` 备份，并说明影响范围。
- 升级失败保留现场：不要立刻重跑覆盖，先看 `.ai\backups\` 与 `git status`。

## 6. 多工具转发

项目根只放 `AGENTS.md`，不长期驻留 `CLAUDE.md` / `GEMINI.md`；只认固定文件名的工具见 `docs\integrations.md`。

## 7. 项目纪律的两种形态（inline / indexed）

添加或调整项目纪律（`ai_discipline action:"add" | "update"`）时，按纪律性质选形态：

| 形态 | 渲染结果 | 适合 |
|---|---|---|
| `inline`（默认） | 启用后正文直接内联进 `AGENTS.md` §8，每个会话常驻 | 高频红线、违反即事故的规则（安全边界、禁改清单、授权门禁） |
| `indexed`（按需） | §8 只保留清单行 + 一行"触发前必读"索引（含 `trigger` 与正文路径），正文留在 `.ai\disciplines\rules\<id>.md` | 低频、流程性 / 参考型规则（发布步骤、归档流程、环境细节） |

- 设 `mode:"indexed"` 时必须同时给 `trigger`：写任务里真会出现的词（如"发布 / 打包 / 归档"），它会出现在 §8 的索引行里。
- `indexed` 只省常驻 token，**没有自动加载**：模型是否去读正文取决于它按 trigger 自判，属提示词软约束。硬性规则保持 `inline`，或做成可机检的门禁（`ai_check` / 脚本校验）。
- 停用的规则两种形态都只保留清单行；`ai_check` 会审计 §8 与注册表的一致性（indexed 缺 trigger、正文缺失、已停用却仍内联）。
