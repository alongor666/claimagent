# 0042 · V4 双方事故涉人伤独立单案场景与多剧本单案引擎泛化

```yaml
id: 0042
date: 2026-12-21
owner: alongor666
status: accepted
```

## 背景

既有 V4 单案三端合成实操（[ADR 0027](0027-v4-single-case-rehearsal.md)、[ADR 0035](0035-v4-single-case-isolated-service-and-demo-engine.md)）已交付 `02` 组「倒车碰柱」单方无人伤 26 步快赔，并与 `8790` 十组常驻演练物理隔离；[ADR 0040](0040-v3-pack-archive-reopen.md) 另行确立了常驻十组按组归档重开机制（且明确对 `singleCaseRehearsal: true` 拒绝）。

业务演练现需新增一宗**私家车双方事故、涉第三者人伤**的完整链路合成场景（全部案情、人物、机构、票据与回执均为示例/合成，覆盖报案分流 → 人伤急救 → 派单 → 双方责任与代位求偿 → 无忧托管 → 费用播报 → 调解 → 结案回访）。实测现行基线存在五处必须经变更闸门统一裁定的跨模块契约边界：

1. `src/group/v3-packs.ts` 的 `v3Packs` 被常驻十组及多处单测硬锚定为 `"01"–"10"` 共 10 项；`src/group/v3-access.ts` 将 `singleCaseRehearsal: true` 硬编码锁死为 `packId === "02"` 与单方无人伤报案体，且 `GET /api/v3/rooms` 在待报案态未返回 `packId`。
2. `src/group/journey.ts` 在 `singleCaseRehearsal` 与 `scenario: "onsite"` 路径中存在 02 组专属硬编码（单方报案播报、强制退回补件、核损后 7 步修车锁死与推修触发），无法直接承载双方人伤链路。
3. 客户伤情描述触发 L3 接管后，房间保持 `agent_mode = "human_takeover"`；现行 `journey.ts:settleV5Question`、`proposal-engine.ts` 与 `core-bridge.ts:authorizedAssist` 会将后续代位求偿 L2 提案一律吞成 `L3_TAKEOVER` 并在审批期以 `409 PROPOSAL_STALE` 作废。
4. [ADR 0005](0005-injury-estimate.md) 仍为 `proposed`，规则引擎 `src/rules/engine.ts`（`frozen`）与 `CaseFacts` 沿用单一 `estimatedAmount`，不得在未获批前修改阈值或宣称已按车物/人伤两类估损独立判重案。
5. 车险实务中车损（财产险，适用代位求偿，赔付被保险人）与第三者人伤（交强险分项限额优先 + 商业三者险按责分摊，不适用代位求偿，直赔第三者）在法理与资金流向上必须严格分账。

## 选项

| 选项 | 优点 | 代价 |
| :--- | :--- | :--- |
| A. 直接改造 `02` 组或向 `v3Packs` 追加 `"11"` 塞入 `8790` 十组 | 表面新增文件较少 | 击穿 `02` 组已签收 26 步/300 秒门禁与多处十组单测断言，且触发 `8790` 漂移检查，淘汰。 |
| B. 另建纯前端内存沙盘或第二套独立后端服务 | 与既有代码解耦 | 丧失真实后端持久化状态机、提案审批、出站守卫与三端平台会话镜像；或制造双份契约违背 [ADR 0036](0036-ultimate-unified-surface-and-caliber-consolidation.md)，淘汰。 |
| C. 常驻十组与单案扩展包分离 + 多剧本单案泛化 + 双 Exposure 分账 + L3 认领后 L2 副驾稳态 + 单一制品独立实例隔离（推荐） | `02` 组与十组 100% 零改动零回归；全量复用平台鉴权、三端镜像、出站守卫与独立结算模拟器；车物/人伤双 Exposure 原生分账便于未来无缝衔接 ADR 0005；单一编译产物靠配置与独立 SQLite 即可秒级隔离回滚 | 需泛化单案配置准入、新增纯逻辑模块 `v4-injury-case.ts`、打通 `subrogation` L2 生成/审批闸门并复用步骤骨架新增 `11` 组前端、跨服导航、脱敏部署模板与审计脚本。 |

## 决定

采用选项 C，确立以下七项契约与边界：

1. **常驻十组与单案扩展包分离（零破坏既有单测）**：
   - 保持 `src/group/v3-packs.ts` 中 `v3Packs` 严格为 `"01"–"10"` 零改动；新增独立导出 `singleCaseOnlyPacks` 收录 `"11"`（私家车双方事故涉第三者人伤，合成）并提供统一只读查询器 `getScenarioPack` / `hasScenarioPack` 供单案与镜像模块调用；放宽 `v5.scenario` 类型为 `"quick" | "onsite"` 并为 `"11"` 配齐 `packFacts`。
   - 泛化 `src/group/v3-access.ts` 为剧本白名单 `SINGLE_CASE_PROFILES`（`"02"` 保持原报案体与行为不变，`"11"` 绑定双方涉人伤报案体），修复 `provision()` 为参数化 `pack_id<>?` 并兼容 ADR 0040 的 `active=1` 约束；`GET /api/v3/rooms` 的 `singleCase` 增量返回 `packId`；单案场次继续保持对十组按组重开接口返回 `403`。
