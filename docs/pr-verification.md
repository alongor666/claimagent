# 只读核验 PR

在可信工作树执行，使用已登录且能读取仓库、评审与 Actions 的 GitHub CLI。请先确认 `gh repo view` 指向目标仓库。以下编号为示例。

```bash
bun run pr:verify -- --pr 12
bun run pr:verify -- --merge-status 12
```

`--pr` 输出目标仓库、完整提交号与工作流运行编号，核对任务、评审及两项 Actions 必需检查。`--merge-status` 读取 GitHub 合并状态及当前头提交的检查汇总。退出码 0 表示所选模式的检查通过，1 表示有阻断项，2 表示参数错误或证据不完整。

## 查看合并阻断

- 按 [ADR 0031](decisions/0031-decouple-production-drift-from-pr-gate.md)，主干合并仅要求两项仓内 GitHub Actions 必需检查（`Typecheck, test and sanitize` 与 `Scan for sensitive content`）及与主干同步；生产漂移核验已下沉至独立运维巡检与发布门禁，不再作为主干 PR 必需状态检查。
- `BEHIND` 表示分支落后于受严格保护的主干，`DIRTY` 表示存在合并冲突。同步或解冲突后，按新头提交等待两项 Actions 检查重新通过。
- 任意授权终端推送前运行 `bun run check`、`python3 scripts/check-sanitization.py` 和 `python3 scripts/check-governance.py` 即可在本地预检，不再依赖单机私有建单回执。

## 合并前

