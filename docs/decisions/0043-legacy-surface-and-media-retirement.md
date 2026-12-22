# 0043 · 旧版演示入口、历史音视频与协作门户冗余页退场

```yaml
id: 0043
date: 2026-12-22
owner: alongor666
status: accepted
```

## 背景

在 [ADR 0036](0036-ultimate-unified-surface-and-caliber-consolidation.md) 完成统一界面契约与口径大一统、[ADR 0042](0042-v4-dual-party-injury-single-case-scenario.md) 交付双方事故涉人伤独立单案场景之后，仓库与部署面仍并存多代历史演练入口与离线音视频资产：

1. 早期 V0 根路径双屏规则骨架（`web/index.html`、`web/app.js`、`web/styles.css`）已不再作为对外入口，却仍占据根路径 `/` 与维护测试断言。
2. 早期 V1 专项群对练页面（`web/chat/classic.html`、`web/chat/app.js`、`web/chat/style.css`）已被 `live.html` 双端实时演练与 `v3.html` 分组实操全面替代，但仍在 `mobile.js`、浏览器冒烟脚本与静态回归测试中保留跳转和引用。
3. 早期 12 段路演与短片构建产物以及 V3 十分钟快讲页与其 3 条本地配音轨已由唯一的 V4 正式路演（`web/chat/v4-show.html`）替代，继续留存导致入口分散、校验口径失真与运维体积膨胀。
4. 协作门户中 `deck/` 与 `start/` 已被项目总导航、导览动态、知识台与需求采访指引覆盖，保留 6 页同步流程容易形成双份口径与死链隐患。

上述变更是公开入口路由（`/` 改为 `302` 跳转至 `/nav/`）与可见面的实质收缩，须按变更闸门以正式 ADR 登记。

## 选项

| 选项 | 优点 | 代价 |
| :--- | :--- | :--- |
| A. 维持现有全部旧版入口与音视频并继续折叠归档 | 短期零改动 | 旧入口持续占用根路径与 CI 冒烟预算，协作门户与测试仍需维护死链兼容分支，且容易误导新访问者，淘汰。 |
| B. 仅删除本地媒体文件，保留全部旧 HTML 页面 | 缩减部分本地磁盘占用 | 旧页面形成空壳或残缺入口，继续制造 `mobile.js` 跳转风险与测试漂移，淘汰。 |
| C. 在 ADR 0036 基础上提前下线旧版入口、旧媒体与门户冗余页，并收敛根路径 302 至 `/nav/`（推荐） | 明确唯一现役主干入口；规则引擎 HTTP 契约与 `live.html` 冒烟继续由 CI 守护；不破坏 `v4-show` 共享模块、现役单案/人伤专服与历史冻结档案；具备完整的 Git 与运维归档双路回滚 | 需同步清理跳转引用、重写浏览器冒烟与相关单元测试，并在生产切换前保留归档副本。 |

## 决定

采用选项 C，在 [ADR 0036](0036-ultimate-unified-surface-and-caliber-consolidation.md) 基础上提前完成以下退场与收敛：

1. **下线旧 12 段路演与短片、V3 讲演页与 3 条 V3 音轨**：撤下旧 12 段路演及短片页面/脚本、`v3-show.html` 讲演入口及 3 条 V3 本地音轨，统一由 V4 正式路演承接；保持 `readInstanceHealthCapabilities()` 中 `seriesMediaAvailable` 返回布尔值（无本地短片产物时自然为 `false`）。
2. **下线 V1 `classic.html`**：删除 `web/chat/classic.html`、`web/chat/app.js`、`web/chat/style.css`；移除 `web/chat/mobile.js` 中 3 处向 `classic.html` 的跳转与链接，改为面向合成演练的新提示或直接进入大厅。
3. **下线 V0 根骨架并改根路径 `302` 跳转至 `/nav/`**：删除 `web/index.html`、`web/app.js`、`web/styles.css`；在 `src/adapters/demo/http.ts` 的 `mountDemoStatic(app, base)` 静态挂载之前，对 `base || "/"`（以及非空 `base` 下的 `${base}/`）统一返回 `302` 跳转至 `${base}/nav/`，并附 `Cache-Control: private, no-store`。
4. **协作门户收敛为 4 页**：移除 `deck/` 与 `start/` 两个冗余页面生成与导航链接，保留 `index.html`、`kb/`、`blueprint/` 与冻结历史存档 `portal/gitlab-letter/`，并在门户检查中新增残留页面阻断校验。
5. **明确保留范围**：
   - 现役实时体验与复盘页：`web/chat/live.html`、`web/chat/manager-replay.html`、`web/chat/v3.html`、`web/chat/v4-show.html`、`web/chat/v4-live-stage.html`、`web/chat/v5-show.html`；
   - V4 正式路演音频与共享模块：`v4-show-original.local.mp3` 以及 4 个由 `v4-show` 共享依赖的 `v3-show-*` 模块；
   - 协作与外围工具页：`portal/gitlab-letter/`、`web/plan/index.html`、`web/workbuddy/index.html`、`web/nav/index.html`、`web/status/`、`web/portal-link.js`。