2. **严守 ADR 0005 边界 + 车物/人伤双 Exposure 分账**：
   - 本决策**不修改** `frozen` 文件 `src/rules/engine.ts` 与 `CaseFacts` 路由契约；`11` 组报案取 `estimatedAmount: 8000` + `hasInjury: true` 命中 `D9_FORCED_ONSITE` 强制现场查勘，并在界面与文档显式声明「分流仍沿用单一总估损口径（ADR 0005 待定），不宣称按车物/人伤独立触发重案」。
   - 在新增模块 `src/group/v4-injury-case.ts` 与 `SingleCaseDetails` 中按产险双暴露模型显式拆分 `propertyExposure`（车损线）与 `injuryExposure`（人伤线），严禁混淆车损追偿流与人伤赔付流。
3. **法理自洽的双方责任、代位求偿与双流向结算口径（示例/合成）**：
   - 默认合成主线锁定伤者为**对方车辆乘员（第三者）**，交警合成认定书（`ACC-SYN-*`）经授权管家核验为**对方主责 70% / 本方次责 30%**（Agent 严禁自行定责）：
     - **人伤线（`injuryExposure`，禁止代位求偿）**：医保内合理医疗费 + 营养费 ¥23,000（交强险 18,000 元医疗限额全额先赔 ¥18,000 + 超额 ¥5,000 × 30% = ¥1,500 由商业三者险承担）+ 误工/护理/交通费 ¥2,000（交强险 180,000 元伤残限额内全额赔付 ¥2,000）= 合计 **¥21,500**，依三方调解协议 `MED-AGREE-*` 直赔第三者专户 `SYN-THIRD-PARTY`（合成直赔回执展示，绝不打入被保险人个人账户）；
     - **车损线（`propertyExposure`，适用代位求偿）**：本车车损经 `R4` 核损通过 ¥5,000 = 本方 30% 次责车损险 ¥1,500 + 对方 70% 主责车损代位求偿先行赔付 ¥3,500（回执 `SUBRO-SYN-*`），收款方为本车被保险人 `SYN-INSURED`，复用既有 `group_synthetic_settlement_receipts` 单表主键完成五一致到账核验（零 SQLite DDL 迁移）。
4. **打通人伤 L3 接管后「真人主导 + L2 副驾稳态」三处闸门**：
   - `11` 组入群（`PI-04`）先由安安发含 120/122 安全引导与「切勿私下现金私了」提醒的接待语并保持 `active`；客户描述具体伤情（`PI-05`）实走 `classifyCustomerInjury` 触发 L3 人工接管、发 `handover_notice` 并转静默只读辅助；
   - 管家完成认领 + `safety` 核实 + `humanReply`（`PI-06`）后，`ReadonlyCaseState.postTakeoverCopilotReady` 置为 `true`（`src/core/**` 严守静态隔离，不出现 `packId` 字样或引用 `src/group/**`）；
   - 稳态下客户咨询代位求偿（`PI-10`），Agent 对客保持绝对静默，经 `proposal-engine.ts` 生成 `category: "subrogation"`、`hitlLevel: "L2_COPILOT"` 零拒绝三选一草稿（针对对方 70% 本车车损），`core-bridge.ts:authorizedAssist` 放行已认领管家审批外发。
5. **精炼 18 主步（`PI-01`–`PI-18`）与合规出站守卫**：
   - 新增独立步骤定义 `web/chat/v4-single-case-steps-injury.js`，复用 `web/chat/v4-single-case-steps.js` 公共求值骨架并按 `packId` 分发，`02` 组 `#01–#26` 零变动；
   - 在 `src/core/compliance-patterns.ts` 新增 `SUBROGATION_DISCOURAGE_PATTERN`（拦截劝退代位），在 `OutboundFilterContext` 新增可选 `injuryMediationSigned`（未签调解前拦截宣称人伤最终赔付金额已定），同步接线 `outbound-filter.ts`、`proposal-engine.ts` 与 `quality-judge.ts`；
   - 现场影像复用既有合成媒体白名单；认定书、托管授权、医疗票据、调解协议均采用结构化合成凭证对象 + 群内可见回执（`visibility: "all"`），双端公共时间线一致且零 `internal`，内部提示仅留员工办理页；
   - `11` 组跳过 `02` 组 7 步修车链与 `onsite` 强制退回补件，关闭 `proactive-bridge.ts` 推修提案。
6. **合成红线与权限门禁**：
   - 真实 120/122 仅作文案引导，不接真实急救或报警系统；医院、探视、认定书、票据、调解协议与结算均全程合成，不产生真实责任或金额承诺；责任核验、医疗与 `R4` 核损、费用播报、调解金额核定、核赔付款与五一致到账核验均限授权岗位，客户调用返回 `403`，项目超管镜像只读零写入。
