# 0036 · 终极整合版统一界面契约、口径大一统与只读透视扩展

```yaml
id: 0036
date: 2026-12-20
owner: alongor666
status: accepted
```

## 背景

项目在多轮演进中沉淀了十组多案（V3）、单案 26 步（V4，ADR 0035）、镜像观察（V5，ADR 0024/0025）、经典协作工作台、规则对照实验室与导览动态等能力，但同时出现了以下结构性割裂与隐患：

1. 合规正则（`REPAIR_REFERRAL_TRIGGER` 与禁承诺表述）在 `proposal-engine.ts` 与 `quality-judge.ts` 双份维护且已漂移；
2. 提案活跃项查询存在 20 条截断、负 `LIMIT`、统计 `N+1` 与重复风险意图分析；
3. `v5-observation` 的认领/回应平均耗时未剔除代演样本，与 `v3-manager` 口径矛盾；观察端探活复用重型 `view=recap`；`v3-access` 传递启动期静态 `batch` 给话术路由；
4. 知识直答口语正则偏窄（遗漏「准备 / 资料 / 怎么拍照片」），知识库热读盘缺乏缓存；`sla_overdue` 保留租约会冻结同案其余触发器 30 秒；
5. 三端同屏镜像（`v4-live-stage`）未向第三栏透出只读 AI 决策洞察（提案统计、拦截摘要、话术质检、视觉预检元数据），`v3-manager` 缺少 `batch` 字段且 `notReady` 清单过期；
6. 经典版高价值的「AI 三风格改写」与「`@` 四角色后台协同助手（内部隔离）」尚未接入 V3 办理动作契约；`web/chat/v4-live.js` 已全仓零引用。

同时，所有者于 2026-12-20 明确裁定：**保留 `web/chat/claim-role-layout.css` 三端/单栏电脑端像素几何规则（`30px` 间距、三等分宽、`100dvh - 60px` 高），聚焦电脑端模拟验收；保留 `8790` / `8791` 物理双服架构**。

## 选项

1. **维持各版本分散与双份契约**：只做局部视觉换皮。缺点：前后端信息落差、代演分账矛盾、20 条截断与 30 秒租约冻结持续存在，无法实现统一产品体验。
2. **一次性重构单进程合并十组与单案**：破坏 ADR 0035 隔离边界，影响现役十组与单案双服稳定性，变更面与回滚风险过高。
3. **保留双服物理隔离与三端像素规则，分阶段落地统一契约与口径大一统（推荐）**：以本 ADR 登记增量只读契约、合规正则唯一源、口语/代演/触发器缺陷修复与顾问专属 V3 动作扩展，后续分阶段重构统一前端皮肤与交互。

## 决定

采用选项 3，按以下边界执行：

1. **像素几何与端形态**：不修改 `web/chat/claim-role-layout.css` 的电脑端三端同屏与居中单栏像素规则；客户、管家、只读观察栏 1:1 像素同构，管理总控与导览动态使用标准电脑宽屏画布。
2. **合规正则唯一源与减法清理**：新增 `src/core/compliance-patterns.ts` 收敛 `REPAIR_REFERRAL_TRIGGER` 与 `PROHIBITED_PROMISE_PATTERN`（取两者并集），供 `proposal-engine.ts` 与 `quality-judge.ts` 共用；删除零引用死代码 `web/chat/v4-live.js`。
3. **只读观测契约扩展（遵循 ADR 0025，零写入/零 DDL/零 PRAGMA）**：
   - 新增轻量 `GET /api/v3/quality?view=scope`，仅校验权限并返回 `{ batch, asOf, signature, packs }`，供前端替代重型 `view=recap` 探活；
   - `v4-live-stage` 的 `GET /api/v4/live-stage/snapshot` 增量透出只读 `insights`（`proposalStats`、`auditIntercepts`、`qualityReview`、`visionMeta`），不透出敏感原文；
   - `v3-manager` 快照在 `cases[]` 补齐不可逆批次摘要 `batchToken`（不暴露原始内部批次号，严守既有测试断言与安全边界），`notReady` 收敛为当前真实未接入项（保留「客户已见」）。
4. **口径统一与缺陷清零**：
   - `v5-observation` 计算 `claimTime`、`replyTime`、`longestWait` 时与 `manager-evidence` 对齐，严格剔除 `standIn` 与 `simulatedBy` 代演样本；
   - `v3-access` 将 `activeV3Batch()` 动态传给话术路由；
   - `knowledge-answer` 扩展单意图口语匹配（倒装拍法与「准备/资料/要带/提交/补交」等单意图问法），严格维持 `^...$` 锚定防超范围放行；`knowledge.ts` 对 `loadV5Library` 增加 `mtimeMs + size` 轻量缓存；
   - `proposal-engine` 移除负 `LIMIT` 隐式依赖，提供直查 `getActiveRoomProposal` 与只读 `readProposalStatsForRoom`，消除 `getProposalStats` N+1 与 `senseCustomerMessage` 重复分析；`sla_overdue` 等待人工期保留 `status = 'leased'` 契约不变（受既有 `tests/proactive-bridge.test.ts` 锁定，如需解耦同案阻塞留待独立决策）。
5. **V3 顾问专属协同动作扩展**：在 `POST /api/journeys/:roomId/actions` 新增两项仅限 `adjuster` 角色调用的动作（客户调用返回 `403`）：
   - `rewriteDraft`：复用 `rewriteDraftText` 返回 `warmer` / `polish` / `shorter` 改写预览，不直接写入消息流；
   - `mentionAgent`：限 4 角色白名单（`关心助手` / `统筹助手` / `查勘助手` / `维修助手`），仅写入 `visibility = 'internal'` 的内部协同消息，确保客户侧与公开镜像零泄漏。
6. **静态页纵深防御**：在不破坏既有反向代理剥离 Cookie 契约的前提下，对 `manager.html`、`manager-workspace.html`、`manager-replay.html`、`v4-show.html` 补齐 `Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`。

## 后果

- 零破坏既有双服隔离（ADR 0035）与四重权限互斥（ADR 0024/0025/0032/0033）；
- 现有 `view=mirror` / `view=recap` / `v4-live-stage/snapshot` 消费者向后兼容（仅增字段与新增 `view=scope`）；
- 为后续 Stage 2–4（统一浅色苹果极简 Design Token、单栏重构、三端因果脉冲、管理总控合四为一与导览拆解）提供统一、无漂移、低延迟的后端底座；
- 暂不改动 `frozen` 文件（`AGENTS.md`、`docs/governance/**`、`src/rules/engine.ts`、`scripts/check-sanitization.py`）与历史 ADR。

## 回滚

按常规代码回退该阶段 PR 即可恢复变更前的只读契约与静态页响应头；不涉及数据库破坏性表结构迁移，无需回滚 SQLite 数据。如需恢复 `web/chat/v4-live.js`，可从本次提交前主干历史检出。

## 关联

- 任务 #305
- 参考 #192、#203、ADR 0024、ADR 0025、ADR 0035
