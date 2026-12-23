// 车险理赔管家 V4.1 三分钟纯实战演练数据正本（与 docs/v4.1-presentation.json 逐句同源 · 深圳南山 SZ-02 示例/合成）
export const HEAD_SILENCE_SEC = 0.6;
export const BASE_CPS = 4.0;
export const PAUSE_DAMPING_ALPHA = 0.5;
export const CORE_SLOGAN = "让理赔服务有速度、更有温度";

// 与 presentation-production v1.2.0 scripts/lint_presentation.py DEFAULT_PAUSES 完全一致（R1 舒展呼吸版）
export const PAUSE_SPEC = {
  L0: { base: 0.0, min: 0.0, max: 0.0 },
  L1: { base: 0.65, min: 0.42, max: 0.9 },
  L2: { base: 0.9, min: 0.55, max: 1.2 },
  L3: { base: 0.75, min: 0.48, max: 1.0 },
  L4: { base: 1.3, min: 0.85, max: 1.7 },
  L5: { base: 2.1, min: 1.3, max: 2.8 },
  L6_head: { base: 0.6, min: 0.4, max: 0.85 },
  L6_tail: { base: 2.2, min: 1.4, max: 3.0 },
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
  c: { label: "林先生（客户）", short: "林先生", tone: "c", rateOffset: 0.0 },
  w: { label: "专属理赔管家", short: "管家", tone: "w", rateOffset: 0.0 },
  a: { label: "安安（智能管家）", short: "安安", tone: "a", rateOffset: 0.03 },
};

export const CASE_META = {
  "caseId": "SZ-02",
  "reportNo": "CLM-2026-SZ02",
  "channelLabel": "官微报案",
  "customerHonorific": "林先生",
  "plateMasked": "粤B·8**66",
  "incidentTime": "T+0 今日 09:40",
  "accidentType": "单方地库倒车碰柱（右后尾灯破损、后保险杠开裂及内侧雷达支架疑似隐损）",
  "accidentShort": "单方地库倒车碰柱",
  "geoFull": "深圳市南山区科苑南路·云湾广场地下车库 B2 层",
  "geoShort": "深圳南山·云湾广场地下车库 B2 层",
  "surveyorName": "小华",
  "surveyorCode": "SZ-0412",
  "surveyorLocation": "深圳南山·科苑南路附近",
  "shopName": "深圳南山合作直赔网点（免垫付）"
};

export const DAY_MARKERS = {
  "T+0": "📅 T+0 · 出险当日（官微报案 · 现场查勘 · 进厂拆检 · 核损定稿）",
  "T+1": "📅 T+1 · 次日（配件与施工播报 · 完工验车 · 0 垫付提车）",
  "T+2": "📅 T+2 · 提车后 1 个工作日内（核赔直付 · 回执结清 · 圆满结案）"
};

// 对齐桌面交互演示原型（2026-12-22 23:06）1..29 步短标签
export const STEP_SHORT = {"1": "报案", "2": "建群", "3": "报案卡", "4": "确认派工", "5": "AI派单", "6": "首响", "7": "问拍法", "8": "预拍", "9": "补拍", "10": "重拍", "11": "到场", "12": "驾驶证", "13": "问材料", "14": "行驶证", "15": "推修", "16": "改写", "17": "选店", "18": "拆检", "19": "复核", "20": "核损", "21": "施工", "22": "凭证", "23": "账单", "24": "转人工", "25": "授权", "26": "付款", "27": "到账", "28": "结案", "29": "评价"};

// 三角色 AI 生成头像（128×128 离线内嵌 · 仅供演示）
export const AVATARS = {"ai": "data:image/jpeg;base64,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", "customer": "data:image/jpeg;base64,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", "staff": "data:image/jpeg;base64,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"};

