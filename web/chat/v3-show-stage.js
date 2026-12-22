// 仅为合成场景投影。复用实时端的环节、知识和工单组件，不创建案件，不读写会话。
import { el, fmtMoney, generateSyntheticClaimPhoto } from "./client.js";
import { materials } from "./support.js";
import { caseInfo } from "./case-info.js";
import { renderEvidence } from "./evidence.js";
import { workOrders } from "./work-orders.js";
import { originalScenes, scenes } from "./v3-show-scenes.js";
import { recap, walkthrough } from "./v3-show-extension.js";

const intro = [
  ["服务愿景", "让客户感受到", "被关怀", "从事故现场到赔款到账，客户随时知道找谁、进度如何、下一步做什么。"],
  ["团队共创", "一张反光的照片", "谁来跟进？", "手册明确业务依据，一线调研帮助团队听懂客户。一起把要求变成一句说得明白的提醒。"],
  ["业务价值", "让客户有掌控感", "让服务可衡量", "把群里的每一次承诺和实际动作对上。服务水平由真实体验和试点记录验证。"],
  ["推进路径", "从一线需求", "走到可用原型", "以合成案件走查每个节点。客户看到进展，理赔顾问看到任务，管理者能追到动作凭证。"],
];
const items = [
  [],
  [["客服", "听见顾虑", "已经交过的照片，还要全部重拍吗？"], ["查勘", "核实影像", "全景已够用，近照反光遮住了刮痕。"],
    ["定损", "核对维修项目", "需要受损部位细节，公司内部补齐复核说明。"], ["统筹", "按责任人分开补件", "客户只补一张近照，其他材料由工作人员调取。"],
    ["品质", "逐项查验凭证", "核对上传回执、查勘确认和客户看到的状态。"], ["双端", "回到客户视角", "「请避开反光，只补一张受损位置的近照。」"]],
  [["01", "便捷", "同一份资料被索取了几次？"], ["02", "掌控感", "客户能看见负责人、当前进度和下一步吗？"],
    ["03", "关怀", "客户催问之前，有没有主动同步进展？"], ["04", "速度", "从客户提出请求到第一次有效回复，用了多久？"], ["05", "验证价值", "回访评分和试点成本分开核算，跟踪每次改进。"]],
  [["01", "定义问题", "业务任务卡 → WorkBuddy 辅助拆解"], ["02", "开发与验证", "代码评审、权限与脱敏检查、双端复验"],
    ["03", "可体验原型", "合成案件 · 接待、补件、查账、人工接手"], ["04", "多群协作目标", "10 组对练 · 2 种角色 · 1 位共享数字客服"],
    ["05", "转入合成案例", "企业微信及资金系统的正式接入另行验证。"]],
];

function car() {
  // 自绘合成车损示意。静态路径不含任何外部数据。
  const art = el("div", "car");
  art.innerHTML = `<svg viewBox="0 0 520 252" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
    <path opacity=".25" d="M12 210h496M82 231h140m33 0h94M93 26h35m15 0h22"/>
    <path fill="#113d48" d="M57 169l9-54q3-12 14-14l55-13 62-39q15-9 39-9h59q40 0 62 23l42 39 48 16q17 5 22 26l5 30-20 12H77q-22-1-20-17Z"/>
    <path d="m125 108 79-48q10-6 25-6h76q20 0 41 18l34 34Zm128-51-8 50m0 10-4 55m110-49h-18m-121 0h-18M66 142l28-9m370 11-42-11M250 174h83M79 157h19"/>
    <g fill="#0c2230"><circle cx="155" cy="176" r="34"/><circle cx="389" cy="176" r="34"/><circle cx="155" cy="176" r="12"/><circle cx="389" cy="176" r="12"/></g>
    <circle class="pulse" cx="456" cy="159" r="30" stroke="#ffcc7d"/><path stroke="#ffcc7d" stroke-width="5" d="m446 163 8-7 5 4 8-7"/>
  </svg>`;
  return art;
}

