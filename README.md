# dsh-ai-collab

[![ci](https://github.com/ZhuYw3927/dsh-ai-collab/actions/workflows/ci.yml/badge.svg)](https://github.com/ZhuYw3927/dsh-ai-collab/actions/workflows/ci.yml)

![dsh-ai-collab：一个项目记忆，所有 AI 工具共享](https://raw.githubusercontent.com/ZhuYw3927/dsh-ai-collab/main/docs/preview.png)

**中文** | [English](README.en.md)

一个 [DeepSeek Harness](https://github.com/deepseek-ai) 插件，给任意项目加一层**与项目无关的 AI 协作层**，围绕两个东西：

- `AGENTS.md` —— 项目根目录的唯一入口文件（事实：构建/烧录命令、硬性约束、只读目录）；
- `.ai/` —— 一个隐藏目录，放只追加的工作日志、当前状态快照、JSON Schema 与归档。

要点：在这个仓库里干活的任何 AI 工具（DSH、Claude Code、Cursor、Copilot、Codex）读写的都是同一份进度，而不是每个会话从零重新认识项目。

> **可视化介绍：** <https://ZhuYw3927.github.io/dsh-ai-collab/>

> 状态：**1.0.1，实验性**。已发布到 npm：[`dsh-ai-collab`](https://www.npmjs.com/package/dsh-ai-collab)，并收录在社区插件市场 —— 已知限制见[文末](#已知限制)。

## 它能做什么

| 能力 | 落在哪 | 为什么重要 |
|---|---|---|
| 唯一入口文件 | `AGENTS.md` | 所有 AI 工具读到同一份事实：构建/烧录命令、约束、只读路径 |
| 只追加工作日志 | `.ai/log.jsonl` | 进度跨会话保留；已有行永不改写 |
| 当前状态 | `.ai/status.json` | 阶段、焦点、阻塞、下一步，一份覆盖式快照 |
| 待办与风险 | `.ai/todos.json` + `ai_todo` | 待办（`todo` / `doing` / `done`）与风险（`active` / `resolved`）统一在一处；渲染时自动合并 `status: todo` 日志记录与 `status.json` 下一步 |
| 任务清单视图 | `TASKS.html`、`.ai/TASKS.md` | 自动渲染的 HTML（宽屏表格、窄屏卡片）+ markdown 归档 |
| 跨项目看板 | `../.ai/board.md`、`../.ai/dashboard.html` | 不打开项目也能看到同级所有项目的状态 |
| 纪律 | 全局模块 + `.ai/disciplines/` | 规则真正被注入提示词，而不只是写下来 |
| 交接 | `.ai/SESSION_BOOT.md` | 把会话交接给另一个 AI 工具或另一台设备 |

## 界面预览

`TASKS.html` —— 待办表格、计划面板、带筛选标签与 `/` 搜索的工作日志表
（宽度小于 1040 px 时同样的行变成卡片，保留每一列的标签）：

![由 .ai/ 渲染的 TASKS.html](https://raw.githubusercontent.com/ZhuYw3927/dsh-ai-collab/main/docs/shots/tasks.png)

`dashboard.html` —— 跨项目看板：项目/记录/阻塞计数器、当前阻塞、每个项目的趋势，以及能跳到各项目 `TASKS.html` 的概览表：

![跨项目看板](https://raw.githubusercontent.com/ZhuYw3927/dsh-ai-collab/main/docs/shots/dashboard.png)

## 环境要求

| | |
|---|---|
| DeepSeek Harness | `0.2.1+`（在 `0.2.2-rc.3` 上测试；本插件面向的 `dsh`/Cordis 插件 API） |
| Node.js | >= 20（Electron 内置的 Node 也可以） |
| 操作系统 | 目前**仅 Windows 10/11**（脚手架依赖 Windows PowerShell 5.1；只读工具跨平台，但 macOS/Linux 未支持也未测试） |

## 安装

**方式 A —— Creator 模式（推荐）**

```
plugin_manager
  action: install_bundle
  target: <本包绝对路径>
```

**方式 B —— 命令行**

```powershell
dsh plugin --profile desktop add "F:\path\to\dsh-ai-collab"
# 然后把 "dsh-ai-collab" 追加到 dsh.profile.bundles
#   %USERPROFILE%\.dsh\profiles\desktop\package.json
```

**方式 C —— 本地绝对路径（旧方式，不推荐）**

旧版宿主接受在 profile 补丁里写一行绝对路径。当前版本下这种方式挂载不可靠，请用上面的 bundle 安装；补丁形式只为隔离调试保留：

在 `$DSH_HOME/profiles/desktop/cordis.patch.yml` 中加入：

```yaml
- insert:
    - id: ai-collab
      name: F:\path\to\dsh-ai-collab\Runtime\index.js
      config:
        autoInit: true
```

补丁加载会把绝对路径转成 file URL，因此不需要 pnpm install。删除这段即可回滚。

重启应用。该 profile 的会话（GUI 使用 `desktop`）随后就能看到下面的工具。

## 仓库结构

| 路径 | 内容 |
|---|---|
| `Runtime/` | 插件本体：`index.js`、`lib/`、`cordis.patch.yml`；`package.json#main` 指向这里 |
| `Project/` | 工作区脚手架：`install.ps1`、`ai-ensure.ps1`、`ai-init.ps1`、`AGENTS*.template.md`、`placeholders.sample.json`、`template/` |
| `docs/` | 随包发布的文档与截图：`DESIGN.md`（设计评审）、`DETAIL.md`（使用手册）、`CHANGELOG.md`、Pages 落地页、本文件的配图 |
| `locale/` · `icon.svg` | 展示元数据，由 `package.json#exports` 引用 |
| `test/` · `scripts/` · `.github/` | 测试、维护脚本、CI |
| `worklog/` | 内部工作记录（审查清单、优化计划、架构对比）：只在本地与外部备份，不进插件仓库 |
| `.ai/` · `AGENTS.md` · `TASKS.html` | 本仓库的协作层（日志 / 状态 / 纪律）：本地生成并做外部备份，不进插件仓库、不随包发布 |

插件里的 `PKG_ROOT` 从 `Runtime/index.js` 解析包根，因此脚手架固定按 `Project/ai-ensure.ps1` 查找。

## 插件市场

发布与提交流程见 `worklog/MARKET.md`（内部工作记录，不进插件仓库）：npm 发布、awesome-dsh-plugin PR（社区市场目录），以及可选的、由 `scripts/make-market-index.mjs` 生成的自托管 format-1 索引。

## 配置

`config` 的键按原样读取（**暂时没有 `Config` schema**，不做类型校验）；全部可选：

| 键 | 默认 | 含义 |
|---|---|---|
| `autoInit` | `false` | 会话创建时，如果不是临时/系统目录，就在会话工作目录跑 `ai-ensure`：生成 `.ai/`、刷新 `AGENTS.md` 与看板 |
| `maxTail` | `10` | `ai_status` 返回多少条最近日志 |
| `initScript` | 包内 `Project/ai-ensure.ps1` | 覆盖 ensure 脚本 |

## 工具

| 工具 | 作用 |
|---|---|
| `ai_status` | 读 `.ai/status.json` + 最近 N 条日志（开工第一步） |
| `ai_log` | 向 `.ai/log.jsonl` 追加一条；枚举非法直接拒绝，`blocked`/`failed` 必须有 `issue`；同时刷新 `status.json`、同级看板、`TASKS.html` 与 `.ai/SESSION_BOOT.md`；`updates:"<旧 id>"` 标记旧记录被取代 |
| `ai_check` | 校验每条记录：必填字段、枚举、时区、`ts` 单调、`id` 唯一、长度上限（`summary` ≤ 600、单行 ≤ 2000 字符）；并审计 §8 纪律清单是否漂移 |
| `ai_board` | 只读汇总同级项目的 `.ai/status.json` |
| `ai_init` | 确保工作区就绪：缺则生成、过期则刷新 `.ai/`/`AGENTS.md` 与看板（幂等） |
| `ai_discipline` | 列出/新增/启用/停用/删除项目纪律；迁移与开关 `$DSH_HOME` 下的全局纪律模块 |
| `ai_handoff` | 读取或重写跨会话交接包（`.ai/SESSION_BOOT.md`），并返回一段继承提示词 |
| `ai_todo` | 待办与风险：`list` / `add` / `done` / `update` / `remove`，以及 `risk-list` / `risk-add` / `risk-done` / `risk-remove`；active 风险自动并入 `status.json` 的 `blockers` |

## `ai_init` 会生成什么

```
<项目根>
├─ AGENTS.md              ← 唯一可见文件（事实 + 纪律入口）
└─ .ai\
   ├─ llm.ps1, llm.cmd    ← 命令行：status / tail / add / check / entries / archive / board / doctor
   ├─ log.jsonl           ← 只追加，UTF-8 无 BOM，LF
   ├─ status.json         ← 当前状态（覆盖式，`rev` 自增）
   ├─ SESSION_BOOT.md     ← 跨会话交接包（按需重新生成）
   ├─ disciplines\        ← 项目纪律注册表 + rules\*.md
   ├─ LOG_FORMAT.md, SECURITY.md, schema\log.schema.json
   ├─ changelog\          ← 版本级文档 + 补丁引擎
   ├─ todos.json          ← 待办清单（todo / doing / done）
   ├─ todos.json          ← 待办与风险（active 风险并入 status.blockers）
   ├─ TASKS.md            ← 任务清单 + 工作日志（markdown 归档）
   ├─ entries\            ← 转发文件母版（按需发布）
   └─ _archive\
```

记录格式（一行一个 JSON 对象）：

```json
{"id":"...","ts":"2026-11-04T17:10:00+08:00","tool":"claude-code","actor":"ai",
 "action":"fix","status":"ok","summary":"改了什么 + 结果",
 "files_modified":["src/a.c"],"verification":"rebuild 0/0, Code=78106"}
```

`status` ∈ `ok|partial|blocked|todo|failed`；`action` ∈ `task_start|task_done|fix|diagnosis|build|commit|doc|review|rollback|correction|maintenance|handoff`。

之后状态变了？追加一条带 `updates:"<旧 id>"` 的记录即可：旧行保留在日志里，而 `TASKS.md` / `TASKS.html` 只显示这条链最新的状态。

## 升级（安装之后）

bundle 是挂载进 profile 的 npm 包。宿主只在启动时加载，没有 HMR/watch，因此**代码改动必须重启才生效**。

1. 先改 `package.json` 的 `version`（例如 `0.2.0` → `0.2.1`），便于确认线上到底是哪一版。
2. 从同一路径（或新版本路径）重新安装：`dsh plugin --profile desktop add "F:\path\to\dsh-ai-collab"`，或在 Creator 模式再跑一次 `install_bundle`。
3. 重启应用。该 profile 的每个会话下一轮就会用新代码。
4. 已有项目保留各自复制出来的 `.ai/` 文件。下一次 `ai-ensure`（或调用 `ai_init`）发现框架 hash 变了，会自动刷新 `.ai/` 与 `AGENTS.md`；没再打开过的项目则停留在旧副本。
5. 全局 `$DSH_HOME/AGENTS.md` 与本 bundle 无关：改完后下一个请求立即生效，无需重启。

## 验证安装

`$DSH_HOME/logs` 下有两个只追加的文件，记录启动时实际发生了什么：

```powershell
Get-Content "$DSH_HOME\logs\ai-collab-boot.log" -Tail 3     # version=… autoInit=… home=env|homedir
Get-Content "$DSH_HOME\logs\ai-collab-tools.log" -Tail 3   # tools=ai_status,… spec=file:///…/app.asar/…
```

- 出现新的 boot 行，说明 `apply()` 在本进程跑过。
- 出现 `tools=` 行，说明八个工具都注册成功；`spec` 显示 `@deepseek-ai/dsh-tools` 从哪里加载。
- `load-failed` / `register-failed` 行会带上具体的解析错误。

插件是从 `app.asar` 之外挂载的（`link:`/绝对路径），因此裸的 `@deepseek-ai/dsh-tools` 说明符解析不到；它改为从宿主真实的 `app.asar` 路径加载（见 `index.js` 的 `asarRoots()`）。`DSH_HOME` 从宿主环境读取，从资源管理器启动应用时可能不存在 —— 这时插件回退到 `~/.dsh`（`home=homedir`）。

## `AGENTS.md` 的两个区：自动生成 vs 项目自有

`AGENTS.md` 被分成两个带标记的区：

```
<!-- dsh-ai-collab:generated:start -->   … 模板维护（路由、权限、命令） …
<!-- dsh-ai-collab:generated:end -->

<!-- dsh-ai-collab:user:start -->        … 项目事实、采样数据、分析方法、决策 …
<!-- dsh-ai-collab:user:end -->
```

- 只要工作区有 `.ai/tasks-enabled`，`ai_log`（以及 `ai_init`/`ai-ensure`）就会刷新任务清单（根 `TASKS.html`、markdown 归档 `.ai/TASKS.md`）。
- 重渲染**只替换自动生成区**。项目自有区（以及两个区之外的内容）**逐字节保留**；`placeholders.json`、`log.jsonl`、`status.json` 永远不会被改动。
- **没有**分区标记的文件视为项目自有，永远不会被改写；渲染出的参考版本写到 `.ai/AGENTS.generated.md`。旧式单行标记文件同样被冻结。
- 只支持显式迁移：
  - `-ForceAgents` —— 重建自动生成区，并把整个旧文件内容搬进项目自有区（不删内容）；
  - `-ResetAgents` —— 丢弃旧内容、写入模板（破坏性，需显式执行；旧文件先备份到 `.ai/backups/`）。

## 纪律：全局模块与项目规则

### 全局（`$DSH_HOME`）

- `$DSH_HOME/AGENTS.md` 仍是 DSH 注入每个会话的那个文件。`ai_discipline` 的
  `action:"global-migrate"` 会把它拆成 `$DSH_HOME/disciplines/g0.md … gN.md` 加
  `$DSH_HOME/disciplines/disciplines.json`，然后把 `AGENTS.md` 重写成**一行标记 + 原文，逐字节一致**。
  不会删除任何内容；动手前先写一份带时间戳的副本。
- `global-list` / `global-enable` / `global-disable` / `global-add` / `global-remove` 管理这些模块。
  每次变更都会只用已启用的模块重渲染 `AGENTS.md`。
- 停用全局模块是真实生效的：文本从注入文件里消失。它不能按项目覆盖，因为 DSH 无条件注入全局文件。
- **随包全局纪律**：插件带一份随包模板（`manifest.json` + `_preamble.md` + 模块正文）。`ai_discipline`
  的 `action:"global-sync"` 才会把模板同步进 `$DSH_HOME/disciplines/`（`core` 默认启用、`optional`/`embedded`
  默认停用；正文未改才随包更新，用户改过即标记 `forked` 不再覆盖；写入前自动备份；无变化不写）。
  `global-sync` 还会重算期望的 `$DSH_HOME/AGENTS.md`：被改坏或删除时先备份再重渲染修复（仅换行差异不算漂移），
  修复后再次执行幂等。`global-restore` 撤销随包模块的移除墓碑（`global-remove` 对随包模块留墓碑并归档正文，
  `global-sync` 不会复活它）：默认优先复用 `_archive` 里该模块最新的归档正文（保留 `forked`），没有才回退随包
  正文；`resetBody:true` 才强制用随包正文覆盖并清 `forked`。返回 `module.forked` 与 `module.bodySource`
  （`archive` / `bundle` / `existing`）。`global-list` 的 `bundled` 字段报告模板是否在包内、已同步的哈希与
  是否有待同步更新。
- 全局模块也可设 `mode:"indexed"`（只留索引行，`启用·按需`）；全局与项目纪律的索引一起出现在
  `AGENTS.md` §8 的「按需纪律」区块。

### 常驻红线 + 按需手册

出厂全局纪律分两层，兼顾安全底线与 token 开销：

- **随包 12 条模块**：`core`（G0–G6，7 条）默认启用并直接写入 `$DSH_HOME/AGENTS.md`——第 0 步初始化、
  只读与权限、Git 与回滚底线、外部数据不可信、不确定先问、拒绝迎合、对齐与验证闭环；`optional`
  （G7 参照工程优先、G8 不得擅自扩权、G9 结构对齐、G11 生成物署名）与 `embedded`（G10 不直调底层）默认停用，
  需要时用 `global-enable` 启用（G8/G9 为 `indexed`，只在 §8 留索引行；项目声明 MCU/工具链时
  `global-list` 会对未启用的 `embedded` 模块给出 `embeddedHint` 提示，不会自动启用）。
- **按需**（项目内 `.ai/docs/rules-full.md`，只有主动读取才花 token）：旧 G2/G4/G5/G7/G9–G11 的细则、
  敏感数据与硬性边界，以及嵌入式 E1–E4（硬件事实与 ABI、中断与寄存器、烧录红线、上板证据）。
  常驻第 6 条会在复杂/长期/硬件任务前指向它。
- 安装时 `Project/install.ps1` 把该手册复制到 `.ai/docs/rules-full.md` 并随框架更新
  （模板：`Project/template/.ai/docs/rules-full.md`）；文件开头的对照表说明旧 G 编号去了哪里。
- 被拆出的旧模块在 `$DSH_HOME/disciplines/_backup/` 留有副本；`ai_discipline global-list` 显示全部随包模块（G0–G11）与各自启用状态。

### 项目（`.ai/disciplines/`）

- 注册表：`.ai/disciplines/disciplines.json`；规则正文：`.ai/disciplines/rules/<id>.md`。
- `ai_discipline action:"add" | "enable" | "disable" | "remove"` 修改注册表并重渲染工作区。
  `AGENTS.md` 的 **§8**（自动生成区）列出所有全局模块（G0…，只读）和所有项目规则（P-…）。
  每条**已启用**项目规则默认内联进 §8（`mode:"inline"`），从而进入该项目的提示词；声明 `mode:"indexed"` + `trigger` 的低频规则只在 §8 留索引行，正文留在 `rules/`，由 `trigger` 提示模型触发前必读；停用的规则只保留表格行。形态怎么选见 `.ai/docs/workflow.md` §7。
- `ai_check` 会对照注册表审计 §8 并报告漂移：已启用却没内联、已停用却还内联、注册表读不出来。
- 原始格式刻意保持朴素：任何人可以直接编辑注册表或规则文件，下一次 `ai-ensure` / `Project/install.ps1` 渲染就会生效。

## 安全

- 日志**只追加**；更正也是新记录（`action:"correction"`），永不改写。
- `autoInit` **只**写项目型工作目录，绝不写 `%TEMP%` 或只读目录。
- 日志里不应出现凭据；`.ai/` 下的 `SECURITY.md` 说明敏感值该放哪（`.ai/private/`）。
- 脚手架就是普通的 PowerShell 脚本，可以自己读：`Project/ai-init.ps1` → `Project/install.ps1` → `Project/template/.ai/`。
- **任务清单在插件内部渲染**（`lib/tasks.js`）；插件从不执行工作区自带的 `.ai/llm.ps1`，因此克隆一个恶意仓库再写日志，不会执行它的代码。

## 并发与文件保护

- `lib/atomic.js` 先写同目录临时文件、`fsync`、再 rename（遇 `EPERM`/`EBUSY`/`EACCES` 重试），读者不会看到写了一半的 `status.json`、`TASKS.html` 或 `SESSION_BOOT.md`。
- `lib/lock.js` 是跨进程锁（`openSync(path, 'wx')`），30 秒视为陈旧，15 秒超时。
  `ai_log` 在追加**和**状态更新期间持有 `.ai/.log.lock`；`status.json` 带一个每次写入自增的 `rev`。
- 刷新 `TASKS.html` / `.ai/TASKS.md` 时持有 `.ai/.tasks.lock`；`SESSION_BOOT.md` 原子写入。
- `Project/template/.ai/llm.ps1` 在 PowerShell 侧做了对应实现：`Write-TextAtomic`（临时文件 + `File.Replace`），`add`、`tasks`、`board`、`archive` 外包 `Enter-ProjectLock` / `Exit-ProjectLock`；`archive` 发现复制期间日志增长就会中止。
- `Project/install.ps1` 原子写 `AGENTS.md`，任何改动前先备份到 `.ai/backups/AGENTS.<stamp>.md`（保留最近 10 份）。
- 边界：这是本插件与 `.ai/llm.cmd` 之间的**协作式**锁，不是操作系统级保证。无视锁的编辑器仍可能竞争。`initScript` 属于可信配置 —— 永远不要指向不可信代码。

## 卸载

1. 从 `dsh.profile.bundles` 中移除 `dsh-ai-collab`（或把该行设成 `enabled: false`），然后重启。
2. 可选：从 profile 里删掉包（`dsh plugin --profile desktop remove dsh-ai-collab`）。
3. 各项目的 `.ai/` 都是普通文件，随时可删。

## 全局纪律（用户级）

本 bundle 提供的是工具与工作区脚手架，不是一个用户级指令文件。想在每个会话都获得强制的“第 0 步”行为，有两条路：

- **新机器**：用 `ai_discipline` 的 `global-add` 逐条建立 —— `$DSH_HOME/AGENTS.md` 不存在时插件会直接生成并备份；也可以从一台已配置的机器复制该文件。
- **已有 `AGENTS.md`**：调用 `ai_discipline` 的 `action:"global-migrate"`。它会先备份文件，拆成 `$DSH_HOME/disciplines/gN.md` + `disciplines.json`，再把 `AGENTS.md` 重写成“一行标记 + 原文（逐字节一致）”。之后用 `global-disable` / `global-enable` 逐个开关小节。

## 更新日志

### 0.9.2 新增

- **工具数更正。** 实际注册 8 个工具（0.8.x 为 9 个，0.9.0 移除 `ai_plan`），此前文档误写为 7，已统一修正为 8。

- **详情页只保留官方仓库地址。** README 与文档里不再出现协作层备份仓库等私有仓库地址，
  统一写成“外部备份”；并新增项目纪律 `P-release-sanitized`，约束后续发布与分发脱敏。
- **任务清单预览图更新。** `docs/shots/tasks.png` 换成本轮之后的 `TASKS.html`（无计划段、含风险面板）。

### 0.9.1 新增

- **修复：** 模板 `.ai/docs/rules-full.md` 之前被 `.gitignore` 的 `.ai/` 规则忽略而没进仓库（新克隆会缺手册），
  ignore 规则改为只匹配仓库根的 `/.ai/`；同时去掉该文件里的本机路径示例。

### 0.9.0 新增

- **移除 `ai_plan`。** 0.8.x 的 `plan.json`/`PLAN.md` 与“计划 / 检查清单 / 风险”三块面板一并删除：
  计划清单由 `ai_todo` 的待办承担，风险并入 `.ai/todos.json`（version 2，`risk-add` / `risk-done`），
  active 风险仍自动合并进 `status.json` 的 `blockers`。工具数 9 → 8。
- **插件仓库瘦身。** `.ai/`、根 `AGENTS.md`、`TASKS.html` 与内部工作记录不再提交进本仓库，
  改由本地与外部备份保留；`docs/` 只保留随包发布的文档，
  `npm pack` 不会再带出协作层与工作记录。
- **历史脱敏。** 仓库历史用 `git filter-repo` 重写，移除上述内部路径与本机路径字符串。
- **测试 46 → 46。** 删除 14 个 plan 用例、新增 1 个风险用例，其余随工具移除同步调整。

### 0.8.2 新增

- **详情页改为中文。** 插件详情页直接渲染本 README，因此把本文件改写为中文；原英文版保留为 [`README.en.md`](README.en.md)，两个文件顶部可互相切换。
- **本仓库的协作层入库。** 仅限本仓库，`AGENTS.md` §8 增加项目纪律 P-git-backup-logs：`.ai/log.jsonl`、`status.json`、`TASKS.md`、`todos.json`、`placeholders.json`、`disciplines/` 与根 `AGENTS.md`、`TASKS.html` 随 git 备份；`.ai/_archive/`、`.ai/tmp/`、`.ai/private/` 与框架生成物仍不入库。其余工作区没有授权仍禁止入库。
- 测试：**59**（不变）。

### 0.8.1 新增

- **仓库归档。** `Runtime/` 放插件（`index.js`、`lib/`、`cordis.patch.yml`），`Project/` 放工作区脚手架（`install.ps1`、`ai-ensure.ps1`、`ai-init.ps1`、模板），`docs/` 放文档与截图。`package.json`（`main` / `exports` / files）同步；`PKG_ROOT` 从 `Runtime/` 解析包根。
- **审查加固。** 0.8.0 审查修复（`worklog/FIXES-0.8.1.md`）：所有 `root` 参数限定工作区、锁释放校验持有者、`apply_patches` 拒绝路径越界、两个后端都严格拦截敏感值、`initScript` 校验、spawn 超时。0.8.1 复审又补了 N1（不属于自己的锁绝不删除）、接入时创建标记、`rev` / 敏感检查对齐。
- **编码修复。** 所有 `.ps1` 带 UTF-8 BOM，`npm run check` 强制校验：中文 Windows 上 PowerShell 5.1 会按 936 代码页解码无 BOM 脚本，导致中文乱码甚至解析失败。
- 测试：**59**。

### 0.8.0 新增

- **真正的待办，而不只是历史。** `.ai/todos.json` 加 `ai_todo` 工具（以及 `.ai/llm.cmd todo`）维护 `todo` / `doing` / `done` 的手工条目。渲染时还会从 `status: todo` 日志记录和 `status.json` 下一步派生条目，日志里完成相关工作后清单会自动更新，不必手改。
- **日志上限放宽。** 单条 `summary` 放宽到 200 词 / **600 字符**（原 200），单条记录 **2000 字符**（原 1500）—— 工具、`llm.ps1`、`schema/log.schema.json` 与 `LOG_FORMAT.md` 保持一致。
- **陈旧状态折叠。** 追加带 `updates:"<旧 id>"` 的记录后，任务清单只显示该链最新状态，日志仍保留每一行（只追加规则不变）。
- **详情页读取 README。** 未设 `meta.detail` 时，市场/详情页回退到本文件；本文件按产品页顺序组织（能力 → 截图 → 安装 → 工具 → 更新日志）。
- 测试：**54**。

更早的版本（0.7.x / 0.6.0）见 [docs/CHANGELOG.md](docs/CHANGELOG.md)。

## 开发

```powershell
npm run check     # node --check Runtime/index.js + Runtime/lib/*.js，并校验 .ps1 的 BOM
 npm test          # 全量用例：工具契约、配置、任务渲染、AGENTS.md 保留、原子写/锁/纪律/交接/待办与风险
npm pack --dry-run
```

## 已知限制

- 已对照随包发布的 `@deepseek-ai/dsh-tools` 契约（`0.2.2`）验证：参数使用属性映射 DSL、`output.render` 返回内容块数组、会话工作区通过 `ctx.get('workingDirectory', false)` 宽松解析并以 `process.cwd()` 兜底。若你改这些部分，仍建议在自己的 DSH 构建里跑一遍自检。
- `ai_init` / `autoInit` **仅 Windows**（依赖随系统带的 PowerShell 5.1）；bundle 声明 `"os": ["win32"]`，macOS/Linux 暂不支持。在其它平台上脚手架工具会返回 `unsupported-platform`，而不是静默失败。
- 配置值只在进程内归一化（还没有 schemastery `Config`）；非法值会在 `$DSH_HOME/logs/ai-collab-config.log` 留下警告。
- 没有分区标记的旧 `AGENTS.md` 按设计被冻结；需要迁移时显式用 `-ForceAgents` 或 `-ResetAgents`。
- 全局纪律开关会重写 `$DSH_HOME/AGENTS.md`。只有在 `global-migrate` 生成标记 + `disciplines/` 目录后才可用；对不存在的模块执行 `global-enable` 会被拒绝。全局模块无法只对单个项目停用 —— DSH 无条件注入该文件。
- 项目 `AGENTS.md` 的 §8 由 `ai-ensure` / `Project/install.ps1` 刷新；在没有触发渲染时新增的规则，要等下一次 `ai_init`、`ai_discipline` 变更或会话启动才出现。
- 锁是协作式的（插件 + `.ai/llm.cmd`）；外部编辑器不会被阻止。
- Claude Code / Gemini CLI 的转发文件只是 `.ai/entries/` 下的母版；需要自动发现时用 `.ai\llm.cmd entries -Publish` 发布。
- 发布流程尚未自动化 —— 见 `worklog/PUBLISH.md`。

## 许可

MIT —— 见 [LICENSE](LICENSE)。MIT 允许商用。

- [免责声明](docs/DISCLAIMER.md) —— 软件按“原样”提供，不附带任何担保；使用前请备份工作区并审查生成的改动。
- [非商业请求](docs/NONCOMMERCIAL-NOTICE.md) —— 作者请求优先用于非商业用途。这是**请求，不是许可条件**：MIT 仍然授予商业权利，该声明不增加任何限制。