- PR 须以 `main` 为目标、非草稿、可合并，并关联本仓待关闭的任务卡。使用 `Closes #N`，以 GitHub 识别的关联为准。
- 按 [ADR 0004](decisions/0004-optional-pr-review.md) 取消固定批准人数。独立评审按需，普通 PR 无评审记录可以通过。平台仍要求评审、存在修改请求、未解决的评审线程或状态不明时停止放行。
- 对照[冻结范围](../AGENTS.md#8-治理分层)检查标题或提交信息中的 `[policy-override]`。当前个人仓以所有者发起带标记的 PR 或所有者对当前提交的正式批准作为可核验证据。授权证据只覆盖对应变更。引擎文件按共同祖先与当前提交比较阈值。
- 使用 PR 对应提交的 `pull_request` 运行，核对两项必需检查的最新运行和本轮作业、关键步骤。包含增量治理脚本的版本还要求提交扫描与 PR 策略步骤通过。包含浏览器冒烟脚本的版本须通过对应步骤。

## 合并后

只核对 GitHub 返回的实际合并提交在 `main` 上的 `push` 检查。输出通过不追认合并前审批，也不能证明部署或业务验收完成。

## 适用边界

工具在核验前后重读 PR 与工作流，读数改变时请重跑。单项查询最多读取 100 条记录，遇到截断、不可读取的评论或缺少证据时停止放行。提交号变化后重新核验。

放行人按 [决策 0015](decisions/0015-agent-pr-merge.md) 核对任务职责、评审独立性、验收判据、普通评论中的严重问题及解决依据。工具不解读自然语言评论，也不把自测报告计为批准。

## 推送前与 CI

```bash
python3 scripts/check-sanitization.py  # Windows: python scripts/check-sanitization.py
bash scripts/scan-commits.sh origin/main HEAD
```

第一条覆盖当前工作区和本地敏感词。第二条通过校验过的 Gitleaks 8.30.1 扫描指定提交区间，包含中途加入、后来删除的内容。下载失败、校验和不符、提交不可读或发现问题均返回非零。只支持已登记的 Linux 和 macOS 平台。CI 按 PR 的基线和头提交或主干推送前后提交执行。公开仓必须在推送前先检查。

PR 增量检查使用共同祖先比较文件，拒绝改写或删除历史决策及缺少标记的冻结变更。变更规则阈值时，在 PR 正文引用已采纳的相关决策，如 `ADR 0001`（仅格式示例）。自动检查核对编号与状态，评审人核实决定的适用范围。标题或正文更新会重新运行增量检查。

## 自动核验与时点

针对目标为主干的 PR，原有脱敏检查中的 `Check PR evidence` 步骤以只读方式核对当前提交、任务关联、就绪状态、评审讨论、修改请求和冻结文件授权。该步骤不会等待正在执行的工作流。检查名和批准人数沿用 ADR 0004。合并权限遵循 ADR 0015。

打开、重新打开、推送、编辑及切换草稿状态会刷新检查。单独修改任务状态、提交评审或解决讨论可能不会触发新运行。此时重新运行对应提交的脱敏检查，合并前仍执行完整的 `bun run pr:verify -- --pr N`。证据不完整或已变化时重新核验。

## 发布预检与独立线上巡检

发布候选运行 `node scripts/verify-mirror-contract.mjs`。同一命令在 CI 中执行，验证两个挂载、V5 镜像开启与关闭、匿名拒绝正文摘要，以及无权和获准观察会话。契约见 [镜像访问契约](../deploy/mirror-access-contract.json)。

按 [ADR 0031](decisions/0031-decouple-production-drift-from-pr-gate.md)，线上应用构件、知识镜像版本、状态快照来源与批准场次契约的只读漂移核验作为独立的运维巡检与发布门禁运行，发现漂移时触发核查或阻断下次发布，不再锁死日常 PR 合入 `main`。应用发布后应同步登记并核对实际构件、现行授权和探针结果。线上接入与凭据仍保留在项目已获准的私有运维记录中，不进入公开仓。

## 二期权限与构件隔离的本地合成验收

对应 [总清单 #72](https://github.com/alongor666/claimagent/issues/72)、[权限 #73](https://github.com/alongor666/claimagent/issues/73) 和 [运行隔离 #79](https://github.com/alongor666/claimagent/issues/79)。全程使用合成身份、案件与回执。

```bash
bun run test --maxWorkers=1 --minWorkers=1 tests/adr-0020-access-policy.test.ts tests/formal-artifact.test.ts tests/v3-access.test.ts tests/sim-core.test.mjs
```

| 验证层次 | 通过判据 | 尚未验证 |
| --- | --- | --- |
| [页面模拟](../web/chat/sim-core.js) | SIM-02 可演练网关缺失、跨机构分派、撤权及回执延迟，逐项显示阻断原因和恢复操作。撤权清空草稿，回查不重复发送。 | 仅有页面内状态，刷新即重置。无网络调用，不能用作下列权限、构件或线上回执证据。 |
| [离线权限判定](../tests/adr-0020-access-policy.test.ts) | 两组织各两案，每名顾问逐案核对读取、附件、订阅与写入的决定及审计理由。本人分派案撤权后立即拒绝上述新请求。 | [决策 0020](decisions/0020-claim-access-management-proposal.md) 仍待裁定，离线函数未接入正式请求。 |
| [演练接口](../tests/v3-access.test.ts) | 同批重载席位配置完成转派后，旧凭据读取、办理和提案处理均返回 401。原提案仍待办，客户未收到改写。接任顾问完成处理后客户仅收到一次。 | 平台身份由合成夹具提供，未测线上停权传播、已开页面清屏或外部渠道。 |
| [独立正式构件](../tests/formal-artifact.test.ts) | 缺逐案鉴权、消息发送或案件读取方法时拒启。测试端口齐备后仅回环健康检查可用，根路径及两个演练挂载下的席位、案件与提案接口均返回空正文 404。 | [决策 0023](decisions/0023-formal-build-isolation.md) 限本地与持续集成，未接真实上游。 |

正式试点前，业务负责人需明确机构、案件分派、转派与双闸职责，平台负责人需明确身份及组织来源与撤权时限，合规负责人需明确复核责任与审计留存。经负责人确认并登记生效决策后，再按获准范围逐项验收。任何正式业务系统接入另行专项授权。

## 项目动态快照

主干的 CI 或脱敏工作流结束后，状态工作流读取当前主干的两项检查和开放任务、PR 总数。按提交号核对运行结果，将快照保存在工作流产物中。生成过程不写主干，不修改线上文件。快照只代表记录时间，环境状态和公告仍由维护者核实。

本地预览可执行 `bun run status -- --dry-run`。准备已获授权的发布产物时，在隔离的构建目录运行 `bun run status`，检查快照中的提交、结果和时间再同步。页面每 30 秒重读已提供的文件，缺少可信提交时显示“未核实”。