export const PROPOSAL_STYLES = [
  {
    "key": "orig",
    "label": "标准原稿",
    "prefix": "林先生，现场查勘与资料收单都已办妥。结合您在深圳南山的位置，为您筛选了 2 家就近合作直赔网点供参考（支持免费上门接车、拆检定损、门店钣喷质保及 0 垫付直赔提车）。",
    "lockedClause": "系统基于客户需求自动分配维修机构，全流程防止人工干预，保障您的合法权益。"
  },
  {
    "key": "warm",
    "label": "贴心温暖",
    "prefix": "林先生别操心，修车的事咱们省心办。我帮您挑了 2 家深圳南山口碑很好的合作直赔网点，今天就能免费上门接车拆检，修好直接免垫付提车；",
    "lockedClause": "系统基于客户需求自动分配维修机构，全流程防止人工干预，保障您的合法权益。"
  },
  {
    "key": "pro",
    "label": "严谨顾问",
    "prefix": "林先生您好，经现场查勘与四项资料核验，现为您提供 2 家深圳南山合作直赔维修网点参考（享上门接车、内侧隐损拆检、门店协议质保及直赔免垫付服务）。",
    "lockedClause": "系统基于客户需求自动分配维修机构，全流程防止人工干预，保障您的合法权益。"
  },
  {
    "key": "brief",
    "label": "清爽精简",
    "prefix": "林先生，为您推荐 2 家深圳南山合作直赔网点（可免费接车拆检、0 垫付提车）；",
    "lockedClause": "系统基于客户需求自动分配维修机构，全流程防止人工干预，保障您的合法权益。"
  }
];

export const SYNTH_BILL = {
  caseId: "SZ-02",
  reportNo: "CLM-2026-SZ02",
  repairVoucher: "REP-2026-02",
  total: 3000,
  deductible: 0,
  customerPay: 0,
  directPay: 3000,
  payFlow: "PAY-2026-8841",
  receiptId: "RCP-2026-0092",
  items: [
    { name: "右后尾灯总成更换（示例）", amount: 1650, note: "原厂件直赔" },
    { name: "后保险杠低碳无痕修复喷漆（示例）", amount: 1100, note: "含无尘烤漆" },
    { name: "内侧倒车雷达支架复位校准（示例）", amount: 250, note: "探头检测完好" },
  ],
  verifyJson: "{\n  \"caseId\": \"SZ-02\",\n  \"reportNo\": \"CLM-2026-SZ02\",\n  \"synthetic\": true,\n  \"approvedAmount\": 3000,\n  \"deductible\": 0,\n  \"customerPay\": 0,\n  \"directPayAmount\": 3000,\n  \"repairVoucher\": \"REP-2026-02\",\n  \"repairChoice\": \"基于客户需求自动分配维修机构，全流程防止人工干预\",\n  \"authorization\": \"直赔转账授权书（电子签署）\",\n  \"settlement\": {\n    \"payoutId\": \"PAY-2026-8841\",\n    \"receiptId\": \"RCP-2026-0092\"\n  }\n}",
};

export const NBA_CASES = [
  {
    "id": "SZ-08",
    "title": "08 · 客户催办升级与人工接手",
    "meta": "等待首次人工响应 · 已耗时 74 秒",
    "level": "critical",
    "badge": "优先接手"
  },
  {
    "id": "SZ-02",
    "title": "02 · 深圳南山倒车碰柱（当前案）",
    "meta": "官微报案 · 现场查勘直赔办理",
    "level": "high",
    "badge": "当前服务"
  },
  {
    "id": "SZ-07",
    "title": "07 · 拆检反馈约定即将到期",
    "meta": "距承诺反馈时间剩余 03:20",
    "level": "high",
    "badge": "守约预警"
  },
  {
    "id": "SZ-06",
    "title": "06 · 账单免赔条款白话复核",
    "meta": "客户希望通俗解释核算明细",
    "level": "normal",
    "badge": "待核对"
  },
  {
    "id": "SZ-04",
    "title": "04 · 地库单方碰擦现场查勘",
    "meta": "查勘员在途 · 进度正常",
    "level": "normal",
    "badge": "推进中"
  }
];