function introduction(index, line, v4) {
  const hero = el("article", "intro");
  const [label, first, second, caption] = intro[index];
  const copy = el("section", "copy");
  const title = el("h1");
  title.append(first, el("em", "", second));
  copy.append(el("div", "eyebrow", "0" + (index + 1) + "　/　" + label), title, el("p", "", caption));
  if (v4 && index === 3 && line === 0) {
    copy.append(el("p", "v4-mission", "使命　以 AI Agent 为原生能力，贯通理赔全系统、全流程，赋能每个环节的员工，让信息、任务和责任随案件流转，把客户催着办变成公司主动办。"));
  }
  const art = el("div", "art");
  if (!index) {
    art.append(car());
    const questions = ["照片拍清楚了吗？", "下一步谁联系我？", "还要等多久？"];
    if (line === 3) questions[1] = "专属顾问持续跟进";
    questions.forEach((question, i) => art.append(el("span", "callout" + (line === i + 1 ? " highlight" : ""), question)));
  } else {
    const track = el("ol", "track");
    for (const [i, [who, action, original]] of items[index].entries()) {
      const desc = v4 && index === 3 && i === 4
        ? "理赔动作、照片和业务回执均为合成演练。"
        : original;
      const item = el("li", line === i ? "now" : line > i ? "done" : "");
      const content = el("div");
      content.append(el("b", "", action), el("p", "", desc));
      item.append(el("span", "", who), content);
      track.append(item);
    }
    art.append(track);
  }
  hero.append(copy, art);
  return hero;
}

const speakers = { c: "客户", w: "理赔顾问", a: "精灵 AI" };
function stageLayout(v4) {
  const stage = el("div", "simulation");
  const title = el("div", "scene-heading");
  title.append(el("span", "eyebrow"), el("h1"), el("small", "", "合成演练"));
  const pair = el("div", "pair");
  const chat = el("section", "phone");
  chat.setAttribute("aria-label", "客户对话");
  const bar = el("div", "contact");
  bar.append(el("b"), el("span"));
  const stream = el("div", "stream");
  stream.setAttribute("role", "log");
  const actions = el("div", "shortcuts");
  for (const label of ["查看我的案件", "补传资料", "转人工"]) actions.append(el("span", "", label));
  const compose = el("div", "compose");
  compose.append(el("span"), el("b", "", "发送"));
  chat.append(bar, stream, actions, compose);
  pair.append(chat, el("aside", "desk"));
  stage.append(title, pair);
  if (v4) stage.append(el("p", "v4-rehearsal-boundary", "未接入公司业务系统，案情、资料与回执均为合成。"));
  return stage;
}

function bottom(box) {
  if (box.scrollHeight > box.clientHeight) box.scrollTop = box.scrollHeight - box.clientHeight;
}

// 与资料包一致的现场、反光和清晰视图，只在浏览器生成。
const photos = new Map();
function imageReceipt(view, label = view) {
  const node = el("div", "thumbnail");
  const img = el("img");
  img.alt = "合成示意 · " + view;
  if (!photos.has(view)) photos.set(view, generateSyntheticClaimPhoto({ view }).catch(() => null));
  photos.get(view).then(data => { if (data) img.src = data; });
  node.append(img, el("small", "", label));
  return node;
}

