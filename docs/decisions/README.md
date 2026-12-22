# 决策记录（ADR）

本目录保存 ClaimAgent 的架构与治理决策，**append-only**：只新增，不修改历史正文。

## 索引

| 编号 | 标题 | 状态 |
| :--- | :--- | :--- |
| [0001](0001-adopt-governance-baseline.md) | 采纳治理基线：AGENTS.md + 规则集 + PR 模板 + 变更闸门 | accepted |
| [0002](0002-internal-access-gate.md) | 内部项目访问控制：复用平台登录闸 | accepted |
| [0003](0003-pr-evidence.md) | 按现行治理基线核验 PR 证据 | proposed |
| [0004](0004-optional-pr-review.md) | PR 独立评审按需发起，取代 0001、0003 中相应条款 | accepted |
| [0005](0005-injury-estimate.md) | 人伤与车物估损如何区分，待业务裁定 | proposed |
| [0006](0006-production-drift-pr-gates.md) | 创建 PR 与合并前校验网页、规则、代码和知识漂移 | accepted |
| [0007](0007-claim-group-demo.md) | 三方理赔专项群全流程体验路由与轻量角色加入口令 | accepted |
| [0008](0008-mobile-claim-journey.md) | 手机端理赔演练与时效留痕 | accepted |
| [0009](0009-journey-grounded-answers.md) | 实时演练的知识问答与人工交接 | proposed |
| [0010](0010-platform-login-evidence.md) | 演示页面按平台会话验证 | accepted |
| [0011](0011-node-timing-adoption.md) | 时限节点接入与条款校准，待业务签核 | proposed |
| [0012](0012-journey-work-orders.md) | 企业微信联系与生命周期工单督办 | proposed |
| [0013](0013-v3-experience.md) | 双角色十群体验与演练时限 | accepted |
| [0014](0014-live-rehearsal-manager.md) | 合成演练实时管理看板 | accepted |
| [0015](0015-agent-pr-merge.md) | Agent 按门禁合并 PR，取代 0004 与 0006 的逐单授权条款 | accepted |

| [0016](0016-unified-event-and-proposal-contract.md) | 统一领域事件、人机协同提案与持久化调度契约（承接 0009、0012） | accepted |
| [0017](0017-proactive-worker-and-llm-boundary.md) | 后台事件驱动主动协同与大模型受控工作边界（取代 0009 相应演练边界，承接 0011） | accepted |
| [0018](0018-single-core-dual-shell-ui.md) | 同核异壳适配架构、生产端企微侧边栏形态与演示页收拢 | accepted |
| [0019](0019-live-synthetic-experience-evidence.md) | 活动合成批次的经理派生指标和逐条回执 | accepted |
| [0020](0020-claim-access-management-proposal.md) | 理赔权限与管理改进动作 | proposed |
| [0021](0021-ten-group-improvement-pilot.md) | 十组合成整改试点权限 | accepted |
| [0022](0022-ten-group-script-permissions.md) | 十组合成话术岗位权限与版本流转 | accepted |
| [0023](0023-formal-build-isolation.md) | 独立正式构件与隔离探针 | accepted |
| [0024](0024-v5-dual-mirror-anan-and-sync-contract.md) | 路演 V5 同源双端只读镜像、安安零编造裁定链、逐条评价与双证收单契约（有限取代 0014 观察披露条款，扩展 0017 查勘后内部备料） | accepted |
| [0025](0025-v4-project-live-stage.md) | 项目超管跨场次三端只读镜像 | accepted |
| [0026](0026-bun-package-manager.md) | 包管理器由 npm 切换为 Bun（运行引擎保持 Node） | accepted |
| [0027](0027-v4-single-case-rehearsal.md) | V4 单案合成实操的受控报案与续办 | accepted |
| [0028](0028-managed-production-drift-gate.md) | 生产漂移门禁的自动触发与发布联验 | accepted |
| [0029](0029-owner-only-agent-policy.md) | 所有者本人审批与手动合并代理规则，有限取代 0015 相应授权 | accepted |
| [0030](0030-owner-manual-merge-handoff.md) | 所有者本人合并的可信交接与影子验证 | proposed |
| [0031](0031-decouple-production-drift-from-pr-gate.md) | 将生产漂移检查从 PR 合并必需门禁解耦至运维与发布侧（取代 0006、0028 主干 PR 门禁条款） | accepted |
| [0032](0032-v3-multi-seat-membership.md) | 分组演练多席位成员模型与跨包权限边界 | accepted |
| [0033](0033-per-demand-material-resolution-and-reopen.md) | 逐条需求办结与重开（首期：确认指定材料齐备） | accepted |
| [0034](0034-worktree-branch-session-isolation.md) | 工作树、分支与会话隔离：不介入其他工作单元的工作实施 | accepted |
| [0035](0035-v4-single-case-isolated-service-and-demo-engine.md) | V4 单案隔离演练服务与双端同号步骤引导引擎 | accepted |
| [0036](0036-ultimate-unified-surface-and-caliber-consolidation.md) | 终极整合版统一界面契约、口径大一统与只读透视扩展 | accepted |
| [0037](0037-demo-direct-script-workflow.md) | Demo 环境话术免审批直发简化流程（非生产开关下有限取代 0022 审批与公告条款；并说明 0003 已被 0004 取代、0009 已被 0016/0017 取代、0012 已被 0016 承接） | accepted |
| [0038](0038-knowledge-topic-table-maintenance.md) | 知识主题表的维护与自动答复边界 | proposed |
| [0039](0039-knowledge-search-route.md) | 受控知识检索接口的授权边界与返回字段 | proposed |
| [0040](0040-v3-pack-archive-reopen.md) | 常驻十组批次按组归档旧案并同组新开一轮 | accepted |
| [0041](0041-viewer-identity-in-rehearsal.md) | 复用平台会话显示姓名与演练席位 | accepted |
| [0042](0042-v4-dual-party-injury-single-case-scenario.md) | V4 双方事故涉人伤独立单案场景与多剧本单案引擎泛化 | accepted |
| [0043](0043-legacy-surface-and-media-retirement.md) | 旧版演示入口、历史音视频与协作门户冗余页退场 | accepted |

## 规则

> **现行勘误**　以下第 3 条已由[变更闸门](../governance/change-gate.md)的只增规则取代。取代关系写入新决策和索引新增行，旧文件不得追加指针。原条文保留以便追溯。

1. 四位递增编号，不复用、不跳号。
2. 五要素：背景、选项、决定、后果、回滚。
3. 新决策覆盖旧决策时，旧文件只加 `superseded by #NNNN` 指针，不改正文。
4. 触发条件见 [../governance/change-gate.md](../governance/change-gate.md)。
5. 模板见 [../../templates/decision.md](../../templates/decision.md)。
