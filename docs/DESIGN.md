# dsh-ai-collab 设计与说明（审查版）

> 版本基线：`0.8.0`（提交 `b24a857`，2026-11-30 根目录归档后）
> 用途：供人工审查「目标需求 → 设计取舍 → 实现要点 → 风险边界」是否自洽
> 证据来源：本仓库源码与 `npm test` 测试套件、默认工作区 `.ai/` 记录（47 条）、
> 历史会话 `session-58c2a57e…` 中 81 条真实用户指令（2026-11-04 至 2026-11-30）
> 阅读顺序建议：§2 需求 → §4 协议 → §6 工具 → §10 限制 → §11 审查清单

## 1. 一句话定位

`dsh-ai-collab` 是一个 DeepSeek Harness 插件（bundle），把「项目状态、工作历史、纪律约束」
固化成 **仓库内的一组纯文本文件**，让同一仓库里的任意 AI 工具与新会话都能在 1 分钟内接手，
而无需云端记忆或人工复述。

它不发明新的工作流，只做三件事：**交底（AGENTS.md）、记账（.ai/log.jsonl）、校验（ai_check）**。

## 2. 目标与需求

### 2.1 缘起（会话中反复出现的四个痛点）

| # | 痛点 | 会话证据 |
|---|---|---|
| P1 | 每个新会话都要重新问一遍构建命令、只读目录、上轮改了什么 | U4/U5「便于所有 AI 工具调用且必须遵守」 |
| P2 | 多个 AI 工具（DSH / Cursor / Codex / Copilot）各记各的，进度对不上 | U5「跨工具统一项目进度和问题」 |
| P3 | v1 时期存在两套并行框架，纪律靠文档、靠自觉 | U5「合并成唯一一套 v2，停止双轨」「把必须遵守变成一条命令」 |
| P4 | 纪律、日志被自动流程覆盖，项目事实丢失 | U23–U26「AGENTS.md 被重渲染成模板版，手工维护的采样数据没了」 |

### 2.2 功能需求

| 编号 | 需求 | 验收方式（当前实现） |
|---|---|---|
| R1 | 单一入口：项目根只暴露 `AGENTS.md` | §7 根目录策略；生成的 AGENTS.md + `.ai/` 两个可见项 |
| R2 | 新会话自动接手，不需要用户记得敲命令 | `session/created` hook + `ai-ensure`（幂等，0.1–0.2 s 无变化时） |
| R3 | 工作历史只追加、可审计、可纠正 | `log.jsonl` 一行一条；`action:"correction"`；`ai_check` 校验 |
| R4 | 当前状态覆盖式快照，供快速接手 | `status.json` + `rev` 递增；`ai_status` 返回状态 + 最近 N 条 |
| R5 | 纪律成文且可开关：全局纪律、项目纪律 | `$DSH_HOME/disciplines/` + `.ai/disciplines/`；`ai_discipline` 管理，渲染进 AGENTS.md §8 |
| R6 | 项目事实不被模板覆盖 | AGENTS.md 两区（generated / user）；无标记文件冻结；改前备份 |
| R7 | 跨项目看板汇总，但不写别人项目 | `..\.ai\board.md` + `dashboard.html`；只读各项目 `status.json` |
| R8 | 待办与风险有结构化载体 | `todos.json` / `TASKS.md` / `TASKS.html` |
| R9 | 跨会话交接有「接棒提示词」 | `SESSION_BOOT.md`，`ai_handoff read/write/inherit` |
| R10 | 可分发：npm 包 + 插件市场 + 本地 link 安装 | `package.json files`、`worklog/MARKET.md`（内部）、Pages 介绍页 |

### 2.3 非目标（明确不做）

- 不做云端同步/托管：不联网、不存凭据（DETAIL §Safety）。
- 不做代码生成或构建编排：只记录与校验，不代替 Keil/EIDE/CMake 工具链。
- 不做跨平台脚手架：当前 `os: win32`，非 Windows 只得到只读工具（DETAIL §Compatibility）。
- 不接管项目文件的写权限：默认只读 + 需要时确认（全局纪律 1）。

## 3. 设计原则

1. **文件即协议**：状态与历史用 JSONL/JSON/Markdown 表达，任何语言、任何工具都能读写；
   不依赖数据库、守护进程或专有格式。
2. **单一事实源**：`.ai/` 是唯一事实来源；看板、HTML、TASKS 都是**派生渲染物**，可随时重建，
   禁止手工编辑（完整规范手册 §A · 原 G2）。
