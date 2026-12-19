# 0033 · 逐条需求办结与重开（首期：确认指定材料齐备）

```yaml
id: 0033
date: 2026-12-19
owner: owner
status: accepted
```

## 背景

[0019](0019-live-synthetic-experience-evidence.md) 已落地活动合成批次的客户需求观察与逐条前台回执，[0021](0021-ten-group-improvement-pilot.md) 已建立同案脱敏证据整改闭环。离线评估模块 `projectCustomerNeeds` 已具备按单条诉求（`openedBy`）统计 `resolved`、`reopened` 与新增诉求的能力，但实时链路 `v3-experience-evidence.ts` 仅记录 `observation`、`feedback`、`invitation`、`seen` 与 `rating`，尚未接收或核对材料办结与重开凭证，导致管理看板只能查看追问次数而无法逐条对账办结与重开。

若直接按消息发送、客户已读、同类追问或整案结案自动办结诉求，会造成虚假办结与指标虚增；因此必须先落位逐条办结与重开的最小可验证契约，首期仅覆盖「确认指定材料齐备」（`materials` 诉求）。

## 选项

| 选项 | 优点 | 代价 |
| :--- | :--- | :--- |
| A. 仅保留离线统计，实时看板继续提示待关联 | 零改动风险 | 实时批次无法逐条对账材料诉求的办结与重开 |
| B. 首期仅对 `materials` 诉求接入显式凭证核验的办结与重开，复用既有诉求状态机 | 严格防虚增、与离线状态机同源、保持 0019 白名单与 0021 权限边界 | 需在实时证据与前端看板补齐对账投影，其余诉求标签暂维持待取证 |
| C. 按整案结案、消息已发送或已读自动办结全部诉求类别 | 看似覆盖率高 | 无逐条依据、会虚增办结率并违背 0019 证据原则 |

## 决定

采用选项 B。首期仅针对 `materials`（「补传材料 / 确认指定材料齐备」）诉求开放实时逐条办结与重开，其余诉求标签继续保持待取证、不自动办结。

1. **办结条件**：
   - 必须由**同批次、同案件、同房间**的材料核验齐备回执，关联明确的材料核验凭证（同案 `v5-intake-1` 收单材料核验确认回执或同案顾问材料核验动作凭证 `adjuster_material_check`），且发生时点不早于原诉求观察事件，并**显式关联原 `materials` 诉求观察事件（`openedBy`）**，才能将该条 `materials` 诉求标为 `resolved`。
   - 仅当当前实时批次启用、且非顾问代演状态下由授权理赔顾问席位发起或核验的同案凭证方可写入。

2. **重开条件**：
   - 必须**同时关联原办结记录（`resolvedId`）与新的有效证据**（如核损退回补件 `returned`、客户补拍 `rephoto`、客户补件 `client_supply`，或绑定同案有效补件回执的 `supplement_receipt`；`supplement_receipt` 以底层来源真实发生时点为准、跨轮按底层来源唯一去重，且不得复用已被同案收单核验消费的媒体），且新证据发生时点不早于原办结记录、未与办结凭证混用或重复消费，才能将该条已办结诉求标为 `reopened`（`reopens` 加一、状态回到 `open`）。

3. **严格拒绝面与幂等、时序兼容**：
   - **不得自动办结**：消息已发送、客户已读、客户同类追问、整案结案均不得自动办结单条诉求，亦不得作为办结凭证入账。
   - **边界与关联拒绝**：跨批次、跨案件、跨房间、缺材料核验凭证、关联到非 `materials` 诉求、原诉求未办结即重开、缺原办结记录、缺新有效证据，均在写入与回放两道环节同时拒绝并保持不入账。
   - **幂等与迟到凭证**：相同凭证重复提交保持幂等（只计一次、不重复计数）；状态冲突的重复处置直接拒绝；迟到但合法的凭证按服务端发生时点落库，仅在 `asOf` 达到其发生时点后的快照生效。
   - **历史兼容**：早于本能力或缺少对应凭证的历史案件保持原状/待取证，绝不根据旧事件或整案结案倒推补填虚假办结记录。

4. **经理看板与脱敏白名单**：
   - `v3-experience-evidence.ts` 复用 `src/learning/customer-needs.ts` 的诉求状态机投影，向 `v3-manager.ts` 与 `web/chat/manager-live.js` 逐条输出可对账计数：同类追问（`followUps`）、新诉求增量（`demands`）、原诉求重开（`reopens`）、已办结/未办结状态（`resolved` / `open`），以及不可反查原文的证据编号、类型与时点。
   - 严格沿用 [0019](0019-live-synthetic-experience-evidence.md) 白名单：严禁客户原话、附件、真实账号、`roomId` 或消息编号进入经理接口与前端 DOM。

## 后果

- **影响范围**：`src/learning/customer-needs.ts`、`src/group/v3-experience-evidence.ts`、`src/group/journey.ts`、`src/group/router.ts`、`src/group/v3-manager.ts`、`web/chat/manager-live.js`、`web/chat/mobile.js`、`web/chat/work-orders.js`、`scripts/v3-fixture.mjs`，以及对应单测、集成测试与浏览器验收脚本。
- **扩展约束**：后续若扩展到查勘、定损、赔付或回访诉求办结，须新增或修订决策记录并单独明确各自的可核验凭证来源。

## 回滚

关闭 `CLAIM_V3_EXPERIENCE_BATCH` 开关或移除 `demand_resolved` / `demand_reopened` 动作入口即可停止新办结与重开采集；已有事件在 `domain_events` 中保留并受白名单约束，经理投影回退至仅统计观察与追问。执行 `bun run check` 与 `python3 scripts/check-governance.py` 核验回滚后基线。

## 关联

- Issue / PR：#81
- 上位决策：[0019](0019-live-synthetic-experience-evidence.md)、[0021](0021-ten-group-improvement-pilot.md)
