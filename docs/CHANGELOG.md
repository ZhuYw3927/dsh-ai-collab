# Changelog

## 1.0.1 (2026-12-18)

- Fix (H1′): `ai_todo` 重新声明 `risk-list` / `risk-done` / `risk-remove`（1.0.0 的 action enum 里没有它们、分派分支误留在 `ai_discipline`，实机 `ai_todo risk-list` 报 “需要 id”）；`ai_discipline` 里的 risk-* 死分支已删除。
- Fix (H3′): `appendRecord` 重算 `status.blockers` = 人工条目 ∪ active 风险标题；曾登记为风险（`todos.json` 的 risks 或 `tags:['risk']` 日志中的 新增/解决/移除 标题）但当前不再 active 的标题会从旧 blockers 中剔除；active 为空时也会收敛。
- Fix (H4′): `global-sync` 把期望的全局 `AGENTS.md`（归一化换行后比较）纳入写入判定：被改坏或删除时先备份再重渲染修复，返回 `agentsChanged`；修复后二次执行幂等。
- Fix (H5′): `global-restore` 默认优先复用 `_archive` 中该模块最新归档正文（保留 `forked`），无归档才回退随包正文；新增参数 `resetBody:true` 强制用随包正文覆盖并清 `forked`；返回 `module.forked` 与 `module.bodySource`（`archive` / `bundle` / `existing`）。
- Fix (H8′/H9′/H10′): 安装器的前置门禁：`BUILD_VERIFY` 缺省时在内存从 `BUILD_CMD` 派生（缺/空才派生、不覆盖已有值、不回写 `placeholders.json`、TODO 不伪造）；渲染前校验必需占位符（缺/空/残留 token → 非 0 退出、旧 AGENTS 与 framework-hash 不变，`-AllowPlaceholderDefaults` 只放行 BUILD_VERIFY 默认句）；§4/§5 实质降级（命令→默认句/空/TODO/字面 token）默认中止并需 `-AllowSectionLoss`；新增 `-DryRun` 只输出计划。
- Fix (K1/K2): `ai-ensure` 的 `agentsUpdated` / `changed['agents']` 改为按调用前后 `AGENTS.md` 的真实哈希回填（不再用 `needAgents` 推断）；安装输出将随 generated 区更新移出 `AGENTS.md` 的旧 §4 行与去向。
- Docs (H7′): README / README.en / docs/DESIGN 的全局纪律（G0–G11 的 distribution 与 default）与 `global-sync` / `global-restore` 语义刷新；W5 设计稿标记已实现。
- Test: 新增 `test/tool-actions.test.mjs`（action enum ↔ execute 分派一致性、ai_todo 风险动作、blockers 重算）与 `global-sync`/`global-restore` 修复用例；71 → 74。
- Version: 1.0.1 (`package.json`).

## 1.0.0 (2026-12-16)

- Feat (1.0.0, W5 A+B): global discipline modules can be distributed with the plugin. `disciplines.json`
  v2 rows gain `origin` (`bundled` / `user`), `distribution` (`core` / `optional` / `embedded`), `tags`,
  `version`, `installedHash`, `forked`, `removed`. `ai_discipline` adds two explicit actions:
  `global-sync` merges the bundled manifest into `$DSH_HOME\disciplines\` (new `core` modules start
  enabled, `optional` ones disabled; bodies are seeded once and only refreshed while their content
  still matches `installedHash`; user edits set `forked:true` and are never overwritten; a second run
  with nothing new writes nothing; every write is backed up in `_backup\w5-<stamp>`), and
  `global-restore` clears a bundled module's tombstone. `global-remove` on a bundled module keeps a
  tombstone row (`removed:true`, `enabled:false`) so `global-sync` never resurrects it. `global-list`
  reports the new row fields plus `bundled {present, manifestVersion, hash, synced, pendingUpdate}`.
  `global-sync` also adopts v1 rows (no `origin`) as bundled while keeping their `enabled`/`mode`/`trigger`;
  `global-list` adds `embeddedHint` when the project's placeholders declare an MCU/toolchain and an
  `embedded` module is not enabled yet (hint only, never auto-enables).
- Feat (C): the bundled manifest now ships `Project/template/global-disciplines/` (manifest +
  `_preamble.md` + g0–g11 bodies, all generic, no machine paths); first adopt notifies nothing is
  overwritten: bodies identical to the bundle are not forked, different ones are marked `forked:true`.
- Feat: indexed global modules render as an index only (`启用·按需`, `### 按需纪律` block in
  `$DSH_HOME\AGENTS.md` / §8 table), matching the project-rule behavior.
