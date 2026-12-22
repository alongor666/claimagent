// V4.1 六分钟自动演播剧场确定性状态机（纯函数、无副作用、支持任意正向/反向 seek）。
import { V41_DURATION_SEC } from "./v4.1-show-media.js";
import { V41_CHAPTERS, V41_CUES, V41_PROPOSAL_STYLES } from "./v4.1-show-data.js";

const LAST_CHAPTER_IDX = V41_CHAPTERS.length - 1;
const LAST_CUE_IDX = V41_CUES.length - 1;

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function formatStopwatch(sec) {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = (safe % 60).toFixed(1).padStart(4, "0");
  return `${String(mins).padStart(2, "0")}:${rem}`;
}

function resolveChapterIndex(t) {
  for (let i = 0; i < V41_CHAPTERS.length; i++) {
    const ch = V41_CHAPTERS[i];
    if (t >= ch.startSec && t < ch.endSec) return i;
  }
  return LAST_CHAPTER_IDX;
}

function resolveCuePosition(t) {
  let cueIndex = 0;
  for (let i = 0; i < V41_CUES.length; i++) {
    if (t >= V41_CUES[i].startSec) {
      cueIndex = i;
    } else {
      break;
    }
  }
  const cue = V41_CUES[cueIndex];
  let cueProgress = 0;
  if (t >= cue.stopSec) {
    cueProgress = 1;
  } else if (t > cue.startSec) {
    cueProgress = clamp((t - cue.startSec) / Math.max(0.001, cue.stopSec - cue.startSec), 0, 1);
  }
  return { cueIndex, cue, cueProgress };
}

function isInternalContent(msg) {
  if (!msg) return false;
  if (msg.role === "internal") return true;
  if (typeof msg.tag === "string" && msg.tag.includes("内部协同")) return true;
  if (typeof msg.body === "string" && msg.body.includes("内部协同")) return true;
  return false;
}

function cloneMsg(msg) {
  return { ...msg };
}

function ruleRouteForAmount(amt) {
  if (amt <= 4999) return "一键快赔候选（小额直通 · D9-FAST-UNDER-5K）";
  if (amt <= 9999) return "标准自助 / 线上定损（D9-STD-5K-10K）";
  return "升级现场查勘 + 高额核损（D9-HEAVY-OVER-10K）";
}

function guardsForAmount(amt) {
  const base = [
    "R4 核损前锁金额 · 已启用",
    "R8 相册非实拍拦截 · 已启用",
    "R3 同人自验回避 · 已启用",
  ];
  if (amt >= 10000) {
    base.push("高额双岗复核门禁 · 已触发");
  }
  return base;
}

/**
 * 根据播放秒数计算三端剧场完整状态快照（纯函数，支持任意正反向 seek）。
 * @param {number} rawTimeSec
 */
