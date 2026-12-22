// 车险理赔管家 V4.1 路演数据正本（与 docs/v4.1-presentation.json 逐句同源 · 全部业务数据均为示例/合成，零敏感词）
export const HEAD_SILENCE_SEC = 0.4;
export const BASE_CPS = 4.0;
export const PAUSE_DAMPING_ALPHA = 0.5;
export const CORE_SLOGAN = "让理赔服务有速度、更有温度";

// 与 presentation-production/scripts/lint_presentation.py DEFAULT_PAUSES 完全一致
export const PAUSE_SPEC = {
  L0: { base: 0.0, min: 0.0, max: 0.0 },
  L1: { base: 0.4, min: 0.26, max: 0.55 },
  L2: { base: 0.6, min: 0.38, max: 0.8 },
  L3: { base: 0.45, min: 0.3, max: 0.6 },
  L4: { base: 1.0, min: 0.65, max: 1.3 },
  L5: { base: 1.8, min: 1.1, max: 2.4 },
  L6_head: { base: 0.4, min: 0.3, max: 0.6 },
  L6_tail: { base: 1.8, min: 1.2, max: 2.5 },
};

export function roundHalfUp(val, digits = 3) {
  const factor = 10 ** digits;
  return Math.floor(val * factor + 0.5 + 1e-12) / factor;
}

export function effectivePause(level, rate = 1.0, alpha = PAUSE_DAMPING_ALPHA) {
  const spec = PAUSE_SPEC[level] || PAUSE_SPEC.L1;
  if (spec.base === 0 && spec.min === 0 && spec.max === 0) return 0;
  const r = Math.max(0.5, Math.min(2.5, Number(rate) || 1.0));
  const scaled = spec.base / (r ** alpha);
  return roundHalfUp(Math.min(Math.max(scaled, spec.min), spec.max), 3);
}

export const ROLE_META = {
  n: { label: "解说", short: "解说", tone: "n", rateOffset: 0.0 },
  c: { label: "客户", short: "客户", tone: "c", rateOffset: 0.0 },
  w: { label: "专属管家", short: "管家", tone: "w", rateOffset: 0.0 },
  a: { label: "安安（智能管家）", short: "安安", tone: "a", rateOffset: 0.03 },
};

export const TEAM_MEMBERS = [
  "乐曼", "贺常红", "张旭", "刘晓茹",
  "薛成龙", "戴鼎", "韩沛", "李麟君",
];

// 对齐桌面交互演示原型 1..26 步短标签
export const STEP_SHORT = {"1": "报案", "2": "建群", "3": "欢迎", "4": "自助", "5": "指引", "6": "直答", "7": "传照", "8": "补拍", "9": "重拍", "10": "过检", "11": "双证", "12": "材料", "13": "锁额", "14": "提案", "15": "改写", "16": "选店", "17": "施工", "18": "凭证", "19": "核验", "20": "核损", "21": "发单", "22": "账单", "23": "付款", "24": "到账", "25": "邀评", "26": "评价"};

// 三角色 AI 生成头像（128×128 离线内嵌 · 仅供演示）
export const AVATARS = {"ai": "data:image/jpeg;base64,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", "customer": "data:image/jpeg;base64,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", "staff": "data:image/jpeg;base64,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"};