function chatContent(stage, cues, t, v4) {
  const group = t >= 236;
  const stream = stage.querySelector(".stream");
  stage.querySelector(".contact b").textContent = group ? "专属理赔服务群 · 3 人" : t >= 210 ? "联系理赔顾问" : "电话报案 · 通话摘录";
  stage.querySelector(".contact span").textContent = t >= 470 ? "回访结束" : t >= 346 ? "顾问接手" : t >= 325 ? "等待人工" : group ? "精灵在线" : "客户视角";
  const actions = stage.querySelector(".shortcuts");
  actions.hidden = !group;
  actions.lastChild.textContent = t >= 346 ? "已接手" : t >= 325 ? "等待接手" : "转人工";
  const log = cues.filter(c => c.role !== "n" && c.at >= (group ? 236 : 180) && c.at <= t);
  if (group) log.unshift({ at: 236, text: "顾问邀请您与精灵 AI 加入群聊" });
  if (t >= 210 && !group) log.push({ at: 211, text: "企业微信名片 · 专属理赔顾问", action: "添加顾问" });
  if (t >= 229 && !group) log.push({ at: 230, text: "已添加专属顾问" });
  if (t >= 232 && !group) log.push({ at: 232, text: "邀请您加入专属理赔群", action: "接受邀请" });
  if (t >= 269) log.push({ at: 269, photos: ["现场全景", "模拟反光"] });
  if (t >= 282) log.push({ at: 282, photos: ["清晰近照"] });
  if (t >= 290) log.push({ at: 290, text: "核损通过 · 合成账单已发布" });
  if (t >= 308) log.push({ at: 309, text: "已展开保险杠修复明细 · 示例扣减 200 元" });
  if (t >= 317) log.push({ at: 318, text: "账单异议已提交 · 待顾问处理" });
  if (t >= 346) log.push({ at: 346, text: "理赔顾问已认领 · 等待回复" });
  if (t >= 445) log.push({ at: 445, text: "账单复核说明已更新" });
  if (t >= 454) log.push({ at: 454, text: "客户已确认 · 合成账单" });
  if (t >= 466) log.push({ at: 466, text: "合成到账回执已收到" });
  if (t >= 470) log.push({ at: 470, text: "回访已提交 · 感谢您的反馈" });
  log.sort((a, b) => a.at - b.at);
  // 仅插入新消息。拖动回看时按同一时间轴还原，不模拟无意义的滚动。
  if (log.length < stream.childElementCount || stream.dataset.group !== String(group)) {
    stream.replaceChildren();
    stream.dataset.group = String(group);
  }
  for (const { role, text, action, photos } of log.slice(stream.childElementCount)) {
    if (photos) {
      const receipt = el("div", "receipt");
      receipt.append(...photos.map(view => imageReceipt(view, v4 && view === "现场全景" ? "合成全景示意 · 未实际提交" : view)));
      stream.append(receipt);
    } else if (action) {
      const card = el("div", "invitation");
      card.append(el("b", "", text), el("span", "", action));
      stream.append(card);
    } else if (role) {
      const row = el("div", "message " + role);
      row.append(el("small", "", speakers[role]), el("p", "", text));
      stream.append(row);
    } else stream.append(el("div", "notice", text));
  }
  bottom(stream);
}

function typing(stage, next, t) {
  const field = stage.querySelector(".compose span");
  const active = next && next.role !== "n" && next.role !== "a" && next.at - t <= .3;
  const text = active ? next.text.slice(0, Math.ceil(next.text.length * Math.min(1, (.3 + t - next.at) / .22))) : "";
  const value = active ? speakers[next.role] + "输入中　" + text : t < 210 ? "语音转写示意" : "发送消息";
  if (field.textContent === value) return;
  field.textContent = value;
  field.scrollLeft = field.scrollWidth;
  field.parentElement.classList.toggle("typing", Boolean(active));
}

function rows(panel, title, details) {
  panel.append(el("h2", "", title));
  const list = el("dl");
  for (const [label, value, tone] of details) {
    list.append(el("dt", "", label), el("dd", tone || "", value));
  }
  panel.append(list);
}

function orders(panel, t, v4) {
  const time = Date.UTC(2026, 0, 1, 2);
  const head = t >= 430 ? 3 : t >= 422 ? 2 : t >= 414 ? 1 : 0;
  const complete = t >= 439;
  const hrs = complete ? 0 : [0, 3, 18, 25][head];
  const key = "review";
  const state = {
    caseId: "示例", title: "复核", workHours: hrs,
    workOrders: [{ key, stage: "赔付结案", owner: "理算岗", title: "账单异议复核", status: complete ? "completed" : "active",
      waiting: null, startedAt: time, elapsedMs: complete ? 900000 : hrs * 3600000, completedAt: complete ? time + 900000 : null,
      level: complete || !head ? "none" : "L" + head, promise: "核实扣减项目和依据，由专属顾问回复客户。",
      evidence: complete ? "复核说明已返回" : null }],
    workNotes: [], workNotices: [],
  };
  const component = workOrders(state, () => {}, () => {}, () => el("span"), { value: "all" });
  panel.append(el("h2", "", t >= 405 && !complete ? "如果任务一直停滞" : "理赔顾问 · 案件工单"), component.querySelector(".work-order"));
  if (t >= 405 && !complete) {
    rows(panel, "演练时钟 · 独立推演", [["满 3 小时", "责任岗位", head === 1 ? "orange" : ""],
      ["满 18 小时", "机构理赔经理", head === 2 ? "red" : ""], ["超过 24 小时", "分公司管理岗", head === 3 ? "black" : ""]]);
  } else if (t >= 369 && t < 378) {
    rows(panel, "已办凭证", [["查勘", v4 ? "后台模拟查勘确认" : "照片已确认"], ["核损", "09:55 维修清单已通过"]]);
  } else {
    rows(panel, "动作与完成", [["内部协调", t >= 387 ? "已联系理算岗" : "顾问跟进中"],
      ["完成条件", complete ? "已回填复核结果" : t >= 395 ? "仅有联系记录 · 尚待凭证" : "等待复核结果"]]);
  }
}

