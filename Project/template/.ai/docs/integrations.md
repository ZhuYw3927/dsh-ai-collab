# 多工具接入与转发（按需查阅）

> 目标：项目里只有 `AGENTS.md` 一个入口，其他工具用最小代价指向它。

## 1. 直接读 AGENTS.md 的工具

DSH、Cursor 3.x、VS Code Copilot、Codex 等直接读项目根 `AGENTS.md`，**不需要**任何转发文件。

## 2. 只认固定文件名的工具

只认 `CLAUDE.md`（Claude Code）/ `GEMINI.md`（Gemini CLI）的工具，二选一：

1. **用户级一次性转发（推荐）**
   - Claude Code：`~\.claude\CLAUDE.md` 写一行"若当前目录存在 AGENTS.md，则遵循 AGENTS.md"。
   - Gemini CLI：`~\.gemini\settings.json` 设 `"contextFileName": "AGENTS.md"`。
   这样所有项目零冗余。
2. **项目内临时落地**：`& .ai\llm.cmd entries -Publish` 生成转发文件，用完 `& .ai\llm.cmd entries -Remove` 收回。
   - 转发母版在 `.ai\entries\`；改规则只改 `AGENTS.md`，`entries -Publish -Force` 会同步。
   - 转发文件本身就是"改路径 / 改命令"的复制品，容易漂移，用完即删。

## 3. 冲突与顺序

- 同一条规则在 `AGENTS.md` 与工具私有文件里冲突时，以 `AGENTS.md` 为准，并删掉私有文件。
- 工具注入的全局指令（如 `$DSH_HOME\AGENTS.md`）优先于项目内规则：项目规则只能更严，不能更松。
- 多个 AI 同时改同一文件时，先 `git status` 看是否有他人未提交改动；有则先对齐再动手。

## 4. 检查清单

- [ ] 项目根只有 `AGENTS.md`（+ `.ai\`），没有长期驻留的 `CLAUDE.md` / `GEMINI.md`
- [ ] `AGENTS.md` 的 §2 开工/收工命令在新机器上可执行（路径用 `$env:DSH_HOME`，不写死盘符）
- [ ] `.ai\entries\` 与已发布的转发文件一致，或已 `-Remove`