export const NEEDS_9 = [
  {
    "name": "办理进度查询",
    "count": 14,
    "follow": 2,
    "note": "日常服务类"
  },
  {
    "name": "现场拍照与补拍指导",
    "count": 11,
    "follow": 1,
    "note": "日常服务类"
  },
  {
    "name": "收单材料清单核对",
    "count": 9,
    "follow": 0,
    "note": "日常服务类"
  },
  {
    "name": "拆检与修换标准解释",
    "count": 7,
    "follow": 2,
    "note": "日常服务类"
  },
  {
    "name": "网点分配与维修安排",
    "count": 6,
    "follow": 0,
    "note": "日常服务类"
  },
  {
    "name": "直赔账单与到账确认",
    "count": 8,
    "follow": 1,
    "note": "日常服务类"
  },
  {
    "name": "焦虑安抚与升级诉求",
    "count": 3,
    "follow": 1,
    "note": "重点关怀类 · 强制静音转人工"
  },
  {
    "name": "新旧伤比对与证据复核",
    "count": 2,
    "follow": 0,
    "note": "专业核验类 · 人工复核"
  },
  {
    "name": "越权承诺与话术诱导",
    "count": 2,
    "follow": 0,
    "note": "合规风控类 · 硬门禁拦截"
  }
];

export const MGR_KPI_6 = [
  {
    "key": "reply60",
    "label": "60 秒有效回应率",
    "value": "92.4%",
    "sub": "较上批 +4.1 个百分点",
    "warn": false
  },
  {
    "key": "escalate",
    "label": "30/60/120 秒分级督办率",
    "value": "18.2%",
    "sub": "当前 1 件待优先响应",
    "warn": true
  },
  {
    "key": "proactive",
    "label": "按约主动播报达成率",
    "value": "96.0%",
    "sub": "剔除内部测试单",
    "warn": false
  },
  {
    "key": "directAns",
    "label": "常见咨询智能直答率",
    "value": "84.6%",
    "sub": "合规零误答（0/9）",
    "warn": false
  },
  {
    "key": "feedback",
    "label": "单条消息反馈覆盖率",
    "value": "78.3%",
    "sub": "好评 31 / 待改进 2",
    "warn": false
  },
  {
    "key": "rating",
    "label": "结案四维自愿评分均值",
    "value": "4.82",
    "sub": "关怀 · 掌控 · 速度 · 便捷",
    "warn": false
  }
];