function desk(panel, index, t, v4) {
  panel.replaceChildren(el("div", "eyebrow", "理赔岗视角　/　合成示例"));
  if (index === 4) {
    rows(panel, "接报案摘要", [["事故情况", "车库单方刮擦"], ["人员情况", t >= 196 ? "安全，无人伤" : "核实中"],
      ["车辆状况", t >= 196 ? "可行驶，无需救援" : "待核对"], ["受理状态", t >= 202 ? "已受理" : "接待中", "em"]]);
  } else if (index === 5) {
    rows(panel, v4 ? "专属服务 · 合成示例" : "专属服务 · 企业微信",
      [["一键服务", v4 ? "找到同案顾问、跟进合成理赔" : "查理赔、验真保单、续保、领随保单赠送的服务"],
      ["专属服务", "服务群及 AI 客服"], ["联系顾问", t >= 229 ? "客户已添加" : "已提供名片链接"],
      ["建群邀请", t >= 236 ? "客户已接受" : t >= 232 ? "顾问已发出邀请" : "待确认", "em"]]);
  } else if (index === 6 && t >= 262 && t < 269) {
    const card = renderEvidence({ messages: [{ visibility: "internal", createdAt: Date.UTC(2026, 0, 1, 2), card: {
      title: "岗位知识参考", rows: [{ label: "手册 · 合成示例", value: "拍摄全景和受损位置近照，保持影像清晰。" },
        { label: "调研 · 合成示例", value: "客户担心要重新提交整套照片。" }],
    } }] }, "adjuster");
    panel.append(el("h2", "", "知识依据 · 命中示意"), card.querySelector(".evidence-card"));
  } else if (index === 6 && t >= 269) {
    const keys = ["photo", "photoCheck"];
    if (t >= 282) keys.push("rephoto");
    if (t >= 283) keys.push("photoConfirmed");
    const checklist = materials({ role: "adjuster", events: keys.map(key => ({ key })), actions: [] });
    const note = t < 283
      ? (v4 ? "全景为合成示意。现场操作以实际上传凭证为准。" : "已提交的照片保留，只需要补齐缺项。")
      : (v4 ? "后台模拟查勘确认，继续核对维修项目。" : "照片已经核实，继续核对维修项目。");
    panel.append(el("h2", "", v4 ? "影像预检 · 合成示意" : "影像检查 · 全景已保留"),
      checklist.querySelector(".material-checks"), el("p", "footnote", note));
  } else if (index === 6) {
    rows(panel, "自助查勘 · 材料清单", [["查勘方式", t < 257 ? "自助或到场，可选" : "客户选择自助"],
      ["车辆全景", "待拍摄"], ["受损近照", "待拍摄"], ["查勘员核实", "等待材料", "em"]]);
  } else if (index === 7) {
    rows(panel, "核损已通过 · 合成账单", [["保险杠修复", fmtMoney(1200)], ["漆面修复", fmtMoney(800)],
      ["第一项扣减", t >= 308 ? "保险杠修复　− " + fmtMoney(200) : "展开明细 ↓", t >= 300 ? "orange" : ""], ["应赔合计", fmtMoney(1800), "em"]]);
    panel.append(el("p", "footnote", "金额取自合成核损清单，模型不决定资格或额度。"));
  } else if (index === 8) {
    rows(panel, "人工交接 · 精灵静默", [["提出请求", t >= 341 ? "扣减异议 · 摘要已送达" : "账单扣减异议"], ["顾问认领", t < 346 ? "等待认领" : "已认领", "em"],
      ["首次有效回复", t >= 350 ? "核对扣减，群内反馈" : "等待处理安排"]]);
    panel.append(el("p", "footnote", "演练规则 · 30 秒未认领提醒替班，60 秒未有效回复升级主管，120 秒继续上报。"));
  } else if (index < 11) {
    orders(panel, t, v4);
  } else if (t < 466) {
    rows(panel, "核赔与支付分离", [["复核说明", "顾问已回复"], ["客户确认", t >= 453 ? "已确认" : "待确认"],
      ["付款状态", t >= 459 ? "已发起 · 待回执" : "待办理"]]);
  } else if (t < 473) {
    const info = caseInfo({ joined: true, stage: 7, events: [], assigned: "专属顾问", feedback: t >= 470 ? "closed" : null,
      caseId: "示例", title: "小额刮擦", reportLine: "单方事故" }, "customer");
    panel.append(el("h2", "", "合成到账回执已收到"), info.querySelector(".case-info__steps"));
  } else if (v4) {
    panel.append(el("h2", "", "下一环节 · 开发复盘"),
      el("p", "footnote", "同案手机实操在制作彩蛋之后开启。"));
  } else {
    panel.append(el("h2", "", "下一环节 · 双端演练"), el("p", "", "连播将展示合成双端操作。现场实操请打开工作台，由 WorkBuddy 专家分别操作客户和顾问窗口。"),
      el("a", "live-link", "打开实时工作台 ↗"));
    panel.lastChild.href = "v3.html";
    panel.lastChild.target = "_blank";
    panel.lastChild.rel = "noopener";
  }
}

