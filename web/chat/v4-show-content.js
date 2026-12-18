// V4「开发过程」与「项目复盘」四轨正本投影（与 roadshow/v4-chapters-spec.json 同源）。
// 仅作静态/合成演练展示，不调用任何业务写入接口。
import { el } from "./client.js";

export const v4DemoOverrides = new Map([
  [
    466,
    "这里使用合成到账回执。客户核对进度并完成回访，系统留下可复查的演练记录。",
  ],
  [
    473,
    "刚才用02组合成案走完补拍、账单异议与人工接手。接下来进项目复盘，拿回执、异常门禁和实测结果逐项对账。",
  ],
]);

export const v4BonusOverrides = new Map([
  [
    951,
    "再看制作台。Antigravity 整理复盘稿，Codex 把脚本做成网页分镜、动效和字幕。",
  ],
]);

export const v4ProcessChapters = [
  {
    id: "P01",
    section: "project",
    sectionLabel: "开发过程",
    title: "现场卡点与核心取舍",
    question: "业务现场卡在哪？为什么不让 AI 替人做理赔决定？",
    takeaway: "AI 管传事实与追任务，授权岗位管判断与对客承诺",
    authenticity: "业务共创 · 既定口径",
    authenticityTone: "demo",
    evidence: "来源：AGENTS.md · docs/14-v4-roadshow.md（30 份需求 · 10 份原型由项目组及河南、山西理赔骨干通过 WorkBuddy 访谈共创）",
    layout: "compare",
    callout: "使命：以 AI Agent 贯通流程，把「客户催着办」变成「公司主动办」",
    presenterTip: [
      "先回答「为何不是 AI 替代人」：把一线最磨人的重复沟通与进度黑洞摆出来，再讲清人机权责边界。",
      "事实锚点：30 份需求 · 10 份原型仅在此处集中交代来源",
    ],
    cards: [
      {
        cue: "highlight-pain",
        tag: "一线卡点",
        title: "客户为什么总在催",
        items: [
          "换人沟通就得把案情重新讲 1 遍",
          "材料被不同岗位重复索要，怕漏项重拍",
          "交完资料不知道案子卡在哪、下一步找谁",
        ],
      },
      {
        cue: "highlight-tradeoff",
        tag: "核心取舍",
        title: "信息交给 AI，承诺留给人",
        items: [
          "精灵 AI：整理事实、核对材料缺项、追踪工单时限",
          "授权岗位：承担责任判定、核损定额与对客承诺",
          "办理依据与人工操作全程留痕，可审计回查",
        ],
      },
    ],
    footnoteBadge: {
      cue: "highlight-source",
      label: "需求与原型来源",
      value: "30 份一线需求 · 10 份原型（WorkBuddy 访谈共创）",
    },
    beats: [
      { id: "B001", role: "n", text: "理赔里最磨人的，是换个人就得把案情重新讲1遍", cue: "highlight-pain" },
      { id: "B002", role: "n", text: "业务骨干共创30份需求和10份原型，定下核心取舍", cue: "highlight-source" },
      { id: "B003", role: "n", text: "精灵只管传事实和追进度，专业判断与承诺留给人", cue: "highlight-tradeoff" },
    ],
  },
  {
    id: "P02",
    section: "project",
    sectionLabel: "开发过程",
    title: "反光近照：5 岗位对齐",
    question: "反光照片怎么从整套重拍改成只补 1 张？",
    takeaway: "5 个岗位对着同一起案例拆内外清单，把补件负担留在公司内部",
    authenticity: "案例拆解 · 业务设计",
    authenticityTone: "demo",
    evidence: "来源：02 组「倒车碰柱」同案设计 · web/chat/v3-show-scenes.js · docs/14-v4-roadshow.md",
    layout: "flow",
    callout: "02 组案例收敛结果：已提交且合格的全景留用，客户只补 1 张清晰近照",
    presenterTip: [
      "用「反光近照只补 1 张」把业务设计讲透：后续演练看补拍动作，项目复盘看附件回执与工单对账。",
      "设计重点：把跨岗调取留在内部，客户只看自己要补的那 1 项",
    ],
    cards: [
      { cue: "highlight-customer-fear", tag: "01 客服", title: "带回客户原话", detail: "客户最怕漏拍 1 处或反光，整套照片全部作废重拍。" },
      { cue: "highlight-five-roles", tag: "02 查勘", title: "标清合格与缺项", detail: "对照手册确认车辆全景已够用，仅受损近照反光遮挡刮痕。" },
      { cue: "highlight-five-roles", tag: "03 定损", title: "锁清维修依据", detail: "明确只需要补齐受损细节，其他复核依据由公司内部补齐。" },
      { cue: "highlight-five-roles", tag: "04 流程", title: "拆成内外两清单", detail: "客户清单只列 1 项待补近照；内部协同材料由岗位调取。" },
      { cue: "highlight-single-retake", tag: "05 品质", title: "回应挂接留痕", detail: "群里每句「已收到、已确认」都必须能追到对应操作凭证。" },
    ],
    beats: [
      { id: "B004", role: "n", text: "拿反光近照来说，客户最怕漏拍1处就得整套重拍", cue: "highlight-customer-fear" },
      { id: "B005", role: "n", text: "5个岗位对着同案拆清单，把内部调取揽下来", cue: "highlight-five-roles" },
      { id: "B006", role: "n", text: "最后达成共识，已合格全景保留，客户只补1张近照", cue: "highlight-single-retake" },
    ],
  },
  {
    id: "P03",
    section: "project",
    sectionLabel: "开发过程",
    title: "任务卡锁死办理边界",
    question: "团队的取舍怎么变成不能越线的办理边界？",
    takeaway: "3 张真实任务卡把边界写进验收标准，5 类确定性护栏写进代码",
    authenticity: "仓内真卡 · 代码实装",
    authenticityTone: "live",
    evidence: "来源：GitHub 任务卡 #148 / #53 / #35 · src/rules/engine.ts · docs/02-guardrails.md",
    layout: "cards3",
    callout: "代码已实装 5 类规则护栏（R3 / R4 / R5 / R8 / R9） · 服务体验看关怀、掌控感、速度、便捷 4 项",
    presenterTip: [
      "展示真卡而非概念图：#148 管只提示缺项与异常转人工，#53 管真实补拍与账单复算，#35 管静默对客与顾问认领。",
      "口径诚实：文档蓝图 12 条护栏，代码当前实装 5 类，不夸大实现数",
    ],
    cards: [
      {
        cue: "highlight-cards",
        tag: "任务卡 #148",
        title: "影像预检与异常退回",
        items: [
          "反光样例只提示补拍 1 张，清晰样例交查勘核对",
          "任意上传、模型超时或结果不确定直接退人工",
          "模型网关仅接收服务端生成的合成样例图",
        ],
      },
      {
        cue: "highlight-boundary",
        tag: "任务卡 #53",
        title: "逐项补拍与账单复算",
        items: [
          "补拍状态必须对应真实提交与检查记录",
          "账单视图逐项可复算，客户确认与到账回执分离",
          "手册与调研依据仅员工侧可见，不泄露给客户",
        ],
      },
      {
        cue: "highlight-guardrails",
        tag: "任务卡 #35",
        title: "人工接手与静默边界",
        items: [
          "安全存疑、情绪升级或客户要求人工时立即转接",
          "转人工后精灵立刻静默对客，避免抢答与越权承诺",
          "转接发起、顾问认领、首次有效回复三时点分别留痕",
        ],
      },
    ],
    footnoteBadge: {
      cue: "highlight-guardrails",
      label: "代码硬护栏与衡量口径",
      value: "src/rules/engine.ts 已落地 R3 / R4 / R5 / R8 / R9（5 类） · 4 项客户体验与财务账分列",
    },
    beats: [
      { id: "B007", role: "n", text: "光有口头共识会跑偏，必须把取舍落进3张任务卡", cue: "highlight-cards" },
      { id: "B008", role: "n", text: "卡里写清边界，预检只提示缺项，转人工立刻静默", cue: "highlight-boundary" },
      { id: "B009", role: "n", text: "5类硬护栏写进代码，关怀与掌控等4项体验单独量", cue: "highlight-guardrails" },
    ],
  },
  {
    id: "P04",
    section: "project",
    sectionLabel: "开发过程",
    title: "合成原型与演练红线",
    question: "原型上线前划了什么红线？接下来演什么？",
    takeaway: "10 组 20 席全程合成演练，正式理赔、企微与资金系统零接入",
    authenticity: "合成演练边界 · 第一原则",
    authenticityTone: "live",
    evidence: "来源：AGENTS.md 第 0 条 · docs/13-management-review.md · docs/14-v4-roadshow.md",
    layout: "redline",
    callout: "下一章：进入「理赔演练」，跟着 02 组「倒车碰柱」合成车主走完报案到回访",
    presenterTip: [
      "在进理赔演练前把红线一次说清：线上跑的是受平台登录保护的合成演练，绝不碰正式业务系统和真实数据。",
      "承接动作：接下来 8 幕直接验证刚才定下的边界在同案中如何交接",
    ],
    cards: [
      {
        cue: "highlight-gate",
        tag: "工程门禁",
        title: "改完先过四道关",
        items: [
          "独立分支与工作树开发，全部改动走 PR 合并链",
          "类型检查 + 全量单测 + 治理扫描 + 脱敏扫描全绿",
          "客户、顾问、经理多端独立会话双尺寸走查验证",
        ],
      },
      {
        cue: "highlight-redline",
        tag: "演练红线",
        title: "线上真实运行，业务全程合成",
        tone: "warn",
        items: [
          "支持 10 组合成案、20 席独立账号配对对练",
          "案情、对话、照片、账单与到账回执全部合成",
          "公司核心理赔、真实企微、资金与录音系统均不接入",
        ],
      },
    ],
    footnoteBadge: {
      cue: "highlight-bridge-demo",
      label: "下一章承接",
      value: "理赔演练（02 组倒车碰柱）· 看客户、精灵与顾问现场交接",
    },
    beats: [
      { id: "B010", role: "n", text: "按任务卡开发完，先过评审、权限隔离和脱敏扫描", cue: "highlight-gate" },
      { id: "B011", role: "n", text: "现网跑10组20席合成演练，不碰正式理赔与资金", cue: "highlight-redline" },
      { id: "B012", role: "n", text: "接下来看合成车主演练，核对这些边界怎么落地", cue: "highlight-bridge-demo" },
    ],
  },
];