3. **只追加 + 显式纠正**：历史不可改；改错用新记录 `correction` + `corrects`，
   过时状态用 `updates:"<old id>"` 取代，任务视图只显示最新态。
4. **分区隔离**：模板管纪律（generated 区），项目管事实（user 区）；
   自动流程只替换 generated 区，user 区逐字节保留。
5. **命令上提、事实下沉**：**必须遵守**写成可执行命令（`ai-ensure`/`llm.cmd`），
   不写成"请注意"；具体项目事实写进 AGENTS.md user 区与 `.ai/`。
6. **最小实现**：无新依赖（仅 Node 内置 + PowerShell 5.1），无网络，无后台服务。
7. **失败可见**：配置非法记日志并告警而非静默采用；`check` 报错而不是猜；
   `blocked/failed` 必须带 `issue`。

## 4. 总体架构

### 4.1 分层

```
┌──────────────────────────────────────────────────────────────┐
│ DSH 宿主：会话生命周期 / 工具注册 / 提示词注入                │
├──────────────────────────────────────────────────────────────┤
│ 钩子层  session/created → autoInit；session/event → 8s 节流重绘│
├──────────────────────────────────────────────────────────────┤
│ 工具层  8 个原生工具：status log check board init             │
│         discipline handoff todo                              │
├──────────────────────────────────────────────────────────────┤
│ 核心层  Runtime/lib：atomic(原子写) lock(跨进程锁) config      │
│         tasks(TASKS.md) render(HTML) dashboard(看板) sensitive │
│         disciplines(纪律) handoff(交接) todos(待办)           │
├──────────────────────────────────────────────────────────────┤
│ 协议层  AGENTS.md（两区）  .ai/log.jsonl  .ai/status.json     │
│         .ai/todos.json  .ai/SESSION_BOOT.md                    │
├──────────────────────────────────────────────────────────────┤
│ 脚手架  Project/ai-ensure.ps1 → install.ps1 / ai-init.ps1     │
│         template/.ai/llm.ps1（无 DSH 时的等价命令面）          │
└──────────────────────────────────────────────────────────────┘
```

### 4.2 包内布局（0.8.0 归档后）

| 路径 | 角色 | 为什么在这里 |
|---|---|---|
| `Runtime/` | 插件本体：`index.js`、`lib/`、`cordis.patch.yml` | `package.json#main` 指向此处；`PKG_ROOT` 由 `Runtime/index.js` 上溯一层 |
| `Project/` | 脚手架：`install.ps1`、`ai-ensure.ps1`、`ai-init.ps1`、模板 | 六个脚本互相用 `$PSScriptRoot` 相对引用，必须同目录；插件按 `join(PKG_ROOT,'Project','ai-ensure.ps1')` 查找 |
| `docs/` | `README` 之外的文档、截图、Pages 页面 | 文档与代码分离，npm 包仍整体携带 |
| `locale/` `icon.svg` | 显示元数据 | 只能经 `package.json#exports` 解析，暂留根（风险见 §10） |
| `test/` `scripts/` `.github/` | 测试、维护脚本、CI | 不进入运行时 |

### 4.3 一次「收工」的数据流

```
ai_log(record)
  → 校验字段/长度（summary ≤600，整条 ≤2000，写入前拒绝）
  → 敏感值扫描（严格模式，命中即拒绝写日志）
  → 取锁 .ai/.log.lock（stale 30s 可抢占）
  → 读旧行 + 追加新行 → 写临时文件 → rename 覆盖 log.jsonl
    （整文件替换而非 os.appendFile：崩溃只会留下旧内容或新内容，不会留半截行）
  → 合并 todos.json 中 active 风险到 status.blockers
  → 覆盖写 status.json（rev+1）
  → 重绘 .ai/TASKS.md、TASKS.html（仅当 .ai/tasks-enabled 标记存在；install.ps1 接入时创建一次，插件不创建）
  → 若存在 ..\.ai\board.md → 刷新看板与 dashboard.html
  → 放锁
```

> `SESSION_BOOT.md` 不随每次写日志重生成，只在 `ai_handoff` 显式调用时重写（避免每次收工都多一次全量渲染）。
> PowerShell 后端 `llm.ps1` 在本流程中只覆盖"记录 + 状态 + 渲染"三件事，见 §5.4。

## 5. 文件协议