const walkthroughSteps = [
  ["添加顾问与入群", "打开企业微信顾问名片，接受进群邀请。", "确认服务对象，邀请客户与精灵进入服务群。"],
  ["问拍照要求", "发出「现场照片怎么拍？」并查看材料指引。", "打开知识参考，核对依据与当前案情。"],
  ["转人工与交接", "点击「转人工」，等待顾问告知处理安排。", "认领请求，核对问题摘要并回复具体安排。"],
  ["约定时间并反馈", "查看下次反馈时间，收到复核进展。", "记录反馈承诺，复核完成后在同一群同步结果。"],
];

function walkthroughStage(line) {
  const [title, customer, adjuster] = walkthroughSteps[line];
  const panel = el("article", "show-panel");
  panel.append(el("p", "eyebrow", "双端操作 · 合成演练"), el("h1", "", title));
  const steps = el("ol", "show-steps");
  for (const [i, [label]] of walkthroughSteps.entries()) {
    const item = el("li", "", label);
    if (i === line) item.setAttribute("aria-current", "step");
    steps.append(item);
  }
  panel.append(steps, showCards([["客户窗口", customer], ["顾问工作台", adjuster]]));
  return panel;
}

function showCards(cards) {
  const grid = el("div", "show-cards");
  for (const [title, detail] of cards) {
    const card = el("section", "show-card");
    card.append(el("h2", "", title));
    if (detail) {
      const p = el("p");
      const parts = String(detail).split(" · ");
      if (parts.length > 1) {
        parts.forEach((part, idx) => {
          if (idx > 0) p.append(" · ");
          if (/^(?:主干\s+\S+|\d+\s*项自动测试|最近发布\s+\S+)$/.test(part)) {
            p.append(el("span", "show-card-nowrap", part));
          } else {
            p.append(part);
          }
        });
      } else {
        p.textContent = detail;
      }
      card.append(p);
    }
    grid.append(card);
  }
  return grid;
}

export function resolveV4StatusUrl(pathname = "") {
  if (/^\/demos\/claimagent(?:-v4-(?:single|injury))?\/chat(?:\/|$)/.test(pathname)) {
    return "../status/status.json";
  }
  if (/^\/demos\/chat(?:-v4-(?:single|injury))?(?:\/|$)/.test(pathname)) {
    return "../claimagent/status/status.json";
  }
  return "../status/status.json";
}

