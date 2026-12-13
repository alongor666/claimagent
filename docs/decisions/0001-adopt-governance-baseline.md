# 0001 · 采纳治理基线

```yaml
id: 0001
title: 采纳治理基线：AGENTS.md + 规则集 + PR 模板 + 变更闸门
date: 2026-12-13
owner: owner
status: accepted
```

## 背景

项目进入多人 + 多 Agent 并行开发阶段：10 名成员、每人配 Agent 写代码、短周期冲刺。没有统一治理时，典型失败是：直推主干、任务无验收、阈值随意改、内部资料误入公开仓、部署靠手改服务器。

需要一个**足够轻、能自动执行、对非工程师友好**的治理基线，而不是一套需要专人维护的流程文档。

## 选项

| 选项 | 优点 | 代价 |
| :--- | :--- | :--- |
| A. 不设治理，靠口头约定 | 启动快 | 冲突、覆盖、泄露、无法回溯 |
| B. 重型流程（多级审批、固定文书） | 看起来严谨 | 拖慢短周期冲刺，非工程师难以执行 |
| C. 轻治理：AGENTS.md + 规则集 + 自动化门禁 + ADR | 规则少而硬，机器执行，人只做验收 | 需要一次性搭建 CI 与模板 |

## 决定

采纳 **C**：

1. `AGENTS.md` 作为唯一正本，定义优先级、合并链、验证、分层与变更闸门。
2. `docs/governance/` 存放分区细则（PR、测试、数据、部署、安全、减法、记忆）。
3. `.github/` 提供 PR 模板与任务卡 Issue 模板；评审由 GitHub 规则集 `require 1 approval` 强制（公开仓不启用 CODEOWNERS，避免公开个人账号）。
4. `docs/decisions/` 以 ADR 记录不可逆决策，append-only。
5. CI 强制 `typecheck + test + governance + sanitization`；人工只做业务验收与最终 approve。

## 后果

- 所有改动走分支 + PR；Agent 不可合并、不可发布。
- 阈值与公开边界变更必须先写 ADR。
- 新增治理检查脚本 `scripts/check-governance.py`，与脱敏扫描并列。
- 短期增加一次搭建成本；长期减少返工与事故。

## 回滚

治理文件均为普通 Markdown 与 CI 步骤，回滚方式：

1. 回退本 ADR 与 `AGENTS.md`、`docs/governance/`；
2. 从 CI 移除 governance 步骤；
3. 保留 `docs/decisions/` 历史，不做删除（append-only）。

回滚代价低，但会重新暴露直推、阈值漂移与内部资料误入公开仓的风险。
