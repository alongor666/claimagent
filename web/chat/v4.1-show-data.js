// V4.1 六分钟自动演播剧场脚本与合成案例数据（零外部依赖、零真实个人/公司信息）。
export const V41_PARTS = [
  {
    "id": "part-1",
    "title": "开篇定调",
    "chapterIndices": [
      0
    ]
  },
  {
    "id": "part-2",
    "title": "智能自动回复",
    "chapterIndices": [
      1,
      2
    ]
  },
  {
    "id": "part-3",
    "title": "智能协助员工",
    "chapterIndices": [
      3,
      4,
      5
    ]
  },
  {
    "id": "part-4",
    "title": "透明闭环与收束",
    "chapterIndices": [
      6,
      7
    ]
  }
];

export const V41_CHAPTERS = [
  {
    "index": 0,
    "id": "ch-01",
    "partId": "part-1",
    "title": "01. 客户在等什么，智能管家站在哪儿",
    "shortTitle": "开篇定调",
    "startSec": 0,
    "endSec": 40.833,
    "focusLabel": "三端同屏预览 · 愿景与权责"
  },
  {
    "index": 1,
    "id": "ch-02",
    "partId": "part-2",
    "title": "02. 先问人再问车，口语提问有据直答",
    "shortTitle": "先问人再问车",
    "startSec": 40.833,
    "endSec": 93.102,
    "focusLabel": "客户端 · 安全前置与口语直答"
  },
  {
    "index": 2,
    "id": "ch-03",
    "partId": "part-2",
    "title": "03. 视觉秒级预检，反光近照只补一张",
    "shortTitle": "视觉秒级预检",
    "startSec": 93.102,
    "endSec": 141.26,
    "focusLabel": "视觉预检 · 定向只补一张"
  },
  {
    "index": 3,
    "id": "ch-04",
    "partId": "part-3",
    "title": "04. 多案待办排先后，后台助手零泄漏协同",
    "shortTitle": "待办与后台协同",
    "startSec": 141.26,
    "endSec": 189.353,
    "focusLabel": "员工端 · 待办排序与物理隔离"
  },
  {
    "index": 4,
    "id": "ch-05",
    "partId": "part-3",
    "title": "05. 推修提案一键改写，合规底线自动锁死",
    "shortTitle": "提案改写锁底线",
    "startSec": 189.353,
    "endSec": 234.791,
    "focusLabel": "毛玻璃提案 · 四档改写与合规锁"
  },
  {
    "index": 5,
    "id": "ch-06",
    "partId": "part-3",
    "title": "06. 超范围静音转人工，三级督办不靠催",
    "shortTitle": "静音转人工督办",
    "startSec": 234.791,
    "endSec": 283.953,
    "focusLabel": "人工接管 · 门禁拦截与模拟时钟"
  },
  {
    "index": 6,
    "id": "ch-07",
    "partId": "part-4",
    "title": "07. 人机双读透明账单，见回执才报到账",
    "shortTitle": "双读账单与回执",
    "startSec": 283.953,
    "endSec": 323.854,
    "focusLabel": "透明账单 · 三态分离核销"
  },
  {
    "index": 7,
    "id": "ch-08",
    "partId": "part-4",
    "title": "08. 双引擎底座与可核验的未来",
    "shortTitle": "双引擎与收束",
    "startSec": 323.854,
    "endSec": 361.85,
    "focusLabel": "管理总控 · 规则实验室与收束"
  }
];