- Test: +5 tests (`test/global-bundled.test.mjs`): merge defaults, seed/idempotent/update/fork,
  tombstone + restore, indexed render, v1-row adoption; 63 → 68.
- Version: 1.0.0 (package.json).
- Fix: the AGENTS template §5 restores the release-gate line `{{CONSTRAINT_3}}` and adds
  `- 版本文件：{{VERSION_FILE}}` so both placeholders stay resident instead of silently unused; the
  repo budget `.ai/agents-budget.json` drops `total_bytes` (only `template_bytes` / `user_bytes`).
- Feat: `scripts/scan-pack.mjs` (also `npm run pack:scan`) is the release gate: `npm pack --dry-run`
  file allowlist (rejects workspace `.ai/`, `worklog/`, `AGENTS.md`, `TASKS.html`, `disciplines.json`)
  plus a real tarball unpack scan for local paths, host name, `DSH_HOME`, repo root, tokens and private
  keys (`--deny <regex>` for extra strings); exit 0/1/2; temp files cleaned. `docs/build-release.md`
  steps 2 and 5 point at it.
- Test: +16 tests for the slim script (10), the placeholder audit (4) and the pack gate (2), 47 → 63.
- Fix: `.ai/scripts/slim-agents-user.mjs` no longer overwrites an existing `.ai/docs/project-overview.md`:
  it refuses (exit 5) unless `--append-overview` (timestamped section appended, old text untouched) or
  `--replace-overview` (backup, then full rewrite) is given; supports a protected
  `<!-- dsh-ai-collab:user-contract:start --> … end -->` block kept verbatim in the user region; a
  post-write self-check rolls back on failure (exit 6); dry-run also lists kept/moved headings.
- Feat: `ai_check` audits the placeholder ledger: unresolved `{{...}}` in AGENTS.md and missing/empty
  `BUILD_VERIFY` are errors; `BUILD_VERIFY` still equal to the installer default sentence and template
  tokens missing from / unused in `.ai/placeholders.json` are warnings (`warnings` + `placeholders` report).
- Doc: AGENTS template user-region footnote now matches the slim fact card; `docs/agents-slimming.md`
  documents protection segments, the overview flags and script exit codes.
- Fix: `framework-hash` now also covers the global discipline registry
  (`$DSH_HOME\disciplines\disciplines.json`), so adding or editing a global discipline re-renders every
  project's §8 on its next `ai-ensure` instead of only the current repo.
- Fix: merging `AGENTS.md` now preserves the original file's line-ending style (a CRLF file stays CRLF),
  so the user region is byte-identical after a template upgrade.
- Doc: `docs/workflow.md` documents the extended `framework-hash` and the byte-preserving merge.
- Doc: the AGENTS template §6 row 项目事实与决策 now points to `.ai\docs\project-overview.md` (the resident
  fact card in the user region is only the summary), so the rendered touch table no longer says the user
  region holds all project facts.
- Doc: `docs/workflow.md` §7 adds guidance on when a project rule should be `inline` (hot red lines,
  inlined into §8) vs `indexed` (low-frequency process/reference rules, index line + `trigger` only).
- Doc: AGENTS.md slimmed from 11.2 KB to ~6.4 KB total (generated 5.5 KB, user 0.7 KB): §2/§5/§6/§7
  tightened while the §8 table keeps its five columns (来源 names the rule file); measurement now reads
  optional `.ai/agents-budget.json`. Hot section
  rewritten (3 commands, one-line touch table, single build-verify line), the project user region became a
  fact card and its long text moved to .ai/docs/project-overview.md.
- Fix: `measure-agents.mjs` now classifies a project (`current` / `user-heavy` / `legacy-template` /
  `frozen`) instead of failing every foreign project; budgets apply only when the project ships
  `.ai/agents-budget.json`, generated is guarded through a separate `template_bytes` (generated − §8),
  and ellipsis / example paths (`...\x.elf`, `.c\.h`) are no longer reported as broken links.
