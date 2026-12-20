# 0035 · V4 单案隔离演练服务与双端同号步骤引导引擎

```yaml
id: 0035
date: 2026-12-19
owner: alongor666
status: accepted
```

## 背景

V4 单案三端合成实操（`#01–#26`，02 组倒车碰柱案）在现场演示与自动化录屏中需要高频复位重跑，并需要双端按同一编号清晰步进、减少临场打字失误。现役演示服务监听 `127.0.0.1:8790`（目录 `/opt/claimagent/`）承载十组常驻演练，并由生产漂移检查定时器定期核验 `server.cjs` 摘要与静态资源清单。若将单案演练混入同一实例或共用同一部署目录，会出现三类问题：

1. 单案配置（`singleCaseRehearsal: true`）在 `src/group/v3-access.ts` 中与多席位十组互斥，无法同进程共存；
2. 任何面向单案演练的前端或服务更新若覆盖 `/opt/claimagent/`，会造成现役服务版本撕裂并触发漂移检查告警；
3. 现有单案界面在 6 个理赔管家弹窗及 2 处客户问答中需要手动输入或分步操作，缺少双端同编号同步锁死引导与可复现的双模式真实 Chrome 合屏录屏工具链。

## 选项

| 方案 | 收益与代价 |
| :--- | :--- |
| 在现役 `8790` 实例内增加删案复位接口或共用 `/opt/claimagent/` 目录 | 少建一个目录，但会与十组常驻配置互斥、存在误删库风险，且文件更新直接撞毁漂移检查，淘汰。 |
| 仅提供本机离线单案演练环境 | 零生产变更，但无法支撑现场三个真实平台账号跨设备（手机 / 笔记本 / 投屏）联演，淘汰。 |
| 生产独立目录 `/opt/claimagent-v4-single/`（`8791`）+ 受保护新路径镜像 + 单案双端 `#01–#26` 同步引导与双轨录屏引擎 | 与现役十组彻底物理隔离、漂移哨兵零告警、支持本机离线与线上实操双轨及三档操控方式；代价是需要新增独立部署模板与网关受保护子路径（上线前仍须所有者单独发布授权）。 |

## 决定

采用第三项方案：

1. **生产完全物理隔离**：V4 单案独立轻量服务使用独立目录 `/opt/claimagent-v4-single/{server.cjs,web,data,ops}`、独立端口 `127.0.0.1:8791`、独立 SQLite 库 `/opt/claimagent-v4-single/data/v4-single.db` 及受保护新路径 `/demos/claimagent-v4-single/`、`/demos/chat-v4-single/`，全程不触碰现役 `/opt/claimagent/`（`8790`）。该独立服务不配置 `CLAIM_V3_MANAGER_CONFIG`（仅关闭 V5 观察与常规经理看板视图，不影响单案三端）。
2. **复用平台登录闸与访问边界**：新路径在共享网关中完全镜像既有平台登录闸、白名单 Cookie 透传、以及体验模式 Cookie 降权拦截策略，禁止任何匿名入口。公开仓 `deploy/` 仅存放纯脱敏占位符模板，真实集成参数与运维执行卡统一存放在 `private/`（永不入库）。
3. **双端同编号同步步骤引擎仅在单案模式启用**：共享纯函数模块 `web/chat/v4-single-case-steps.js` 锚定 `scripts/audit-v4-single-case-evidence.mjs` 的 `#01–#26`（含步内子号）并仅在 `singleCaseRehearsal: true` 时渲染引导面板。未到步骤灰显不可点、当前步骤唯一高亮且点即提交（含 8 处连贯预制对话）、已过步骤锁死不可再点，同时保留自由发消息与自定义改写备注。后端 `journeySnapshot` 仅在 `!summary` 时增量返回只读派生布尔字段（`referralDrafted`、`referralSent`、`referralNonStaffPending`、`settlementReady`），不改变 `CaseEvent` / `Decision` / `OutboundMessage` 契约，不影响十组常驻演练及既有快捷消息二次确认。
4. **双轨真实 Chrome 录屏与仓内脱敏技能源**：`scripts/demo-v4-single-case.mjs` 支持 `--target local|remote` 与 `--mode desktop-3win|stage-only|both`，使用 Playwright 多路同步录制与 FFmpeg 合屏产出静音 MP4 并自验回执（允许新旧挂载集合）。WorkBuddy 技能脱敏唯一事实源置于 `templates/workbuddy-skills/v4-single-case-demo/`，录屏成品与私有环境配置仅落本机 `private/`，不入公开仓。

## 后果

- 十组常驻演练（`8790`）与单案独立演练（`8791`）完全解耦，单案可随时一键复位重跑而不触发漂移检查或干扰十组数据。
- 真人本人点选、WorkBuddy 自动驱动、同事分席接力均共享同一套 `#01–#26` 状态机与预制对话。
- 公开仓代码与模板合入主干后，生产 `/opt/claimagent-v4-single/` 上线与网关重载仍须另行获得项目所有者显式发布授权，并实测未登录 `302/401`、越权 `403`、正席 `200` 及 `8790` 漂移检查全绿。
- 所有录屏与 `private/` 配置文件永不入库；`.gitignore` 补充 `*.mp4` 与 `*.webm`。

## 回滚

- **生产侧**：恢复备份的共享网关配置并执行 `nginx -t` 与 `reload`，停用并禁用 `claimagent-v4-single.service`，保留或清理 `/opt/claimagent-v4-single/`；现役 `8790` 服务全程无变更、无需重启。
- **代码侧**：直接回退本 PR 即可恢复原单案面板，既有十组常驻流程与历史回执数据不受影响。