export const PROPOSAL_STYLES = [
  {
    key: "orig",
    label: "原稿",
    prefix: "根据已核实的倒车碰柱案情，为您推荐 2 家合作直赔网点（免垫付、原厂配件质保）。",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
  {
    key: "warm",
    label: "更温和",
    prefix: "您别着急，车子修起来很省心。这边整理了 2 家口碑很好的合作直赔网点，支持免垫付和原厂质保。",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
  {
    key: "pro",
    label: "更专业",
    prefix: "经四层事实与推修备料核验，现提供 2 家合作直赔机构供参考（享免垫付及质保服务）。",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
  {
    key: "brief",
    label: "精简",
    prefix: "推荐 2 家合作直赔网点（免垫付/质保），",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
];

export const SYNTH_BILL = {
  caseId: "SIM-02",
  repairVoucher: "REP-2026-02",
  total: 3000,
  deductible: 150,
  payable: 2850,
  payFlow: "PAY-SYNTH-8841",
  receiptId: "RCP-SYNTH-0092",
  items: [
    { name: "后尾灯总成更换（示例）", amount: 1800, note: "原厂件参考" },
    { name: "后保险杠修复喷漆（示例）", amount: 1200, note: "含基础工时" },
  ],
  verifyJson: JSON.stringify({
    caseId: "SIM-02",
    synthetic: true,
    approvedAmount: 3000,
    deductible: 150,
    payoutAmount: 2850,
    clauseRef: "示范条款 A-04（示例）",
    repairChoice: "自主选择权保留",
    settlement: {
      payoutId: "PAY-SYNTH-8841",
      receiptId: "RCP-SYNTH-0092",
    },
  }, null, 2),
};

export const SCENES = [
  {
    "id": "s00",
    "slideId": "P01",
    "sectionId": "S01",
    "no": "00",
    "part": 0,
    "partLabel": "开场",
    "title": "黑客松第2组亮相",
    "badge": "开场封面",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B001",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "members",
        "subtitle": "接下来是黑客松第2组作品汇报",
        "spoken": "接下来是黑客松第2组作品汇报。",
        "text": "接下来是黑客松第2组作品汇报"
      },
      {
        "id": "B002",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "members",
        "subtitle": "成员有乐曼、贺常红、张旭、刘晓茹",
        "spoken": "成员有乐曼、贺常红、张旭、刘晓茹。",
        "text": "成员有乐曼、贺常红、张旭、刘晓茹"
      },
      {
        "id": "B003",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "members",
        "subtitle": "还有薛成龙、戴鼎、韩沛、李麟君",
        "spoken": "还有薛成龙、戴鼎、韩沛、李麟君。",
        "text": "还有薛成龙、戴鼎、韩沛、李麟君"
      },
      {
        "id": "B004",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "tagline",
        "subtitle": "我们的作品是基于人工智能的理赔管家",
        "spoken": "我们的作品是基于人工智能的理赔管家。",
        "text": "我们的作品是基于人工智能的理赔管家"
      },
      {
        "id": "B005",
        "role": "n",
        "pauseLevel": "L5",
        "pause": 1.8,
        "beat": "tagline",
        "subtitle": "让理赔服务有速度、更有温度",
        "spoken": "让理赔服务有速度、更有温度。",
        "text": "让理赔服务有速度、更有温度"
      }
    ]
  },
  {
    "id": "s01",
    "slideId": "P02",
    "sectionId": "S02",
    "no": "01",
    "part": 1,
    "partLabel": "痛点与共创",
    "title": "客户在等什么",
    "badge": "业务痛点",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B006",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "anxious",
        "subtitle": "小刮擦修车只要半天，干等却最煎熬",
        "spoken": "小刮擦修车只要半天，干等却最煎熬。",
        "text": "小刮擦修车只要半天，干等却最煎熬"
      },
      {
        "id": "B007",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "anxious",
        "subtitle": "照片清不清、谁来办、明天能否用车？",
        "spoken": "照片清不清、谁来办、明天能否用车？",
        "text": "照片清不清、谁来办、明天能否用车？"
      },
      {
        "id": "B008",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "vision",
        "subtitle": "最烦换了接待人，情况还得重讲",
        "spoken": "最烦换了接待人，情况还得重讲。",
        "text": "最烦换了接待人，情况还得重讲"
      },
      {
        "id": "B009",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "vision",
        "subtitle": "我们要让理赔服务有速度、更有温度",
        "spoken": "我们要让理赔服务有速度、更有温度。",
        "text": "我们要让理赔服务有速度、更有温度"
      },
      {
        "id": "B010",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "vision",
        "subtitle": "从报案到回执，每步都有人回应",
        "spoken": "从报案到回执，每步都有人回应。",
        "text": "从报案到回执，每步都有人回应"
      }
    ]
  },
  {
    "id": "s02",
    "slideId": "P03",
    "sectionId": "S02",
    "no": "02",
    "part": 1,
    "partLabel": "痛点与共创",
    "title": "一张照片背后的共创",
    "badge": "5岗走查",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B011",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "walkthrough",
        "subtitle": "围绕反光近照，5个岗位做双端走查",
        "spoken": "围绕反光近照，5个岗位做双端走查。",
        "text": "围绕反光近照，5个岗位做双端走查"
      },
      {
        "id": "B012",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "walkthrough",
        "subtitle": "对照原案例，把客户与内部清单拆清",
        "spoken": "对照原案例，把客户与内部清单拆清。",
        "text": "对照原案例，把客户与内部清单拆清"
      },
      {
        "id": "B013",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "mission",
        "subtitle": "项目使命是把客户催着办变成主动办",
        "spoken": "项目使命是把客户催着办变成主动办。",
        "text": "项目使命是把客户催着办变成主动办"
      },
      {
        "id": "B014",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "boundary",
        "subtitle": "智能体只负责传递信息、任务和责任",
        "spoken": "智能体只负责传递信息、任务和责任。",
        "text": "智能体只负责传递信息、任务和责任"
      },
      {
        "id": "B015",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "boundary",
        "subtitle": "专业判断与对客承诺，由相应岗位负责",
        "spoken": "专业判断与对客承诺，由相应岗位负责。",
        "text": "专业判断与对客承诺，由相应岗位负责"
      }
    ]
  },
  {
    "id": "s03",
    "slideId": "P04",
    "sectionId": "S02",
    "no": "03",
    "part": 1,
    "partLabel": "痛点与共创",
    "title": "怎么衡量变好了",
    "badge": "评价体系",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B016",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "dualview",
        "subtitle": "怎么衡量变好了？先看双端直观感受",
        "spoken": "怎么衡量变好了？先看双端直观感受。",
        "text": "怎么衡量变好了？先看双端直观感受"
      },
      {
        "id": "B017",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "dualview",
        "subtitle": "客户少重复且进度可查，管家看全案",
        "spoken": "客户少重复且进度可查，管家看全案。",
        "text": "客户少重复且进度可查，管家看全案"
      },
      {
        "id": "B018",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "metrics",
        "subtitle": "记下请求、认领、首说安排3个时间点",
        "spoken": "记下请求、认领、首说安排3个时间点。",
        "text": "记下请求、认领、首说安排3个时间点"
      },
      {
        "id": "B019",
        "role": "n",
        "pauseLevel": "L5",
        "pause": 1.8,
        "beat": "metrics",
        "subtitle": "再请客户为关怀、掌控、速度、便捷打分",
        "spoken": "再请客户为关怀、掌控、速度、便捷打分。",
        "text": "再请客户为关怀、掌控、速度、便捷打分"
      }
    ]
  },
  {
    "id": "s04",
    "slideId": "P05",
    "sectionId": "S03",
    "no": "04",
    "part": 2,
    "partLabel": "智能原生复盘",
    "title": "从痛点到双引擎方案",
    "badge": "方案收敛",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B020",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "pains",
        "subtitle": "开工前我们盯住前线痛点",
        "spoken": "开工前我们盯住前线痛点。",
        "text": "开工前我们盯住前线痛点"
      },
      {
        "id": "B021",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "pains",
        "subtitle": "自助错位、首尾紧中间空、风控易渗漏",
        "spoken": "自助错位、首尾紧中间空、风控易渗漏。",
        "text": "自助错位、首尾紧中间空、风控易渗漏"
      },
      {
        "id": "B022",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "interviews",
        "subtitle": "团队把访谈做成技能，收回30份需求",
        "spoken": "团队把访谈做成技能，收回30份需求。",
        "text": "团队把访谈做成技能，收回30份需求"
      },
      {
        "id": "B023",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "interviews",
        "subtitle": "加上10份原型，聚类收敛出克制方案",
        "spoken": "加上10份原型，聚类收敛出克制方案。",
        "text": "加上10份原型，聚类收敛出克制方案"
      },
      {
        "id": "B024",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "dualengine",
        "subtitle": "确定性规则守底线，国产大模型补温度",
        "spoken": "确定性规则守底线，国产大模型补温度。",
        "text": "确定性规则守底线，国产大模型补温度"
      },
      {
        "id": "B025",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "dualengine",
        "subtitle": "客户只对1个界面，对接1位真人",
        "spoken": "客户只对1个界面，对接1位真人。",
        "text": "客户只对1个界面，对接1位真人"
      }
    ]
  },
  {
    "id": "s05",
    "slideId": "P06",
    "sectionId": "S03",
    "no": "05",
    "part": 2,
    "partLabel": "智能原生复盘",
    "title": "人定方向，模型分工",
    "badge": "协作机制",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B026",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "matrix",
        "subtitle": "想法变系统，靠人管定义、拍板和验收",
        "spoken": "想法变系统，靠人管定义、拍板和验收。",
        "text": "想法变系统，靠人管定义、拍板和验收"
      },
      {
        "id": "B027",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "matrix",
        "subtitle": "多工具与多模型按长板并行协作",
        "spoken": "多工具与多模型按长板并行协作。",
        "text": "多工具与多模型按长板并行协作"
      },
      {
        "id": "B028",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "pipeline",
        "subtitle": "线上推理锁定国产大模型",
        "spoken": "线上推理锁定国产大模型。",
        "text": "线上推理锁定国产大模型"
      },
      {
        "id": "B029",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "pipeline",
        "subtitle": "无任务卡不开工，改动走独立分支评审",
        "spoken": "无任务卡不开工，改动走独立分支评审。",
        "text": "无任务卡不开工，改动走独立分支评审"
      },
      {
        "id": "B030",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "lock",
        "subtitle": "严禁直接覆盖主干，守住工程秩序",
        "spoken": "严禁直接覆盖主干，守住工程秩序。",
        "text": "严禁直接覆盖主干，守住工程秩序"
      }
    ]
  },
  {
    "id": "s06",
    "slideId": "P07",
    "sectionId": "S03",
    "no": "06",
    "part": 2,
    "partLabel": "智能原生复盘",
    "title": "跨端加密调度多机",
    "badge": "多机协同",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B031",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "topology",
        "subtitle": "手机和平板就是随身派工台",
        "spoken": "手机和平板就是随身派工台。",
        "text": "手机和平板就是随身派工台"
      },
      {
        "id": "B032",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "topology",
        "subtitle": "经加密组网，调度开发、测试与云主机",
        "spoken": "经加密组网，调度开发、测试与云主机。",
        "text": "经加密组网，调度开发、测试与云主机"
      },
      {
        "id": "B033",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "protocol",
        "subtitle": "每条派单写清机器、边界和验收条件",
        "spoken": "每条派单写清机器、边界和验收条件。",
        "text": "每条派单写清机器、边界和验收条件"
      },
      {
        "id": "B034",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "protocol",
        "subtitle": "结果原路回传，跨端无缝接棒",
        "spoken": "结果原路回传，跨端无缝接棒。",
        "text": "结果原路回传，跨端无缝接棒"
      }
    ]
  },
  {
    "id": "s07",
    "slideId": "P08",
    "sectionId": "S03",
    "no": "07",
    "part": 2,
    "partLabel": "智能原生复盘",
    "title": "质量护盾与合成边界",
    "badge": "质量护盾",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B035",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "gates12",
        "subtitle": "靠质量护盾保底：单测与决策记录把关",
        "spoken": "靠质量护盾保底：单测与决策记录把关。",
        "text": "靠质量护盾保底：单测与决策记录把关"
      },
      {
        "id": "B036",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "gates12",
        "subtitle": "每次回答前，必须先过规则引擎硬闸",
        "spoken": "每次回答前，必须先过规则引擎硬闸。",
        "text": "每次回答前，必须先过规则引擎硬闸"
      },
      {
        "id": "B037",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "gates34",
        "subtitle": "密钥隔离存放，脱敏扫描无敏感命中",
        "spoken": "密钥隔离存放，脱敏扫描无敏感命中。",
        "text": "密钥隔离存放，脱敏扫描无敏感命中"
      },
      {
        "id": "B038",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "gates34",
        "subtitle": "同核异壳经审批可平滑接企微侧边栏",
        "spoken": "同核异壳经审批可平滑接企微侧边栏。",
        "text": "同核异壳经审批可平滑接企微侧边栏"
      },
      {
        "id": "B039",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "stats",
        "subtitle": "首轮79小时、42笔提交，约3万行代码",
        "spoken": "首轮79小时、42笔提交，约3万行代码。",
        "text": "首轮79小时、42笔提交，约3万行代码"
      },
      {
        "id": "B040",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "stats",
        "subtitle": "现已验证同服10个群全流程闭环",
        "spoken": "现已验证同服10个群全流程闭环。",
        "text": "现已验证同服10个群全流程闭环"
      },
      {
        "id": "B041",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "boundary",
        "subtitle": "以下为线上合成演练，效能靠试点验证",
        "spoken": "以下为线上合成演练，效能靠试点验证。",
        "text": "以下为线上合成演练，效能靠试点验证"
      },
      {
        "id": "B042",
        "role": "n",
        "pauseLevel": "L5",
        "pause": 1.8,
        "beat": "boundary",
        "subtitle": "下面进入客户、管理与延展层实战",
        "spoken": "下面进入客户、管理与延展层实战。",
        "text": "下面进入客户、管理与延展层实战"
      }
    ]
  },
  {
    "id": "s08",
    "slideId": "P09",
    "sectionId": "S04",
    "no": "08",
    "part": 3,
    "partLabel": "三层创新实战",
    "title": "客户侧：报案建群与拍照指引",
    "badge": "客户侧创新 · 上",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B043",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "intro3",
        "subtitle": "3部手机同屏：客户、管家、看板联动",
        "spoken": "3部手机同屏：客户、管家、看板联动。",
        "text": "3部手机同屏：客户、管家、看板联动"
      },
      {
        "id": "B044",
        "role": "c",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "report",
        "subtitle": "地库倒车蹭到柱子，尾灯刮了",
        "spoken": "地库倒车蹭到柱子，尾灯刮了。",
        "text": "地库倒车蹭到柱子，尾灯刮了"
      },
      {
        "id": "B045",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "report",
        "subtitle": "人没事，车子还能正常开",
        "spoken": "人没事，车子还能正常开。",
        "text": "人没事，车子还能正常开"
      },
      {
        "id": "B046",
        "role": "a",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "greet",
        "subtitle": "您好，我是安安，已确认安全智能建群",
        "spoken": "您好，我是安安，已确认安全智能建群。",
        "text": "您好，我是安安，已确认安全智能建群"
      },
      {
        "id": "B047",
        "role": "a",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "greet",
        "subtitle": "案情自动带入，进度全程实时通知",
        "spoken": "案情自动带入，进度全程实时通知。",
        "text": "案情自动带入，进度全程实时通知"
      },
      {
        "id": "B048",
        "role": "c",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "askPhoto",
        "subtitle": "我选自助拍照，尾灯怎么拍？",
        "spoken": "我选自助拍照，尾灯怎么拍？",
        "text": "我选自助拍照，尾灯怎么拍？"
      },
      {
        "id": "B049",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "askPhoto",
        "subtitle": "后面还要准备什么材料？",
        "spoken": "后面还要准备什么材料？",
        "text": "后面还要准备什么材料？"
      },
      {
        "id": "B050",
        "role": "a",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "photoGuide",
        "subtitle": "安全位置拍1张全景，再拍1–2张近照",
        "spoken": "安全位置拍1张全景，再拍1–2张近照。",
        "text": "安全位置拍1张全景，再拍1–2张近照"
      },
      {
        "id": "B051",
        "role": "a",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "photoGuide",
        "subtitle": "注意避开反光，再传驾驶证和行驶证",
        "spoken": "注意避开反光，再传驾驶证和行驶证。",
        "text": "注意避开反光，再传驾驶证和行驶证"
      }
    ]
  },
  {
    "id": "s09",
    "slideId": "P10",
    "sectionId": "S04",
    "no": "09",
    "part": 3,
    "partLabel": "三层创新实战",
    "title": "客户侧：视觉预检与单张补拍",
    "badge": "客户侧创新 · 下",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B052",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "upload",
        "subtitle": "客户传完2张示例照，视觉模型秒检",
        "spoken": "客户传完2张示例照，视觉模型秒检。",
        "text": "客户传完2张示例照，视觉模型秒检"
      },
      {
        "id": "B053",
        "role": "a",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "glare",
        "subtitle": "全景合格已保留，不用重拍",
        "spoken": "全景合格已保留，不用重拍。",
        "text": "全景合格已保留，不用重拍"
      },
      {
        "id": "B054",
        "role": "a",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "glare",
        "subtitle": "尾灯近照反光强，只补这张就行",
        "spoken": "尾灯近照反光强，只补这张就行。",
        "text": "尾灯近照反光强，只补这张就行"
      },
      {
        "id": "B055",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "rephoto",
        "subtitle": "确实反光了，我换个角度重拍了",
        "spoken": "确实反光了，我换个角度重拍了。",
        "text": "确实反光了，我换个角度重拍了"
      },
      {
        "id": "B056",
        "role": "a",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "passPhoto",
        "subtitle": "过检，裂纹清晰，材料齐备马上转定损",
        "spoken": "过检，裂纹清晰，材料齐备马上转定损。",
        "text": "过检，裂纹清晰，材料齐备马上转定损"
      },
      {
        "id": "B057",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "latency",
        "subtitle": "检反光620毫秒，复检540毫秒",
        "spoken": "检反光620毫秒，复检540毫秒。",
        "text": "检反光620毫秒，复检540毫秒"
      },
      {
        "id": "B058",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "latency",
        "subtitle": "留住合格照片，不折腾客户整套重拍",
        "spoken": "留住合格照片，不折腾客户整套重拍。",
        "text": "留住合格照片，不折腾客户整套重拍"
      }
    ]
  },
  {
    "id": "s10",
    "slideId": "P11",
    "sectionId": "S04",
    "no": "10",
    "part": 3,
    "partLabel": "三层创新实战",
    "title": "管理侧：智能辅助与推修实演",
    "badge": "管理侧与推修",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B059",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "focusStaff",
        "subtitle": "切到管理侧，看智能怎么辅助人工作业",
        "spoken": "切到管理侧，看智能怎么辅助人工作业。",
        "text": "切到管理侧，看智能怎么辅助人工作业"
      },
      {
        "id": "B060",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "inbox",
        "subtitle": "待办箱投诉急单置顶，盯60秒首回",
        "spoken": "待办箱投诉急单置顶，盯60秒首回。",
        "text": "待办箱投诉急单置顶，盯60秒首回"
      },
      {
        "id": "B061",
        "role": "w",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "atMenu",
        "subtitle": "查勘助手核对双证，维修助手配网点",
        "spoken": "查勘助手核对双证，维修助手配网点。",
        "text": "查勘助手核对双证，维修助手配网点"
      },
      {
        "id": "B062",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "internalCard",
        "subtitle": "关心、统筹、查勘、维修进琥珀内部卡",
        "spoken": "关心、统筹、查勘、维修进琥珀内部卡。",
        "text": "关心、统筹、查勘、维修进琥珀内部卡"
      },
      {
        "id": "B063",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "internalCard",
        "subtitle": "它和客户群物理隔离，确保无泄漏",
        "spoken": "它和客户群物理隔离，确保无泄漏。",
        "text": "它和客户群物理隔离，确保无泄漏"
      },
      {
        "id": "B064",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "proposalSheet",
        "subtitle": "能力先落推修，吸底胶囊开改写抽屉",
        "spoken": "能力先落推修，吸底胶囊开改写抽屉。",
        "text": "能力先落推修，吸底胶囊开改写抽屉"
      },
      {
        "id": "B065",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "proposalSheet",
        "subtitle": "支持4档语气切换，表达更贴心",
        "spoken": "支持4档语气切换，表达更贴心。",
        "text": "支持4档语气切换，表达更贴心"
      },
      {
        "id": "B066",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "complianceLock",
        "subtitle": "但自主选择权条款自动锁死，禁删改",
        "spoken": "但自主选择权条款自动锁死，禁删改。",
        "text": "但自主选择权条款自动锁死，禁删改"
      },
      {
        "id": "B067",
        "role": "w",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "proposalSent",
        "subtitle": "推荐2家合作网点，含质保和接车",
        "spoken": "推荐2家合作网点，含质保和接车。",
        "text": "推荐2家合作网点，含质保和接车"
      },
      {
        "id": "B068",
        "role": "w",
        "pauseLevel": "L4",
        "pause": 1.0,
        "beat": "proposalSent",
        "subtitle": "您可自主选择维修机构，权益不变",
        "spoken": "您可自主选择维修机构，权益不变。",
        "text": "您可自主选择维修机构，权益不变"
      }
    ]
  },
  {
    "id": "s11",
    "slideId": "P12",
    "sectionId": "S04",
    "no": "11",
    "part": 3,
    "partLabel": "三层创新实战",
    "title": "转人工、督办、延展与闭环",
    "badge": "兜底与场景延展",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B069",
        "role": "c",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "dispute",
        "subtitle": "等半天了，到底赔多少、为啥扣免赔？",
        "spoken": "等半天了，到底赔多少、为啥扣免赔？",
        "text": "等半天了，到底赔多少、为啥扣免赔？"
      },
      {
        "id": "B070",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "dispute",
        "subtitle": "我现在就要找人工处理",
        "spoken": "我现在就要找人工处理。",
        "text": "我现在就要找人工处理"
      },
      {
        "id": "B071",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "r4Lock",
        "subtitle": "系统识出焦急情绪，红警转人工",
        "spoken": "系统识出焦急情绪，红警转人工。",
        "text": "系统识出焦急情绪，红警转人工"
      },
      {
        "id": "B072",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "r4Lock",
        "subtitle": "安安即刻静音，核损前锁死金额承诺",
        "spoken": "安安即刻静音，核损前锁死金额承诺。",
        "text": "安安即刻静音，核损前锁死金额承诺"
      },
      {
        "id": "B073",
        "role": "w",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "takeover",
        "subtitle": "由我专人跟进，核损前不预估金额",
        "spoken": "由我专人跟进，核损前不预估金额。",
        "text": "由我专人跟进，核损前不预估金额"
      },
      {
        "id": "B074",
        "role": "w",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "takeover",
        "subtitle": "我沿原工单追查，核准立刻同步您",
        "spoken": "我沿原工单追查，核准立刻同步您。",
        "text": "我沿原工单追查，核准立刻同步您"
      },
      {
        "id": "B075",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "clock",
        "subtitle": "超时分级预警：3小时提醒到岗位",
        "spoken": "超时分级预警：3小时提醒到岗位。",
        "text": "超时分级预警：3小时提醒到岗位"
      },
      {
        "id": "B076",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "clock",
        "subtitle": "18小时推经理，超24小时报分公司",
        "spoken": "18小时推经理，超24小时报分公司。",
        "text": "18小时推经理，超24小时报分公司"
      },
      {
        "id": "B077",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "bill",
        "subtitle": "核损后解锁示例账单，并附验真数据",
        "spoken": "核损后解锁示例账单，并附验真数据。",
        "text": "核损后解锁示例账单，并附验真数据"
      },
      {
        "id": "B078",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "bill",
        "subtitle": "3,000元减150元，应赔2,850元",
        "spoken": "3,000元减150元，应赔2,850元。",
        "text": "3,000元减150元，应赔2,850元"
      },
      {
        "id": "B079",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.45,
        "beat": "triState",
        "subtitle": "核赔、付款、回执分离，见回执报喜",
        "spoken": "核赔、付款、回执分离，见回执报喜。",
        "text": "核赔、付款、回执分离，见回执报喜"
      },
      {
        "id": "B080",
        "role": "w",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "paid",
        "subtitle": "您的2,850元赔款已到账，回执已发",
        "spoken": "您的2,850元赔款已到账，回执已发。",
        "text": "您的2,850元赔款已到账，回执已发"
      },
      {
        "id": "B081",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "rating",
        "subtitle": "依托规则引擎与知识库持续沉淀",
        "spoken": "依托规则引擎与知识库持续沉淀。",
        "text": "依托规则引擎与知识库持续沉淀"
      },
      {
        "id": "B082",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.6,
        "beat": "rating",
        "subtitle": "能力可平滑延展至推修、返修等场景",
        "spoken": "能力可平滑延展至推修、返修等场景。",
        "text": "能力可平滑延展至推修、返修等场景"
      },
      {
        "id": "B083",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.4,
        "beat": "credits",
        "subtitle": "让理赔服务有速度、更有温度！",
        "spoken": "让理赔服务有速度、更有温度！",
        "text": "让理赔服务有速度、更有温度！"
      },
      {
        "id": "B084",
        "role": "n",
        "pauseLevel": "L6_tail",
        "pause": 1.8,
        "beat": "credits",
        "subtitle": "本演示由人工智能协作制成，感谢聆听",
        "spoken": "本演示由人工智能协作制成，感谢聆听。",
        "text": "本演示由人工智能协作制成，感谢聆听"
      }
    ]
  }
];