- Doc: new on-demand handbooks `docs/workflow.md`, `docs/build-release.md`, `docs/integrations.md` and
  `docs/agents-slimming.md`; they ship with the scaffold and are listed in the AGENTS.md touch table.
- Feat: disciplines support `mode: indexed` + `trigger`, so a project rule keeps only its summary row and
  trigger line in AGENTS.md §8 while the full text stays in `.ai/disciplines/rules/`; `ai_check` audits it.
- Feat: `.ai/scripts/slim-agents-user.mjs` (dry-run by default) shrinks a project's user region and moves the
  long text into `.ai/docs/project-overview.md`; it never runs across workspaces automatically.
- Chore: the AGENTS template no longer hardcodes a build command and drops the `IF:BUILD` blocks; the
  project supplies one `BUILD_VERIFY` line instead.
- Docs: DESIGN tool count (9 → 8), duplicated `todos.json` row, test counts (54 → 47) and README.en dev
  command corrected; DESIGN no longer describes a `plan` module or `PLAN` render target.

## 0.9.2 (2026-12-04)

- Docs: the detail page (README) and shipped docs no longer contain private backup-repository addresses;
  they are described as an external backup. Added project rule P-release-sanitized (release/distribution
  must not expose machine-specific or sensitive data without explicit permission).
- Docs: docs/shots/tasks.png regenerated from the current TASKS.html (no plan section, risk panel).
- Docs: tool counts corrected to eight (nine in 0.8.x; 0.9.0 removed `ai_plan`).
- Meta: 0.9.0 was unpublished (its tarball leaked one machine-specific path example); use 0.9.1+.

## 0.9.1 (2026-12-04)

- Fix: `Project/template/.ai/docs/rules-full.md` was untracked because `.gitignore` ignored every `.ai/`
  directory; the rule is now `/.ai/` (repository root only), so the scaffold manual ships in the repository.
  The file also dropped a machine-specific path example (shipped copies must stay generic).

## 0.9.0 (2026-12-04)

- 移除 `ai_plan` 工具与 `.ai/plan.json` / `.ai/PLAN.md`：计划清单由 `ai_todo` 的待办承担，
  `risks` 并入 `.ai/todos.json`（version 2），active 风险仍自动合并进 `status.json` → `blockers`；
  `Runtime/lib/plan.js` 变为纯渲染层 `Runtime/lib/render.js`，`test/plan.test.mjs` 删除。
- 纪律分层（0.8.3 已落地，本轮补文档）：全局 `$DSH_HOME/AGENTS.md` 只保留 7 条常驻红线，
  流程/敏感/复用/嵌入式细则移入按需手册 `.ai/docs/rules-full.md`（模板 `Project/template/.ai/docs/rules-full.md`）。
- 新增纪律迁移对照与同名市场插件的架构对比（内部工作记录，位于 `worklog/`，只进同步仓库）。
- 测试 59 → 46 个（删除 14 个 plan 用例、新增 1 个风险用例；`ai_plan` 相关断言随工具移除）。
- 仓库分层：`.ai/`、根 `AGENTS.md`、`TASKS.html` 与新增的 `worklog/`（审查清单、优化计划、架构对比）
  不再提交进插件仓库，改为在本地与外部备份中保留；`docs/` 只保留随包发布的文档。


- Disciplines: split the factory global rules into two tiers. /AGENTS.md now
  carries only seven resident red lines (0–6: first step, read-only/permissions, git and
  rollback, untrusted external data, ask when unsure, no sycophancy, align-and-verify).
  The detailed rules (old G2/G4/G5/G7/G9–G11, sensitive data, and embedded E1–E4) moved to
  .ai/docs/rules-full.md, shipped by Project/install.ps1 (template under
  Project/template/.ai/docs/), with an old-to-new number map; resident rule 6 points to it.

## 0.8.2 (2026-12-01)

- Docs: the detail page intro is now Chinese. The DSH plugin detail page renders this
  repository's `README.md`, so it was rewritten in Chinese (same product-page order:
  capabilities, screenshots, install, tools, release notes); the English original is kept as
  `README.en.md`, both files carry a `中文 | English` switch, and `README.en.md` is added to
  `package.json#files`.