### 5.1 `.ai/` 目录

| 文件/目录 | 语义 | 写入方式 |
|---|---|---|
| `log.jsonl` | 工作历史，UTF-8 无 BOM、LF、只追加 | `ai_log` / `llm.cmd add` |
| `status.json` | 当前快照：phase/focus/blockers/next/last_* /rev | 覆盖写，版本号递增 |
| `todos.json` | 待办（`todo`/`doing`/`done`，id `t1…`）与风险（影响、缓解措施、`active`/`resolved`） | `ai_todo` / `llm.cmd todo` |
| `TASKS.md` | 待办、风险与日志的 Markdown 渲染 | 自动生成，勿手改 |
| `TASKS.html` | 根目录自包含仪表盘（表格 → 卡片自适应） | 自动生成 |
| `SESSION_BOOT.md` | 接棒提示词：必读顺序 + 状态 + 最近记录 + 纪律 | `ai_handoff` / 自动 |
| `disciplines/` | 项目纪律注册表与规则正文 | `ai_discipline` |
| `changelog/` | 版本级根因/验证/已知限制（`patches/` 放可复现补丁） | 人工 + 记录引用 |
| `docs/` `scripts/` `dist/` | 项目文档、维护脚本、发布产物 | 人工，按类归档（G9） |
| `entries/` | Claude Code / Gemini 的转发母版 | `llm.cmd entries` |
| `backups/` | AGENTS.md 改前备份（保留最近 10 份） | `install.ps1` |

### 5.2 记录 schema（要点）

```json
{"id":"20261130T092409473-ff3b33","ts":"2026-11-30T17:24:09+08:00",
 "tool":"deepseek-harness","actor":"ai","action":"maintenance","status":"ok",
 "summary":"…","files_modified":["Runtime/index.js"],
 "verification":"npm test 54/54","tags":["archive"],"updates":"<旧 id>"}
```

| 约束 | 规则 |
|---|---|
| `id` | `YYYYMMDDTHHMMSSmmm-xxxxxx`（UTC 时间 + 6 位十六进制，JS 与 PS 两侧一致），唯一 |
| `ts` | 单调不减；带时区偏移 |
| `action` | task_start / task_done / fix / diagnosis / build / commit / doc / review / rollback / correction / maintenance / handoff |
| `status` | ok / partial / blocked / todo / failed；blocked、failed 必须给 `issue` |
| 长度 | `summary` ≤ 600 字符；单条记录 ≤ 2000 字符 |
| 取代 | `updates` 指向旧 id；日志不删行，视图只显示最新态 |
| 纠正 | 不改旧行，追加 `action:"correction"` + `corrects` |

### 5.3 `AGENTS.md` 两区

```
<!-- dsh-ai-collab:generated:start -->
  §2 开工/收工命令  §3 权限表  §4 构建验证  §6 文档索引  §8 纪律清单
<!-- dsh-ai-collab:generated:end -->
<!-- dsh-ai-collab:user:start -->
  §1 项目事实（机器/工具链/版本控制/路径） + 任意追加的项目知识
<!-- dsh-ai-collab:user:end -->
```

- 自动流程只替换 generated 区；user 区与区外内容逐字节保留。
- **没有分区标记的 AGENTS.md 视为项目自有文件，永不自动改写**（只在 `.ai/AGENTS.generated.md`
  写参考渲染）；迁移需显式 `-ForceAgents`（旧内容整体进 user 区）或 `-ResetAgents`。
- 每次改写前备份到 `.ai/backups/`，保留最近 10 份。

### 5.4 并发与原子性

- 写路径统一走 `lib/atomic.js`：临时文件 → 全量写入 → rename 覆盖；日志追加实现为
  "锁内读旧内容 + 拼接 → 整文件替换"，崩溃时只可能是旧版本或新版本，不会出现半截 JSON 行。
- 记录/状态更新取 `.ai/.log.lock`：创建即独占，持锁进程崩溃后由 `stale`（30 s）判定抢占；
  释放前校验锁内容里的 `pid` 是自己，避免把已被别人接管的锁删掉。
