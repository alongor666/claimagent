# V4 单案三端实操

本场使用一宗倒车碰柱的合成车损案。客户与理赔管家「安心@华安保险」各用独立授权会话，安安 Agent 提供答疑和材料指引，项目超管实时只读核对。按 [ADR 0027](decisions/0027-v4-single-case-rehearsal.md) 验收。

## 启用与回滚

在独立合成场次的既有席位配置中显式启用 `singleCaseRehearsal: true`，使用 `02` 合成资料包、`stopAfterIntakeConfirmation: false`、一名客户和一名理赔管家。此场次的两名办理人使用平台稳定主体标识登记，管理席继续按既有项目超管授权观察。场次先显示待报案，客户提交后才绑定一宗案件。合成记录保留实际提交时点，案情的出险时段沿用白天模板。

停用该场次配置后，已签收记录供授权历史核对，原办理凭据失效。既有场次的收单停驻、话术及审批流程沿用原设定。

## 逐屏办理与证据

| 环节 | 客户、理赔管家与管理席的动作 | 取证及来源 |
| --- | --- | --- |
| 01–04 报案、受理、入群 | 客户确认安全及无人伤后提交；管家提供合成名片、发邀请、回应；客户确认加入 | 同案报案回执、邀请和入群事件，管理席从待报案切到同案 |
| 05–11 查勘、答疑、补拍、收单 | 客户选线上查勘并问「照片怎么拍？」；实际提交两张合成样本，仅补清晰近照；岗位核照片，客户和管家分别提交、核验双证 | 答疑消息编号、两次近照与保留的全景编号、预检来源、四个收单证据。受控模型夹具与服务端预设按实际来源标记 |
| 12–15 方案复核和正式推荐 | 客户申请初版修换复核，授权后台模拟进行复核及线上核准；安心前置核对并发起、审核发送适配网点推荐 | 复核及核准事件、主动发起来源、提案编号、实际发客消息和网点编号。客户仍有自主选择权 |
| 16–21 接车、维修、凭证 | 客户选店和确认开修；安心登记模拟电话接车、维修进展和完工；客户提交合成凭证，管家按编号核验 | 选择与核验回执，同案合成维修凭证编号。电话和维修进程均为模拟 |
| 22–24 理算、人工、支付 | 维修凭证核验后发布理算；客户请求人工，安心接手核对收款，客户确认。后台模拟核赔并发起付款，结算模拟器单独签发到账凭证。管家打开凭证，选中并确认核验 | 正式账单版本、人工接手与回应、收款确认、付款流水和独立到账回执。服务端对照案号、付款流水、账单版本、收款方及金额，均一致后才对客显示到账 |
| 25–26 结案和回访 | 验收到款后由管家结案，客户提交四项评价；管理席核对回访事件 | 结案与回访回执，同一案号。历史收单留痕保留，当前阶段推进到回访 |

## 本机复验与电脑静音预览

```bash
bun install --frozen-lockfile
bun run check
python3 scripts/check-governance.py
python3 scripts/check-sanitization.py
V4_SINGLE_CASE_EVIDENCE_FILE=/tmp/v4-single-case-evidence.json node scripts/browser-v4-single-case.mjs
node scripts/audit-v4-single-case-evidence.mjs /tmp/v4-single-case-evidence.json
V4_LIVE_ONLY=1 node scripts/browser-v4-show.mjs
node scripts/browser-v5-show.mjs
```

浏览器脚本使用三个独立的合成会话，先从独立镜像走完 26 步，再在第二处挂载的 V4 路演内点击「进入现场互动」复跑全程。从提交报案到同页管理栏显示回访，以墙钟核对 300 秒。第二轮模拟音轨不可用，检查现场入口仍能使用。持续集成将这两轮的入口、挂载、用时、步骤和七项能力回执保存为 `v4-single-case-evidence`。样本和模型响应由隔离测试环境提供，后台模拟动作保留来源。复验时核对固定步骤、顺序、提交后的墙钟用时和实际挂载。内嵌入口限时 300 秒，独立镜像不限时。旧产物按原步骤说明复验，记录为空的首步按计时零点处理。七项能力另查各自的消息、媒体、提案及事件回执。自动化记录用于候选验收，现场两部手机、投影和授权平台会话另行签收。

使用 `V4_SINGLE_CASE_PREVIEW=1 node scripts/browser-v4-single-case.mjs` 打开路演内的只读三端页面。Chrome 以实际可用的窗口宽高呈现，便于静音核对本案回执和阶段记录。结束预览时关闭本次 Chrome 展示窗口。

## 电脑端三窗准备与分级降级清单