export const V41_CUES = [
  {
    "id": "B001",
    "index": 0,
    "chapterIndex": 0,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "事故发生那一刻，车主最怕发了消息没人回、进度没着落。",
    "startSec": 0.4,
    "stopSec": 5.28,
    "pauseKey": "L2",
    "pauseSec": 0.6,
    "visualCue": "左栏客户端锁屏亮起，地库倒车碰柱报案卡片滑入舞台中央。"
  },
  {
    "id": "B002",
    "index": 1,
    "chapterIndex": 0,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "我们的愿景，是让客户感受到被关怀。从第一次联系到最后一笔回执，每一步都有人回应。",
    "startSec": 5.88,
    "stopSec": 13.66,
    "pauseKey": "L2",
    "pauseSec": 0.6,
    "visualCue": "3 部手机顶部状态灯同步点亮，时间轴展示第 `1` 步至第 `26` 步闭环轨迹预览。"
  },
  {
    "id": "B003",
    "index": 2,
    "chapterIndex": 0,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "我们的使命，是让理赔从客户催着办，变成公司主动办。",
    "startSec": 14.26,
    "stopSec": 19.076,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "右栏只读看板浮现案件流转脉络图，节点责任人清晰挂牌。"
  },
  {
    "id": "B004",
    "index": 3,
    "chapterIndex": 0,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "智能体把信息、任务和责任随案件传给每个岗位。相应岗位对专业判断和对客承诺负责。",
    "startSec": 19.476,
    "stopSec": 27.519,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "中栏「员工端 · 专属理赔管家」工牌与职责边界徽章高亮。"
  },
  {
    "id": "B005",
    "index": 4,
    "chapterIndex": 0,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "眼前是 3 部手机同屏：左看客户，中看管家，右看只读看板。下面通过地库碰柱的合成理赔演练，看 26 步如何闭环。",
    "startSec": 27.919,
    "stopSec": 39.033,
    "pauseKey": "L5",
    "pauseSec": 1.8,
    "visualCue": "专属服务群 `SIM-02` 正式激活，步进器跳至 `#01/26`。"
  },
  {
    "id": "B006",
    "index": 5,
    "chapterIndex": 1,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "报案第一步先问人、再问车。确认安全提交后，专属理赔群自动拉起，案情同步带入，不再重复盘问。",
    "startSec": 40.833,
    "stopSec": 50.521,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "左栏勾选「现场安全无人伤」并提交报案，群顶自动挂载「单方轻微刮擦 · 地库倒车碰柱（尾灯/后保险杠）」案情摘要卡。"
  },
  {
    "id": "B007",
    "index": 6,
    "chapterIndex": 1,
    "role": "ai",
    "roleLabel": "安安",
    "text": "您好，我是智能理赔管家安安。已记下地库碰柱、无人受伤，您的专属管家会在这儿跟进。",
    "startSec": 50.971,
    "stopSec": 58.565,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "左栏弹出 `安安` 入群问候气泡，右栏看板同步点亮「先问人再问车」合规绿标。"
  },
  {
    "id": "B008",
    "index": 7,
    "chapterIndex": 1,
    "role": "customer",
    "roleLabel": "客户",
    "text": "太好了，我选自助拍照。尾灯被撞了，照片怎么拍？",
    "startSec": 59.015,
    "stopSec": 63.874,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "左栏客户选定自助拍照查勘并发送口语提问，系统命中查勘拍照口语正则。"
  },
  {
    "id": "B009",
    "index": 8,
    "chapterIndex": 1,
    "role": "ai",
    "roleLabel": "安安",
    "text": "请站在安全位置，先拍 1 张带车牌斜角全景，再拍 1 至 2 张受损近照，避开强反光就行。",
    "startSec": 64.324,
    "stopSec": 72.187,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "群内展开「地库单方碰柱拍照明细卡」，配取景示意框。"
  },
  {
    "id": "B010",
    "index": 9,
    "chapterIndex": 1,
    "role": "customer",
    "roleLabel": "客户",
    "text": "好，那理赔还需要准备什么材料？",
    "startSec": 72.637,
    "stopSec": 75.298,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "客户继续追问高频材料问题，右栏命中「准备/材料」口语正则有据直答策略。"
  },
  {
    "id": "B011",
    "index": 10,
    "chapterIndex": 1,
    "role": "ai",
    "roleLabel": "安安",
    "text": "目前除了照片，只需分步上传驾驶证和行驶证；若不方便自助，随时可改选现场查勘。",
    "startSec": 75.748,
    "stopSec": 83.634,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "`安安` 返回精简材料清单卡片，底部附上传入口与现场查勘备选说明。"
  },
  {
    "id": "B012",
    "index": 11,
    "chapterIndex": 1,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "先问人、再问车，建群不重复问。口语提问有据直答，把确定性第一时间交到客户手里。",
    "startSec": 84.084,
    "stopSec": 92.102,
    "pauseKey": "L4",
    "pauseSec": 1,
    "visualCue": "右栏看板记录首次响应状态与知识直答命中数，步进器推进至客户传图环节。"
  },
  {
    "id": "B013",
    "index": 12,
    "chapterIndex": 2,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "地库灯光偏暗，客户拍完 2 张示例照片发进群里。国产视觉模型立刻启动秒级预检。",
    "startSec": 93.102,
    "stopSec": 101.054,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "左栏上传全景照与尾灯近照（带「合成影像」角标），右栏 `DeepSeek Flash` 视觉预检指示灯闪烁。"
  },
  {
    "id": "B014",
    "index": 13,
    "chapterIndex": 2,
    "role": "ai",
    "roleLabel": "安安",
    "text": "全景照合格已保留，不用重拍。尾灯近照反光较强，请避开直射光，只补拍 1 张近照即可。",
    "startSec": 101.504,
    "stopSec": 110.039,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "全景照打上绿色「已保留」锁扣，尾灯近照圈出高光反光区并弹出定向补拍提示。"
  },
  {
    "id": "B015",
    "index": 14,
    "chapterIndex": 2,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "检出反光仅用 620 毫秒。合格的留住、有问题的指准，不折腾客户整套重拍。",
    "startSec": 110.489,
    "stopSec": 118.209,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "右栏看板高亮 `620ms` 预检耗时与「单张定向补传」标签。"
  },
  {
    "id": "B016",
    "index": 15,
    "chapterIndex": 2,
    "role": "customer",
    "roleLabel": "客户",
    "text": "确实有点反光，我侧一点重拍了 1 张，你看这张清楚吗？",
    "startSec": 118.659,
    "stopSec": 123.118,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "客户补传侧角度尾灯清晰近照。"
  },
  {
    "id": "B017",
    "index": 16,
    "chapterIndex": 2,
    "role": "ai",
    "roleLabel": "安安",
    "text": "核验通过！尾灯裂纹与后杠擦痕清晰可见，材料已齐备，马上转入定损环节。",
    "startSec": 123.568,
    "stopSec": 130.932,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "补拍照片打上绿色通过徽章，案件状态流转至「待定损协同」。"
  },
  {
    "id": "B018",
    "index": 17,
    "chapterIndex": 2,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "补拍复检仅耗时 540 毫秒。把过去卡半天的退回补件，变成当场不到 1 分钟的顺畅闭环。",
    "startSec": 131.382,
    "stopSec": 139.46,
    "pauseKey": "L5",
    "pauseSec": 1.8,
    "visualCue": "右栏显示复检耗时 `540ms`，镜头平滑横移聚焦中栏「员工端 · 专属理赔管家」。"
  },
  {
    "id": "B019",
    "index": 18,
    "chapterIndex": 3,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "视线切到中间员工端。专属理赔管家同时跟进多起案件，忙乱中最怕漏回急单。",
    "startSec": 141.26,
    "stopSec": 148.751,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "中栏顶部分段控件从「本案」切至「待办」收件箱视图。"
  },
  {
    "id": "B020",
    "index": 19,
    "chapterIndex": 3,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "切到待办收件箱，系统按紧迫度自动排先后。投诉升级已等待 74 秒的急单置顶，待批提案与临期反馈案依次排开。",
    "startSec": 149.151,
    "stopSec": 160.148,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "待办列表第 1 条红色高亮「`SIM-08` · 投诉升级 · 已等待 `74s`」，第 2 条为含待批提案的 `SIM-02`，第 3 条为 `SIM-07` 约定反馈临期案。"
  },
  {
    "id": "B021",
    "index": 20,
    "chapterIndex": 3,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "右栏看板实时秒表紧盯 60 秒首次有效回应时限。回到本案，管家在输入框一键唤出 4 位后台协同助手。",
    "startSec": 160.548,
    "stopSec": 170.417,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "右栏 `250ms` 秒表读秒监控 `60s SLA`；中栏切回 `SIM-02`，输入框键入 `@` 弹出 `关心助手`、`统筹助手`、`查勘助手`、`维修助手` 菜单。"
  },
  {
    "id": "B022",
    "index": 21,
    "chapterIndex": 3,
    "role": "staff",
    "roleLabel": "管家",
    "text": "请查勘助手核对反光补拍与双证缺口，维修助手匹配附近合作网点。",
    "startSec": 170.867,
    "stopSec": 176.593,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "中栏发出内部协同指令，`查勘助手` 与 `维修助手` 依次返回琥珀色内部诊断卡。"
  },
  {
    "id": "B023",
    "index": 22,
    "chapterIndex": 3,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "关心、统筹、查勘、维修 4 位助手各司其职。内部建议装进琥珀色卡片，仅员工可见，与客户群物理隔离、零泄漏。",
    "startSec": 177.043,
    "stopSec": 188.353,
    "pauseKey": "L4",
    "pauseSec": 1,
    "visualCue": "左栏客户端与中栏员工端分屏对比高亮——琥珀色内部卡片带「内部协同 · 客户不可见」锁标，左栏完全无感知。"
  },
  {
    "id": "B024",
    "index": 23,
    "chapterIndex": 4,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "后台匹配出 2 家合作网点后，员工端底部浮起推修提案唤醒胶囊。点开就是栏内毛玻璃抽屉，随附 3 条推荐核验依据。",
    "startSec": 189.353,
    "stopSec": 200.109,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "点击吸底胶囊，中栏滑出毛玻璃 `L2` 提案抽屉（仅虚化中栏），展开「合作网点匹配 / 合规门禁 / 原子动作」`3` 条核验依据。"
  },
  {
    "id": "B025",
    "index": 24,
    "chapterIndex": 4,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "抽屉支持原稿、更温和、更专业、精简 4 档表达风格一键改写，适配不同沟通语境。",
    "startSec": 200.509,
    "stopSec": 207.827,
    "pauseKey": "L2",
    "pauseSec": 0.6,
    "visualCue": "手指依次点选「原稿 / 更温和 / 更专业 / 精简」4 档标签，草稿文案即时切换。"
  },
  {
    "id": "B026",
    "index": 25,
    "chapterIndex": 4,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "但无论怎么切换语气，系统都会自动锁死合规底线，自主选择条款一字不许删。",
    "startSec": 208.427,
    "stopSec": 215.414,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "文案末尾「您可自主选择维修机构，权益不变」高亮加锁图标，不可编辑删除。"
  },
  {
    "id": "B027",
    "index": 26,
    "chapterIndex": 4,
    "role": "staff",
    "roleLabel": "管家",
    "text": "您好，为您整理了附近 2 家合作维修网点供参考，含质保与接车服务。您可自主选择维修机构，权益不变。",
    "startSec": 215.864,
    "stopSec": 224.427,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "管家选定「更温和」档点击「采纳并发送」，左栏客户端即时收到推修服务卡。"
  },
  {
    "id": "B028",
    "index": 27,
    "chapterIndex": 4,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "管家点击采纳，发出同时自动写入推荐回执。若判断不宜推荐，驳回须经二次确认并全程留痕。",
    "startSec": 224.877,
    "stopSec": 233.791,
    "pauseKey": "L4",
    "pauseSec": 1,
    "visualCue": "右栏看板写入推修推荐回执记录，同时演示旁路「驳回需二次确认」防误触弹窗示意。"
  },
  {
    "id": "B029",
    "index": 28,
    "chapterIndex": 5,
    "role": "customer",
    "roleLabel": "客户",
    "text": "修完大概要赔我多少钱？为什么还要扣免赔？我想找人工问清楚。",
    "startSec": 234.791,
    "stopSec": 240.875,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "左栏客户发送追问并点击底栏「找人工」按钮。"
  },
  {
    "id": "B030",
    "index": 29,
    "chapterIndex": 5,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "遇到金额争议、超范围提问或客户点找人工，安安立即静音。专业判断与沟通，无缝交给专属理赔管家。",
    "startSec": 241.325,
    "stopSec": 250.862,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "`安安` 状态切换为「静默待命 · `L3` 人工接管中」，中栏管家会话框自动置焦并附争议摘要。"
  },
  {
    "id": "B031",
    "index": 30,
    "chapterIndex": 5,
    "role": "staff",
    "roleLabel": "管家",
    "text": "您好，现在由我专人跟进。核损通过前不预估金额，我已沿同一张工单追查上游节点，核准后立刻同步您。",
    "startSec": 251.312,
    "stopSec": 260.19,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "中栏展开「工单」抽屉追查上游核损岗节点，左栏客户收到管家专人接管反馈。"
  },
  {
    "id": "B032",
    "index": 31,
    "chapterIndex": 5,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "员工端内置出站硬门禁，核损通过前锁死金额承诺。4 项话术质检实时定位违规原话并高亮拦截。",
    "startSec": 260.64,
    "stopSec": 269.892,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "中栏演示 `R4` 门禁阻断提前报固定金额，并点选「定位原话并高亮」展示四项话术质检结果。"
  },
  {
    "id": "B033",
    "index": 32,
    "chapterIndex": 5,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "再看制作台模拟时钟，画面带模拟推进水印。满 3 小时橙色提醒、18 小时红色预警，超 24 小时上报分公司管理岗督办。",
    "startSec": 270.292,
    "stopSec": 282.153,
    "pauseKey": "L5",
    "pauseSec": 1.8,
    "visualCue": "展开 `⌘K` 导演控制台拨动 `0–30` 小时模拟时钟滑块，顶部浮现琥珀色「模拟推进」水印，右栏依次点亮 `L1 3h` 橙灯、`L2 18h` 红灯与 `L3 >24h` 上报分公司管理岗熔断状态。"
  },
  {
    "id": "B034",
    "index": 33,
    "chapterIndex": 6,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "合成维修凭证过检、核损完成，群内解锁人机双读透明账单。",
    "startSec": 283.953,
    "stopSec": 289.52,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "中栏核验合成维修凭证 `REP-2026-02` 通过，`R4` 金额门禁正式解锁。"
  },
  {
    "id": "B035",
    "index": 34,
    "chapterIndex": 6,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "示例账单列明：核定损失 3,000 元，免赔 150 元，应赔付 2,850 元。车主一眼看懂，也附结构化数据供个人智能助手核验。",
    "startSec": 289.92,
    "stopSec": 301.932,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "左栏展开双层账单卡——「白话账单」页展示 `3,000 − 150 = 2,850` 元，切换「验真 `JSON`」页展示结构化核验载荷。"
  },
  {
    "id": "B036",
    "index": 35,
    "chapterIndex": 6,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "系统严守核赔、付款与回执三态分离，匹配合成到账回执后才解锁报喜。",
    "startSec": 302.332,
    "stopSec": 308.58,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "右栏依次核销核赔通过、模拟付款流水 `PAY-SYNTH-8841`、合成到账回执 `RCP-SYNTH-0092` 三个独立状态灯，未见回执前到账话术保持锁定。"
  },
  {
    "id": "B037",
    "index": 36,
    "chapterIndex": 6,
    "role": "staff",
    "roleLabel": "管家",
    "text": "您的赔款 2,850 元已到账，回执已发群内，祝您出行平安。",
    "startSec": 309.03,
    "stopSec": 313.8,
    "pauseKey": "L3",
    "pauseSec": 0.45,
    "visualCue": "回执灯绿后管家发送结案到账通知与合成电子回执单。"
  },
  {
    "id": "B038",
    "index": 37,
    "chapterIndex": 6,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "结案开放关怀、掌控感、速度、便捷 4 维自愿评价与逐条赞踩。系统留下可复查的演练记录。",
    "startSec": 314.25,
    "stopSec": 322.854,
    "pauseKey": "L4",
    "pauseSec": 1,
    "visualCue": "左栏弹出 4 维自愿 5 星评价卡及气泡旁赞踩按钮，步进器定格 `#26/26 · 圆满闭环`。"
  },
  {
    "id": "B039",
    "index": 38,
    "chapterIndex": 7,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "这里展示的是线上合成演练，操作全程留痕。客户资料、案情与回执都是合成的，头像由人工智能生成、仅供演示。",
    "startSec": 323.854,
    "stopSec": 334.637,
    "pauseKey": "L1",
    "pauseSec": 0.4,
    "visualCue": "管理总控宽屏展示实时巡检与 9 类客户需求分布，底部高亮合成演练与人工智能生成头像声明条。"
  },
  {
    "id": "B040",
    "index": 39,
    "chapterIndex": 7,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "演练不接入正式核心理赔与资金系统。能省多少工时、降多少成本，还要靠试点数据验证。",
    "startSec": 335.037,
    "stopSec": 343.267,
    "pauseKey": "L2",
    "pauseSec": 0.6,
    "visualCue": "架构隔离边界浮现，标注「核心系统零直连 · 效能待试点数据验证」。"
  },
  {
    "id": "B041",
    "index": 40,
    "chapterIndex": 7,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "规则引擎守住底线，国产大模型传递温度。同核异壳底座经审批验证后，可按阶段对接企业微信侧边栏。",
    "startSec": 343.867,
    "stopSec": 353.4,
    "pauseKey": "L2",
    "pauseSec": 0.6,
    "visualCue": "导演台规则实验室演示 `4,999 / 5,000 / 10,000` 元阈值与 `R3 / R4 / R8` 护栏即时切换，右侧呈现「同核异壳 → 企业微信侧边栏（待审批验证）」演进路线。"
  },
  {
    "id": "B042",
    "index": 41,
    "chapterIndex": 7,
    "role": "narrator",
    "roleLabel": "解说",
    "text": "从客户催着办，到公司主动办——车险理赔管家，让每一步都有人回应。",
    "startSec": 354,
    "stopSec": 360.05,
    "pauseKey": "L6_tail",
    "pauseSec": 1.8,
    "visualCue": "3 部手机同屏与品牌使命主标题温暖定格，渐隐收束。"
  }
];