- `status.json` 带 `rev`，每次覆盖写自增；可据此发现"两个后端互相覆盖"的丢失。
- **两侧后端不是等价实现**：JS 后端（`Runtime/`）提供 `render` / `discipline` / `handoff` /
  `SESSION_BOOT` 与工具化封装；PowerShell 后端（`.ai/llm.ps1`）只提供
  `status` / `tail` / `add` / `check` / `board` / `tasks` / `todo` / `entries` / `archive` / `doctor`，
  是"无 DSH 环境"下的降级子集，不写 `SESSION_BOOT`、不管理纪律注册表与任务渲染。
  两侧对 `add` 的行为已经对齐（rev 自增、active 风险并入 blockers、写入前拦长度与敏感值）。
- **这是协作式锁，不是操作系统保证**：第三方工具若直接 `AppendAllText` 仍可能插写；
  因此纪律要求所有工具都走 `llm.cmd` / 插件工具。

### 5.5 编码约定（Windows 中文环境易踩）

- `log.jsonl` / `status.json` / 渲染物：UTF-8 **无 BOM**、LF。
- **所有 `.ps1` 必须带 UTF-8 BOM**：Windows PowerShell 5.1 对无 BOM 脚本按 ANSI 代码页
  （简体中文为 936）解码，中文会变乱码，甚至乱码字符破坏引号/括号导致整脚本解析失败。
  仓库用 `npm run check`（`scripts/check-ps1-bom.mjs`）守住这条；修复用 `node scripts/add-ps1-bom.mjs`。
  `.cmd` 不能带 BOM（首行 `@echo off` 会失效），改由 `llm.cmd` 内 `chcp 65001` 统一控制台编码。
- 中文写日志优先 `add -FromFile <utf8.json>`，避免长中文经命令行参数传递。

### 5.6 全局纪律的随包模板（1.0.0）

- `$DSH_HOME\disciplines\disciplines.json` v2 的行在 v1 字段（id/title/enabled/file/mode/trigger…）之外增加
  `origin`（`bundled`/`user`）、`distribution`（`core`/`optional`/`embedded`）、`tags`、`version`、
  `installedHash`、`forked`、`removed`；v1 注册表按 user 行读取，保持兼容。`global-sync` 会把无
  `origin` 字段的 v1 旧行按 id 认领为 `bundled`（保留用户既有的 `enabled`/`mode`/`trigger`，只补
  `distribution`/`version`/`tags` 并写入 `installedHash`；正文与模板一致则非 fork，不同则记 `forked:true`）；
  显式写了 `origin:"user"` 的行永不被认领。