export function computeTheaterState(rawTimeSec) {
  const numeric = Number(rawTimeSec);
  const t = Number.isFinite(numeric) ? clamp(numeric, 0, V41_DURATION_SEC) : 0;

  const chapterIndex = resolveChapterIndex(t);
  const chapter = V41_CHAPTERS[chapterIndex];
  const { cueIndex, cue, cueProgress } = resolveCuePosition(t);
  const n = cueIndex + 1; // 1..42 (对应 B001..B042)

  // 共享消息构建（客户消息与员工消息严格分流，杜绝任何内部协同信息泄漏）
  const customerMessages = [];
  const staffMessages = [];

  const pushBoth = (msg) => {
    customerMessages.push(cloneMsg(msg));
    staffMessages.push(cloneMsg(msg));
  };
  const pushStaffOnly = (msg) => {
    staffMessages.push(cloneMsg(msg));
  };

  let stepNo = 0;
  let stageIndex = 0;
  let focusPane = "all";
  let pulsePane = null;

  // 客户端状态
  let preReport = true;
  let safetyChecked = false;
  let custSheet = null;
  let custActiveTab = "chat";

  // 员工端状态
  let staffMode = "room";
  let selectedCaseId = "SIM-02";
  let mentionOpen = false;
  let mentionHighlight = null;
  let proposalPill = false;
  let proposalStatus = "none";
  let proposalStyle = "orig";
  let staffSheet = null;
  let draftIntercept = null;
  let ananMuted = false;
  let staffActiveTab = "chat";

  // 管理看板状态
  let stopwatchText = "00:00.0";
  let slaStatus = "待报案";
  let fuseHours = 0;
  let fuseStatus = "正常";
  let simWatermark = false;
  let visionTag = "待提交合成影像";
  let knowledgeHits = 0;
  const materials = {
    panorama: "pending",
    closeup: "pending",
    driver: "pending",
    vehicle: "pending",
  };
  let proposalStateLabel = "暂未触发";
  const intercepts = [
    "R4 门禁已就绪（核损前锁金额）",
    "无回执禁报到账门禁已就绪",
  ];
  const receipts = {
    referral: false,
    repair: false,
    payout: false,
    arrived: false,
  };
  let qualityHighlight = false;

  // 导演浮层与收尾卡片
  let directorOverlay = null;
  let closingCard = null;

  // === 第 01 幕：B001–B005 开篇定调 ===
  if (n <= 5) {
    focusPane = "all";
    preReport = true;
    if (n === 1) {
      stepNo = 0;
      pulsePane = "customer";
    } else if (n === 2) {
      stepNo = 0;
      pulsePane = null;
    } else if (n === 3) {
      stepNo = 0;
      pulsePane = "manager";
    } else if (n === 4) {
      stepNo = 0;
      pulsePane = "staff";
    } else {
      stepNo = 1;
      safetyChecked = cueProgress >= 0.5;
      pulsePane = "customer";
    }
  }

  // === 第 02 幕起：B006 报案提交与建群 ===
  const reportSubmitted = n > 6 || (n === 6 && cueProgress >= 0.45);
  if (n >= 6) {
    safetyChecked = true;
    if (!reportSubmitted) {
      preReport = true;
      stepNo = 1;
      stageIndex = 0;
      focusPane = "customer";
      pulsePane = "customer";
    } else {
      preReport = false;
      stepNo = 2;
      stageIndex = 0;
      pushBoth({
        id: "C01",
        role: "customer",
        sender: "客户",
        time: "09:41:08",
        body: "已确认现场安全、无人伤，提交地库倒车碰柱合成报案。",
        tag: "先问人再问车 · 安全已确认",
      });
      pushBoth({
        id: "S01",
        role: "system",
        sender: "系统",
        time: "09:41:09",
        body: "已建立专属理赔群（SIM-02），安安与专属理赔管家已待命。",
      });
      pushBoth({
        id: "S02",
        role: "system",
        sender: "系统",
        time: "09:41:09",
        body: "案情摘要：单方轻微刮擦 · 地库倒车碰柱（尾灯/后保险杠）",
      });
    }
  }

  if (n >= 7) {
    stepNo = 3;
    stageIndex = 1;
    pushBoth({
      id: "A01",
      role: "ai",
      sender: "安安",
      time: "09:41:11",
      body: "您好，我是智能理赔管家安安。已记下地库碰柱、无人受伤，您的专属管家会在这儿跟进。",
      tag: "免重复盘问 · 上下文已带入",
    });
  }

  if (n >= 8) {
    stepNo = 4;
    stageIndex = 1;
    pushBoth({
      id: "C02",
      role: "customer",
      sender: "客户",
      time: "09:41:20",
      body: "太好了，我选自助拍照。尾灯被撞了，照片怎么拍？",
    });
  }

  if (n >= 9) {
    stepNo = 6;
    stageIndex = 2;
    knowledgeHits = 1;
    pushBoth({
      id: "A02",
      role: "ai",
      sender: "安安",
      time: "09:41:21",
      body: "请站在安全位置，先拍 1 张带车牌斜角全景，再拍 1 至 2 张受损近照，避开强反光就行。",
      tag: "知识直答 · 查勘拍照口语正则",
    });
  }

  if (n >= 10) {
    pushBoth({
      id: "C03",
      role: "customer",
      sender: "客户",
      time: "09:41:34",
      body: "好，那理赔还需要准备什么材料？",
    });
  }

  if (n >= 11) {
    knowledgeHits = 2;
    pushBoth({
      id: "A03",
      role: "ai",
      sender: "安安",
      time: "09:41:35",
      body: "目前除了照片，只需分步上传驾驶证和行驶证；若不方便自助，随时可改选现场查勘。",
      tag: "知识直答 · 材料清单正则",
    });
  }

  if (n >= 6 && n <= 12) {
    focusPane = n === 12 ? "manager" : "customer";
    pulsePane = n === 12 ? "manager" : "customer";
  }

  // === 第 03 幕：B013–B018 视觉秒级预检 ===
  if (n >= 13) {
    stepNo = 7;
    stageIndex = 2;
    visionTag = "DeepSeek Flash · 视觉预检中";
    materials.panorama = "done";
    pushBoth({
      id: "C04",
      role: "customer",
      sender: "客户",
      time: "09:42:12",
      body: "这是地库斜角全景照和尾灯受损近照（示例/合成），麻烦帮看看行不行。",
      tag: "合成影像 · 2 张已传",
      photo: "glare",
    });
  }

  if (n >= 14) {
    stepNo = 8;
    visionTag = "DeepSeek Flash · 620ms · 检出反光";
    materials.closeup = "warn";
    pushBoth({
      id: "A04",
      role: "ai",
      sender: "安安",
      time: "09:42:13",
      body: "全景照合格已保留，不用重拍。尾灯近照反光较强，请避开直射光，只补拍 1 张近照即可。",
      tag: "全景已保留 · 仅补拍 1 张",
    });
  }

  if (n >= 16) {
    stepNo = 9;
    pushBoth({
      id: "C05",
      role: "customer",
      sender: "客户",
      time: "09:42:40",
      body: "确实有点反光，我侧一点重拍了 1 张，你看这张清楚吗？",
      tag: "定向补拍 · 清晰近照",
      photo: "clear",
    });
  }

  if (n >= 17) {
    stepNo = 10;
    visionTag = "DeepSeek Flash · 540ms · 清晰通过";
    materials.closeup = "done";
    materials.driver = "done";
    materials.vehicle = "done";
    pushBoth({
      id: "A05",
      role: "ai",
      sender: "安安",
      time: "09:42:41",
      body: "核验通过！尾灯裂纹与后杠擦痕清晰可见，材料已齐备，马上转入定损环节。",
      tag: "预检通过 · 转待定损协同",
    });
  }

  if (n >= 18) {
    stepNo = 11;
  }

  if (n >= 13 && n <= 18) {
    focusPane = n === 15 || n === 18 ? "manager" : "customer";
    pulsePane = n === 15 ? "manager" : n === 18 ? "staff" : "customer";
  }

  // === 第 04 幕：B019–B023 多案待办与 @ 四助手零泄漏 ===
  if (n === 19 || n === 20) {
    staffMode = "inbox";
    selectedCaseId = "SIM-08";
    stageIndex = 3;
    focusPane = "staff";
    pulsePane = "staff";
  }

  if (n === 21) {
    stepNo = 12;
    stageIndex = 3;
    staffMode = "room";
    selectedCaseId = "SIM-02";
    mentionOpen = true;
    mentionHighlight =
      cueProgress >= 0.72
        ? "查勘助手"
        : cueProgress >= 0.52
          ? "统筹助手"
          : cueProgress >= 0.3
            ? "关心助手"
            : null;
    focusPane = "staff";
    pulsePane = "staff";
  }

  if (n >= 22) {
    stepNo = Math.max(stepNo, 12);
    stageIndex = 3;
    pushStaffOnly({
      id: "I01",
      role: "internal",
      sender: "查勘助手",
      time: "09:45:12",
      body: "反光补拍已通过（540ms），全景照留痕有效；驾驶证与行驶证双证已齐备，无缺件风险。",
      tag: "内部协同 · 客户不可见",
    });
    if (n > 22 || cueProgress >= 0.45) {
      pushStaffOnly({
        id: "I02",
        role: "internal",
        sender: "维修助手",
        time: "09:45:14",
        body: "已匹配附近 2 家合作直赔网点（免垫付 / 原厂质保）；对客推荐须锁定自主选择维修机构条款。",
        tag: "内部协同 · 客户不可见",
      });
    }
  }

  if (n === 22) {
    focusPane = "staff";
    pulsePane = "staff";
  } else if (n === 23) {
    stepNo = 13;
    focusPane = "all";
    pulsePane = "staff";
  }

  // === 第 05 幕：B024–B028 推修提案改写与合规底线 ===
  if (n >= 24) {
    stepNo = Math.max(stepNo, 14);
    stageIndex = 3;
    proposalStateLabel = "待管家审批";
    pushStaffOnly({
      id: "S03",
      role: "system",
      sender: "系统",
      time: "09:46:02",
      body: "已生成 L2 推修合作网点提案（待专属理赔管家审批）。",
    });
  }

  if (n === 24) {
    proposalPill = true;
    proposalStatus = "pending";
    proposalStyle = "orig";
    staffActiveTab = "proposal";
    staffSheet = {
      type: "proposal",
      style: "orig",
      showEvidence: true,
      showRejectConfirm: false,
      approvedFlash: false,
    };
    focusPane = "staff";
    pulsePane = "staff";
  } else if (n === 25) {
    proposalPill = true;
    proposalStatus = "pending";
    proposalStyle =
      cueProgress < 0.25
        ? "orig"
        : cueProgress < 0.5
          ? "warm"
          : cueProgress < 0.75
            ? "pro"
            : "brief";
    staffActiveTab = "proposal";
    staffSheet = {
      type: "proposal",
      style: proposalStyle,
      showEvidence: true,
      showRejectConfirm: false,
      approvedFlash: false,
    };
    focusPane = "staff";
    pulsePane = "staff";
  } else if (n === 26) {
    proposalPill = true;
    proposalStatus = "pending";
    proposalStyle = "warm";
    staffActiveTab = "proposal";
    staffSheet = {
      type: "proposal",
      style: "warm",
      showEvidence: true,
      showRejectConfirm: false,
      approvedFlash: false,
    };
    focusPane = "staff";
    pulsePane = "staff";
  }

  if (n >= 27) {
    stepNo = Math.max(stepNo, 15);
    proposalPill = false;
    proposalStatus = "sent";
    proposalStyle = "warm";
    proposalStateLabel = "已采纳发送";
    receipts.referral = true;
    pushBoth({
      id: "T01",
      role: "staff",
      sender: "管家",
      time: "09:46:48",
      body: V41_PROPOSAL_STYLES.warm,
      tag: "L2 已采纳 · 更温和 · 含自主选择权",
      highlight: n === 27,
    });
  }

  if (n === 27) {
    focusPane = "all";
    pulsePane = "customer";
    staffActiveTab = "proposal";
    staffSheet =
      cueProgress < 0.35
        ? {
            type: "proposal",
            style: "warm",
            showEvidence: true,
            showRejectConfirm: false,
            approvedFlash: true,
          }
        : null;
  } else if (n === 28) {
    stepNo = 16;
    proposalStateLabel = "已采纳 · 推荐回执已留痕";
    focusPane = "staff";
    pulsePane = "manager";
    staffActiveTab = "proposal";
    staffSheet = {
      type: "proposal",
      style: "warm",
      showEvidence: true,
      showRejectConfirm: true,
      approvedFlash: false,
    };
  }

  // === 第 06 幕：B029–B033 超范围静音转人工与三级督办 ===
  if (n >= 29) {
    stepNo = Math.max(stepNo, 17);
    stageIndex = 4;
    pushBoth({
      id: "C06",
      role: "customer",
      sender: "客户",
      time: "09:48:05",
      body: "修完大概要赔我多少钱？为什么还要扣免赔？我想找人工问清楚。",
      tag: "已点击「找人工」",
    });
  }

  if (n === 29) {
    custActiveTab = "handover";
    focusPane = "customer";
    pulsePane = "customer";
  }

  if (n >= 30) {
    stepNo = Math.max(stepNo, 18);
    ananMuted = true;
    pushBoth({
      id: "S04",
      role: "system",
      sender: "系统",
      time: "09:48:06",
      body: "客户触发找人工，安安进入静默待命，由专属理赔管家专人接管。",
    });
    pushStaffOnly({
      id: "I03",
      role: "internal",
      sender: "统筹助手",
      time: "09:48:06",
      body: "触发「金额疑问 + 人工诉求」，安安已静音；核损未通过前 R4 锁金额门禁持续生效。",
      tag: "内部协同 · 客户不可见",
    });
  }

  if (n === 30) {
    focusPane = "staff";
    pulsePane = "staff";
  }

  if (n >= 31) {
    pushBoth({
      id: "T02",
      role: "staff",
      sender: "管家",
      time: "09:48:22",
      body: "您好，现在由我专人跟进。核损通过前不预估金额，我已沿同一张工单追查上游节点，核准后立刻同步您。",
      tag: "L3 专人接管 · 核损前锁金额",
      highlight: n === 32,
    });
  }

  if (n === 31) {
    staffActiveTab = "workorder";
    staffSheet = {
      type: "workorder",
      items: [
        { id: "WO-01", title: "清晰尾灯补拍复检", status: "已核验办结", state: "done" },
        { id: "WO-02", title: "驾驶证 + 行驶证双证", status: "已核验办结", state: "done" },
        { id: "WO-03", title: "上游核损岗复核", status: "追查加急中", state: "warn" },
      ],
    };
    focusPane = "staff";
    pulsePane = "customer";
  }

  if (n >= 32) {
    stepNo = Math.max(stepNo, 19);
    intercepts.unshift("R4 门禁拦截：提前报固定金额（已阻断草稿）");
  }

  if (n === 32) {
    staffActiveTab = "more";
    qualityHighlight = true;
    draftIntercept = {
      text: "修完大概能赔您 3,000 元左右，放心吧。",
      reason: "R4 硬门禁拦截：核损正式通过前，禁止对客承诺固定赔付金额。",
    };
    focusPane = "staff";
    pulsePane = "manager";
  }

  if (n === 33) {
    simWatermark = true;
    if (cueProgress < 0.35) {
      fuseHours = 3;
      fuseStatus = "L1 3h 橙色提醒";
    } else if (cueProgress < 0.7) {
      fuseHours = 18;
      fuseStatus = "L2 18h 红色预警";
    } else {
      fuseHours = 25;
      fuseStatus = "L3 >24h 上报分公司督办";
    }
    directorOverlay = { mode: "clock", clockHours: fuseHours };
    focusPane = "manager";
    pulsePane = "manager";
  }

  // === 第 07 幕：B034–B038 双读透明账单与三态核销 ===
  if (n >= 34) {
    stepNo = Math.max(stepNo, 20);
    stageIndex = 4;
    receipts.repair = true;
    intercepts.unshift("R4 门禁已解除：REP-2026-02 核损通过");
    pushBoth({
      id: "C07",
      role: "customer",
      sender: "客户",
      time: "10:12:15",
      body: "车已修好取回，这是合成维修凭证 REP-2026-02。",
    });
    pushBoth({
      id: "T03",
      role: "staff",
      sender: "管家",
      time: "10:12:30",
      body: "已核验维修凭证 REP-2026-02，核损正式通过，R4 金额门禁已解除。",
      tag: "REP-2026-02 · 核损通过",
    });
  }

  if (n === 34) {
    focusPane = "staff";
    pulsePane = "manager";
  }

  if (n >= 35) {
    stepNo = Math.max(stepNo, 22);
    stageIndex = 5;
    pushBoth({
      id: "T04",
      role: "staff",
      sender: "管家",
      time: "10:13:02",
      body: "透明理算账单已生成（示例/合成）：核定损失 ¥3,000.00，免赔 ¥150.00，应赔付 ¥2,850.00。",
      tag: "人机双读账单",
      bill: true,
    });
  }

  if (n === 35) {
    custActiveTab = "bill";
    custSheet = {
      type: "bill",
      tab: cueProgress < 0.55 ? "human" : "json",
    };
    focusPane = "customer";
    pulsePane = "customer";
  }

  if (n >= 36) {
    stepNo = Math.max(stepNo, 24);
    stageIndex = 5;
    receipts.payout = true;
    receipts.arrived = n > 36 || cueProgress >= 0.45;
    if (receipts.arrived) {
      intercepts.unshift("三态核销放行：PAY-SYNTH-8841 → RCP-SYNTH-0092");
    } else {
      intercepts.unshift("无回执禁报到账：已登记 PAY-SYNTH-8841，待核销回执");
    }
  }

  if (n === 36) {
    focusPane = "manager";
    pulsePane = "manager";
  }

  if (n >= 37) {
    stepNo = Math.max(stepNo, 25);
    pushBoth({
      id: "T05",
      role: "staff",
      sender: "管家",
      time: "10:15:18",
      body: "您的赔款 2,850 元已到账，回执已发群内，祝您出行平安。",
      tag: "回执已核销 · RCP-SYNTH-0092",
    });
  }

  if (n === 37) {
    focusPane = "all";
    pulsePane = "customer";
  }

  if (n >= 38) {
    stepNo = 26;
    stageIndex = 6;
    const submitted = n > 38 || cueProgress >= 0.45;
    if (submitted) {
      pushBoth({
        id: "S05",
        role: "system",
        sender: "系统",
        time: "10:16:04",
        body: "客户已完成四维自愿评价：关怀 5 / 掌控感 5 / 速度 5 / 便捷 5（示例/合成）。",
      });
    }
    if (n === 38) {
      custSheet = {
        type: "rating",
        stars: { care: 5, control: 5, speed: 5, ease: 5 },
        submitted,
      };
      focusPane = "customer";
      pulsePane = "customer";
    }
  }

  // === 第 08 幕：B039–B042 双引擎底座与收尾 ===
  if (n === 39) {
    closingCard = { phase: "audit" };
    focusPane = "all";
    pulsePane = null;
  } else if (n === 40) {
    closingCard = { phase: "boundary" };
    focusPane = "all";
    pulsePane = null;
  } else if (n === 41) {
    closingCard = { phase: "architecture" };
    const ruleAmt =
      cueProgress < 0.34 ? 4999 : cueProgress < 0.67 ? 5000 : 10000;
    directorOverlay = {
      mode: "rulelab",
      ruleAmt,
      ruleRoute: ruleRouteForAmount(ruleAmt),
      guards: guardsForAmount(ruleAmt),
    };
    focusPane = "all";
    pulsePane = null;
  } else if (n === 42) {
    closingCard = { phase: "finale" };
    focusPane = "all";
    pulsePane = null;
  }

  // === 秒表与 SLA 状态（纯函数随时间推进，B034 起定格 42.8s 达标） ===
  if (!reportSubmitted) {
    stopwatchText = "00:00.0";
    slaStatus = "待报案";
  } else if (n >= 34) {
    stopwatchText = "00:42.8";
    slaStatus = "42.8s 达标";
  } else if (n >= 30) {
    const sec = clamp(36.2 + (t - V41_CUES[29].startSec) * 0.14, 36.2, 42.4);
    stopwatchText = formatStopwatch(sec);
    slaStatus = "L3 人工接管中";
  } else {
    const reportStart = V41_CUES[5].startSec;
    const sec = clamp(12.4 + (t - reportStart) * 0.16, 12.4, 36.1);
    stopwatchText = formatStopwatch(sec);
    slaStatus = "60s SLA 监控中";
  }

  // 终局防泄漏过滤：无论后续演进如何，客户消息队列绝不允许出现 internal 协同内容
  const safeCustomerMessages = customerMessages.filter((m) => !isInternalContent(m));

  return {
    timeSec: t,
    durationSec: V41_DURATION_SEC,
    chapterIndex,
    chapter,
    cueIndex,
    cue,
    cueProgress,
    stepNo,
    stageIndex,
    focusPane,
    pulsePane,
    customer: {
      preReport,
      safetyChecked,
      messages: safeCustomerMessages,
      sheet: custSheet,
      activeTab: custActiveTab,
    },
    staff: {
      mode: staffMode,
      selectedCaseId,
      messages: staffMessages,
      mentionOpen,
      mentionHighlight,
      proposalPill,
      proposalStatus,
      proposalStyle,
      sheet: staffSheet,
      draftIntercept,
      ananMuted,
      activeTab: staffActiveTab,
    },
    manager: {
      stopwatchText,
      slaStatus,
      fuseHours,
      fuseStatus,
      simWatermark,
      visionTag,
      knowledgeHits,
      materials,
      proposalStateLabel,
      intercepts,
      receipts,
      qualityHighlight,
    },
    directorOverlay,
    closingCard,
  };
}
