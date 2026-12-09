<!-- dsh-ai-collab:generated:start -->
# AGENTS.md — {{PROJECT_NAME}} 协作入口（项目根）

> AI 工具唯一入口：只读本文件，细节查 §6。工作区默认只读（§3）；开工 / 收工走 §2。

## 2. 开工 / 收工（强制）

```powershell
# 开工：确保接入与同步（幂等）
& "$env:DSH_HOME\tools\ai-ensure.ps1" -Root "{{PROJECT_ROOT}}"
# 再读状态
& .ai\llm.cmd status
& .ai\llm.cmd tail -N 10
# 收工：每完成一件事追加一条，然后校验
& .ai\llm.cmd add -Tool <tool> -Action <action> -Status <status> -Summary "<一句话结论>"
& .ai\llm.cmd check
# 接手：先读 .ai\SESSION_BOOT.md（上次交接），别从零重读历史
```

- `<tool>`：{{TOOL_LIST}}；`<action>` 见 `.ai\LOG_FORMAT.md`；`<status>`：`ok` `partial` `blocked` `todo` `failed`（后两者带 `-Issue`）。
- 日志只追加，禁止手写改 `log.jsonl`；写错用 `action:"correction"` 新增一条。

## 3. 目录与权限

| 路径 | 权限 | 说明 |
|---|---|---|
{{PERM_TABLE}}

> 初始文件默认只读，只有上表"可改"的能写；`.ai\` 与 `AGENTS.md` 永远可改。要写未列出的初始文件：说明原因与影响 → 用户确认 → 更新本表或 `.ai\placeholders.json` 的 `PERM_TABLE` → 重渲染后再动手。

## 4. 构建与验证

- 改完必须执行：{{BUILD_VERIFY}}
- 测试未跑或失败**不得**宣称完成；验证结果写日志 `-Verification`（用例数 / 产物路径 / 关键数据）。

## 5. 硬性约束

- {{CONSTRAINT_1}}
- {{CONSTRAINT_2}}
- {{CONSTRAINT_3}}
- 编码：{{ENCODING_RULE}}；批量改源码走"区间替换 + 回读校验"，禁止用 PowerShell 整体重写（GBK 双重编码）。
- 提交前必须有对应日志；只读目录不得修改，回滚只撤本轮改动。

## 6. 触发表（场景 → 先查）

| 场景 | 先读 |
|---|---|
| 接入 / 权限 / 升级 / 迁移 / 回滚 | `.ai\docs\workflow.md` |
| 构建 / 验证 / 发布与脱敏 | `.ai\docs\build-release.md` |
| 多工具转发（CLAUDE.md / GEMINI.md） | `.ai\docs\integrations.md` |
| 复杂 / 长期 / 嵌入式任务 | `.ai\docs\rules-full.md` |
| 日志与状态格式 | `.ai\LOG_FORMAT.md`、`.ai\schema\log.schema.json` |
| 敏感信息与边界 | `.ai\SECURITY.md`、`.ai\private\` |
| 项目事实、决策与专属约束 | 本文件 user 区 |
| 当前任务 / 待办 | `.ai\status.json`、`.ai\todos.json` |
| 改纪律 | §8；`ai_discipline` 或 `.ai\llm.cmd`（list / add / enable / disable） |

## 7. 多工具入口

根目录只放本文件 + `.ai\`；不长期驻留 `CLAUDE.md` / `GEMINI.md`，只认固定文件名的工具按 `.ai\docs\integrations.md` 处理。

## 8. 纪律清单（自动生成，勿手改）

> 全局纪律由 `$DSH_HOME\AGENTS.md` 注入；项目纪律"启用"表示正文已内联在本节。
> 管理：`ai_discipline`（list / add / enable / disable / remove / global-*）；改后由 `ai-ensure` 重渲染。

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

> 本区由项目自行维护：`ai-ensure` / `install.ps1` 只保留、不改写。补充项目专属事实、采样数据、决策与约束时**追加**在这里，
> 篇幅较大就先写进 `.ai\docs\` 再在此给链接，避免把常驻提示词撑大。

<!-- dsh-ai-collab:user:end -->
