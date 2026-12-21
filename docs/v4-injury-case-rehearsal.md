# V4 双方事故涉人伤独立单案实操（11 组 · 合成演练）

本场使用一宗**私家车双方事故、涉对方车辆乘员（第三者）轻伤**的完整链路合成演练案。客户与专属理赔管家「安心@华安保险」各用独立授权平台会话，安安（AI 理赔管家）负责入群安全引导、伤情识别触发 L3 人工接管，以及管家接手稳态后的 L2 代位求偿副驾建议；项目超管通过只读三端镜像实时核对。契约与隔离边界见 [ADR 0042](decisions/0042-v4-dual-party-injury-single-case-scenario.md)。

> **声明**：全部案情、人物、协作医院、交警认定书、医疗票据、调解协议与结算回执均为**示例/合成**，不接入真实 120/122 急救报警系统，不产生真实责任或赔付承诺。报案分流沿用单一总估损口径（见 [ADR 0005](decisions/0005-injury-estimate.md)），本案取单一总估损 8,000 元 + 涉人伤，精确命中强制现场查勘（`D9_FORCED_ONSITE`），不宣称规则引擎已按车物/人伤两类估损独立判重案。

## 启用与隔离部署

- **配置启用**：在独立隔离场次的受控 `ops/seats.json` 中启用 `singleCaseRehearsal: true`、`stopAfterIntakeConfirmation: false`，仅配置 `packId: "11"` 的一名合成客户与一名专属理赔管家；管理席仍按既有项目超管授权只读观察。
- **物理隔离拓扑（8792）**：与现役 `8790` 十组常驻服务（`/opt/claimagent`）及 `8791` 单方车损单案服务（`/opt/claimagent-v4-single`）共用同一编译产物 `dist/server.cjs` + `web/`，独立运行于 `127.0.0.1:8792`、`/opt/claimagent-v4-injury/`、`v4-injury.db`，挂载受保护路径 `/demos/claimagent-v4-injury/` 与 `/demos/chat-v4-injury/`（模板见 `deploy/claimagent-v4-injury.service`、`deploy/nginx-claimagent-v4-injury.conf`、`deploy/reset-v4-injury-case.sh`）。
- **跨服导航**：`8792` 单案专服不启用管理总控工作台，点击顶部悬浮总控轨「管理总控」或「30 秒导览」自动跨服跳回 `8790` 常驻入口。

## 精确双 Exposure 分账口径（示例/合成）

| 风险暴露（Exposure） | 险种与法定理算口径（示例/合成） | 核定赔付 | 收款对象与结算路径 |
| :--- | :--- | :---: | :--- |
| **人伤线 `injuryExposure`**<br>（第三者人伤 · 禁止代位求偿） | 医保内医疗费 + 营养费 ¥23,000（本方交强险医疗有责限额先赔满 ¥18,000 + 超额 ¥5,000 × 30% 次责商业三者险 = ¥1,500）+ 误工/护理/交通费 ¥2,000（交强险伤残有责限额内全额赔付） | **¥21,500** | **第三者伤者专户 `SYN-THIRD-PARTY`**<br>依三方调解协议 `MED-AGREE-*` 由我司直赔第三者，严禁打入本车被保险人个人账户 |
| **车损线 `propertyExposure`**<br>（本车车损 · 适用代位求偿） | 本车车损经 `R4` 核损终审核准 ¥5,000 = 本方 30% 次责车损险 ¥1,500 + 对方 70% 主责协商受阻部分代位求偿先行赔付 ¥3,500（台账 `SUBRO-SYN-*`） | **¥5,000** | **本车被保险人 `SYN-INSURED`**<br>复用既有 `group_synthetic_settlement_receipts` 独立结算模拟器签发回执并执行五一致核验 |

## 18 主步全链路（`PI-01`–`PI-18`）

| 阶段 | 步骤编号 | 动作与关键回执 |
| :--- | :---: | :--- |
| 1. 报案分流 | `PI-01`–`PI-03` | 客户核对双方涉人伤案情并提交合成报案（计时零点），命中 `D9_FORCED_ONSITE`；管理席从待报案切到同案 |
| 2. 人伤急救与 L3 接管 | `PI-04`–`PI-06` | 名片/添加/建三方群/入群（安安发 120/122 引导与防私了提示，保持 `active`）；客户描述伤情实触发 L3 接管；管家认领 + `safety` 核实 + `humanReply` 解锁「真人主导 + L2 副驾稳态」 |
| 3. 派单与现场取证 | `PI-07`–`PI-08` | 管家显式派出「现场查勘 + 人伤专员」双岗合成工单；客户提交现场全景/近照与双证，查勘岗核验影像并完成四项签收 |
| 4. 双方责任与车损代位 | `PI-09`–`PI-10` | 客户提交合成《事故认定书》（`ACC-SYN-*`），管家核验对方主责 70% / 本方次责 30%；客户咨询代位触发稳态下 `subrogation` L2 提案，管家经审批条外发零拒绝三选一指引，客户确认车损代位（`SUBRO-SYN-*`） |
| 5. 人伤无忧托管与探视 | `PI-11`–`PI-12` | 管家发「人伤无忧托管」服务卡，客户签署合成授权（`CUSTODY-SYN-*`）；管家登记模拟医院探视与伤情稳定回执 |
| 6. 医疗票据与费用播报 | `PI-13`–`PI-14` | 客户提交合成医疗票据组（`MED-SYN-*`）；管家一体化完成医疗票据核验与车损 `R4` 核损核准，并发布阶段费用透明播报 |
| 7. 调解、双分账结算与结案 | `PI-15`–`PI-18` | 管家发起三方诉前调解草案，客户签署《合成调解协议》（`MED-AGREE-*`）；发布双 Exposure 账单、核对收款账户、独立结算模拟器签发被保险人 ¥5,000 五一致回执并同步展示第三者 ¥21,500 直赔回执；结案并发起四项回访，管理席同案核验全链回执与零 `internal` 公共时间线 |

## 本机复验命令

```bash
bun install --frozen-lockfile
bun run check
python3 scripts/check-governance.py
python3 scripts/check-sanitization.py
V4_INJURY_EVIDENCE_FILE=/tmp/v4-injury-evidence.json node scripts/browser-v4-injury-case.mjs
node scripts/audit-v4-injury-case-evidence.mjs /tmp/v4-injury-evidence.json
V4_SINGLE_CASE_EVIDENCE_FILE=/tmp/v4-single-case-evidence.json node scripts/browser-v4-single-case.mjs
node scripts/audit-v4-single-case-evidence.mjs /tmp/v4-single-case-evidence.json
```

## 电脑端三窗演示与复位回滚

- **三席隔离入口（占位符）**：
  - 客户席：`https://<production-host>/demos/chat-v4-injury/v3.html`
  - 专属理赔管家席：`https://<production-host>/demos/chat-v4-injury/v3.html`
  - 项目超管只读镜像：`https://<production-host>/demos/chat-v4-injury/v4-live-stage.html?pack=11`（单栏透视加 `&pane=manager`）
- **一键复位**：由获授权维护者确认仅操作 `8792` 隔离库后执行 `/opt/claimagent-v4-injury/ops/reset.sh`（硬护栏仅操作 `/opt/claimagent-v4-injury/data/v4-injury.db` 与 `claimagent-v4-injury.service`，绝不触碰 `8790` / `8791`）。
- **紧急回滚**：停用 `claimagent-v4-injury.service`，恢复带时间戳的共享网关备份并执行 `nginx -t && systemctl reload nginx`，随后核实 `8790` 漂移检查与 `8791` 正常。