自 [ADR 0035](decisions/0035-v4-single-case-isolated-service-and-demo-engine.md) 起，单案模式（`singleCaseRehearsal: true`）内置 `#01–#26` 双端同编号同步步骤引擎（`web/chat/v4-single-case-steps.js`），与既有十组常驻演练完全隔离：

- **步骤锁与点即提交**：客户端与理赔管家端顶部均呈现同一套 `#01–#26` 编号；未到步骤灰显不可点、当前轮到本端步骤唯一高亮且点即提交（含 8 处连贯预制对话）、已过步骤打勾锁死，同时完整保留底部「发消息」自由输入与下方任务卡自定义改写备注。若在 `#22` 出具理算账单前误发未知问题触发人工接管，面板将暂停高亮后续查勘动作并引导先行接手回应或复位单案。
- **隔离运行入口**：单案推荐运行于独立服务与独立数据库（模板见 `deploy/`，占位符路径 `/demos/claimagent-v4-single/` 与 `/demos/chat-v4-single/`），避免与十组常驻进程共享目录或触发漂移告警。

### 操控模式三档优先级（Who / How to Drive）

| 优先级 | 操控方式 | 适用场景与说明 |
| --- | --- | --- |
| 1（首选主控） | 主持人在本人电脑开启 3 个独立浏览器个人资料（客户席 / 理赔管家席 / 项目超管席），按唯一高亮 `#01–#26` 点选 | 节奏完全随问答收放自如，全程点即提交零打字，投影仪直接镜像超管大屏 |
| 2（AI 自动演练） | 本机 WorkBuddy 调用 `v4-single-case-demo` 技能驱动真实 Chrome 三窗自动移鼠点击并双出静音 MP4 | 展示自动化演示能力；支持 `--pause-after 08,15,24` 停靠讲解（提醒：`#13` 核准后须 5 分钟内推进 `#14`） |
| 3（多设备接力） | 两位同事用手机或笔记本分别登录客户席与管家席，主持人电脑只投超管只读镜像 `v4-live-stage.html` | 多角色互动演练；手机上同样呈现唯一高亮编号，按序交替点击 |

### 技术运行载体四级降级（Where to Run · 与操控模式正交）

| 等级 | 运行环境载体 | 触发条件与恢复方式 |
| --- | --- | --- |
| L0（首选在线） | 独立单案生产服务（`https://<production-host>/demos/chat-v4-single/`） | 外网与平台网关正常；赛前复位为「等待客户提交合成报案」 |
| L1（10 秒离线全真） | 本机离线单案服务（`--target local`）+ 真实 Chrome 三窗 | 现场弱网、断网或远端模型抖动；支持优先级 1 与 2 完整实操 |
| L2（秒开实录视频） | 预录静音成品片 `desktop-3win.mp4`（1920×1080）/ `stage-only.mp4`（1440×900） | 浏览器或投屏环境异常；播放静音成品片配合现场口播 |
| L3（静态分镜兜底） | `v4-show.html` 静态路演章节分镜 | 极端单页离线展示兜底 |

### Owner 跨系统逐 Profile 实操配置清单（形态 A 单屏三窗 + 形态 B 双屏/手机 + 第 4 视角管理总控）

所有角色共用同一受保护域名，为防止登录态互相覆盖，任意操作系统（Windows / macOS / Linux）均采用 **Chrome / Edge 独立个人资料（Profile）** 做物理 Cookie 隔离，零安装、零脚本：

| 独立个人资料 | 承载角色与登录身份 | 推荐书签地址（占位符） | 说明 |
| --- | --- | --- | --- |
| Profile 1（客户席） | 合成客户账号（可写入） | `https://<production-host>/demos/chat-v4-single/v3.html` | 独立提交报案、上传照片、自由提问、确认账单与四维评价 |
| Profile 2（专属理赔管家席） | 合成理赔管家账号（可写入） | `https://<production-host>/demos/chat-v4-single/v3.html` | 独立接单、人工接管、`@` 协同助手、采纳/改写提案、核验到账 |
| Profile 3（项目超管 / 第 4 视角） | 项目所有者本人账号（只读观察） | 主窗：`https://<production-host>/demos/chat-v4-single/v4-live-stage.html?pack=02&pane=manager`（单栏管理透视）<br>全景：`https://<production-host>/demos/chat-v4-single/v4-live-stage.html?pack=02`（三栏全景）<br>第 4 视角：`https://<production-host>/demos/claimagent/chat/manager-workspace.html`（管理总控） | 单案专服不启用管理工作台（ADR 0035），点击顶部悬浮轨「管理总控」自动跨服直达常驻服管理总控；单栏带 `?pane=manager` 直接落到「管理端」透视栏 |

