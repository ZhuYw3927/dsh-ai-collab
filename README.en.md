# dsh-ai-collab

[![ci](https://github.com/ZhuYw3927/dsh-ai-collab/actions/workflows/ci.yml/badge.svg)](https://github.com/ZhuYw3927/dsh-ai-collab/actions/workflows/ci.yml)

![dsh-ai-collab: one project memory shared by every AI tool](https://raw.githubusercontent.com/ZhuYw3927/dsh-ai-collab/main/docs/preview.png)

[中文](README.md) | **English**

A [DeepSeek Harness](https://github.com/deepseek-ai) bundle that adds a **project-agnostic AI collaboration layer** built around two ideas:

- `AGENTS.md` — the single entry file at the project root (facts: build/flash commands, constraints, read-only dirs);
- `.ai/` — one hidden folder holding an append-only work log, a current-state snapshot, a JSON schema and archive.

The point: any AI tool working in the repo (DSH, Claude Code, Cursor, Copilot, Codex) reads and writes the same progress, instead of rediscovering the project every session.

> **Visual introduction (中文):** <https://ZhuYw3927.github.io/dsh-ai-collab/>

> Status: **1.0.1, experimental**. Published on npm as [`dsh-ai-collab`](https://www.npmjs.com/package/dsh-ai-collab) and listed in the community plugin market — see [Known limitations](#known-limitations).

## What it does

| Capability | File | Why it matters |
|---|---|---|
| One entry file | `AGENTS.md` | every AI tool reads the same facts: build/flash commands, constraints, read-only paths |
| Append-only work log | `.ai/log.jsonl` | progress survives sessions; existing lines are never rewritten |
| Current state | `.ai/status.json` | phase, focus, blockers and next steps in one overwritten snapshot |
| To-dos & risks | `.ai/todos.json` + `ai_todo` | to-dos (`todo` / `doing` / `done`) and risks (`active` / `resolved`) in one file; merged at render time with `status: todo` log records and `status.json` next steps |
| Task list views | `TASKS.html`, `.ai/TASKS.md` | auto-rendered HTML (table on wide, cards on narrow) + markdown archive |
| Cross-project board | `../.ai/board.md`, `../.ai/dashboard.html` | see every sibling project without opening it |
| Disciplines | global modules + `.ai/disciplines/` | rules that are actually injected into the prompt, not just written down |
| Handoff | `.ai/SESSION_BOOT.md` | hand a session over to another AI tool or device |

## See it

`TASKS.html` — to-do table, plan panels and the work-log table with filter chips and `/` search
(below 1040 px the same rows become cards that keep every column label):

![TASKS.html rendered from .ai/](https://raw.githubusercontent.com/ZhuYw3927/dsh-ai-collab/main/docs/shots/tasks.png)

`dashboard.html` — cross-project board: project/record/blocking counters, current blockers,
per-project trend and an overview table that links to each project's `TASKS.html`:

![cross-project dashboard](https://raw.githubusercontent.com/ZhuYw3927/dsh-ai-collab/main/docs/shots/dashboard.png)

## Requirements

| | |
|---|---|
| DeepSeek Harness | `0.2.1+` (tested on `0.2.2-rc.3`; the `dsh`/Cordis plugin API this bundle targets) |
| Node.js | >= 20 (bundled Electron Node works) |
| OS | **Windows 10/11 only** for now (scaffolding runs Windows PowerShell 5.1; the read-only tools are OS-independent, but macOS/Linux are not supported or tested) |

## Install

**Option A — Creator mode (recommended)**

```
plugin_manager
  action: install_bundle
  target: <absolute path to this package>
```

**Option B — CLI**

```powershell
dsh plugin --profile desktop add "F:\path\to\dsh-ai-collab"
# then append "dsh-ai-collab" to dsh.profile.bundles in
#   %USERPROFILE%\.dsh\profiles\desktop\package.json
```

**Option C — local absolute path (legacy, not recommended)**

Older hosts accepted a raw absolute-path row in the profile patch. On current builds this
does not mount reliably; use the bundle install above. The patch form is kept only for
isolated debugging:

Add to `$DSH_HOME/profiles/desktop/cordis.patch.yml`:

```yaml
- insert:
    - id: ai-collab
      name: F:\path\to\dsh-ai-collab\Runtime\index.js
      config:
        autoInit: true
```

Patch loading converts absolute paths to file URLs, so no pnpm install is needed. Remove the block to roll back.

Restart the app. The profile's sessions (the GUI uses `desktop`) then expose the tools below.

## Repository layout

| Path | Holds |
|---|---|
| `Runtime/` | the plugin itself: `index.js`, `lib/`, `cordis.patch.yml`; `package.json#main` points here |
| `Project/` | workspace scaffold: `install.ps1`, `ai-ensure.ps1`, `ai-init.ps1`, `AGENTS*.template.md`, `placeholders.sample.json`, `template/` |
| `docs/` | documents and screenshots shipped with the package: `DESIGN.md` (design review), `DETAIL.md` (manual), `CHANGELOG.md`, the Pages landing page, this file's images |
| `locale/` · `icon.svg` | display metadata, referenced from `package.json#exports` |
| `test/` · `scripts/` · `.github/` | tests, maintenance scripts, CI |
| `worklog/` | internal work records (review ledgers, plans, architecture comparisons): local and external backup only |
| `.ai/` · `AGENTS.md` · `TASKS.html` | this repository's collaboration layer (log / status / disciplines): generated locally and kept in an external backup, never committed to the plugin repo nor shipped |

`PKG_ROOT` in the plugin resolves the package root from `Runtime/index.js`, so the scaffold
is always looked up as `Project/ai-ensure.ps1`.

## Plugin market

Release and submission steps live in `worklog/MARKET.md` (internal work record, not committed to the plugin repo): npm publish, the
awesome-dsh-plugin PR (the community market catalog), and an optional self-hosted format-1
index generated by `scripts/make-market-index.mjs`.

## Configuration

`config` keys are read as-is (**no `Config` schema yet**, so values are not type-checked); all keys optional:

| Key | Default | Meaning |
|---|---|---|
| `autoInit` | `false` | On `session/created`, run `ai-ensure` in the session cwd unless it is a temp/system directory: scaffold `.ai/`, refresh `AGENTS.md` and the board |
| `maxTail` | `10` | How many recent log records `ai_status` returns |
| `initScript` | packaged `Project/ai-ensure.ps1` | Override the ensure script |

## Tools

| Tool | Does |
|---|---|
| `ai_status` | Reads `.ai/status.json` + the last N log records (start a session here) |
| `ai_log` | Appends one record to `.ai/log.jsonl`; rejects invalid enums, requires `issue` for `blocked`/`failed`; refreshes `status.json`, the sibling board, `TASKS.html` and `.ai/SESSION_BOOT.md`; `updates:"<old id>"` marks the previous record as superseded |
| `ai_check` | Validates every record: required fields, enums, timezone, monotonic `ts`, unique `id`, length caps (`summary` ≤ 600, line ≤ 2000 chars); audits the §8 discipline list for drift |
| `ai_board` | Read-only roll-up of sibling projects' `.ai/status.json` |
| `ai_init` | Ensures the workspace: scaffold if missing, refresh stale `.ai/`/`AGENTS.md`, refresh stale board (idempotent) |
| `ai_discipline` | Lists, adds, enables, disables and removes project disciplines; migrates/toggles the global discipline modules in `$DSH_HOME` |
| `ai_handoff` | Reads or rewrites the cross-session handoff packet (`.ai/SESSION_BOOT.md`) and returns an inheritance prompt |
| `ai_todo` | To-dos and risks: `list` / `add` / `done` / `update` / `remove`, plus `risk-list` / `risk-add` / `risk-done` / `risk-remove`; active risks merge into `status.json` → `blockers` |

## What `ai_init` creates

```
<project root>
├─ AGENTS.md              ← only visible file (facts + discipline pointer)
└─ .ai\
   ├─ llm.ps1, llm.cmd    ← CLI: status / tail / add / check / entries / archive / board / doctor
   ├─ log.jsonl           ← append-only, UTF-8 no BOM, LF
   ├─ status.json         ← current state (overwritten, `rev` increments)
   ├─ SESSION_BOOT.md     ← cross-session handoff packet (regenerated on demand)
   ├─ disciplines\        ← project discipline registry + rules\*.md
   ├─ LOG_FORMAT.md, SECURITY.md, schema\log.schema.json
   ├─ changelog\          ← version-level docs + patch engine
      ├─ todos.json          ← to-dos and risks (active risks merge into status.blockers)
   ├─ TASKS.md            ← task list + work log (markdown archive)
   ├─ entries\            ← forwarding-file masters (publish on demand)
   └─ _archive\
```

Record shape (one JSON object per line):

```json
{"id":"...","ts":"2026-11-04T17:10:00+08:00","tool":"claude-code","actor":"ai",
 "action":"fix","status":"ok","summary":"what changed + result",
 "files_modified":["src/a.c"],"verification":"rebuild 0/0, Code=78106"}
```

`status` ∈ `ok|partial|blocked|todo|failed`; `action` ∈ `task_start|task_done|fix|diagnosis|build|commit|doc|review|rollback|correction|maintenance|handoff`.

Status changed later? Append a new record with `updates:"<old id>"`; the old line stays in the log, while `TASKS.md` / `TASKS.html` show only the newest state of the chain.

## Updating (after install)

The bundle is an npm package mounted into a profile. The Host loads it at boot and ships no HMR/watcher, so **code changes take effect only after a restart**.

1. Bump `version` in `package.json` (e.g. `0.2.0` → `0.2.1`) so you can tell what is live.
2. Reinstall from the same path (or a new version): `dsh plugin --profile desktop add "F:\path\to\dsh-ai-collab"`, or run Creator-mode `install_bundle` again.
3. Restart the app. Every session in that profile then uses the new code on its next turn.
4. Existing projects keep their own copied `.ai/` files. The next `ai-ensure` (or an `ai_init` tool call) sees a changed framework hash and refreshes `.ai/` + `AGENTS.md` automatically; projects you never revisit stay on the old copy until then.
5. Global `$DSH_HOME/AGENTS.md` is independent of this bundle: editing it applies to the next request immediately, with no restart.

## Verifying an install

Two append-only files under `$DSH_HOME/logs` record what actually happened at boot:

```powershell
Get-Content "$DSH_HOME\logs\ai-collab-boot.log" -Tail 3     # version=… autoInit=… home=env|homedir
Get-Content "$DSH_HOME\logs\ai-collab-tools.log" -Tail 3   # tools=ai_status,… spec=file:///…/app.asar/…
```

- A fresh boot line means `apply()` ran in this process.
- A `tools=` line means all eight tools registered; `spec` shows where `@deepseek-ai/dsh-tools` was loaded from.
- `load-failed` / `register-failed` lines carry the exact resolution errors.

The plugin is mounted from outside `app.asar` (a `link:`/absolute path), so the bare `@deepseek-ai/dsh-tools` specifier is not resolvable; it is loaded from the host's real `app.asar` path instead (see `asarRoots()` in `index.js`). `DSH_HOME` is read from the host environment and may be absent when the app is launched from Explorer — the plugin then falls back to `~/.dsh` (`home=homedir`).

## `AGENTS.md` zones: generated vs project-owned

`AGENTS.md` is split into two marked zones:

```
<!-- dsh-ai-collab:generated:start -->   … template maintened (routing, permissions, commands) …
<!-- dsh-ai-collab:generated:end -->

<!-- dsh-ai-collab:user:start -->        … project facts, sampling data, analysis methods, decisions …
<!-- dsh-ai-collab:user:end -->
```

- `ai_log` (and `ai_init`/`ai-ensure`) refresh the task list (root `TASKS.html`, markdown archive `.ai/TASKS.md`) whenever the workspace has `.ai/tasks-enabled`.
- Re-render replaces **only** the generated zone. The user zone (and anything outside both zones) is preserved **byte-for-byte**; `placeholders.json`, `log.jsonl` and `status.json` are never touched.
- A file **without** the zone markers is treated as project-owned and is never rewritten; the rendered reference goes to `.ai/AGENTS.generated.md`. This includes legacy single-line-marker files, which are frozen.
- Explicit migration only:
  - `-ForceAgents` — rebuild the generated zone and move the whole old file into the user zone (nothing deleted);
  - `-ResetAgents` — discard old content and write the template (destructive, explicit; the old file is backed up to `.ai/backups/` first).

## Disciplines: global modules and project rules

### Global (`$DSH_HOME`)

- `$DSH_HOME/AGENTS.md` stays the file DSH injects into every session. `ai_discipline` with
  `action:"global-migrate"` splits it into `$DSH_HOME/disciplines/g0.md … gN.md` plus
  `$DSH_HOME/disciplines/disciplines.json`, then rewrites `AGENTS.md` as **one marker line + the
  original text, byte-for-byte**. Nothing is deleted; a timestamped copy is written first.
- `global-list` / `global-enable` / `global-disable` / `global-add` / `global-remove` manage the
  modules. Every change re-renders `AGENTS.md` from the enabled modules only.
- Disabling a global module is real: the text disappears from the injected file. It cannot be
  overridden per project, because DSH injects the global file unconditionally.
- **Bundled global disciplines**: the plugin ships a global template (`manifest.json` + `_preamble.md` +
  module bodies). Only the explicit `ai_discipline` action `global-sync` merges it into
  `$DSH_HOME/disciplines/` (`core` modules start enabled, `optional`/`embedded` ones disabled; a body is
  refreshed only while its content still matches `installedHash`, user edits mark it `forked` and are
  never overwritten; writes are backed up first; a no-op run writes nothing). `global-sync` also
  recomputes the expected `$DSH_HOME/AGENTS.md`: a corrupted or deleted file is backed up and re-rendered
  (line-ending-only differences are not drift), and the next run is a no-op. `global-restore` clears the
  tombstone left by `global-remove` on a bundled module (`global-remove` keeps the row as a tombstone and
  archives the body; `global-sync` never resurrects it): by default it reuses the newest archived body in
  `_archive` (keeping `forked`) and only falls back to the bundled body when there is none;
  `resetBody:true` forces the bundled body and clears `forked`. It returns `module.forked` and
  `module.bodySource` (`archive` / `bundle` / `existing`). `global-list` reports
  `bundled {present, manifestVersion, hash, synced, pendingUpdate}`.
- Global modules may also use `mode:"indexed"` (index row only, `启用·按需`); global and project
  index lines share the `按需纪律` block of `AGENTS.md` §8.

### Resident red lines + on-demand manual

The factory global disciplines come in two tiers:

- **Twelve bundled modules**: `core` (G0–G6, seven rules) are enabled by default and written straight
  into `$DSH_HOME/AGENTS.md` — the mandatory first step, read-only and permissions, git/rollback red
  lines, untrusted external data, ask when unsure, no sycophancy, align-and-verify loop. `optional`
  (G7 reference-first, G8 no unapproved additions, G9 structure alignment, G11 model attribution) and
  `embedded` (G10 no direct low-level calls) are disabled by default; enable them with `global-enable`
  (G8/G9 are `indexed` and only leave an index row in §8; when the project declares an MCU/toolchain,
  `global-list` gives an `embeddedHint` for disabled `embedded` modules but never auto-enables them).
- **On demand** (`.ai/docs/rules-full.md` inside each project, read only when needed): the details of
  the old G2/G4/G5/G7/G9–G11, sensitive data and hard boundaries, plus embedded E1–E4 (hardware facts
  and ABI, ISRs and registers, flashing red lines, on-target evidence). Resident rule 6 points to it
  before complex, long-running or hardware work.
- `Project/install.ps1` copies the manual to `.ai/docs/rules-full.md` and refreshes it with the
  framework (template: `Project/template/.ai/docs/rules-full.md`); the leading table maps old G
  numbers to their new home.
- Retired modules are kept under `$DSH_HOME/disciplines/_backup/`; `ai_discipline global-list` shows
  all bundled modules (G0–G11) with their enabled state.

### Project (`.ai/disciplines/`)

- Registry: `.ai/disciplines/disciplines.json`; rule bodies: `.ai/disciplines/rules/<id>.md`.
- `ai_discipline action:"add" | "enable" | "disable" | "remove"` edits the registry and re-renders
  the workspace. Section **§8** of `AGENTS.md` (generated zone) lists every global module (G0…,
  read-only) and every project rule (P-…). The body of each **enabled** project rule is inlined
  into §8 by default (`mode:"inline"`), so it is part of the prompt of the project; a rule declared
  `mode:"indexed"` + `trigger` keeps only an index line in §8 and its body in `rules/`, read on
  demand when the `trigger` fires; a disabled rule keeps only its table row. See `.ai/docs/workflow.md`
  §7 for which form to choose.
- `ai_check` audits §8 against the registry and reports drift: an enabled rule whose body is
  missing, a disabled rule still inlined, or a registry that cannot be read.
- Raw format is intentionally plain: any human can edit the registry or the rule files; the next
  `ai-ensure` / `Project/install.ps1` render will pick them up.

## Safety

- The log is **append-only**; corrections are new records (`action:"correction"`), never edits.
- `autoInit` writes **only** into project-like working directories, never into `%TEMP%` or read-only trees.
- No credentials expected in the log; a `SECURITY.md` in `.ai/` describes where secrets go (`.ai/private/`).
- The scaffold is a normal PowerShell script you can read: `Project/ai-init.ps1` → `Project/install.ps1` → `Project/template/.ai/`.
- **Task lists are rendered inside the plugin** (`lib/tasks.js`); the plugin never executes a
  workspace-provided `.ai/llm.ps1`, so cloning a hostile repository and logging cannot run its code.

## Concurrency and file protection

- `lib/atomic.js` writes to a same-directory temp file, `fsync`s and renames (retries on
  `EPERM`/`EBUSY`/`EACCES`), so a reader never sees a half-written `status.json`, `TASKS.html` or
  `SESSION_BOOT.md`.
- `lib/lock.js` is a cross-process lock (`openSync(path, 'wx')`), stale after 30 s, 15 s timeout.
  `ai_log` holds `.ai/.log.lock` across the append **and** the status update; `status.json`
  carries a `rev` that increments on each write.
- `TASKS.html` / `.ai/TASKS.md` refresh holds `.ai/.tasks.lock`; `SESSION_BOOT.md` is written atomically.
- `Project/template/.ai/llm.ps1` mirrors this in PowerShell: `Write-TextAtomic` (temp + `File.Replace`),
  `Enter-ProjectLock` / `Exit-ProjectLock` around `add`, `tasks`, `board` and `archive`; `archive`
  aborts if the log grew while it was copying.
- `Project/install.ps1` writes `AGENTS.md` atomically and backs it up to
  `.ai/backups/AGENTS.<stamp>.md` (last 10) before any change.
- Boundaries: this is **cooperative** locking between this plugin and `.ai/llm.cmd`, not an
  OS-level guarantee. Editors that ignore the lock can still race. `initScript` is trusted
  configuration — never point it at untrusted code.

## Uninstall

1. Remove `dsh-ai-collab` from `dsh.profile.bundles` (or set `enabled: false` on its row) and restart.
2. Optionally delete the package from the profile (`dsh plugin --profile desktop remove dsh-ai-collab`).
3. Per-project `.ai/` folders are plain files; delete at will.

## Global discipline (user level)

The bundle ships tools and workspace scaffolding, not a user-level instruction file. Two ways to
get the mandatory "step 0" behaviour in every session:

- **Fresh machine**: add the modules with `ai_discipline` `global-add` (when the file is missing
  the plugin creates and backs up `$DSH_HOME/AGENTS.md`), or copy that file from a configured machine.
- **Existing `AGENTS.md`**: call `ai_discipline` with `action:"global-migrate"`. It backs up the
  file, splits it into `$DSH_HOME/disciplines/gN.md` + `disciplines.json`, and rewrites
  `AGENTS.md` as a single marker plus the original text (byte-for-byte). Then use
  `global-disable` / `global-enable` to switch individual sections off or on.

## Release notes

### What's new in 0.9.2

- **Tool count corrected.** Eight tools are registered (nine in 0.8.x, `ai_plan` removed in 0.9.0); earlier docs
  said seven. All counts now read eight.

- **Only the official repository is linked.** The README and docs no longer mention private backup
  repositories; they are referred to as an external backup. A new project rule `P-release-sanitized`
  requires every release and shipped artifact to stay free of machine-specific data.
- **New task-list preview.** `docs/shots/tasks.png` now shows the regenerated `TASKS.html` (no plan
  section, risk panel included).

### What's new in 0.9.1

- **Fix:** the template `.ai/docs/rules-full.md` was silently ignored by the `.ai/` gitignore rule (a fresh
  clone lacked the manual); the rule now matches only the repository root `/.ai/`, and the file no longer
  contains a machine-specific path example.

### What's new in 0.9.0

- **`ai_plan` removed.** The 0.8.x `plan.json` / `PLAN.md` files and the plan/checklist/risk panels are
  gone: checklists are now plain `ai_todo` items, risks live in `.ai/todos.json` (version 2, `risk-add` /
  `risk-done`), and active risks still merge into `status.json#blockers`. Nine tools became eight.
- **Leaner repository.** `.ai/`, the root `AGENTS.md`, `TASKS.html` and internal work notes are no longer
  committed here; they are kept in a local plus external backup. `docs/` keeps shipped docs only, so
  `npm pack` cannot leak the collaboration layer.
- **History scrubbed.** The repository history was rewritten with `git filter-repo` to drop those internal
  paths and local path strings.
- **Tests: 46.** Fourteen plan tests removed, one risk test added.

### What's new in 0.8.2

- **The detail page is now Chinese.** The plugin detail page renders this repository's
  `README.md`, so it was rewritten in Chinese; the English original is kept as
  [`README.en.md`](README.en.md), with a language switch at the top of both files.
- **This repository commits its collaboration layer.** Scoped to this repo only, project rule
  P-git-backup-logs (§8 of `AGENTS.md`) allows `.ai/log.jsonl`, `status.json`, `TASKS.md`,
  `todos.json`, `placeholders.json`, `disciplines/` plus the root `AGENTS.md` and
  `TASKS.html` into git; `.ai/_archive/`, `.ai/tmp/`, `.ai/private/` and generated framework
  files stay out. Every other workspace still keeps `.ai/` out of git unless explicitly allowed.
- Tests: **59** (unchanged).

### What's new in 0.8.1

- **Repository archived.** `Runtime/` holds the plugin (`index.js`, `lib/`,
  `cordis.patch.yml`), `Project/` the workspace scaffold (`install.ps1`, `ai-ensure.ps1`,
  `ai-init.ps1`, templates), `docs/` the documents and screenshots. `package.json`
  (`main` / `exports` / files) follows; `PKG_ROOT` resolves the package root from `Runtime/`.
- **Review hardening.** 0.8.0 review fixes (`worklog/FIXES-0.8.1.md`): workspace confinement for
  every `root` parameter, owner-checked lock release, path-escape rejection in `apply_patches`,
  strict sensitive-value guard on both back ends, validated `initScript`, spawn timeout.
  The 0.8.1 re-review added the lock fix N1 (never delete a lock you do not own), marker
  creation on adoption, and parity for `rev` / sensitive checks.
- **Encoding fixed.** Every `.ps1` carries a UTF-8 BOM and `npm run check` enforces it:
  PowerShell 5.1 on a zh-CN host decodes BOM-less scripts with code page 936, which garbled
  Chinese output and could break the parser.
- Tests: **59**.

### What's new in 0.8.0

- **Real to-dos, not just history.** `.ai/todos.json` plus the `ai_todo` tool (and
  `.ai/llm.cmd todo`) maintain manual items with `todo` / `doing` / `done`. At render time the
  list also derives entries from `status: todo` log records and
  `status.json` next steps, so finishing the related work in the log updates the list without
  editing it by hand.
- **Log limits relaxed.** A single `summary` may now be 200 words / **600 characters**
  (was 200), and one record may be **2000 characters** (was 1500) — tool, `llm.ps1`,
  `schema/log.schema.json` and `LOG_FORMAT.md` agree.
- **Stale states collapse.** Append a record with `updates:"<old id>"`; the task list shows
  only the newest state of that chain while the log keeps every line (append-only rule intact).
- **Detail page reads the README.** With no `meta.detail`, the marketplace/detail view falls
  back to this file, which is now ordered as a product page (capabilities → screenshots →
  install → tools → release notes).
- Tests: **54**.

### What's new in 0.7.2

- **The rendered pages now match the introduction page.** `TASKS.html` uses the dark single-page
  design: hero, four counters, plan / checklist / risk panels and a work-log table with tags,
  filter chips, `/` search and copy-on-click record ids.
- **Responsive by construction.** Wide windows get the table; below 1040 px the same rows become
  cards that keep every column label, so a task list is readable on a phone.
- **`dashboard.html` follows the same system** — projects / records / blocking counters, a
  current-blockers list, a per-project trend and an overview table linking to each project's
  `TASKS.html`.
- **No false blockers.** Placeholder values such as `无` / `—` are ignored instead of counted.
- Tests: **41** (unchanged count; renderer and layout update).

### What's new in 0.7.1

- **The store page now opens with a real screenshot.** The README starts with a capture of the
  visual introduction page, and the plugin detail page renders this README directly (meta.detail
  removed from both locales), so the screenshot, feature notes and limitations live in one place.
- **One typeface.** The visual introduction page now uses a single sans-serif stack for copy and
  headings; only code and counters stay monospace.
- **No machine paths in public docs.** Example commands and links refer to `<workspace-parent>` /
  `$env:DSH_HOME` instead of a local drive layout.
- Tests: **41** (unchanged; docs and packaging release).

### What's new in 0.7.0

- **Clean project root.** The root now only holds what a human reads: `AGENTS.md` plus the rendered
  HTML pages (`TASKS.html`). The markdown task list moved to `.ai/TASKS.md`; docs, scripts, release
  artifacts and market clones live under `.ai/docs`, `.ai/scripts`, `.ai/dist` and `.ai/market`.
- **HTML views regenerate themselves.** `ai_status`, `ai_log`, `ai_board`, `ai_plan` and `ai_init`
  refresh `TASKS.html`, `.ai/PLAN.md` and `..\.ai\dashboard.html`; a global `session/event` hook
  (8 s throttle per project) also covers **resumed** sessions, so a restart or a fresh plugin
  install no longer needs a manual `ai_log` before the pages appear.
- **Existing workspaces migrate on the next `ai-ensure` / `ai_init`**: a root `TASKS.md` is moved
  into `.ai/` and re-rendered, so nothing is lost and the root stays clean.
- Tests: **41** (2 new for artifact sync; all 39 existing tests pass).

### What's new in 0.6.0

- **Plan & task management.** The new `ai_plan` tool (`show`/`set`/`done`) stores a structured plan
  in `.ai/plan.json`: goals, checklists (with done/undone toggles), and risks (each with a
  severity badge, a mitigation, and an active/resolved flag). Active risks are auto-merged into
  `status.json` → `blockers` so they surface in every status readout.
- **`TASKS.md` is now three-section** (plan → checklist → risks → log) and also rendered as
  **`TASKS.html`**, a self-contained page with status badges and risk colour coding (since 0.7.2
  it shares the dark visual system of the introduction page and switches to cards on narrow
  screens). The `.ai/tasks-enabled` marker is the only switch: `install.ps1` creates it once
  when adopting a project (`ai-ensure` keeps it for the DSH default workspace), and the plugin
  never creates it on its own. Delete the file to stop rendering entirely.
- **Cross-project dashboard**: `<workspace-parent>\.ai\dashboard.html` is generated after every
  `ai_log` and `ai_init`. It scans all sibling projects, highlights rows with active blockers in
  red, and renders a sparkline bar of recent record counts per project.
- **Workspace layout cleaned**: root directory reduced to `AGENTS.md` + `TASKS.md` +
  `dsh-ai-collab.html`; everything else now lives under `.ai/docs/`, `.ai/scripts/`,
  `.ai/dist/` or `.ai/market/`. A stray `dsh-ai-collab-0.4.3.zip` was deleted.
- Tests: **39** (14 new for plan, checklist, risk merging and HTML rendering; all 25 old tests pass).

## Development

```powershell
npm run check     # node --check index.js + lib/*.js
 npm test          # full suite: tool contract, config, task rendering, AGENTS.md preservation, atomic/lock/discipline/handoff/render
npm pack --dry-run
```

## Known limitations

- Verified against the shipped `@deepseek-ai/dsh-tools` contract (`0.2.2`): parameters use the property-map DSL, `output.render` returns an array of content blocks, and the session workspace is resolved loosely through `ctx.get('workingDirectory', false)` with a `process.cwd()` fallback. Still run the preflight in your own DSH build if you modify these parts.
- `ai_init` / `autoInit` are **Windows-only** (packaged PowerShell 5.1); the bundle is declared
  `"os": ["win32"]` and macOS/Linux are not supported yet. On other platforms the scaffold tools
  return `unsupported-platform` instead of failing silently.
- Config values are normalised in-process (no schemastery `Config` yet); invalid values produce warnings in `$DSH_HOME/logs/ai-collab-config.log`.
- A legacy `AGENTS.md` without zone markers is frozen by design; migrate explicitly with `-ForceAgents` or `-ResetAgents`.
- Global discipline toggles rewrite `$DSH_HOME/AGENTS.md`. They only work after `global-migrate`
  has produced the marker + `disciplines/` directory; `global-enable` of a missing module is
  rejected. A global module cannot be disabled for one project only — DSH injects the file
  unconditionally.
- Section §8 of a project `AGENTS.md` is refreshed by `ai-ensure` / `Project/install.ps1`; a rule added
  while no render runs appears after the next `ai_init`, `ai_discipline` change, or session start.
- The locking is cooperative (plugin + `.ai/llm.cmd`); external editors are not blocked.
- The forwarding files for Claude Code / Gemini CLI are only masters under `.ai/entries/`; publish them with `.ai\llm.cmd entries -Publish` when a tool needs auto-discovery.
- Publishing is not automated yet — see `worklog/PUBLISH.md`.

## License

MIT — see [LICENSE](LICENSE). MIT permits commercial use.

- [Disclaimer](docs/DISCLAIMER.md) — the software is provided "AS IS", without warranty;
  back up your workspace before use and review generated changes.
- [Non-commercial request](docs/NONCOMMERCIAL-NOTICE.md) — the author asks you to prefer
  non-commercial use. This is a request, **not** a license condition: MIT still grants
  commercial rights, and the notice adds no restriction.