export const v4RecapChapters = [
  {
    id: "P05",
    section: "recap",
    sectionLabel: "项目复盘",
    title: "已验证：02 组 3 端对账",
    question: "做完后验证了什么？「只补 1 张」3 端能对上账吗？",
    takeaway: "客户端补拍回执、顾问补拍工单、大屏 6 秒只读投影逐项对齐",
    authenticity: "合成演练 · 本机三会话实测",
    authenticityTone: "live",
    evidence: "来源：scripts/browser-v4-show.mjs · web/chat/v4-live.js · tests/vision-precheck.test.mjs",
    layout: "cards3",
    callout: "02 组回执实测闭环 · 大屏区分 DeepSeek Flash / 预设预检，查勘标明「后台模拟」",
    presenterTip: [
      "呼应「开发过程」的只补 1 张设计与「理赔演练」的补拍动作：这里只拿 3 端落盘回执对账，不重述剧情。",
      "核对点：客户补传 → 顾问 photos 工单变已完成 → 大屏 6 秒内呈现",
    ],
    cards: [
      {
        cue: "highlight-reconcile",
        tag: "客户端回执",
        title: "客户席位 · 实际提交",
        items: [
          "首传合成反光近照，触发「只补 1 张」提示",
          "补传清晰近照后生成独立补拍回执",
          "点击「转人工」后收到顾问处理安排与承诺",
        ],
      },
      {
        cue: "highlight-order-done",
        tag: "顾问工单回执",
        title: "顾问席位 · 待办联动",
        items: [
          "补拍工单从「等待前置动作」变为「已完成」",
          "人工认领与首次回复分别留痕",
          "发送反馈约定，记录承诺截止时点与按约发送状态",
        ],
      },
      {
        cue: "highlight-board-sync",
        tag: "大屏只读投影",
        title: "经理席位 · 轮询对账",
        items: [
          "每 5 秒读取一次获准的同案回执",
          "实测从提交成功到大屏呈现控制在 6 秒内",
          "显式标注 DeepSeek Flash 预检、预设与后台模拟",
        ],
      },
    ],
    beats: [
      { id: "B013", role: "n", text: "演练看完进复盘，先拿02组同案回执逐项对账", cue: "highlight-reconcile" },
      { id: "B014", role: "n", text: "客户只补1张近照后，顾问待办自动转成已完成", cue: "highlight-order-done" },
      { id: "B015", role: "n", text: "大屏每5秒拉只读回执，6秒内呈现并标清模拟项", cue: "highlight-board-sync" },
    ],
  },
  {
    id: "P06",
    section: "recap",
    sectionLabel: "项目复盘",
    title: "已验证：失权与异常门禁",
    question: "遇到失权、越权或模型异常，门禁真的拦住了吗？",
    takeaway: "失权清屏、180 次跨群全拒、342 项单测全绿与播控 0 写请求已实证",
    authenticity: "本机自动化验证 · 066e73a 基线",
    authenticityTone: "live",
    evidence: "来源：tests/v3-access.test.ts · tests/core-ports-and-isolation.test.ts · scripts/browser-v4-show.mjs · npm run check",
    layout: "matrix4",
    callout: "模型异常自动转查勘 · 治理扫描与脱敏门禁 0 告警 · 播控全程 0 写请求",
    presenterTip: [
      "评委最看重的是异常边界：拿真实测试数字说话，不泛泛而谈「安全可靠」。",
      "核验基线：066e73a 基线工作树实测 35 组测试 342 项全绿",
    ],
    cards: [
      {
        cue: "highlight-fail-safe",
        tag: "大屏失权清屏",
        title: "6 类异常立即复位",
        detail: "401 / 登录重定向、403 越权、asOf 停滞、签名失配、超过 6 秒未刷新或页面切后台，立即清屏并复位选组。",
      },
      {
        cue: "highlight-isolation",
        tag: "多群与环境隔离",
        title: "180 次跨群全拒 · prod 阻断",
        detail: "20 席 10 群并发测试中 180 次跨群越权请求全部拒绝；CLAIM_ENV=prod 启动即彻底阻断演练页与演练接口。",
      },
      {
        cue: "highlight-ci-green",
        tag: "模型与规则降级",
        title: "异常退人工 · 5 类硬护栏",
        detail: "DeepSeek Flash 仅收服务端合成图，任意上传/超时/不确定退回查勘岗；R3/R4/R5/R8/R9 确定性护栏代码实装。",
      },
      {
        cue: "highlight-ci-green",
        tag: "测试与零副作用",
        title: "35 组 342 项单测 · 播控 0 写",
        detail: "066e73a 基线工作树实测 npm run check、治理与脱敏扫描全绿；路演播放、步进、跳段与看板零 /api/ 写请求。",
      },
    ],
    beats: [
      { id: "B016", role: "n", text: "顺风路通不算完，关键看失权和异常能不能硬拦", cue: "highlight-fail-safe" },
      { id: "B017", role: "n", text: "大屏断权停滞或超6秒即清屏，180次跨群全拒", cue: "highlight-isolation" },
      { id: "B018", role: "n", text: "视觉异常退人工，35组342项单测和脱敏门禁全绿", cue: "highlight-ci-green" },
    ],
  },
  {
    id: "P07",
    section: "recap",
    sectionLabel: "项目复盘",
    title: "未证明项与诚实缺口",
    question: "还有哪些关键环节没有被证明？缺口在哪里？",
    takeaway: "线上真人三会话实操、真实网关响应与正式业务财务硬账均待补验",
    authenticity: "诚实缺口 · 未验证清单",
    authenticityTone: "gap",
    evidence: "来源：AGENTS.md 验收口径 · docs/14-v4-roadshow.md · src/rules/engine.ts vs docs/02-guardrails.md",
    layout: "cards3",
    callout: "本机合成通过 ≠ 线上正式业务已验证 · 未复验项保留缺口不粉饰",
    presenterTip: [
      "把没证明的事主动摆在台面上：这是管理评审和现场评委最认可的工程诚实度。",
      "三大缺口：线上真人双机+真网关、后台模拟/演练时钟、正式业务接入与财务硬账",
    ],
    cards: [
      {
        cue: "highlight-online-gap",
        tag: "缺口 01 · 线上真人",
        title: "2 部真机与真网关待录证",
        tone: "warn",
        items: [
          "本机自动化走 3 个合成会话加模型测试桩",
          "目标平台未登录拦截（302/401）与登录后 200 待实测",
          "2 部真手机 + 大屏真人同案操作与真网关响应待现场补录",
        ],
      },
      {
        cue: "highlight-gap-head",
        tag: "缺口 02 · 模拟边界",
        title: "后台代演与演练时钟",
        tone: "warn",
        items: [
          "查勘材料确认目前标为「后台模拟」",
          "3 / 18 / 24 小时三级督办按演练时钟推演",
          "尚未经过真实长周期、多班次工单流转考验",
        ],
      },
      {
        cue: "highlight-biz-gap",
        tag: "缺口 03 · 正式业务",
        title: "护栏全量与财务硬账待试点",
        tone: "warn",
        items: [
          "docs/02-guardrails.md 规划 12 条，代码已实装 5 类",
          "正式核心理赔、真实企微、资金与录音均在 V4 范围外",
          "体验改善幅度与减损降本账须专项授权走 CHANGE GATE 后验证",
        ],
      },
    ],
    beats: [
      { id: "B019", role: "n", text: "说清成绩更要亮明缺口，还有几块尚未被证明", cue: "highlight-gap-head" },
      { id: "B020", role: "n", text: "2部真机连真实网关的线上真人实操，还缺录证", cue: "highlight-online-gap" },
      { id: "B021", role: "n", text: "12条护栏只落地5类，24小时督办与财务账待试点", cue: "highlight-biz-gap" },
    ],
  },
  {
    id: "P08",
    section: "recap",
    sectionLabel: "项目复盘",
    title: "后续改动与演进路线",
    question: "后续具体改哪里？按什么顺序推进与验收？",
    takeaway: "先补彩排取证，再落 V5 同源镜像底座；正式业务试点须专项授权",
    authenticity: "在册待办 · 分阶段路线",
    authenticityTone: "demo",
    evidence: "来源：GitHub Issues #142 / #163 / #157 / #72 · docs/15-v5-roadshow-and-rehearsal.md · ADR 0024",
    layout: "cards3",
    callout: "工具分工、设备链路与研发快照详表已收进「选讲」 · 下一节看 30 秒制作彩蛋",
    optionalTrigger: true,
    presenterTip: [
      "每一步都挂着真实在册编号（#142/#157/#72），说明团队清楚下一步先补什么证据。",
      "若评委追问工具清单、机型或词元统计，可直接点本页「查看选讲」或目录里的选讲入口",
    ],
    cards: [
      {
        cue: "highlight-near",
        tag: "近期 · 彩排取证",
        title: "补齐真人彩排取证",
        items: [
          "#142 落实现场评分检查清单与真人彩排记录机制",
          "登记分段用时、问题负责人、线上双机复验与上场结论",
          "三端与路演的字体层级已在 PR #164 交付",
        ],
      },
      {
        cue: "highlight-mid",
        tag: "中期 · V5 同源镜像",
        title: "ADR 0024 与切片演进",
        items: [
          "#157（3 张增量表与媒体校验）已随 PR #162 合入底座",
          "接续推进 #165（安安裁定链与理赔旅程编排）与独立观察授权",
          "按 3000 毫秒撤权清屏租期升级同源只读镜像与分层知识包",
        ],
      },
      {
        cue: "highlight-optional-and-bonus",
        tag: "远期 · 主线与试点",
        title: "#72 统一内核与专项授权",
        items: [
          "推进 #72 统一内核、L2 提案流与事件驱动主动协同",
          "企微侧边栏、核心理赔、录音与财务回执另获专项授权",
          "所有正式接入均走 CHANGE GATE 并设独立基线对照组",
        ],
      },
    ],
    beats: [
      { id: "B022", role: "n", text: "针对这些缺口，后续按3项在册任务逐段推进", cue: "highlight-near" },
      { id: "B023", role: "n", text: "先落彩排清单，再上3张表和3000毫秒只读镜像", cue: "highlight-mid" },
      { id: "B024", role: "n", text: "工具与研发详表放进选讲，接下来看制作彩蛋", cue: "highlight-optional-and-bonus" },
    ],
  },
];

