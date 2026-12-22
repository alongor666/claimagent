# 理赔服务智能化架构 · 24 项能力演进检查清单

本文档将「管理面 — 价值链 — 运行线 — 底座」目标架构蓝图转化为可逐条对账、分阶段验收的 ClaimAgent 能力检查清单，并强叠加本仓现役的治理与安全底线。用于二期立项、方案评审和能力验收对照。

> **口径与边界（遵循 [AGENTS.md](../AGENTS.md)）**：当前各环境坚持「线上真实运行，业务全程合成」。下表状态严格区分 `已实现（合成）`、`部分实现（合成）`、`待批规划` 与 `新增缺口`；凡涉及正式核心理赔、真实业务人员与客户数据、外部数据、真实合作维修网点及资金结算的条目，均须另获专项授权并先走 [变更审批（CHANGE GATE）](governance/change-gate.md)。本文档不含任何外部机构标识，也不替代已冻结的规则阈值或权限契约。

## 架构运用三条原则

1. **避免名词驱动堆砌智能体**：状态追踪、超时督办、指标统计、合规校验优先由确定性规则引擎、领域事件流和只读看板承担；仅在语义理解、多维归纳与沟通建议环节受控引入大模型。
2. **强制叠加人机权责与出站护栏**：目标态蓝图必须与三级提案权责（L1 自动、L2 副驾人工确认、L3 人工接管静音）、对客出站过滤、到账回执核验及岗位撤权清屏结合使用，模型无直接改案或付款权限。
3. **统一业务中文全称与准确术语**：在设计文档与评审材料中校准模糊或错写表述，例如「涉诈/涉诉风险预测」「高危/加急案件识别」「查勘/定责」「协同决策辅助」「统一数据与业务支撑底座」。

## 五维 24 项能力检查清单

### A. 顶层「面」：全案智能编排与管理层（6 项）

