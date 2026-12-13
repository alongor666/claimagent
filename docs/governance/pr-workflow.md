# PR 工作流

本文件是 [README.md](README.md) §2 的细则，定义从开分支到合并的完整动作。

---

## 1. 开 PR 前

- 有对应的 Issue / 任务卡；没有任务卡不开工。
- 从最新 `main` 切分支，不在旧基线上叠加。
- 本地跑过：`npm run check`、`python3 scripts/check-governance.py`、`python3 scripts/check-sanitization.py`。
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

- 至少 **1 名人类 approve**；AI 预评审只能作为参考，不能替代。
- 评审关注：行为是否符合任务卡、边界与拒绝路径、测试是否可失败、脱敏是否干净、回滚是否可行。
- 严重问题未解决前不得合并；作者不得单方降级或关闭。
- 评审 48 小时无响应，升级到模块负责人。

## 5. 合并

- 必需检查全绿：`Typecheck, test and sanitize`、`Scan for sensitive content`。
- 默认 squash merge；标题用 Conventional Commits。
- 合并后确认 `main` 的 CI 绿，再进入部署。
- 部署类 PR 禁止 auto-merge。

## 6. Agent 行为

- 可建分支、提 PR、评论、修 CI。
- **不可 approve、不可合并、不可直推 `main`、不可改保护规则**。
- CI 失败时附日志摘要与下一步，不无脑重试；超过 3 次失败转人工。

## 7. 单人仓例外

当前仓库只有 owner 一名协作者，owner 自己开的 PR 无法自我 approve。此时：

1. 必需检查仍须全绿；
2. 使用 `gh pr merge --admin` 合并，并在 PR 注明「单人仓 bootstrap，待第二位协作者加入后取消」；
3. 有第二位协作者后，取消该例外，恢复 1 人评审。

## 8. 常见拒绝原因

| 原因 | 处理 |
| :--- | :--- |
| 无任务卡 / 无验收判据 | 先补 Issue |
| 测试缺失或孤儿测试 | 补测试并确认被收集 |
| 含真实数据 / 内部信息 | 改为合成数据，重跑脱敏 |
| 改阈值无 ADR | 走 CHANGE GATE |
| 范围过大、混多个问题 | 拆 PR |