- Docs: this repository now commits its collaboration layer. A project rule
  (`P-git-backup-logs`, §8 of `AGENTS.md`) allows `.ai/log.jsonl`, `status.json`, `TASKS.md`,
  `plan.json`, `todos.json`, `placeholders.json`, `disciplines/`, plus the root `AGENTS.md` and
  `TASKS.html` into git (`.gitignore` whitelist). `.ai/_archive/`, `.ai/tmp/`, `.ai/private/`
  and generated framework files (`llm.ps1`, `llm.cmd`, `entries/`, `schema/`) stay out. Other
  workspaces still keep `.ai/` out of git unless explicitly allowed.
- Docs: `docs/PUBLISH.md`, `docs/MARKET.md`, `docs/DETAIL.md` and the Pages landing page updated
  for 0.8.2.
- Tests: 59 (unchanged).

## 0.8.1 (2026-11-30)

- Refactor: repository root archived. The plugin moved into `Runtime/` (`index.js`, `lib/`,
  `cordis.patch.yml`), the workspace scaffold into `Project/` (`install.ps1`, `ai-ensure.ps1`,
  `ai-init.ps1`, `AGENTS*.template.md`, `placeholders.sample.json`, `template/`), and the
  documents into `Docs/` (`CHANGELOG.md`, `PUBLISH.md`, the previous `docs/` tree); the
  `package.json` (`main`, `exports`, `dsh.bundle.patch`, `files`, `scripts`) follows the new
  layout, `PKG_ROOT` now resolves the package root from `Runtime/`, and the packaged
  `ai-ensure.ps1` is looked up as `Project/ai-ensure.ps1`. `locale/` and `icon.svg` stay at the
  root because they are resolved through `package.json#exports`.
- Docs: README gained a "Repository layout" section; Pages source must be switched to `Docs/`
  (folded back into lowercase `docs/` in the layout follow-up commit, see below).
- Docs: `docs/DESIGN.md` — review-oriented design document (goals, layered architecture, file
  protocol, tool semantics, lifecycle workflows, known limitations, review checklist, decision
  timeline), assembled from the 0.8.0 code, the test suite and the 2026-11-04…11-30 session
  history.
- Fix (review 0.8.0, F1–F7 / S1–S9): see `worklog/FIXES-0.8.1.md` for the item-by-item ledger.
  Highlights — workspace confinement for every `root` parameter (`allowOutsideWorkspace` is the
  explicit escape hatch), `apply_patches.ps1` rejects paths escaping the project root,
  `Backup-Agents` no longer swallows copy failures, the lock protocol gained stale takeover and
  owner-checked release (both backends), `status` writes take the lock, `rev` increments in
  PowerShell too, plan risks merge into `status.blockers` on both sides, `ai_check` has a real
  `sensitive` parameter, `appendRecord` rejects over-long and sensitive records before writing,
  `initScript` is validated, `spawnEnsure` has a timeout and output cap, `refreshTasks` no longer
  auto-creates its marker, and `-Strict` / `-WhatIf` / `-Force` now do what they claim.
- Fix (encoding): every `.ps1` now carries a UTF-8 BOM. Windows PowerShell 5.1 decodes BOM-less
  scripts with the ANSI code page (936 on zh-CN), which garbled Chinese output and could break
  the parser outright; `npm run check` enforces the BOM (`scripts/check-ps1-bom.mjs`,
  `scripts/add-ps1-bom.mjs`) and `.ai/llm.cmd` switches the console to `chcp 65001`.
- Log id format is now `YYYYMMDDTHHMMSSmmm-xxxxxx` (UTC + 6 hex) in both backends.
- Fix (review 0.8.1, N1–N7): `lib/lock.js` no longer deletes a lock it does not own
  (including the PowerShell text lock), `install.ps1` creates the `.ai/tasks-enabled` marker
  once on adoption, `ai-ensure.ps1` stopped passing `-Force`, PowerShell `llm.cmd add` gained
  the same strict sensitive-value guard as the JS tool, and `rev` accepts only JSON numbers.
  See `worklog/FIXES-0.8.1.md` §6.
- Layout: `Docs/` renamed back to `docs/` so GitHub Pages keeps working with its existing
  `/docs` source; `package.json#files` follows. The npm 0.8.1 tarball still ships `Docs/`
  (published before this rename) — content is identical, only the folder case differs.