| 编号 | 检查项 | 当前状态 | 本仓落点或归口议题 | 未来落地验收判据 |
| :--- | :--- | :--- | :--- | :--- |
| `[A1]` | **全案智能编排与调度中枢**（案件 × 状态 × 风险 × 人员 × 资源 → 下一最佳行动） | 部分实现（合成） | [`proposal-engine.ts`](../src/core/proposal-engine.ts) · [`v3-service-queue.ts`](../src/group/v3-service-queue.ts) · [#72](https://github.com/alongor666/claimagent/issues/72) | 支持多案并发下的动态分配、跨席转派与资源冲突提示，且每次调度带可解释依据与人工覆写记录。 |
| `[A2]` | **涉诈/涉诉风险预测** | 部分实现（合成） | [`customer-risk-intent.ts`](../src/core/customer-risk-intent.ts) · [`shadow-risk-classifier.ts`](../src/learning/shadow-risk-classifier.ts) · [#202](https://github.com/alongor666/claimagent/issues/202) | 从会话与案件特征识别投诉升级、监管诉求与疑似欺诈信号，输出置信度与证据摘要，触发人工复核而非自动拒赔。 |
| `[A3]` | **高危/加急案件识别** | 已实现（合成） | [`engine.ts`](../src/rules/engine.ts) · [`customer-injury.ts`](../src/core/customer-injury.ts) | 重案（`R5`）、人伤（`D9_FORCED_ONSITE`）、夜间、延迟报案与情绪激化等条件命中即标红优先处理并强制人工接管。 |
| `[A4]` | **管理动作督办闭环** | 已实现（合成） | [`proactive-worker.ts`](../src/core/proactive-worker.ts) · [`node-timing.ts`](../src/sla/node-timing.ts) · [`v3-improvements.ts`](../src/group/v3-improvements.ts) | 三级超时熔断（L1/L2/L3）自动升级，主管下发整改工单并闭环复验至达标。 |
| `[A5]` | **机构与人员管理**（活动量、人效、高危人员行为识别） | 新增缺口 | [#81](https://github.com/alongor666/claimagent/issues/81) · [#202](https://github.com/alongor666/claimagent/issues/202) | 建立机构及人员处理时效、在途件数、超时率、高危违规操作（越权承诺、跳过核验等）预警看板。 |
| `[A6]` | **合作商与维修资源管理**（资源配置、维修投资回报率评估） | 待批规划 | [收益核算方法](05-roi.md) · [#189](https://github.com/alongor666/claimagent/issues/189) · [#197](https://github.com/alongor666/claimagent/issues/197) | 跟踪合作修理厂及 4S 店承接量、修换比、减损净额、返修率与客户评分，支持按净收益调整推修权重。 |

### B. 中层「价值链」：理赔全流程 8 + 1 环节（4 项）

| 编号 | 检查项 | 当前状态 | 本仓落点或归口议题 | 未来落地验收判据 |
| :--- | :--- | :--- | :--- | :--- |
| `[B1]` | **接报案 → 查勘/定责** | 已实现（合成） | [`orchestrator.ts`](../src/agents/orchestrator.ts) · [`v4-single-case.ts`](../src/group/v4-single-case.ts) · [`v4-injury-case.ts`](../src/group/v4-injury-case.ts) | 覆盖单方车损自助/到场双轨与双方涉人伤强制现场双岗派单（查勘与人伤），附事故认定书与影像预检回执。 |
| `[B2]` | **定损 → 核价 → 核损** | 部分实现（合成） | [`engine.ts`](../src/rules/engine.ts)（核损锁 `R4` 与低碳控损） · [`v4-single-case.ts`](../src/group/v4-single-case.ts) · [#72](https://github.com/alongor666/claimagent/issues/72) | 已有核损锁与合成清单核准；未来补齐独立核价环节（配件价目比对、工时合理性校验、修换经济性测算）。 |
| `[B3]` | **理算 → 核赔 → 支付/结案** | 部分实现（合成） | [`v4-single-case.ts`](../src/group/v4-single-case.ts) · [`v4-injury-case.ts`](../src/group/v4-injury-case.ts) · [`receipt-guard.ts`](../src/core/receipt-guard.ts) · [#79](https://github.com/alongor666/claimagent/issues/79) | 合成五一致到账回执与双方涉人伤双分账已验证；二期经适配端口对接正式核赔规则与财务到账回执。 |
| `[B4]` | **结案后回访与异议续跟**（相对常规流程图的增强环） | 已实现（合成） | [`customer-experience.ts`](../src/learning/customer-experience.ts) | 结案后仍保留四维体验回访与低分续跟机制，未解异议不可静默关闭。 |

### C. 中下层「四条核心运行线」（6 项）

| 编号 | 检查项 | 当前状态 | 本仓落点或归口议题 | 未来落地验收判据 |
| :--- | :--- | :--- | :--- | :--- |
| `[C1]` | **客户线 · 客户理赔服务助手**（问答、补件、理赔后服务） | 已实现（合成） | [`agent.ts`](../src/group/agent.ts) · [`knowledge-answer.ts`](../src/group/knowledge-answer.ts) · [`vision-precheck.ts`](../src/group/vision-precheck.ts) | 获准主题有据直答、反光近照只补一张、进度透明、高风险与超范围零编造转人工；未来补齐理赔后保单、续保与增值服务衔接。 |
| `[C2]` | **客户线 · 客户洞察智能体**（跨案画像、理赔倾向） | 部分实现（合成） | [`v5-profile.ts`](../src/group/v5-profile.ts) · [`customer-needs.ts`](../src/learning/customer-needs.ts) · [#202](https://github.com/alongor666/claimagent/issues/202) | 现有单案及离线评价回流沟通画像；未来打通跨案客户偏好（沟通风格、敏感点、历史服务记录），辅助管家个性化响应。 |
| `[C3]` | **理赔人员线 · 理赔技能智能体**（查勘、估损、核价、代位副驾） | 部分实现（合成） | [`agent-proposals.ts`](../src/core/agent-proposals.ts) · [#202](https://github.com/alongor666/claimagent/issues/202) | 已有对话、推修与涉人伤代位副驾建议；未来扩展查勘要点核对、受损部位估损建议与核价异常提示，全部走 L2 人工确认。 |
| `[C4]` | **理赔人员线 · 人员质检智能体**（端到端监测状态与操作风险） | 部分实现（合成） | [`v3-quality.ts`](../src/group/v3-quality.ts) · [`quality-judge.ts`](../src/core/quality-judge.ts) · [#81](https://github.com/alongor666/claimagent/issues/81) · [#202](https://github.com/alongor666/claimagent/issues/202) | 已有发消息规范、自主择厂告知与待办响应监测；未来扩展至通话录音质检与全流程合规操作风险评分。 |
| `[C5]` | **案件线 · 案件状态智能体**（状态、风险、历史操作） | 已实现（合成） | [`domain-events.ts`](../src/core/domain-events.ts) · [`manager-evidence.ts`](../src/group/manager-evidence.ts) · [`v4-live-stage.ts`](../src/group/v4-live-stage.ts) | 按单一案号实时呈现全链节点、责任岗、承诺截止、风险标签与可审计操作留痕，支持管理席只读镜像透视。 |
| `[C6]` | **汽修/4S 店线 · 合作商洞察智能体**（维修、销售、服务情况） | 待批规划 | [#189](https://github.com/alongor666/claimagent/issues/189) · [#197](https://github.com/alongor666/claimagent/issues/197) | 追踪合作网点接车、在修与交车进度、定损偏差率、返修率、客户满意度与交叉服务协作数据，向推修策略回流评分。 |

### D. 底层「数据与业务底座」（6 项）

| 编号 | 检查项 | 当前状态 | 本仓落点或归口议题 | 未来落地验收判据 |
| :--- | :--- | :--- | :--- | :--- |
| `[D1]` | **客户数据**（统一标识 / 360 视图） | 新增缺口 | [#202](https://github.com/alongor666/claimagent/issues/202) | 建立脱敏统一客户标识与跨案历史视图，严守最小权限与隐私隔离。 |
| `[D2]` | **案件数据**（全环节结构化账本） | 已实现（合成） | [`store.ts`](../src/store.ts) · [`group/store.ts`](../src/group/store.ts) | 全环节状态、消息、附件、提案与回执同库事务落盘，具备完整时间线重放与校验。 |
| `[D3]` | **合作商数据**（维保 / 4S 店 / 服务质量） | 待批规划 | [#189](https://github.com/alongor666/claimagent/issues/189) · [#197](https://github.com/alongor666/claimagent/issues/197) | 建立合作商主数据、资质等级、工时费率、返修率与服务评分台账。 |
| `[D4]` | **人员数据**（理赔人员、绩效与操作行为） | 部分实现（合成） | [`v3-access.ts`](../src/group/v3-access.ts) · [#73](https://github.com/alongor666/claimagent/issues/73) · [#81](https://github.com/alongor666/claimagent/issues/81) | 已有岗位席位与权限模型；未来补齐在途件数、技能标签、服务绩效与操作行为审计指标。 |
| `[D5]` | **外部数据**（车档 / 配件 / 维保 / 反欺诈） | 待批规划（禁擅接） | [`ports.ts`](../src/core/ports.ts) · [`pii-gateway.ts`](../src/adapters/prod/pii-gateway.ts) · [#79](https://github.com/alongor666/claimagent/issues/79) · [#202](https://github.com/alongor666/claimagent/issues/202) | 仅通过五适配端口抽象预留契约，正式接入须专项审批并经脱敏网关把关。 |
| `[D6]` | **知识库与模型工具底座**（规则、案例、话术与风控/核损定价/大模型） | 部分实现（合成） | [`engine.ts`](../src/rules/engine.ts) · [知识主题表](18-knowledge-topic-table.md) · [`knowledge-search.ts`](../src/group/knowledge-search.ts) | 规则引擎与获准知识主题表已就位；未来扩充典型理赔案例库、核损定价计算工具与受控国产多模态/反欺诈模型编排。 |

### E. ClaimAgent 强制叠加的治理与安全底线（2 项必查）

| 编号 | 检查项 | 当前状态 | 本仓落点或归口议题 | 未来落地验收判据 |
| :--- | :--- | :--- | :--- | :--- |
| `[E1]` | **人机权责分级与出站护栏** | 已实现（合成） | [`proposal-engine.ts`](../src/core/proposal-engine.ts) · [`outbound-filter.ts`](../src/core/outbound-filter.ts) · [`receipt-guard.ts`](../src/core/receipt-guard.ts) | 严格区分 L1 自动、L2 副驾确认与 L3 人工接管；模型零直接改案或付款权限，人工接管后自动对客立即静音。 |
| `[E2]` | **权限隔离、审计与合成/正式装配边界** | 已实现（合成）/ 二期延续 | [项目规约](../AGENTS.md) · [内部平台与访问控制](governance/internal-platform.md) · [`prod/assembly.ts`](../src/adapters/prod/assembly.ts) · [#73](https://github.com/alongor666/claimagent/issues/73) · [#79](https://github.com/alongor666/claimagent/issues/79) | 复用平台登录、跨席/跨案越权返回 403、撤权 3 秒清屏、`CLAIM_ENV=prod` 强校验脱敏网关，公开仓零真实业务数据。 |

## 四块结构性空白的二期议题归口

| 结构性空白 | 对应检查项 | 归口议题 | 立项前置条件 |
| :--- | :--- | :--- | :--- |
| 跨席多案动态分案调度与独立核价编排 | `[A1]`、`[B2]` | [#72](https://github.com/alongor666/claimagent/issues/72) | 明确调度权重可解释要求与人工覆写契约 |
| 机构活动量、人效与高危人员行为监测 | `[A5]`、`[D4]` | [#81](https://github.com/alongor666/claimagent/issues/81) | 核定指标口径、采样窗口与隐私最小化范围 |
| 合作维修网点协同、主数据与投资回报率闭环 | `[A6]`、`[C6]`、`[D3]` | [#189](https://github.com/alongor666/claimagent/issues/189)（协同 [#197](https://github.com/alongor666/claimagent/issues/197)） | 核对推修制度、自主择厂规则与网点接入授权 |
| 涉诈/涉诉信号、客户 360 视图、专业副驾、录音质检与外部数据 | `[A2]`、`[C2]`、`[C3]`、`[C4]`、`[D1]`、`[D5]` | [#202](https://github.com/alongor666/claimagent/issues/202)（协同 [#79](https://github.com/alongor666/claimagent/issues/79)） | 严禁自动拒赔或越权外接，外部数据须专项授权与脱敏网关 |

## 如何使用本清单

- **立项与写任务卡**：标注本任务覆盖的检查编号（如 `[A5]`、`[D4]`）与目标状态跃迁，避免重复建设或漏查治理底线。
- **方案评审与变更闸门**：凡推进「部分实现」到「正式接入」或涉及 `[D5]`/`[E1]`/`[E2]` 的改动，须附 ADR 并逐项核对安全边界。
- **阶段复盘**：按合成验收、部署后已验证与待批规划分别登记证据，每半年或大版本里程碑复核一次表内状态。