- **形态 A（单屏三窗并排，1:1 复刻三端同屏原型）**：将 Profile 1（左）、Profile 2（中）、Profile 3 打开 `?pack=02&pane=manager`（右，窗口宽 ≤900px 自动显示单栏管理透视）等宽三列贴边排布。Windows 可用 `Win + ← / →` 贴靠，macOS / Linux 按 1/3 屏宽平铺；需要看第 4 视角时，点击 Profile 3 顶部悬浮轨「管理总控」同窗切换或新开标签页。
- **形态 B（双屏投影 / 手机协作，推荐现场防泄密）**：投影大屏只登 Profile 3（打开 `v4-live-stage.html?pack=02` 全屏展示三端同案镜像），操作电脑/两部手机分别登录 Profile 1（客户）与 Profile 2（专属理赔管家），陌生投屏电脑不输入合成办理席密码。
- **陌生电脑免建 Profile 极速降级矩阵**：若不便新建 3 个 Profile，30 秒凑齐 4 个隔离会话：① Chrome 普通窗（客户席）② Chrome 无痕窗（专属理赔管家席）③ 系统第二浏览器 Edge / Safari / Firefox（超管镜像 + 管理总控）④ 手机浏览器（备选任意办理席）。
- **异步自由输入与 `#01–#26` 提词器混用要点**：三个窗口可随时异步并发输入，服务端按真实回执落库并在镜像端约 1.8 秒刷新（目标 ≤6 秒）。顶部 `#01–#26` 提词器适合按序点即提交；中途自由发问若命中未知问题触发人工接管，先由管家席认领回应或使用复位脚本重开，避免后续步骤锁死。
- **赛前与彩排后复位**：由获授权维护者通过 Tailscale SSH 登录服务端，确认仅操作单案隔离库后执行 `/opt/claimagent-v4-single/ops/reset.sh`（硬护栏仅允许复位 `v4-single.db` 并重启 `claimagent-v4-single.service`），刷新镜像端应再次出现「等待客户提交合成报案」。
- **演后撤权清屏与陌生电脑清理**：结束时在超管窗口切后台或退出登录触发 3 秒清屏保护；在借用/陌生电脑上关闭全部无痕窗并退出各 Profile 登录态（或直接删除临时新建的 Profile），不在现场设备残留演练会话。

### 双模式真实 Chrome 自动演示与合屏录屏命令

```bash
# 本机离线一键拉起 + 讲解节奏（2.5–4 分钟）双出静音 MP4（不入库，默认落于私有录屏目录）
node scripts/demo-v4-single-case.mjs --target local --mode both --pace demo

# 复验单轮录制回执
node scripts/audit-v4-single-case-evidence.mjs --single-run <recordings-dir>/v4-single-case-evidence.json

# 直连独立单案远程服务（需先由本人通过 --login-setup 登录三席专属浏览器资料，且场次处于待报案态）
node scripts/demo-v4-single-case.mjs --target remote --login-setup
node scripts/demo-v4-single-case.mjs --target remote --mode both --pace demo
```

## 单案进展消息与双端验收

客户入群后，客户和理赔管家都能看到以下合成进展。入群前客户看不到群消息。

- 建案时，`startJourney` 一并写入第 01 至 03 步的三条进展，记录现场情况、报案受理和回执生成。按报案编号和步骤去重。观察席核对没有独立写入点，回执生成不代表人工已核对。
- 第 14 步受理推修提案后，`requestSingleCaseReferral` 调用 `postSingleCaseProgress` 告知客户正在准备网点推荐。按提案编号去重，重复点击复用同一提案时只播报一次。
- 四条进展均通过 `post()` 和 `sendCustomerSafeMessage` 写入，必须为 `visibility: "all"`。重放 26 步时逐条核对两端的消息编号相同，且各出现一次。
- 客户消息流和只读镜像的公共时间线不得包含 `internal` 消息。理赔管家的办理页保留仅岗位可见的内部提醒，例如人工接管提示。双端对账时单独核对这类差异，不能只比较消息总数。

配套的置底行为：客户席/员工席在消息签名、阶段标签或步骤条当前步变化时自动滚到消息流底部（`web/chat/mobile.js` 的 `showLatest` 触发条件）；演示脚本在点击步骤按钮后主动再置底一次，抵消 `scrollIntoViewIfNeeded` 把视图滚到步骤区的影响。

三处顶部状态采用同一套配色语言（深靛蓝渐变底 + 琥珀高亮 + 青紫点缀，均与页面内容形成明显区分，切步有脉冲反馈）：演示 HUD 条（`scripts/demo-v4-single-case.mjs`）、办理页 `stage-bar`（`web/chat/mobile.js` / `mobile.css`）、步骤条 `v4-step-deck`（`web/chat/mobile.js` / `v3.css`）。
