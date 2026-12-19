# PR 工作流

本文件是 [README.md](README.md) §2 的细则，定义从开分支到合并的完整动作。

---

## 1. 开 PR 前

- 有对应的 Issue / 任务卡；没有任务卡不开工。
- 从最新 `main` 切分支，不在旧基线上叠加。
- 本地跑过：`bun run check`、`python3 scripts/check-governance.py`、`python3 scripts/check-sanitization.py`（Windows 将 `python3` 换成 `python`）。
- 数据为合成数据；未提交 `private/`、`.env`、`data/*.db`、`dist/`。

## 2. 分支命名

| 类型 | 格式 | 示例 |
| :--- | :--- | :--- |
| 任务 | `i/<issue-number>` | `i/12` |
| 功能 | `feat/<slug>` | `feat/self-service-route` |
| 修复 | `fix/<slug>` | `fix/timezone-night` |
| 文档 | `docs/<slug>` | `docs/pr-workflow` |

## 3. PR 描述

使用 `.github/pull_request_template.md`，至少包含：

- **改了什么**：问题、最终行为、`Closes #N`。
- **如何验证**：真实命令与输出，未运行项说明原因。
- **数据与脱敏**：合成数据声明、未提交敏感路径。
- **剩余风险与回滚**：已知限制、回滚方式。
- **跨 PR 相对状态自检**：是否描述了另一个 PR 的相对状态。

## 4. 评审

- 不强制人类审批。按风险和影响范围决定是否发起独立评审。
- 评审关注：行为是否符合任务卡、边界与拒绝路径、测试是否可失败、脱敏是否干净、回滚是否可行。
- 严重问题未解决前不得合并；作者不得单方降级或关闭。
- 发起评审时在 PR 中记录所审完整提交号、范围、结论和未解决问题。同一提交、同一条件可复用证据。新提交须重新核验。
- 评审 48 小时无响应，升级到模块负责人。

## 5. 合并

- 必需检查全绿：`Typecheck, test and sanitize`、`Scan for sensitive content`。
- 默认 squash merge；标题用 Conventional Commits。
- 合并后用 GitHub 返回的实际合并提交核对 `main` 的两项 push 检查，再进入部署。其他提交的成功不能替代本次结果。
- 部署类 PR 禁止 auto-merge。

## 6. Agent 行为

- 可建分支、提 PR、评论、修 CI。
- 遵守工作树、分支、session 隔离：只操作本人负责的工作树与分支，不介入其他工作树、分支、session 的工作实施；不代其他会话或 PR 提交、推送、合并。
- 合并按 [决策 0015](../decisions/0015-agent-pr-merge.md) 走受信任的入口。禁止代批、直推 `main` 或自行发布。保护规则修改须专项授权。
- CI 失败时附日志摘要与下一步，不无脑重试；超过 3 次失败转人工。

## 7. 合并授权

合并者核对最终提交、任务卡、全部必需检查、生产防漂移复验及业务验收。已有修改请求、未解决的评审讨论或严重问题时停止合并。满足合并门禁后，Agent 可合并本人受正式指派负责的 PR。冻结变更仍须 owner 显式授权。

## 8. 常见拒绝原因

| 原因 | 处理 |
| :--- | :--- |
| 无任务卡 / 无验收判据 | 先补 Issue |
| 测试缺失或孤儿测试 | 补测试并确认被收集 |
| 含真实数据 / 内部信息 | 改为合成数据，重跑脱敏 |
| 改阈值无 ADR | 走 CHANGE GATE |
| 范围过大、混多个问题 | 拆 PR |