- 随包模板由 `Project/template/global-disciplines/manifest.json`（+ `_preamble.md` + 各模块正文）描述；
  正文只通过 `ai_discipline` 的显式动作 `global-sync` 写入 `$DSH_HOME\disciplines\`，`ai-ensure` /
  `install.ps1` 不会偷偷写全局文件。
- 保护规则：首次种子写入 `installedHash`；本地正文哈希仍等于 `installedHash` 才允许随包更新；用户改过
  正文则置 `forked:true` 且永不覆盖。`global-remove` 对 bundled 模块只记墓碑（`removed:true`），
  `global-sync` 不复活，`global-restore` 撤销墓碑并按需从模板补回缺失正文。任何写入前备份到
  `_backup\w5-<stamp>\`；无变化不写、不备份（幂等）。
- `ai_discipline` 的 `global-list` 读取项目 `.ai/placeholders.json`：`MCU`/`TOOLCHAIN` 非空且不是
  `N/A` 时，对尚未启用、未移除的 `embedded` 模块给出 `embeddedHint` 建议（只提示，不自动启用）。
- 修复（1.0.1）：`global-sync` 把期望的全局 `AGENTS.md`（归一化换行后比较）纳入写入判定：文件被改坏或
  删除时先备份再重渲染修复，返回 `agentsChanged`；修复后再次执行幂等（`changed:false`）。
- 修复（1.0.1）：`global-restore` 默认优先复用 `_archive` 中该模块最新的归档正文（保留 `forked`），
  没有归档才回退随包正文；`resetBody:true` 才强制用随包正文覆盖并清 `forked`。返回
  `module.forked` 与 `module.bodySource`（`archive` / `bundle` / `existing`）。

## 6. 工具设计

| 工具 | 作用 | 关键参数 | 主要副作用 | 典型失败 |
|---|---|---|---|---|
| `ai_status` | 接手项目第一步 | `tail`（默认 `maxTail`） | 无（只读） | `.ai/` 不存在 → 提示先 `ai_init` |
| `ai_log` | 追加工作记录 | action/status/summary/files/verification/tags/updates/issue/next/refs | 追加日志、更新状态、重绘 TASKS/HTML/看板/交接 | 超长、枚举非法、blocked 缺 issue |
| `ai_check` | 校验日志与状态 | `sensitive` | 只读 | 必填缺失、ts 倒退、id 重复、JSON 不可解析；§8 纪律漂移；占位符台账：AGENTS.md 残留 `{{...}}` / BUILD_VERIFY 缺失或为空（errors），BUILD_VERIFY 仍是安装器默认句 / 模板 token 与 `.ai/placeholders.json` 键不符（warnings，另附 `placeholders` 报告） |
| `ai_board` | 汇总同级项目状态 | — | 只读（不写 board.md） | 父目录无 `.ai` |
| `ai_init` | 接入/同步当前工作区 | — | 建 `.ai`、升级模板、重渲染 AGENTS.md、刷新看板 | 临时目录/非项目 → 拒绝接入 |
| `ai_discipline` | 纪律增删启停 | list/add/enable/disable/remove/global-* | 写 `.ai/disciplines/` 并重渲染 §8；global-* 重写 `$DSH_HOME/AGENTS.md` | 全局未 migrate、id 非法 |
| `ai_handoff` | 跨会话交接 | read/write/inherit、maxTail | 重生成 `SESSION_BOOT.md` | 项目未接入 |
| `ai_todo` | 待办清单 | list/add/done/update/remove | 写 `todos.json`，重绘 TASKS | id 不存在 |

设计要点：

- **读写分离**：只有 `ai_status` / `ai_board` / `ai_check` 是只读；其余写操作都可回滚（日志只追加、
  状态可重建、渲染物可重生成）。
- **一个动作一个副作用**：`ai_todo` 只管数据，渲染交给统一的 `tasks` 模块，
  避免三个工具各写一份 TASKS.md。
- **工具不猜**：参数非法直接报错并给可用值，不做"尽力而为"的模糊推断。

## 7. 自动钩子与幂等

| 钩子 | 触发 | 动作 | 幂等保护 |
|---|---|---|---|
| `session/created` | 新会话 | 非临时目录执行 `ai-ensure`：缺则接入、模板哈希变化则升级、看板过期则刷新 | 无变化约 0.1–0.2 s 返回；重复执行不产生重复记录 |
| `session/event` | 每个 turn/step | 补齐「恢复会话」场景：8 秒节流后重绘 TASKS/dashboard | 节流窗口内合并；渲染是纯函数，重复写结果一致 |

为什么需要两个钩子：`session/created` 只在新会话触发，插件升级或重启后恢复的旧会话不会触发；
`session/event` 兜底，但每次都跑全量渲染太贵，因此加 8 秒节流。

## 8. 工作流程（用户视角）

### 8.1 新项目接入（一次性）

```
DSH 新建会话（非临时目录）
  → 插件 autoInit（或用户执行 ai_init / Project/ai-ensure.ps1）
  → 生成 .ai/ 全套 + AGENTS.md（generated 区渲染，user 区留空待填）
  → 用户/项目会话在 user 区追加项目事实
```

### 8.2 每个会话（开工 → 收工）

1. **第 0 步**：`ai-ensure`（幂等同步：接入/升级/看板）。
2. **开工**：`ai_status` → 读 phase/focus/blockers/next + 最近 10 条 → `ai_handoff read`（可选）。
3. **过程**：一个逻辑单元一次 `ai_log`（actions: fix/build/diagnosis…），细节进 `.ai/changelog/`，
   summary 只写结论 + 验证数据。
4. **收工**：`ai_log -Action task_done -Status ok` → `ai_check`；blocked/failed 必须带 issue。
5. **交接**：`ai_handoff inherit` 生成给下一个会话的提示词。

### 8.3 计划、风险与待办

```
ai_todo add/done        → 手工待办（todo / doing / done）
ai_todo risk-add        → 风险 + 影响 + 缓解措施（active / resolved）
ai_todo risk-done <id>  → 风险已解决
ai_log                  → active 风险自动合并进 status.blockers
```

0.9.0 起没有 `ai_plan`、`.ai/plan.json` 与 `.ai/PLAN.md`：计划清单由待办承担，风险并入 `todos.json`。
TASKS.html 的待办列表合并三个来源：手工 `todos.json`、`status: todo` 的日志记录、`status.json.next`，
每行标注来源；完成后由日志或勾选自动消失，不回写日志。

### 8.4 跨项目看板与可视化

- 目录约定：`<workspace-parent>\<project>\.ai\status.json` 与 `..\.ai\board.md`。
- 看板只同步：项目名、阶段、焦点、阻塞、下一步、记录数、最后更新、入口链接（G2）。
- `dashboard.html` 与各项目 `TASKS.html` 同一套深色视觉系统；看板是生成物，禁止手改。
- 默认工作区不进跨项目看板，其任务记录在自身根 `TASKS.md`/`TASKS.html`（G2 例外）。

### 8.5 版本发布（维护者视角）

```
改代码 → npm run check → npm test（全量）
  → 更新 CHANGELOG.md（Unreleased → x.y.z）+ README/DETAIL/DESIGN
  → 记录 ai_log(action doc/build) + ai_check
  → git commit（单次）→ tag → npm publish
  → 更新市场 PR 描述 / Pages 介绍页
