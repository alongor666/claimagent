# 治理总览

本目录是 ClaimAgent 的治理规则集。`AGENTS.md` 是正本，本目录是分区细则，只加严不放松。

---

## 1. 角色与决策权

| 角色 | 决定什么 | 不能决定什么 |
| :--- | :--- | :--- |
| **Owner** | 治理条款、阈值、公开边界、合并链 | 不替代业务验收 |
| **技术负责人** | 架构、依赖、部署、代码质量 | 不改业务口径 |
| **业务负责人** | 规则内容、验收标准、案例口径 | 不改治理与部署 |
| **合规横切** | 红线清单、评审否决 | 不写业务代码 |
| **Agent** | 建分支、写代码、提 PR、评论 | 不合并、不发布、不改保护规则 |

**一条铁律**：提议者与放行者不能是同一人；Agent 不能给自己 approve。

---

## 2. 工作流

```mermaid
flowchart LR
    I["Issue / 任务卡"] --> C["认领并建分支 i/<N>"]
    C --> A["Agent 编码 + 自测"]
    A --> P["提 PR（Closes #N）"]
    P --> G["CI：typecheck / test / governance / sanitize"]
    G -->|失败| A
    G -->|通过| R["AI 预评审"]
    R --> H["人类 approve"]
    H --> M["人工合并"]
    M --> V["核对实际合并提交的主干检查"]
    V --> D["部署 / 预览"]
```

规则：

1. 先有 Issue/任务卡，再开工；PR 用 `Closes #N` 关联。
2. 分支命名 `i/<issue-number>` 或 `feat/<slug>`。
3. 禁止直推 `main`；合并前 CI 必须全绿。
4. AI 预评审结论留在 PR 评论；人类 approve 才算数。
5. 合并后确认主干 CI 绿，再进入部署。

细则见 [pr-workflow.md](pr-workflow.md)（分支命名、评审 SLA、合并、缺少评审人的处理）。

---

## 3. 标签

| 标签 | 含义 |
| :--- | :--- |
| `task` | 任务卡 |
| `module:frontend` / `module:rules` / `module:ai` / `module:data` | 归属模块 |
| `needs:owner` | 需要 owner 拍板 |
| `blocked` | 被外部依赖阻塞 |
| `governance` | 治理/流程变更 |

---

## 4. 必需检查

| 检查 | 内容 | 失败后果 |
| :--- | :--- | :--- |
| `CI` | typecheck + 单元测试 + 治理 + 脱敏 | 阻塞合并 |
| `Sanitization Gate` | 敏感词 / 文号 / 密钥 / 本地路径 | 阻塞合并 |
| 人工评审 | 至少 1 名人类 approve | 阻塞合并 |

> 公开仓不启用 CODEOWNERS 文件（避免公开个人账号）；主干评审由 GitHub 规则集 `require 1 approval` 强制，管理员的技术例外不构成免审授权。只读核查见 [deploy-and-ruleset.md](deploy-and-ruleset.md)。

---

## 5. 规则索引

- [rules.md](rules.md)：PR、验证、测试、数据、部署、安全、减法、记忆。
- [change-gate.md](change-gate.md)：什么必须写 ADR，五要素与流程。
- [internal-platform.md](internal-platform.md)：内部平台复用、登录闸与共享基础设施。
- [../decisions/](../decisions/)：决策记录（append-only）。

---

## 6. 治理分层

| 档位 | 路径 | 规则 |
| :--- | :--- | :--- |
| frozen | `AGENTS.md`、`docs/governance/**`、规则阈值、脱敏脚本 | owner 显式授权 + `[policy-override]` |
| append-only | `docs/decisions/**` | 只增不改 |
| user-only | `private/**`、本机记忆 | 永不入库 |

---

## 7. 例外与提修法

- 紧急修复可先合并后补 ADR，但必须在 24 小时内补登，并在 PR 说明原因。
- 认为某条治理与工程实践冲突：在 PR 或 Issue 中**引证据、标影响、给替代方案**，走 CHANGE GATE；修法落地前按现行规则执行。
- 禁止以「行业惯例」「大家都这样」为由单方面绕过已登记的裁定。