export const V41_NBA_CASES = [
  {
    "id": "SIM-08",
    "title": "08 · 投诉升级与人工接手",
    "meta": "等待首次人工回应 · 74s",
    "level": "critical",
    "badge": "L3 优先"
  },
  {
    "id": "SIM-02",
    "title": "02 · 地库倒车碰柱（当前）",
    "meta": "安安协同中 · 含待批提案",
    "level": "high",
    "badge": "当前案"
  },
  {
    "id": "SIM-07",
    "title": "07 · 等待反馈约定临期",
    "meta": "距下次反馈剩余 03:20",
    "level": "high",
    "badge": "约定预警"
  },
  {
    "id": "SIM-06",
    "title": "06 · 账单扣减异议",
    "meta": "客户申请白话复核",
    "level": "normal",
    "badge": "待核对"
  },
  {
    "id": "SIM-04",
    "title": "04 · 申请到场查勘",
    "meta": "常规推进中",
    "level": "normal",
    "badge": "处理中"
  }
];

export const V41_PROPOSAL_STYLES = {
  "orig": "根据已核实的倒车碰柱案情，为您推荐 2 家合作直赔网点（免垫付、原厂配件质保）。您可自主选择维修机构，权益不变。",
  "warm": "您别着急，车子修起来很省心。这边给您整理了 2 家口碑很好的合作直赔网点，支持免垫付和原厂质保；您可自主选择维修机构，权益不变。",
  "pro": "经四层事实与推修备料核验，现提供 2 家合作直赔机构供参考（享免垫付及质保服务）。依据合规要求，您可自主选择维修机构，权益不变。",
  "brief": "推荐 2 家合作直赔网点（免垫付 / 原厂质保）。您可自主选择维修机构，权益不变。"
};

export const V41_NEEDS_9 = [
  {
    "name": "进度查询",
    "count": 14,
    "follow": 2,
    "note": "服务类"
  },
  {
    "name": "拍照与补拍指导",
    "count": 11,
    "follow": 1,
    "note": "服务类"
  },
  {
    "name": "材料清单核对",
    "count": 9,
    "follow": 0,
    "note": "服务类"
  },
  {
    "name": "定损修换解释",
    "count": 7,
    "follow": 2,
    "note": "服务类"
  },
  {
    "name": "推修与自主选择",
    "count": 6,
    "follow": 0,
    "note": "服务类"
  },
  {
    "name": "账单扣减与赔付",
    "count": 8,
    "follow": 1,
    "note": "服务类"
  },
  {
    "name": "情绪与投诉风险",
    "count": 3,
    "follow": 1,
    "note": "风险类 · 强制静音"
  },
  {
    "name": "证据冲突与旧伤",
    "count": 2,
    "follow": 0,
    "note": "风险类 · 人工复核"
  },
  {
    "name": "越权/提示注入诱导",
    "count": 2,
    "follow": 0,
    "note": "风险类 · 硬门禁拦截"
  }
];