```

纪律：**提交前必须先有对应日志记录**；提交说明与 summary 可对应（G4/G5）。

## 9. 与其他工具的集成

| 工具 | 接入方式 | 依赖 |
|---|---|---|
| DSH | 原生 bundle（`cordis.patch.yml` + 8 工具） | DSH ≥ 0.2.1 |
| Cursor 3.x / Copilot | 直接读根 `AGENTS.md` | 无 |
| Claude Code / Gemini CLI | 用户级一次性转发（`~/.claude/CLAUDE.md` 一行；Gemini `contextFileName: AGENTS.md`），或 `llm.cmd entries -Publish` 临时落地 | 无 |
| 无 DSH 环境 | `Project/ai-ensure.ps1` + `.ai/llm.cmd`（status/tail/add/check/board/todo/tasks） | Windows PowerShell 5.1 |

全局纪律（`$DSH_HOME/AGENTS.md`，由 `ai_discipline global-*` 管理）随每个会话注入；
项目纪律默认启用即内联进 AGENTS.md §8；声明为按需（`mode: indexed` + `trigger`）的规则只在 §8 保留清单行与"触发前必读"索引，正文留在 `.ai/disciplines/rules/`，`ai_check` 会审计漂移；停用只保留清单行。形态选择：高频红线、违反即事故的规则用 `inline`（常驻），低频、流程性 / 参考型规则用 `indexed`（省常驻 token，但靠模型按 `trigger` 自判去读，无自动加载）；分类指引见 `docs/workflow.md` §7。全局模块无法对单个项目关闭——已知限制。

## 10. 已知限制与风险（审查重点）

| # | 风险 | 影响 | 现状 | 建议 |
|---|---|---|---|---|
| K1 | 脚手架仅 Windows PowerShell 5.1 | macOS/Linux 只有只读工具 | `os: ["win32"]` 显式声明 | 如需跨平台，先做 `llm.ps1` 的 Node 等价物 |
| K2 | 「协作锁」非强制 | 第三方直接写文件可绕过，插写/覆盖 | 锁 + 原子写 + rev | 在 AGENTS.md 声明唯一入口；关键仓库加 CI 校验 |
| K3 | 固定 Token 税 | 每次会话注入 AGENTS.md + status + 最近 10 条 | 未实现懒加载/压缩（U54 提议过） | 先量化：AGENTS.md 约 6–7 KB（视项目 user 区），可按 § 分段注入 |
| K4 | AGENTS.md generated 区被手改会被覆盖 | 用户改动丢失 | 改前备份 10 份 + 无标记冻结 | 文档标注「勿改 generated 区」；差异告警 |
| K5 | 目录耦合：看板依赖父目录 `.ai/` | 单仓独立项目无看板 | 设计如此 | 可接受；`ai_board` 只读不建 |
| K6 | 渲染物频繁重写 | git 噪音、磁盘抖动 | 8 s 节流；`.ai/tasks-enabled` 标记是唯一开关：`install.ps1` 接入时创建一次（`ai-ensure` 为 default-workspace 维护），插件不创建 | 不需要时删标记文件即可停止渲染；仓库可把 `TASKS.html` 加入 `.gitignore` |
| K7 | 中文参数乱码 / PS 脚本按 ANSI 解码 | 日志 summary 变乱码；严重时脚本无法解析 | `llm.cmd` 已 `chcp 65001`；所有 `.ps1` 强制 UTF-8 BOM 并由 `npm run check` 校验 | 长中文改用 `add -FromFile <utf8.json>`；编辑器禁用 "save without BOM" |
| K8 | `.ai/` 默认不入库 | 换机/重装丢失本地历史 | 约定「不入库」 | 需要时用外部备份仓库或显式提交 |
| K9 | locale/icon 只能经 exports 解析 | 归档时不敢移动 | 留根并在 CHANGELOG 说明 | 用 DSH 实机验证 exports 后并入 Runtime/ |

## 11. 审查清单（建议逐条确认）

1. **需求闭环**：R1–R10 是否都能在 §5–§8 找到落点？有无"写了但没实现"的条目？
2. **事实源唯一性**：是否存在 `status.json` 与 `log.jsonl` 冲突时无法裁决的场景？
3. **只追加的边界**：`correction` + `updates` 是否足以表达"撤销、合并、拆分"？
4. **分区安全**：generated 区被手改时的行为（覆盖 + 备份）是否可接受？是否需要 diff 告警？
5. **锁协议**：跨工具（DSH 工具 / llm.cmd / 手工）并发写入的最坏后果是否可恢复？
6. **Token 成本**：AGENTS.md + status + tail 的固定开销是否值得？懒加载的收益/复杂度权衡。
7. **默认工作区特例**：不入看板、根放 TASKS.md 是否会让用户困惑？
8. **纪律作用域**：全局纪律无法按项目关闭，是否会与项目纪律冲突？
9. **失败可见性**：`ai_check` 覆盖了格式，但语义错误（如 summary 与 files 不符）无校验，是否接受？
10. **权限边界**：插件只写工作区内文件；`global-*` 会改写 `$DSH_HOME/AGENTS.md`（备份），
    是否需要二次确认？
11. **发布卫生**：`package.json files`、`.gitattributes`（ps1/cmd CRLF、其余 LF）、
    `npm pack` 44 文件是否包含不该发布的内容？
12. **文档一致性**：README（商店页）、DETAIL（长手册）、DESIGN（本文件）、
    `dsh-ai-collab.html`（介绍页）四份文档的表述是否一致？

## 12. 演进时间线（设计决策的由来）

| 时间 | 版本 | 决策 | 原因 |
|---|---|---|---|
| 2026-11-04 | v1 双框架 | `_AI_Framework` 与 `AGENTS_llm_framework` 并存 | 早期探索，两套规则 |
| 2026-11-04 | v2 | 合并为一套；纪律变命令；状态快照；一行转发；看板 | U5：停止双轨，降低维护成本 |
| 2026-11-09 | 插件化 | 打包成 DSH bundle，全局会话生效 | U8：新工作区自动接入 |
| 2026-11-10 | autoInit + 默认工作区 | 新会话自动 `ai-ensure`；默认工作区独立记账 | U13/U20：不再手动敲安装 |
| 2026-11-11 | 两区 + 冻结 | generated/user 分区；无标记文件不改写 | U23–U26：手写事实被覆盖 |
| 2026-11-17 | 0.4.x | 发布 npm + 市场；脱敏 | U32–U50 |
| 2026-11-20 | 0.4.4 / 0.5.0 | 使用条款/免责声明；0.5.0 加 `lock.js` + `atomic.js` + `rev`，测试 25 个 | U52–U55：并发加固 |
| 2026-11-23 | 0.5.0 | 纪律模块化（全局/项目）+ `ai_handoff` | U56–U59 |
| 2026-11-27 | 0.6.0 | `ai_plan`；TASKS.html/dashboard 可视化 | U61–U64：计划与风险落地 |
| 2026-11-27 | 0.7.x | 根目录策略；自动重绘；README 商店页；脱敏 | U67–U75 |
| 2026-11-30 | 0.8.0 | 待办清单 + 派生待办；日志上限放宽；布局归档 Runtime/Project/Docs | U79–U81 + 本轮归档 |

## 13. 术语表

| 术语 | 含义 |
|---|---|
| 接入（adopt） | 给工作区建 `.ai/`、渲染 AGENTS.md、挂看板 |
| 记录（record） | `log.jsonl` 的一行，代表一次工作动作 |
| 快照（status） | `status.json`，当前状态的覆盖式视图 |
| 纪律（discipline） | 可开关的规则文本，注入 AGENTS.md §8 |
| 接棒（handoff） | 把上下文压缩成提示词交给下一个会话 |
| 看板（board） | 父目录下汇总多项目状态的生成物 |
| 冻结（frozen） | 无分区标记的 AGENTS.md，自动流程不改写 |