export const v4OptionalMaterials = [
  {
    tag: "选讲 01 · 工具与模型分工",
    title: "人定方向，工具按能力分工",
    items: [
      "需求与访谈：WorkBuddy 归纳同案卡点，供项目组确认需求和原型",
      "规划与评审：GPT-6.3-Astra 负责规划与对抗评审；GPT-6.2-sol 负责开发实现与代码评审",
      "文案与分镜：Gemini Neon 探索与四轨起草；Codex、DSH、Antigravity 协同落地分镜与脚本",
      "媒体与业务推理：Cola 合成同音色配音；DeepSeek Flash 承担受控合成影像预检与知识答疑",
    ],
  },
  {
    tag: "选讲 02 · 移动端与多机协作",
    title: "手机和平板如何调度多台电脑",
    items: [
      "随身派工台：Orca 给开发会话派工和续办，WorkBuddy App／小程序收需求，UUYC 远程接管界面",
      "设备链路：Tailscale 连接已授权设备——开发机用于评审走查，Windows 用于兼容验收，发布机负责获准的线上发布",
      "任务交接：目标机器、操作边界与验收条件随任务发出，版本、测试与发布回执回到同一条记录",
    ],
  },
  {
    tag: "选讲 03 · 研发快照（历史汇报口径）",
    title: "既有快照统计与边界说明",
    items: [
      "节奏快照：建仓至历史汇报快照约 79 小时，首个可运行骨架用时 57 分钟，快照时累计 42 笔提交（约 3 万行代码、文档与测试）",
      "词元快照：Air 与 iMac 的 Codex、DSH 项目及配套技能日志去重合计 17.65 亿词元，其中 98.6% 为缓存读取",
      "口径提示：以上为既有阶段汇报快照；配音基线 066e73a 为 35 组 342 项，合入主干 c20d835 后实测 36 组 433 项单测、治理与脱敏全绿",
    ],
  },
];