- Tests: **59** (new: id format, length/sensitive rejection, two-tier sensitive matching,
  two lock-ownership cases).

## 0.8.0 (2026-11-30)

- Feature: task list. New `.ai/todos.json` (schema `todos/v1`, ids `t1…`) maintained by the
  `ai_todo` plugin tool (`list` / `add` / `done` / `update` / `remove`) and by
  `.ai/llm.cmd todo`; statuses are `todo` / `doing` / `done`. `TASKS.md` and `TASKS.html`
  render it as a table above the work log, so the task list is no longer inferred from history.
- Feature: derived to-dos. The rendered list merges four sources — manual items in
  `.ai/todos.json`, open plan checklist items, log records with `status: todo`, and
  `status.json` next steps — each row shows its source. Completing the work in the log (a later
  record with `updates`) or ticking the checklist item removes it from the list automatically;
  nothing is written back to the log or the plan.
- Change: log limits relaxed — `summary` 200 → **600 characters** and one record 1500 →
  **2000 characters** (`index.js`, `template/.ai/llm.ps1`, `schema/log.schema.json`,
  `LOG_FORMAT.md` updated together; `ai_check` reports the new caps).
- Feature: stale-state collapse. A record may carry `updates:"<old id>"`; `TASKS.md` /
  `TASKS.html` keep only the newest record of each chain and print how many were folded.
  The log itself stays append-only — no line is rewritten.
- Docs: README reordered as a product page for the DSH detail view (capabilities → screenshots
  → install → tools → release notes), with real captures of `TASKS.html` and `dashboard.html`
  under `docs/shots/`; `docs/DETAIL.md` and the visual introduction page updated to 0.8.0.
- Tests: **54** (task-list API, derived sources, `updates` chain collapsing, renderer integration).

## 0.7.2 (2026-11-27)

- Renderer: `TASKS.html` is rebuilt on the dark, single-page design used by the visual
  introduction: hero (project · records · generated time), four counters (total / ok / partial /
  todo), a proportion bar, the plan / checklist / risks panels, and the work-log table with
  type and status tags, filter chips, `/` search, click-to-copy record ids and a scroll progress
  bar. Below 1040 px the table degrades to cards (`data-label` keeps every column name), so the
  same file is readable on a phone.
- Renderer: `dashboard.html` (cross-project) now shares that visual system: hero with
  projects / records / blocking counters, a current-blockers list, a per-project record trend and
  an overview table (state, phase, focus, blockers, records, last update) whose project and record
  cells link to that project's `TASKS.html`; also cards below 1040 px.
- Fix: placeholder blockers (`无` / `—` / `none`) are no longer counted as blockers nor listed in
  `Current blockers`.
- Migration: every already-adopted workspace was re-rendered once (`TASKS.html` × 10) and
  `dashboard.html` regenerated with the new templates.
- Tests: **41** (14 renderer tests, unchanged count).

## 0.7.1 (2026-11-27)

- Docs: the README now opens with a real screenshot of the visual introduction page. The plugin
  detail page renders the README itself: `meta.detail` was removed from `locale/en.json` and
  `locale/zh.json`, so the screenshot, feature notes and limitations stay in one document.
- Theme: the visual introduction page uses a single sans-serif stack for copy and headings;
  code blocks, counters and file names stay monospace.
- Docs: public material no longer contains local machine paths. Examples use `<workspace-parent>`
  and `$env:DSH_HOME` instead of a drive layout.
- Packaging: ships `docs/preview.png` (1600x1000) and `docs/preview.svg` (640x300, self-contained)
  for the store page and the visual introduction.
- Tests: 41 unchanged (docs and packaging release).

## 0.7.0 (2026-11-27)

- Feature: **clean project root**. `TASKS.md` moved to `.ai/TASKS.md`; the root keeps only
  `AGENTS.md` and the rendered HTML pages. Workspace docs/scripts/artifacts are sorted into
  `.ai/docs`, `.ai/scripts`, `.ai/dist` and `.ai/market`.
- Feature: **automatic HTML regeneration**. New `syncArtifacts(root)` in `index.js` re-renders
  `.ai/TASKS.md` + root `TASKS.html` + `.ai/PLAN.md` + `..\.ai\dashboard.html`; it is called from
  `ai_status`, `ai_log`, `ai_board`, `ai_plan` (`set`/`done`), `ai_init` and `session/created`
  autoInit, and from a global `session/event` hook (8 s throttle) that covers resumed sessions.
