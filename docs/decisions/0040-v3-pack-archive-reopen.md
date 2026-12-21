# 0040 · 常驻十组批次按组归档旧案并同组新开一轮

```yaml
id: 0040
date: 2026-12-21
owner: alongor666
status: accepted
```

## 背景

常驻十组演练服务（`8790`）使用 `group_v3_rooms` 的表级约束 `UNIQUE (batch, pack_id)` 绑定每组唯一房间。一旦某组（例如 `02` 组）在彩排或联调中完成了首图上传、补拍或人工接管，就无法在不破坏历史审计、不影响同批其余九组以及不切换整个批次的前提下，重新从「待首拍」初态重复演练。

此前 [决策 0035](0035-v4-single-case-isolated-service-and-demo-engine.md) 通过独立单案服务（`8791`）解决了单案演练重复复位问题，但在需要于常驻十组页面内连续复演 `01` 与 `02` 组、并保留经理看板与话术直发入口的场景下，跨服务与跨账号切换仍带来较高现场操作成本。

## 选项

| 方案 | 收益与代价 |
| --- | --- |
| A：原地擦写原房间 `state_json` 与消息表退回待首拍 | 案号不变，但会破坏人工接管红线（[决策 0017](0017-proactive-worker-and-llm-boundary.md)）及 append-only 事件链，导致经理看板触发资料异常并损毁历史视觉取证，淘汰。 |
| B：所有重复首拍继续仅走 `8791` 独立单案复位 | 零常驻表结构变更，但 `01` 与 `02` 组彩排被迫跨服务、跨登录体系操作，且 `8791` 不提供经理总控工作台。 |
| C：非生产环境显式开关下支持按单个 `packId` 归档旧房并同组新开一轮活跃房 | 保留旧房消息、媒体、事件流与取证原样可查；不影响同批其余组；通过部分唯一索引保持「每组至多一间活跃房」不变量；代价是需要幂等老库迁移、更新重启与大屏查询、并补齐受控权限与二次确认。 |

## 决定

采用选项 C，作为对 [决策 0035](0035-v4-single-case-isolated-service-and-demo-engine.md) 的互补扩展（不改变 `8791` 独立单案服务的隔离与复位契约）。

1. **存储约束与无损迁移**：将 `group_v3_rooms` 的表级 `UNIQUE (batch, pack_id)` 演进为部分唯一索引 `CREATE UNIQUE INDEX idx_group_v3_rooms_active_batch_pack ON group_v3_rooms (batch, pack_id) WHERE active = 1`。`initGroupStore` 提供幂等老库重建迁移并执行 `PRAGMA foreign_key_check`，零丢失保留既有数据。新增 `group_v3_pack_reopens` 表记录每次重开的幂等请求编号、批次、群号、新旧房间号、操作者摘要、原因与时间戳。
2. **显式开关与硬护栏**：导出 `isPackReopenEnabled()`，仅当 `CLAIM_ENV !== "prod"` 且 `CLAIM_V3_PACK_REOPEN_ENABLED === "1"` 时开启，默认关闭。`CLAIM_ENV === "prod"` 与 `singleCaseRehearsal: true` 单案场次一律硬拒绝（403）。
3. **原子归档与重开（`reopenV3PackRoom`）**：
   - 在 `inGroupTransaction` 内校验 `requestId` 幂等（同号同组返回 `reused: true`，异组返回 409）。
   - 将当前同 `(batch, pack_id)` 的活跃旧房置 `active = 0`、吊销其未撤销 `group_tokens`、释放 V5 认领、并将 `pending` 的 `group_question_resolutions` 结算为 `expired`（`reason: "pack_reopened"`）；旧消息、媒体、事件流与审计完整保留。
   - 按该组现行 `seats` 配置新开一间 `active = 1` 房间，继承全部客户与顾问多席位成员（[决策 0032](0032-v3-multi-seat-membership.md)）与代演配置，写入 `group_v3_pack_reopens` 与 `group_audit_logs`（`rule_id = 'V3_PACK_REOPEN'`）。
   - 事务提交后经 `notifyRoom` 通知旧房实时通道感知下线。
4. **重启与只读投影兼容**：
   - `provision()` 重启查既有房间改为 `WHERE batch=? AND pack_id=? ORDER BY rowid DESC LIMIT 1`，确保只激活每组最新一轮，绝不复活历史归档旧房。
   - `v4-live-stage.ts` 的 `listSessions()` 对同 `(batch, packId)` 去重；快照与媒体查询改为 `ORDER BY active DESC, rowid DESC LIMIT 1`。
   - 经理看板 `GET /api/v3/quality?view=manager` 仅聚合 `active = 1` 房间（自然切换至新房），并仅在开关开启且非单案时附加 `packReopenEnabled: true`。
5. **受控入口**：
   - 提供运维脚本 `scripts/reopen-v3-pack.ts`（`CLAIM_ENV=prod` 硬拒绝）。
   - 复用 `POST /api/v3/quality?view=manager` 的经理鉴权与同源检查，当 `action === "reopen_pack"` 时要求独立请求头 `x-claim-reopen-pack: 1`、开启开关、`confirmPackId === packId` 与合法 UUID `requestId`。
   - 前端 `web/chat/manager-live.js` 仅在后端返回 `packReopenEnabled === true` 时渲染需输入群号二次确认的重开控件；默认关闭态页面零变化。

## 后果

- 常驻十组在开启开关的非生产演练环境中，可按需将 `02` 组等单个群组归档并重开回待首拍初态，无需打断同批其余群组（如 `01` 组），且所有历史真模型审计与媒体完整保留。
- 经理实时看板对同一批次指标会随单组重开转为新房数据；历史归档房间可在数据库中按 `room_id` 独立回查，不影响原批次取证追溯。
- 老库升级自动重建 `group_v3_rooms` 表，生产启用前仍需先备份 SQLite 库并获所有者显式发布授权。

## 回滚

移除环境变量 `CLAIM_V3_PACK_REOPEN_ENABLED` 并重启服务即可立即关闭所有按组重开入口（默认即关闭）。若已产生历史归档行（`active = 0`），保留数据库即可正常继续服务（`provision` 与只读投影均兼容多轮历史）；如需彻底回退代码至迁移前版本，恢复发布前数据库备份并确保每 `(batch, pack_id)` 仅留一行。