export function formatV4LatestCard(liveSnapshot) {
  const sha = typeof liveSnapshot?.lastCiSha === "string" ? liveSnapshot.lastCiSha.slice(0, 7) : "";
  const tests = Number.isFinite(liveSnapshot?.testCount) ? `${liveSnapshot.testCount} 项自动测试` : "";
  const deploy = typeof liveSnapshot?.lastDeploy === "string" && liveSnapshot.lastDeploy ? `最近发布 ${liveSnapshot.lastDeploy}` : "";
  if (sha || tests) {
    const details = [
      sha ? `主干 ${sha}` : "",
      tests,
      deploy,
      "8790 十组 / 8791 单方车损 26 步 / 8792 双方涉人伤 18 步三服隔离架构（按 ⌘K 导演台实时探测）",
    ].filter(Boolean).join(" · ");
    return ["最新主干实测", details];
  }
  return [
    "最新三服架构",
    "8790 十组常驻 / 8791 单方车损 26 步 / 8792 双方涉人伤 18 步三服隔离架构 · 按 ⌘K 导演台实时探测并演练 0–30h 模拟时钟。",
  ];
}

function recapStage(chapter, v4, liveSnapshot) {
  let cards = v4 && chapter.title === "把质量要求写进工程流程"
    ? chapter.cards.map(([title, detail]) => title === "系统接入"
      ? ["合成演练", "8790 十组常驻 / 8791 单方车损 26 步 / 8792 双方涉人伤 18 步三服隔离，复用已获准的平台托管和登录，办理过程与合成证据回放采用合成数据。"]
      : [title, detail])
    : chapter.cards;
  if (v4 && chapter.title === "研发节奏与模型用量") {
    cards = [...cards, formatV4LatestCard(liveSnapshot)];
  }
  const panel = el("article", "show-panel");
  panel.append(el("p", "eyebrow", chapter.eyebrow || "AI 原生研发复盘"),
    el("h1", "", chapter.title), showCards(cards));
  return panel;
}

let lastIndex, lastCue, lastStep, lastSnapshot;
const changes = [232, 269, 282, 346, 439, 454, 470];
const v4Changes = [...changes, 283].sort((a, b) => a - b);
const observe = new ResizeObserver(entries => entries.forEach(({ target }) => bottom(target)));
export function renderStage(stage, index, cue, next, t, cues, { v4 = false, liveSnapshot = null } = {}) {
  const changed = index !== lastIndex;
  const step = (v4 ? v4Changes : changes).findLast(s => s <= t);
  const recapItem = index >= originalScenes.length ? recap[index - originalScenes.length - 1] : undefined;
  const snapshotUpdated = v4 && liveSnapshot !== lastSnapshot && recapItem?.title === "研发节奏与模型用量";
  if (index < 4) {
    if (changed || lastCue !== cue) {
      observe.disconnect();
      stage.replaceChildren(introduction(index, cue.index, v4));
    }
  } else if (index < originalScenes.length) {
    if (lastIndex == null || lastIndex < 4 || lastIndex >= originalScenes.length) {
      stage.replaceChildren(stageLayout(v4));
      observe.observe(stage.querySelector(".stream"));
    }
    if (changed || cue !== lastCue || step !== lastStep) {
      stage.querySelector(".scene-heading .eyebrow").textContent = String(index + 1).padStart(2, "0") + "　/　" + (scenes.length - Number(v4));
      stage.querySelector("h1").textContent = scenes[index].title;
      chatContent(stage, cues, t, v4);
      desk(stage.querySelector(".desk"), index, t, v4);
    }
    typing(stage, next, t);
  } else if (changed || snapshotUpdated || (scenes[index] === walkthrough && cue !== lastCue)) {
    observe.disconnect();
    stage.replaceChildren(scenes[index] === walkthrough
      ? walkthroughStage(cue.index)
      : recapStage(recapItem, v4, liveSnapshot));
  }
  lastIndex = index;
  lastCue = cue;
  lastStep = step;
  lastSnapshot = liveSnapshot;
}