6. **测试与浏览器冒烟同步升级**：
   - `scripts/browser-smoke.mjs` 改为验证根路径 `302 -> /nav/`、`index.html` 与 `app.js` 返回 `404`、`/nav/` 正常呈现总导航与主服务在线探测，并在真实浏览器上下文内覆盖 `POST /api/route`、`GET /api/fuse/:hours` 与 `POST /api/guardrails/{assessment,photo,acceptance}` 规则引擎契约；
   - `scripts/browser-chat-smoke.mjs` 完整保留 `verifySimulation` 在三个挂载路径上的全部验证，将原 `classic.html` 双端流程改为校验已退场页面返回 `404` 并在 `live.html` 上完成创建、令牌头隔离、黑名单词防泄露、消息发送与同案理赔岗视角可见冒烟；
   - `scripts/browser-ultimate-stage4.mjs` 与相关单测同步清理已下线文件断言并补充退场 `404` 与 `302` 跳转断言。

## 后果

- **正向影响**：全站唯一总入口收口到 `/nav/`，路演入口收口到 `v4-show.html`，双端对练收口到 `live.html` 与 `v3.html`；协作门户从 6 页减为 4 页并消除死链风险；规则引擎 HTTP 契约继续受 CI 真实浏览器上下文保护。
- **兼容性影响**：收藏了 `/` 或 `/demos/claimagent/` 的访问者会通过 `302` 自动落地 `/nav/`；直接访问 `classic.html`、`roadshow.html`、`v3-show.html`、`index.html`、`app.js` 将收到 `404`；旧房间口令在 `live.html` 中提示已下线并引导新建合成案件。
- **零破坏范围**：不修改 `frozen` 文件（`AGENTS.md`、`docs/governance/**`、`src/rules/engine.ts`、`scripts/check-sanitization.py`），不修改既有 SQLite 表结构，不触碰现役 `8790`/`8791`/`8792` 服务隔离契约与 `portal/gitlab-letter/` 冻结正文。

## 回滚

- **代码层**：对本轮减法合并提交执行标准 `git revert`，即可完整恢复已删除的 `classic.html`、V0 根骨架、`mobile.js` 跳转逻辑、`mountDemoStatic` 静态根响应以及对应测试和脚本。
- **媒体与运维资产层**：若需恢复已从部署目录移除的历史音视频或门户冗余产物，从 `/opt/claimagent/ops/archive/subtraction-20261222/` 按原相对路径拷回并校验文件权限后重新核验服务探活。
- **门禁与验证**：回滚后重跑 `bun run check`、`python3 scripts/check-governance.py`、`python3 scripts/check-sanitization.py` 与浏览器冒烟脚本，确认历史入口恢复可达。

## 关联

- 上位决策：[0018](0018-single-core-dual-shell-ui.md)、[0027](0027-v4-single-case-rehearsal.md)、[0035](0035-v4-single-case-isolated-service-and-demo-engine.md)、[0036](0036-ultimate-unified-surface-and-caliber-consolidation.md)、[0042](0042-v4-dual-party-injury-single-case-scenario.md)