export function renderV4Panel(chapter, beatIndex, onOpenOptional) {
  const activeCue = chapter.beats[beatIndex]?.cue ?? "";
  const panel = el("article", "v4-deck v4-deck--" + chapter.layout);

  const head = el("div", "v4-deck__head");
  const meta = el("div", "v4-deck__meta");
  meta.append(
    el("span", "v4-deck__eyebrow", chapter.sectionLabel),
    el("span", "v4-badge v4-badge--" + chapter.authenticityTone, chapter.authenticity),
  );
  head.append(
    meta,
    el("h1", "v4-deck__title", chapter.title),
    el("p", "v4-deck__question", chapter.question),
    el("p", "v4-deck__takeaway", chapter.takeaway),
  );

  const grid = el("div", "v4-deck__grid");
  for (const cardData of chapter.cards) {
    const isNow = cardData.cue === activeCue;
    const card = el("section", "v4-card" + (isNow ? " is-now" : "") + (cardData.tone ? " v4-card--" + cardData.tone : ""));
    card.append(el("span", "v4-card__tag", cardData.tag), el("h2", "v4-card__title", cardData.title));
    if (cardData.detail) {
      card.append(el("p", "v4-card__detail", cardData.detail));
    }
    if (cardData.items) {
      const list = el("ul", "v4-card__list");
      for (const text of cardData.items) list.append(el("li", "", text));
      card.append(list);
    }
    grid.append(card);
  }

  const foot = el("div", "v4-deck__foot");
  const calloutRow = el("div", "v4-deck__callout-row");
  calloutRow.append(el("p", "v4-deck__callout", chapter.callout));
  if (chapter.optionalTrigger && typeof onOpenOptional === "function") {
    const btn = el("button", "v4-optional-btn", "查看选讲");
    btn.type = "button";
    btn.addEventListener("click", onOpenOptional);
    calloutRow.append(btn);
  }
  foot.append(calloutRow);
  if (chapter.footnoteBadge) {
    const strip = el("div", "v4-deck__strip" + (chapter.footnoteBadge.cue === activeCue ? " is-now" : ""));
    strip.append(el("strong", "", chapter.footnoteBadge.label), el("span", "", chapter.footnoteBadge.value));
    foot.append(strip);
  }
  foot.append(el("p", "v4-deck__evidence", chapter.evidence));

  panel.append(head, grid, foot);
  return panel;
}
