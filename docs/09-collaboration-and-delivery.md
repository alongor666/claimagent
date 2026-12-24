# 09 · 协作与交付模型

本文定义「一群不全是工程师的人，各自带着 AI Agent，把合成演练服务做到线上可用」的协作方式。它回答三个问题：**谁负责什么、工件怎么交接、什么算做完**。

> 适用场景：短周期集训 / 创新冲刺 / 跨部门联合开发。核心假设是 **Agent 承担大部分编码，人负责定义、裁决与验收**。

---

## 1. 编队：双负责人 + 平台组

```
                    总牵头（1）
                         │
        ┌────────┬───────┴───────┬────────┐
     前端/演示   规则引擎        AI/抽取     数据/集成
     (业务+技术) (业务+技术)    (业务+技术)  (业务+技术)
        └────────┴───────┬───────┴────────┘
                    合规横切（2）
```

- **每个模块设双负责人**：业务负责人管规则、口径与验收；技术负责人管合并、质量与部署。
- **平台组（2–3 人）**：不写业务代码，负责骨架、CI、模板、部署与随时支援。
- **合规横切**：不占模块，负责红线清单、评审意见与回溯抽查。
- 模块之间通过 **PR + 接口契约** 协作，不直接改对方的目录。

---

## 2. 三类工件契约

### 2.1 任务卡（Task Card）

派工与验收的最小单位。研发变更须关联本仓开放的 GitHub Issue（模板见 [.github/ISSUE_TEMPLATE/task-card.yml](../.github/ISSUE_TEMPLATE/task-card.yml)，静态参考见 [templates/task-card.md](../templates/task-card.md)），PR 正文以 `Closes #N` 关联并由 `scripts/verify-pr.mjs` 自动核验。

```yaml
id: T-2026-001
title: 小额快处分流闸
owner: 业务负责人
agent: 执行该任务的 AI
module: rules
goal: 一句话说明要达成什么
scope:
  include: [允许改的目录/文件]
  exclude: [禁止触碰的共享内核]
acceptance:
  - 可验证判据（命令 + 预期输出）
constraints:
  - 不得改的阈值 / 不得引入的依赖
evidence:
  - 关联 Issue / 设计稿 / 规则依据
```

### 2.2 Agent 卡（Agent Card）

常驻或业务编排 Agent 的按需能力与边界契约（模板见 [templates/agent-card.md](../templates/agent-card.md)）。接入新的常驻业务 Agent 或跨模块自动执行体时，用于声明能力、输入输出、读写权限与降级方式；临时研发协作会话无需重复填写卡片文件，直接按任务卡范围与仓库规约执行。

```yaml
name: rules-agent
version: 0.1.0
capabilities: [规则求值, 黄金用例回归, 冲突检测]
inputs: [CaseFacts, RulePack]
outputs: [Decision, Evidence]
permissions:
  read: [rules/, tests/]
  write: [rules/]
  forbidden: [main, deploy/]
sla:
  timeout_seconds: 120
  max_retries: 2
```

### 2.3 决策记录（Decision）

一条不可逆或跨模块的选择，必须留痕。

```yaml
id: D-012
date: 2026-01-01
context: 为什么必须现在决定
options: [A, B, C]
decision: B
consequences: 代价、影响范围、回滚方式
owner: 拍板人
```

---

## 3. 工作流

```mermaid
flowchart LR
    I["Issue / 任务卡"] --> B["开分支"]
    B --> A["Agent 编码 + 自测"]
    A --> P["提 PR"]
    P --> C["CI：类型 / 测试 / 构建 / 脱敏"]
    C -->|失败| A
    C -->|通过| R["按需评审，核对阻断项"]
    R --> M["核验职责和门禁后合并"]
    M --> D["部署 / 预览"]
```

硬规则：

1. **禁止直推 `main`**，所有改动走 PR 并保持工作树、分支与会话隔离（见 [决策 0034](decisions/0034-worktree-branch-session-isolation.md)）。
2. **必需检查全绿**：`Typecheck, test and sanitize` 与 `Scan for sensitive content`（见 [只读核验 PR](pr-verification.md) 与 [决策 0031](decisions/0031-decouple-production-drift-from-pr-gate.md)）。
3. **按需独立评审**（见 [决策 0004](decisions/0004-optional-pr-review.md)），未解决的严重问题阻塞合并。
4. **Agent 不自行发布**。普通职责内 PR 可按 [决策 0015](decisions/0015-agent-pr-merge.md) 经门禁合入；仓库指令文件（`AGENTS.md` 等）按 [决策 0029](decisions/0029-owner-only-agent-policy.md) 由所有者本人审批并手动合并。
5. **跨模块改动**须经受影响模块负责人确认；涉及不可逆或契约变更先走 [变更闸门](governance/change-gate.md)。

---

## 4. 完成定义（DoD）

一个任务算「做完」，必须同时满足：

- [ ] 代码合并，CI 全绿
- [ ] 有对应的测试（正常 + 边界 + 拒绝路径）
- [ ] 有任务卡要求的证据（截图、日志、演示链接）
- [ ] 文档/配置同步更新
- [ ] 业务负责人验收通过
- [ ] 可在预览环境点开验证

「本地能跑」不算完成；「CI 绿 + 可预览 + 业务验收」才算。

---

## 5. 节奏

| 时点 | 活动 | 目的 |
| :--- | :--- | :--- |
| Day 0 | 集中开营（1 小时） | 讲骨架、任务卡、Agent 用法、验收标准 |
| Day 1–N | 异步推进 | 按任务卡交付，每日在 Issue 留进展 |
| 每日 | 15 分钟站会（可选） | 只讲阻塞与接口变更 |
| 中途 | 不定时会议 | 解决跨模块分歧 |
| 终期 | 两次现场评审 | 每组 5 分钟 + 端到端剧本 |

---

## 6. 部署

- 抽象节点角色、跨环境选路与研发/发布双轨边界见 [开发拓扑与协作枢纽](dev-topology.md)。
- 单体应用 + Docker，一条命令起。
- 通过反向代理挂到既有域名的子路径（`/demos/<project>/`）。
- 预览与线上演练核对应用版本、配置结构和关键路径。按环境使用各自受控的会话、配置值与合成批次。
- 本地验证和线上演练均按[第一原则](../AGENTS.md#0-第一原则线上真实运行业务全程合成)生成合成业务数据，并分别记录环境和验证结果。

---

## 7. 反模式

| 反模式 | 后果 | 替代做法 |
| :--- | :--- | :--- |
| 不划模块，谁都能改 | 冲突、覆盖、无法归因 | 模块目录所有权 + PR |
| 任务卡只写「做个 XX」 | Agent 自由发挥，返工 | 目标 + 范围 + 验收 + 禁止项 |
| Agent 合并超出职责或未验收的 PR | 无人担责 | 核对任务指派、验收证据和最终提交 |
| 用聊天传上下文 | 信息丢失、无法审计 | 工件（Issue / PR / 配置文件） |
| 只做业务验收不看 CI | 技术债累积 | 自动化门禁前置 |
| 共享盘直接编辑 | 无版本、互相覆盖 | 只读发布面 + 分支 PR |