7. **单一制品独立实例隔离与已授权部署交付**：
   - 线上部署契约沿用 ADR 0035 物理隔离模型：与 `02` 组共用同一编译产物（`server.cjs` + `web/`），独立运行于第三轻量实例（规范：`127.0.0.1:8792`、`/opt/claimagent-v4-injury/`、`v4-injury.db`、受保护路径 `/demos/chat-v4-injury/` 与 `/demos/claimagent-v4-injury/`，完全镜像平台登录闸），不触碰现役 `8790` 与 `8791`。
   - 所有者已于 **2026-12-21** 显式授权本轮全链路实施并部署独立 `8792` 实例；在严格遵循 `docs/governance/rules.md` §4 与 §6 前提下，纯脱敏部署模板（`deploy/claimagent-v4-injury.service`、`deploy/nginx-claimagent-v4-injury.conf`、`deploy/reset-v4-injury-case.sh`）、跨服导航适配（`web/core/ultimate-rail.js`、`web/core/director-console.js`）以及通过 `node scripts/verify-prod-ux-receipt.mjs` 校验的线上真浏览器 UX 回执，将随 PR 3 与本轮生产部署闭环一并交付。

## 后果

- **正向影响**：在不回归 `02` 组与十组常驻演练的前提下，完整跑通私家车双方事故涉人伤 7 大业务环节与三端同案镜像；归并代位求偿 L2 提案至统一 `proposal-engine.ts`，补齐合规守卫并消除旧 `agent.ts` 割裂。
- **影响范围**：
  - 服务端：`src/group/v3-packs.ts`、`src/group/v3-access.ts`、`src/group/v4-single-case.ts`、新增 `src/group/v4-injury-case.ts`、`src/group/journey.ts`、`src/group/work-orders.ts`、`src/group/v3-service.ts`、`src/group/core-bridge.ts`、`src/group/proactive-bridge.ts`、`src/group/v4-live-stage.ts`、`src/group/v5-observation.ts`、`src/group/v5-observation-route.ts`、`src/group/v5-profile.ts`、`src/core/ports.ts`、`src/core/compliance-patterns.ts`、`src/core/outbound-filter.ts`、`src/core/proposal-engine.ts`、`src/core/quality-judge.ts`、`src/adapters/demo/demo-ports.ts`；
  - 前端、跨服导航与脚本：`web/chat/v3-desk.js`、`web/chat/v4-single-case-steps.js`、新增 `web/chat/v4-single-case-steps-injury.js`、`web/chat/mobile.js`、`web/chat/v4-live-stage.js`、`web/chat/manager-evidence.js`、`web/core/proposal-bar.js`、`web/core/ultimate-rail.js`、`web/core/director-console.js`、`scripts/v3-fixture.mjs`、新增 `scripts/browser-v4-injury-case.mjs` 与 `scripts/audit-v4-injury-case-evidence.mjs`；
  - 部署模板（纯脱敏，随 PR 3 与本轮授权上线闭环）：新增 `deploy/claimagent-v4-injury.service`、`deploy/nginx-claimagent-v4-injury.conf`、`deploy/reset-v4-injury-case.sh`；
  - 测试与文档：新增 `tests/v4-injury-case.test.mjs`、`tests/v4-injury-case-steps-and-evidence.test.mjs`、`docs/v4-injury-case-rehearsal.md`。
- **零破坏范围**：不修改 `frozen` 文件（`AGENTS.md`、`docs/governance/**`、`src/rules/engine.ts`、`scripts/check-sanitization.py`），不修改既有 SQLite 表结构，不破坏 `02` 组与常驻十组任何现有测试。

## 回滚

- **运行与配置层（秒级）**：撤下 `packId: "11"` 的场次配置或停用 `8792` 独立服务并恢复共享网关带时间戳备份配置，执行 `nginx -t && nginx -s reload`，核实 `8790` 漂移与 `8791`（02 组）正常。
- **代码层**：按标准 `git revert` 回退对应实现 PR；所有扩展数据存于既有 `group_journeys.state_json` 与既有表内，无破坏性 DDL，既有历史数据库 100% 向后兼容。

## 关联

- Issue / PR：#383（治理立项与三阶段总控卡）、#385（阶段 1 治理子任务卡 `T-2026-PI01`）
- 上位决策：[0005](0005-injury-estimate.md)、[0016](0016-unified-event-and-proposal-contract.md)、[0025](0025-v4-project-live-stage.md)、[0027](0027-v4-single-case-rehearsal.md)、[0034](0034-worktree-branch-session-isolation.md)、[0035](0035-v4-single-case-isolated-service-and-demo-engine.md)、[0036](0036-ultimate-unified-surface-and-caliber-consolidation.md)、[0040](0040-v3-pack-archive-reopen.md)
