<!-- dsh-ai-collab:generated:start -->
# AGENTS.md — {{PROJECT_NAME}} 协作入口（项目根）

> AI 工具唯一入口：只读本文件，细节查 §6。工作区默认只读（§3）；开工 / 收工走 §2。

## 2. 开工 / 收工（强制）

```powershell
# 开工（幂等）：接入/升级 → 状态 → 交接
& "$env:DSH_HOME\tools\ai-ensure.ps1" -Root "{{PROJECT_ROOT}}"; & .ai\llm.cmd status; & .ai\llm.cmd tail -N 5
# 收工：追加一条 → 校验
& .ai\llm.cmd add -Tool <tool> -Action <action> -Status <status> -Summary "<结论>"; & .ai\llm.cmd check
```

- `<tool>` / `<action>` / `<status>` 见 `.ai\LOG_FORMAT.md`；`blocked`/`failed` 必须带 `-Issue`。
- 日志只追加，禁改旧行；写错用 `action:"correction"` 新增；接手先读 `.ai\SESSION_BOOT.md`。

## 3. 目录与权限

| 路径 | 权限 | 说明 |
|---|---|---|
{{PERM_TABLE}}

> 未列出的文件默认只读；要写先说明原因 → 用户确认 → 更新本表或 `PERM_TABLE` → 重渲染。

## 4. 构建与验证

- 改完执行：{{BUILD_VERIFY}}；未跑或失败**不得**宣称完成，结果写日志 `-Verification`。

## 5. 硬性约束

- {{CONSTRAINT_1}}
- {{CONSTRAINT_2}}
- {{CONSTRAINT_3}}
- 版本文件：{{VERSION_FILE}}
- 编码：{{ENCODING_RULE}}；批量改源码走"区间替换 + 回读"，禁用 PowerShell 整体重写（GBK 双重编码）。
- 提交前有对应日志；只读目录不改，回滚只撤本轮。

## 6. 触发表（场景 → 先查）

| 场景 | 先读 |
|---|---|
| 接入·权限·升级·迁移 | `.ai\docs\workflow.md` |
| 构建·验证·发布脱敏 | `.ai\docs\build-release.md` |
| 多工具转发 | `.ai\docs\integrations.md` |
| 复杂·长期·嵌入式任务 | `.ai\docs\rules-full.md` |
| 日志与状态格式 | `.ai\LOG_FORMAT.md`、`.ai\schema\log.schema.json` |
| 敏感信息与边界 | `.ai\SECURITY.md`、`.ai\private\` |
| 项目事实与决策 | `.ai\docs\project-overview.md`（常驻事实卡见本文件 user 区） |
| 当前任务与待办 | `.ai\status.json`、`.ai\todos.json` |
| 改纪律 | §8；`ai_discipline` |

## 7. 多工具入口

根目录只放本文件 + `.ai\`；不驻留 `CLAUDE.md`/`GEMINI.md`，只认固定文件名的工具见 `.ai\docs\integrations.md`。

## 8. 纪律清单（自动生成，勿手改）

> 全局见 `$DSH_HOME\AGENTS.md`；项目正文在 `.ai\disciplines\`（ensure 重渲染）。

{{DISCIPLINE_TABLE}}

{{DISCIPLINE_RULES}}
<!-- dsh-ai-collab:generated:end -->

<!-- dsh-ai-collab:user:start -->
## 1. 项目事实

| 项 | 值 |
|---|---|
| 项目 | {{PROJECT_NAME}}（{{PROJECT_CODE}}） |
| 根目录 | `{{PROJECT_ROOT}}` |
| 摘要 | {{PROJECT_SUMMARY}} |
| MCU / 工具链 | {{MCU}} / {{TOOLCHAIN}} |
| 版本控制 | {{VCS}} |
| 日志 / 状态 | `.ai\log.jsonl`（只追加）/ `.ai\status.json`（先读） |

> 项目事实、采样数据、决策与约束集中在 `.ai\docs\project-overview.md`；
> 本节只保留"接手第一眼"要用的字段。补充项目专属内容时先追加到 overview，再在此加链接。
> 本区由项目自行维护（`ai-ensure` / `install.ps1` 不改写）。要长期常驻的项目特有红线写成保护段留在本区（写法见 `.ai\docs\agents-slimming.md`）；瘦身只迁移保护段以外的长文。

<!-- dsh-ai-collab:user:end -->
