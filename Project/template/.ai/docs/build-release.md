# 构建、验证与发布（按需查阅）

> 本文件是 `AGENTS.md` §4 的展开。选读顺序：环境 → 构建命令 → 验证口径 → 发布（含脱敏）→ 回滚。

## 1. 环境与命令

`AGENTS.md` §4 只写结论与"改完必须跑什么"；具体命令由项目填写：

- 构建：{{BUILD_CMD}}（占位符，若未替换则先问用户具体命令）
- 验证：`npm run check; npm test`（示例；项目用自己的检验命令）
- 产物目录：{{OUTPUT_DIR}}
- 烧录 / 装载：{{FLASH_NOTE}}

> 平台差异：Windows PowerShell 5.1 下 `.ps1` 必须 UTF-8 **with BOM**，否则中文乱码、严重时整脚本解析失败；`.cmd` 不能带 BOM。

## 2. 验证口径

- 测试未跑或失败，**不得**宣称完成；至少给出用例数（如 `npm test → 46 passed / 0 failed`）与耗时。
- 修改涉及发布产物（解析、安装、打包）时，加一次真实产物核验：`npm pack --dry-run` 或构建产物解包检查。
- 失败时保留现场（日志、退出码、最小复现），不重跑覆盖。

## 3. 发布（脱敏）

发布 = 对外分发，属高危动作，按 §8 项目纪律（如 `P-release-sanitized`）执行：

1. `npm run check` + 全量测试通过；
2. `node scripts/scan-pack.mjs`（或 `npm run pack:scan`）过发布门禁：`npm pack --dry-run` 清单白名单（拒绝工作区 `.ai/`、`worklog/`、`AGENTS.md`、`TASKS.html`、`disciplines.json`）+ 实际 tarball 解包复扫本机路径、主机名、`DSH_HOME`、仓库根、令牌、私钥；有私有仓库名、内网域名等再加 `--deny <正则>`。退出码 0 通过 / 1 有问题 / 2 环境错误；
3. 版本号只改 `package.json`，同步 `docs/CHANGELOG.md` 与详情页（README / `locale/*.json`）；
4. `npm publish --access public`；服务端受理后约 2–3 分钟才生效，用 `npm view <pkg> version` 确认；
5. **发布后复扫**：下载正式发布的 tarball 解包，用同一规则再扫一遍（本机路径、账号、令牌、内网地址、其他私有仓库地址）；
6. 发现问题：先发补丁版本（`deprecate` 旧版），撤版需 npm 网页或 `--otp` 验证码。

## 4. 站点与市场

- GitHub Pages 源在 仓库 Settings → Pages；路径大小写敏感，归档改名后必须同步。
- 市场条目（awesome-dsh-plugin 等）一次 PR 只改一个条目文件，描述单行、准确、无营销词。
- 公告/归档记录写进 repo 的 `docs/CHANGELOG.md`；内部工作记录放外部备份，不进发布包。

## 5. 回滚

| 情况 | 做法 |
|---|---|
| 单版本 bug | 发补丁版本（+1 patch）；`npm deprecate` 问题版本 |
| 已发布且含敏感信息 | 立即发干净补丁版 + `deprecate`；撤版需网页 2FA |
| 仓库历史含敏感信息 | `git filter-repo --invert-paths` 重写 + 备份 bundle + `--force-with-lease` 强推 |
| 本地误改 | 只撤销本轮改动（`git checkout -- <文件>`），不动用户未提交内容 |