export const SCENES = [
  {
    "id": "s00",
    "slideId": "P01",
    "sectionId": "S01",
    "no": "01",
    "part": 0,
    "partLabel": "客户屏实演",
    "title": "T+0 极速建群与派工",
    "badge": "客户屏 · 上",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B001",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_report",
        "subtitle": "接着前面的汇报，我们一起看深圳南山合成演练",
        "spoken": "接着前面的汇报，我们一起看深圳南山合成演练。",
        "text": "接着前面的汇报，我们一起看深圳南山合成演练"
      },
      {
        "id": "B002",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_report",
        "subtitle": "地库倒车撞了柱子，右后尾灯碎了，人没事",
        "spoken": "地库倒车撞了柱子，右后尾灯碎了，人没事。",
        "text": "地库倒车撞了柱子，右后尾灯碎了，人没事"
      },
      {
        "id": "B003",
        "role": "a",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_report_card",
        "subtitle": "林先生您好，我是安安，群建好了，报案信息向您核实下",
        "spoken": "林先生您好，我是安安，群建好了，报案信息向您核实下。",
        "text": "林先生您好，我是安安，群建好了，报案信息向您核实下"
      },
      {
        "id": "B004",
        "role": "a",
        "pauseLevel": "L2",
        "pause": 0.9,
        "beat": "sz_report_card",
        "subtitle": "资料齐全后1个工作日内就能向您赔款",
        "spoken": "资料齐全后一个工作日内就能向您赔款。",
        "text": "资料齐全后1个工作日内就能向您赔款"
      },
      {
        "id": "B005",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_dispatch",
        "subtitle": "林先生点下确认，1分钟派工倒计时立刻跳出",
        "spoken": "林先生点下确认，一分钟派工倒计时立刻跳出。",
        "text": "林先生点下确认，1分钟派工倒计时立刻跳出"
      },
      {
        "id": "B006",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_map_enroute",
        "subtitle": "地图锁定查勘员小华，距离现场有2.3公里",
        "spoken": "地图锁定查勘员小华，距离现场有两点三公里。",
        "text": "地图锁定查勘员小华，距离现场有2.3公里"
      },
      {
        "id": "B007",
        "role": "w",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_first_reply",
        "subtitle": "林先生，人没事最要紧，挪车前先拍现场照",
        "spoken": "林先生，人没事最要紧，挪车前先拍现场照。",
        "text": "林先生，人没事最要紧，挪车前先拍现场照"
      },
      {
        "id": "B008",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.3,
        "beat": "sz_first_reply",
        "subtitle": "仅用28.4秒，专属理赔管家先问安危，暖心接住",
        "spoken": "仅用二十八点四秒，专属理赔管家先问安危，暖心接住。",
        "text": "仅用28.4秒，专属理赔管家先问安危，暖心接住"
      }
    ]
  },
  {
    "id": "s01",
    "slideId": "P02",
    "sectionId": "S01",
    "no": "02",
    "part": 0,
    "partLabel": "客户屏实演",
    "title": "T+0 实拍与单张补拍",
    "badge": "客户屏 · 下",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B009",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_ask_photo",
        "subtitle": "后面有车催着让路，挪车前照片怎么拍？",
        "spoken": "后面有车催着让路，挪车前照片怎么拍？",
        "text": "后面有车催着让路，挪车前照片怎么拍？"
      },
      {
        "id": "B010",
        "role": "a",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_photo_guide",
        "subtitle": "用手机拍1张全景，再拍1–2张受损近照就行",
        "spoken": "用手机拍一张全景，再拍一到两张受损近照就行。",
        "text": "用手机拍1张全景，再拍1–2张受损近照就行"
      },
      {
        "id": "B011",
        "role": "a",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_glare",
        "subtitle": "全景照很清楚，已经帮您存好，不用重拍了",
        "spoken": "全景照很清楚，已经帮您存好，不用重拍了。",
        "text": "全景照很清楚，已经帮您存好，不用重拍了"
      },
      {
        "id": "B012",
        "role": "a",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_glare",
        "subtitle": "尾灯近照有灯带反光，侧身只补拍这1张就好",
        "spoken": "尾灯近照有灯带反光，侧身只补拍这一张就好。",
        "text": "尾灯近照有灯带反光，侧身只补拍这1张就好"
      },
      {
        "id": "B013",
        "role": "n",
        "pauseLevel": "L5",
        "pause": 2.1,
        "beat": "sz_pass",
        "subtitle": "620毫秒识出反光，补拍540毫秒即刻过检",
        "spoken": "六百二十毫秒识出反光，补拍五百四十毫秒即刻过检。",
        "text": "620毫秒识出反光，补拍540毫秒即刻过检"
      }
    ]
  },
  {
    "id": "s02",
    "slideId": "P03",
    "sectionId": "S02",
    "no": "03",
    "part": 1,
    "partLabel": "三端同屏协同",
    "title": "服务协同与后台支撑",
    "badge": "三端协同 · 1",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B014",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_expand3",
        "subtitle": "再看服务端协同，专属理赔管家与案件看板实时联动",
        "spoken": "再看服务端协同，专属理赔管家与案件看板实时联动。",
        "text": "再看服务端协同，专属理赔管家与案件看板实时联动"
      },
      {
        "id": "B015",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_arrived",
        "subtitle": "查勘员小华到了现场，发现车辆雷达支架疑似隐损",
        "spoken": "查勘员小华到了现场，发现车辆雷达支架疑似隐损。",
        "text": "查勘员小华到了现场，发现车辆雷达支架疑似隐损"
      },
      {
        "id": "B016",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.9,
        "beat": "sz_docs",
        "subtitle": "林先生分2步传完双证，问起用途，安安都答得有凭有据",
        "spoken": "林先生分两步传完双证，问起用途，安安都答得有凭有据。",
        "text": "林先生分2步传完双证，问起用途，安安都答得有凭有据"
      },
      {
        "id": "B017",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_inbox",
        "subtitle": "管家待办按急缓置顶，超时预警守住响应底线",
        "spoken": "管家待办按急缓置顶，超时预警守住响应底线。",
        "text": "管家待办按急缓置顶，超时预警守住响应底线"
      },
      {
        "id": "B018",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.3,
        "beat": "sz_internal_at",
        "subtitle": "3端联动起来，后台协作不打扰客户，全程清清楚楚",
        "spoken": "三端联动起来，后台协作不打扰客户，全程清清楚楚。",
        "text": "3端联动起来，后台协作不打扰客户，全程清清楚楚"
      }
    ]
  },
  {
    "id": "s03",
    "slideId": "P04",
    "sectionId": "S02",
    "no": "04",
    "part": 1,
    "partLabel": "三端同屏协同",
    "title": "推修润色与核损锁额",
    "badge": "三端协同 · 2",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B019",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_proposal_pill",
        "subtitle": "单证收齐，安安自动备好2家合作直赔网点",
        "spoken": "单证收齐，安安自动备好两家合作直赔网点。",
        "text": "单证收齐，安安自动备好2家合作直赔网点"
      },
      {
        "id": "B020",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_proposal_sheet",
        "subtitle": "给客户发推修建议前，安安备了4档语气，挑着用更贴心",
        "spoken": "给客户发推修建议前，安安备了四档语气，挑着用更贴心。",
        "text": "给客户发推修建议前，安安备了4档语气，挑着用更贴心"
      },
      {
        "id": "B021",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_proposal_sheet",
        "subtitle": "系统基于客户需求自动分配维修机构，全流程防止人工干预",
        "spoken": "系统基于客户需求自动分配维修机构，全流程防止人工干预。",
        "text": "系统基于客户需求自动分配维修机构，全流程防止人工干预"
      },
      {
        "id": "B022",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_dispute_r4",
        "subtitle": "后杠都裂了怎么只修不换？大概赔多少？",
        "spoken": "后杠都裂了怎么只修不换？大概赔多少？",
        "text": "后杠都裂了怎么只修不换？大概赔多少？"
      },
      {
        "id": "B023",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_dispute_r4",
        "subtitle": "拆检还没核损，系统识别问价，就按规则拦住，不提前报价",
        "spoken": "拆检还没核损，系统识别问价，就按规则拦住，不提前报价。",
        "text": "拆检还没核损，系统识别问价，就按规则拦住，不提前报价"
      },
      {
        "id": "B024",
        "role": "n",
        "pauseLevel": "L4",
        "pause": 1.3,
        "beat": "sz_approved",
        "subtitle": "维修按需求分配，金额以核损结论为准，快定损、准赔付",
        "spoken": "维修按需求分配，金额以核损结论为准，快定损、准赔付。",
        "text": "维修按需求分配，金额以核损结论为准，快定损、准赔付"
      }
    ]
  },
  {
    "id": "s04",
    "slideId": "P05",
    "sectionId": "S02",
    "no": "05",
    "part": 1,
    "partLabel": "三端同屏协同",
    "title": "T+1 静音交棒与提车",
    "badge": "三端协同 · 3",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B025",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_t1_progress",
        "subtitle": "第2天不用客户催，系统就主动告知维修进度",
        "spoken": "第二天不用客户催，系统就主动告知维修进度。",
        "text": "第2天不用客户催，系统就主动告知维修进度"
      },
      {
        "id": "B026",
        "role": "n",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_bill_sheet",
        "subtitle": "车按时修好，账单同时附上可核验的明细",
        "spoken": "车按时修好，账单同时附上可核验的明细。",
        "text": "车按时修好，账单同时附上可核验的明细"
      },
      {
        "id": "B027",
        "role": "c",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_handover_ask",
        "subtitle": "这喷漆能保多久啊？等会儿提车，真不用我先垫钱吧？",
        "spoken": "这喷漆能保多久啊？等会儿提车，真不用我先垫钱吧？",
        "text": "这喷漆能保多久啊？等会儿提车，真不用我先垫钱吧？"
      },
      {
        "id": "B028",
        "role": "a",
        "pauseLevel": "L3",
        "pause": 0.75,
        "beat": "sz_handover_mute",
        "subtitle": "质保承诺请专属理赔管家确认，接下来交给他，我先安静啦",
        "spoken": "质保承诺请专属理赔管家确认，接下来交给他，我先安静啦。",
        "text": "质保承诺请专属理赔管家确认，接下来交给他，我先安静啦"
      },
      {
        "id": "B029",
        "role": "w",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_pickup_auth",
        "subtitle": "放心，质保都写进交接单了，线上签个授权就能直接开走",
        "spoken": "放心，质保都写进交接单了，线上签个授权就能直接开走。",
        "text": "放心，质保都写进交接单了，线上签个授权就能直接开走"
      },
      {
        "id": "B030",
        "role": "n",
        "pauseLevel": "L5",
        "pause": 2.1,
        "beat": "sz_pickup_auth",
        "subtitle": "3,000元直付网点，林先生0元自付，当场提车",
        "spoken": "三千元直付网点，林先生零元自付，当场提车。",
        "text": "3,000元直付网点，林先生0元自付，当场提车"
      }
    ]
  },
  {
    "id": "s05",
    "slideId": "P06",
    "sectionId": "S03",
    "no": "06",
    "part": 2,
    "partLabel": "理赔管理看板与闭环",
    "title": "核销闭环与理赔管理看板",
    "badge": "理赔管理看板",
    "visualLeadMs": 350,
    "lines": [
      {
        "id": "B031",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.9,
        "beat": "sz_t2_settle",
        "subtitle": "赔款打出去还不算完，见银行到账回执，才把这1单结清",
        "spoken": "赔款打出去还不算完，见银行到账回执，才把这一单结清。",
        "text": "赔款打出去还不算完，见银行到账回执，才把这1单结清"
      },
      {
        "id": "B032",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_mgr_hub",
        "subtitle": "这1单结清后，我们接着看理赔管理看板",
        "spoken": "这一单结清后，我们接着看理赔管理看板。",
        "text": "这1单结清后，我们接着看理赔管理看板"
      },
      {
        "id": "B033",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_mgr_hub",
        "subtitle": "60秒内有效回应率达92.4%，关键节点主动播报率达96.0%",
        "spoken": "六十秒内有效回应率达百分之九十二点四，关键节点主动播报率达百分之九十六。",
        "text": "60秒内有效回应率达92.4%，关键节点主动播报率达96.0%"
      },
      {
        "id": "B034",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_mgr_hub",
        "subtitle": "重点案件能直接调出过程留痕，核实后当场下发整改",
        "spoken": "重点案件能直接调出过程留痕，核实后当场下发整改。",
        "text": "重点案件能直接调出过程留痕，核实后当场下发整改"
      },
      {
        "id": "B035",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.9,
        "beat": "sz_mgr_hub",
        "subtitle": "环节慢了，3小时、18小时、超24小时，预警逐级盯办",
        "spoken": "环节慢了，三小时、十八小时、超二十四小时，预警逐级盯办。",
        "text": "环节慢了，3小时、18小时、超24小时，预警逐级盯办"
      },
      {
        "id": "B036",
        "role": "n",
        "pauseLevel": "L2",
        "pause": 0.9,
        "beat": "sz_mgr_hub_needs",
        "subtitle": "客户提得最多的9类诉求，汇总起来改进一线服务能力",
        "spoken": "客户提得最多的九类诉求，汇总起来改进一线服务能力。",
        "text": "客户提得最多的9类诉求，汇总起来改进一线服务能力"
      },
      {
        "id": "B037",
        "role": "n",
        "pauseLevel": "L1",
        "pause": 0.65,
        "beat": "sz_credits",
        "subtitle": "1单走完，服务好不好由客户评，4个维度帮我们改进服务",
        "spoken": "一单走完，服务好不好由客户评，四个维度帮我们改进服务。",
        "text": "1单走完，服务好不好由客户评，4个维度帮我们改进服务"
      },
      {
        "id": "B038",
        "role": "n",
        "pauseLevel": "L6_tail",
        "pause": 2.2,
        "beat": "sz_credits",
        "subtitle": "车险理赔管家，有速度、更有温度！",
        "spoken": "车险理赔管家，有速度、更有温度！",
        "text": "车险理赔管家，有速度、更有温度！"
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