export function countSpokenUnits(text) {
  return String(text || "").replace(/[\s，。！？；：、（）《》「」“”‘’…—·]/g, "").length;
}

export function buildDefaultTimeline(scenesList = SCENES, cps = BASE_CPS, rate = 1.0) {
  const rEff = roundHalfUp(Math.max(0.5, Math.min(2.5, Number(rate) || 1.0)), 3);
  const flat = [];
  scenesList.forEach((scene, sceneIndex) => {
    scene.lines.forEach((line, sceneCueIndex) => {
      flat.push({ scene, sceneIndex, line, sceneCueIndex });
    });
  });

  const firstLead = ((flat[0]?.scene?.visualLeadMs) ?? 350) / 1000;
  const headSec = Math.max(effectivePause("L6_head", rEff), roundHalfUp(firstLead, 3));
  let cursor = headSec;
  const cues = [];

  for (let i = 0; i < flat.length; i++) {
    const { scene, sceneIndex, line, sceneCueIndex } = flat[i];
    const roleMeta = ROLE_META[line.role] || ROLE_META.n;
    const effCps = cps * (1 + (roleMeta.rateOffset || 0));
    const subText = line.subtitle || line.text || "";
    const chars = Math.max(1, countSpokenUnits(subText));
    const speechBase = roundHalfUp(chars / effCps + 0.08, 3);
    const speechDur = roundHalfUp(speechBase / rEff, 3);
    const start = roundHalfUp(cursor, 3);
    const speechEnd = roundHalfUp(cursor + speechDur, 3);

    let gapSec;
    let gapReason;
    if (i === flat.length - 1) {
      gapSec = effectivePause("L6_tail", rEff);
      gapReason = "L6_tail";
    } else {
      const next = flat[i + 1];
      const nextLead = ((next.scene?.visualLeadMs) ?? 350) / 1000;
      let structGap;
      if (next.scene.sectionId !== scene.sectionId) {
        structGap = Math.max(effectivePause("L5", rEff), roundHalfUp(nextLead + 0.65, 3));
        gapReason = "L5";
      } else if (next.sceneIndex !== sceneIndex) {
        const np = (s) => roundHalfUp(Math.min(Math.max(s / (rEff ** PAUSE_DAMPING_ALPHA), roundHalfUp(s * 0.65, 3)), roundHalfUp(s * 1.35, 3)), 3);
        structGap = Math.max(effectivePause("L4", rEff), roundHalfUp(np(0.30) + np(0.35) + nextLead, 3));
        gapReason = "L4";
      } else if (next.line.role !== line.role) {
        structGap = effectivePause("L3", rEff);
        gapReason = "L3";
      } else {
        structGap = effectivePause("L1", rEff);
        gapReason = "L1";
      }
      const explicitGap = line.pauseLevel && PAUSE_SPEC[line.pauseLevel]
        ? effectivePause(line.pauseLevel, rEff)
        : 0;
      gapSec = Math.max(structGap, explicitGap);
      if (explicitGap > structGap) gapReason = `explicit:${line.pauseLevel}`;
    }

    const end = roundHalfUp(speechEnd + gapSec, 3);
    cues.push({
      ...line,
      text: subText,
      subtitle: subText,
      sceneId: scene.id,
      sceneIndex,
      sceneCueIndex,
      units: chars,
      start,
      speechEnd,
      end,
      gapSec,
      gapReason,
    });
    cursor = end;
  }

  return {
    source: "default",
    rate: rEff,
    headSec,
    tailSec: cues.length ? cues[cues.length - 1].gapSec : 0,
    totalDuration: roundHalfUp(cursor, 3),
    cues,
  };
}

export function resolveStatusUrl(pathname = "") {
  if (/^\/demos\/claimagent(?:-v4-(?:single|injury))?\/chat(?:\/|$)/.test(pathname)) {
    return "../status/status.json";
  }
  if (/^\/demos\/chat(?:-v4-(?:single|injury))?(?:\/|$)/.test(pathname)) {
    return "../claimagent/status/status.json";
  }
  return "../status/status.json";
}