- Fix: visualization files were never produced unless an `ai_log`/`ai_plan` call happened after
  the upgrade.
  - `session/created` autoInit now renders the artifacts right after the workspace is synced.
  - `ai_board` now refreshes `dashboard.html` on every call (it still never writes `board.md`).
  - `ai_init` returns the artifacts flag and renders the same files.
- Fix: `dashboard.html` per-project links were resolved against `.ai\` instead of the parent
  directory (`../<project>/TASKS.html`) and were not URL-encoded (spaces broke the link).
- Docs: intro page (`docs/index.html`) refreshed for 0.7.0 (root layout policy, auto-sync,
  eight tools).
- Migration: `ai-ensure` / `ai_init` moves an existing root `TASKS.md` into `.ai/TASKS.md` and
  re-renders; verified on 10 workspaces (32/6/38/12/49/2/49/36/18/24 records).
- Tests: **41** (2 new artifact-sync tests in `test/smoke.test.mjs`; `npm run check` clean).
## 0.6.0

- Plan & task management: new `ai_plan` tool (show / set / done).
  - `.ai/plan.json` stores a structured plan: a goal block, a checklist block, and a risk block.
    Each risk has a severity (red/yellow/green), a mitigation, and an active/resolved flag.
  - `appendRecord` auto-merges active plan risks into `status.json` → `blockers`.
  - `lib/plan.js` renders three files atomically: `PLAN.md` (the plan itself), `TASKS.md` (three
    sections: current plan → checklist → risk log, followed by the reverse-chronological log),
    and `TASKS.html` (self-contained dashboard-style HTML, same visual language as
    `dashboard.html`).
  - `refreshTasks` no longer requires a manual `.ai/tasks-enabled` marker — the file is created
    automatically on first write.
- Cross-project dashboard: `lib/dashboard.js` generates `<workspace-parent>\.ai\dashboard.html` from
  all sibling project statuses. Rows with active blockers are highlighted in red; each project
  gets a sparkline bar of record counts from the last 7 log entries. Run automatically after
  every `ai_log` and `ai_init`.
- Workspace cleanup: root directory reduced to `AGENTS.md` + `TASKS.md` + `dsh-ai-collab.html`;
  everything else moved into `.ai/docs/`, `.ai/scripts/`, `.ai/dist/`, `.ai/market/`.
  Stray `dsh-ai-collab-0.4.3.zip` deleted.
- Tests: 39 (14 new for plan I/O, checklist toggling, risk merging, Markdown/HTML rendering,
  project scanning and dashboard generation; all old tests pass).
- Documentation: `AGENTS.template.md` §6 table now lists `plan.json`/`PLAN.md`, the three
  sub-directories, `dashboard.html` and `TASKS.html`.

## 0.5.0

- Disciplines: global modules + project rules.
  - New `ai_discipline` tool: `list/add/enable/disable/remove` for
    `.ai/disciplines/disciplines.json` + `.ai/disciplines/rules/<id>.md`;
    `global-list/global-migrate/global-add/global-enable/global-disable/global-remove`
    for `$DSH_HOME/disciplines/`.
  - `global-migrate` splits an existing `$DSH_HOME/AGENTS.md` into `g0.md … gN.md` + a registry,
    then rewrites `AGENTS.md` as a marker line plus the original text (byte-for-byte, backup
    first). Toggling a module re-renders the injected file, so a disabled section really stops
    being injected.
  - Project rules render into a new **§8** of `AGENTS.md`: a table of global `G*` and project
    `P-*` rows, plus the inline body of every enabled rule. `ai_check` reports drift
    (`on-rule` / `off-rule` / registry unreadable).
- Cross-session handoff: new `ai_handoff` tool (`read` / `write` / `inherit`) and
  `.ai/SESSION_BOOT.md`, regenerated by `ai_log`, `ai_init` and `autoInit`. It carries the status
  snapshot, the most recent records, the discipline list, and an inheritance prompt for a new
  session. `read` returns the file text itself (generating the file first if it is missing).
- Concurrency and file protection: `lib/atomic.js` (temp file + `fsync` + rename, retry on
  `EPERM`/`EBUSY`/`EACCES`) and `lib/lock.js` (cross-process lock with stale detection).
  `ai_log` holds `.ai/.log.lock` across the append and status update; `status.json` gains a
  `rev`; `TASKS.md` and `SESSION_BOOT.md` are written atomically. `template/.ai/llm.ps1` gets
  `Write-TextAtomic` + `Enter-ProjectLock`/`Exit-ProjectLock` for `add`, `tasks`, `board` and
  `archive` (archive aborts if the log grew during the copy). `install.ps1` writes `AGENTS.md`
  atomically and backs it up to `.ai/backups/` (last 10) before any change.
- Tests: 25 (tool contract, config, task rendering, AGENTS.md preservation, atomic/lock,
  discipline registry and §8 drift, handoff).
- Verified on a real workspace: project rule add/disable/enable/remove, global module
  disable/enable (bytes 5900 → 5671 → 5900), 12 concurrent writers → 12 records with `rev=12`,
  6 concurrent `llm.ps1 add` calls without loss.
- Docs: README gains a "What's new in 0.5.0" summary and the discipline/concurrency sections;
  `docs/DETAIL.md` and the visual introduction page are refreshed for 0.5.0.

## 0.4.4

- Docs/legal: add `docs/DISCLAIMER.md` (AS IS, limitation of liability, backup guidance)
  and `docs/NONCOMMERCIAL-NOTICE.md` (advisory non-commercial request). `LICENSE` stays MIT;
  both notices state that MIT permits commercial use and the request is not a license condition.
- README: License section links both documents; status line now notes the bundle is listed in
  the community plugin market (it was already listed; the text was stale).
- Republish so the npm README shows the **Visual introduction** link
  (<https://zhuyw3927.github.io/dsh-ai-collab/>), which was added after 0.4.3.
- `docs/index.html` refreshed to 0.4.4 and links the disclaimer / non-commercial notice.
- No runtime behaviour changes.

## 0.4.3

- Published to npm as `dsh-ai-collab@0.4.3` (2026-11-17).

- Repository metadata: `repository`, `homepage`, `bugs` point at the public GitHub repository;
  `README` carries the CI badge; `.gitignore` added for release artifacts.
- Market checklist updated now that the repository exists.

## 0.4.2

- Desensitize shipped files: example paths, project names, hostnames and an internal SVN URL
  are replaced with placeholders; `placeholders.sample.json` uses a neutral demo project and
  the v2 `.ai\` directory.
- Market preparation: `docs/MARKET.md` release checklist, `scripts/make-market-index.mjs`
  (format-1 index generator), `publishConfig.access`.

## 0.4.1

- Declare `"os": ["win32"]`: the bundle is Windows-only for now (scaffolding runs Windows
  PowerShell 5.1). macOS/Linux return `unsupported-platform` and are not supported yet.
- README and detail document state the platform restriction explicitly.

## 0.4.0

- Security: task-list refresh is rendered inside the plugin; it no longer executes the
  workspace's `.ai/llm.ps1` (a cloned repository could otherwise run code on `ai_log`).
- Config: values are normalised and validated (`autoInit`, `maxTail`, `initScript`);
  rejected values produce warnings in `$DSH_HOME/logs/ai-collab-config.log`.
- Cross-platform: `workingDirectory` is no longer a hard injection; scaffolding reports
  `unsupported-platform` instead of failing silently outside Windows.
- Reliability: per-workspace in-flight guard for auto-adoption, debounced board refresh,
  256 KiB log rotation, and clearer error entries.
- Packaging: locale metadata (`en`, `zh`), SVG icon, `meta.detail`, `engines.dsh`,
  display-ready `files`, and a user-level `AGENTS.global.template.md`.
- Tests: new pure-JS tests for config normalisation and task rendering.

## 0.3.6

- `ai_log` refreshes `TASKS.md` after a record; `ai-ensure` refreshes any workspace with
  `.ai/tasks-enabled`.
- AGENTS.md zones: only the generated zone is replaced; the user zone is preserved.

## 0.3.0

- Tools resolve the session working directory through `ctx.workingDirectory`.
- `ai_init` and auto-adoption run `ai-ensure` and return its parsed result.

## 0.2.0

- First working bundle: five tools, heartbeat and tool-registration logs, Windows scaffolding.
