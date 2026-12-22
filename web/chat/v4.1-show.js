import { V41_AUDIO_FILE, V41_DURATION_SEC, V41_AVATARS } from "./v4.1-show-media.js";
import {
  V41_PARTS,
  V41_CHAPTERS,
  V41_CUES,
  V41_NBA_CASES,
  V41_PROPOSAL_STYLES,
  V41_NEEDS_9,
} from "./v4.1-show-data.js";
import { computeTheaterState } from "./v4.1-show-state.js";
import { mountDirectorConsole } from "./core/director-console.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const STAGE_LABELS = [
  "接报案",
  "入群接待",
  "查勘取证",
  "定损推修",
  "核损跟进",
  "账单回执",
  "结案评价",
];
const STYLE_LABELS = [
  ["orig", "原稿"],
  ["warm", "更温和"],
  ["pro", "更专业"],
  ["brief", "精简"],
];
const MENTION_AGENTS = [
  ["关心助手", "情绪安抚话术"],
  ["统筹助手", "SLA 与升级核对"],
  ["查勘助手", "反光补拍与双证"],
  ["维修助手", "网点与自主选店"],
];
const LOCK_CLAUSE = "您可自主选择维修机构，权益不变";
const TOTAL_CUES = V41_CUES.length;

function byId(id) {
  return document.getElementById(id);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function formatClock(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function parseInitialTime() {
  const params = new URLSearchParams(location.search);
  let raw = params.get("t");
  if (raw === null && location.hash) {
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    raw = hashParams.get("t");
  }
  if (raw === null || raw.trim() === "") return 0;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(V41_DURATION_SEC, Math.max(0, parsed));
}

function createPhotoSvg(variant) {
  const isGlare = variant === "glare";
  const svg = svgEl("svg", {
    viewBox: "0 0 210 96",
    role: "img",
    "aria-label": isGlare
      ? "合成示意图：尾灯近照反光偏强需补拍"
      : "合成示意图：尾灯清晰补拍通过预检",
  });
  svg.append(
    svgEl("rect", { width: 210, height: 96, fill: isGlare ? "#DCE4EC" : "#E3EFE8" }),
    svgEl("rect", { x: 18, y: 26, width: 174, height: 52, rx: 14, fill: isGlare ? "#8F9CAA" : "#6F8192" }),
    svgEl("rect", { x: 30, y: 36, width: 48, height: 22, rx: 6, fill: "#C9342B", opacity: isGlare ? "0.78" : "1" }),
    svgEl("rect", { x: 142, y: 40, width: 32, height: 14, rx: 4, fill: "#D4DCE4", opacity: "0.7" }),
  );
  if (isGlare) {
    svg.append(
      svgEl("circle", { cx: 122, cy: 44, r: 24, fill: "#FFFFFF", opacity: "0.84" }),
      svgEl("circle", { cx: 122, cy: 44, r: 26, fill: "none", stroke: "#B25E09", "stroke-width": 2, "stroke-dasharray": "4 3" }),
      svgEl("text", { x: 10, y: 16, "font-size": 10, "font-weight": 700, fill: "#7A3F00" }, "合成图 · 尾灯近照（反光告警）"),
      svgEl("text", { x: 122, y: 88, "font-size": 9, "text-anchor": "middle", fill: "#7A3F00" }, "高光遮挡裂纹 · 仅补拍 1 张"),
    );
  } else {
    svg.append(
      svgEl("path", { d: "M42 46 L68 46 M50 40 L60 52", stroke: "#FFE4E1", "stroke-width": 1.6, "stroke-linecap": "round" }),
      svgEl("path", { d: "M88 47 L132 47", stroke: "#FFFFFF", "stroke-width": 2, "stroke-dasharray": "4 3" }),
      svgEl("circle", { cx: 170, cy: 20, r: 9, fill: "#0A8754" }),
      svgEl("path", { d: "M166 20 L169 23 L175 16", fill: "none", stroke: "#FFFFFF", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" }),
      svgEl("text", { x: 10, y: 16, "font-size": 10, "font-weight": 700, fill: "#0A8754" }, "合成图 · 尾灯清晰补拍 ✓"),
      svgEl("text", { x: 105, y: 88, "font-size": 9, "text-anchor": "middle", fill: "#0A8754" }, "裂纹与擦痕清晰 · 预检通过"),
    );
  }
  return svg;
}

function makeAvatarImg(role, cls = "v41-chat-av") {
  const key = role === "customer" ? "customer" : role === "staff" ? "staff" : "ai";
  const tone = role === "customer" ? "is-cust" : role === "staff" ? "is-staff" : "is-ai";
  const alt = role === "customer" ? "客户头像" : role === "staff" ? "管家头像" : "安安 AI 头像";
  const img = el("img", `${cls} ${tone}`);
  img.src = V41_AVATARS[key];
  img.alt = alt;
  return img;
}

function createMessageNode(msg, pane) {
  if (msg.role === "system") {
    return el("div", "v41-sys-pill", msg.body);
  }
  if (msg.role === "internal") {
    if (pane !== "staff") return null;
    const row = el("div", "v41-msg-row is-internal");
    const card = el("div", "v41-internal-card");
    const head = el("div", "v41-internal-head");
    head.append(
      el("span", "", `🔒 内部协同 · 客户不可见`),
      el("span", "", `${msg.sender || "协同助手"} · ${msg.time || ""}`),
    );
    card.append(head, el("div", "", msg.body));
    row.append(card);
    return row;
  }

  const isRight = (pane === "customer" && msg.role === "customer") || (pane === "staff" && msg.role === "staff");
  const tone = msg.role === "customer" ? "is-cust" : msg.role === "staff" ? "is-staff" : "is-ai";
  const row = el("div", `v41-msg-row ${isRight ? "is-right" : "is-left"} ${msg.role === "ai" ? "is-ai" : ""}`);
  const content = el("div", "v41-msg-content");
  const meta = el("div", "v41-msg-meta");
  const senderLabel = msg.role === "ai" ? "安安（AI 理赔管家）" : (msg.sender || (msg.role === "customer" ? "客户" : "管家"));
  meta.append(el("span", "v41-msg-sender", senderLabel), el("span", "num", msg.time || ""));

  const bubble = el("div", `v41-bubble ${tone}${msg.highlight ? " is-highlighted" : ""}`);
  bubble.append(el("div", "", msg.body));

  if (msg.tag) {
    const tagWrap = el("div", "v41-tag-wrap");
    const tagTone = msg.role === "customer" ? " is-cust" : msg.role === "staff" ? " is-staff" : "";
    tagWrap.append(el("span", `v41-msg-tag${tagTone}`, msg.tag));
    bubble.append(tagWrap);
  }

  if (msg.photo === "glare" || msg.photo === "clear") {
    const photoCard = el("div", "v41-photo-card");
    photoCard.append(createPhotoSvg(msg.photo));
    const foot = el("div", "v41-photo-foot");
    foot.append(
      el("span", "", "合成影像"),
      el("strong", msg.photo === "glare" ? "is-warn" : "is-ok", msg.photo === "glare" ? "反光待补 1 张" : "清晰通过"),
    );
    photoCard.append(foot);
    bubble.append(photoCard);
  }

  if (msg.bill) {
    const bill = el("div", "v41-inline-bill");
    bill.append(
      el("span", "v41-inline-bill-hint", "核定赔款（示例/合成）"),
      el("strong", "v41-inline-bill-amt num", "¥2,850.00"),
      el("span", "v41-inline-bill-hint", "核定 ¥3,000 − 免赔 ¥150 · 附验真 JSON"),
    );
    bubble.append(bill);
  }

  content.append(meta, bubble);
  row.append(makeAvatarImg(msg.role), content);
  return row;
}

function buildPreReportView(safetyChecked) {
  const wrap = el("div", "v41-pre-card");
  wrap.append(
    el("h3", "", "报案前安全确认"),
    el("p", "", "先问人、再问车：确认现场安全无人受伤后，拉起专属理赔群（示例/合成）。"),
  );
  const check = el("div", `v41-check-row${safetyChecked ? " is-checked" : ""}`);
  check.append(
    el("span", "v41-check-mark", safetyChecked ? "✓" : ""),
    el("span", "", "已确认现场处于安全区域，无人受伤且无二次事故风险"),
  );
  const fields = el("div", `v41-pre-fields${safetyChecked ? "" : " is-locked"}`);
  for (const [k, v] of [
    ["事故类型", "单方轻微刮擦 / 地库倒车碰柱"],
    ["受损位置", "右后尾灯 / 后保险杠"],
    ["车辆状态", "可安全移动 · 无需道路救援"],
  ]) {
    const line = el("div", "v41-field-line");
    line.append(el("span", "", k), el("b", "", v));
    fields.append(line);
  }
  const cta = el("div", `v41-cta-pill${safetyChecked ? " is-ready" : ""}`, safetyChecked ? "准备提交合成报案并建群" : "待勾选安全确认后解锁");
  wrap.append(check, fields, cta);
  return wrap;
}

function buildSheetFrame(title, bodyNodes) {
  const frag = document.createDocumentFragment();
  frag.append(el("div", "v41-sheet-backdrop"));
  const panel = el("div", "v41-sheet-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", title);
  const head = el("div", "v41-sheet-head");
  head.append(el("h4", "", title));
  const body = el("div", "v41-sheet-body");
  body.append(...bodyNodes);
  panel.append(el("div", "v41-sheet-grabber"), head, body);
  frag.append(panel);
  return frag;
}

function renderCustomerSheet(host, sheet, receipts) {
  if (!sheet) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;
  if (sheet.type === "bill") {
    const seg = el("div", "v41-seg");
    seg.append(
      el("span", sheet.tab === "human" ? "is-active" : "", "白话账单（给客户）"),
      el("span", sheet.tab === "json" ? "is-active" : "", "验真 JSON（给个人 AI）"),
    );
    const nodes = [seg];
    if (sheet.tab === "json") {
      const payload = {
        caseId: "SIM-02",
        synthetic: true,
        approvedAmount: 3000,
        deductible: 150,
        payoutAmount: 2850,
        clauseRef: "示范条款 A-04（示例）",
        repairChoice: "自主选择权保留",
        settlement: {
          payoutId: receipts?.payout ? "PAY-SYNTH-8841" : null,
          receiptId: receipts?.arrived ? "RCP-SYNTH-0092" : null,
        },
      };
      nodes.push(el("pre", "v41-json-box", JSON.stringify(payload, null, 2)));
    } else {
      const card = el("div", "v41-obs-card");
      for (const [k, v, cls] of [
        ["核定维修损失", "¥3,000.00", "num"],
        ["约定免赔扣减", "− ¥150.00", "num"],
        ["应赔付金额", "¥2,850.00", "num"],
      ]) {
        const kv = el("div", "v41-obs-kv");
        kv.append(el("span", "", k), el("b", cls, v));
        card.append(kv);
      }
      card.append(el("div", "v41-inline-bill-hint", "示例/合成数字；核赔、付款与到账回执三态分离核销。"));
      nodes.push(card);
    }
    host.replaceChildren(buildSheetFrame("人机双读透明理算账单", nodes));
    return;
  }

  if (sheet.type === "rating") {
    const stars = sheet.stars || { care: 5, control: 5, speed: 5, ease: 5 };
    const dims = [
      ["care", "关怀"],
      ["control", "掌控感"],
      ["speed", "速度"],
      ["ease", "便捷"],
    ];
    const nodes = dims.map(([key, label]) => {
      const score = Math.max(0, Math.min(5, Number(stars[key] ?? 5)));
      const row = el("div", "v41-star-row");
      row.append(
        el("span", "", label),
        el("span", "v41-stars", `${"★".repeat(score)}${"☆".repeat(5 - score)}`),
      );
      return row;
    });
    nodes.push(
      el(
        "div",
        `v41-cta-pill${sheet.submitted ? " is-ready" : ""}`,
        sheet.submitted ? "✓ 已提交四维评价 · 26 步圆满闭环" : "提交自愿评价（示例/合成）",
      ),
    );
    host.replaceChildren(buildSheetFrame("结案四维自愿评价（统一口径）", nodes));
  }
}

function renderStaffSheet(host, sheet) {
  if (!sheet) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;

  if (sheet.type === "proposal") {
    const seg = el("div", "v41-seg");
    for (const [key, label] of STYLE_LABELS) {
      seg.append(el("span", sheet.style === key ? "is-active" : "", label));
    }
    const rawText = V41_PROPOSAL_STYLES[sheet.style] || V41_PROPOSAL_STYLES.orig;
    const prefix = rawText.replace(LOCK_CLAUSE, "").replace(/[。；\s]*$/, "");
    const draft = el("div", "v41-draft-box");
    draft.append(
      el("div", "", prefix ? `${prefix}。` : ""),
      el("div", "v41-lock-clause", `🔒 ${LOCK_CLAUSE}`),
    );
    const nodes = [seg, draft];

    if (sheet.showEvidence) {
      const ev = el("div", "v41-ev-box");
      ev.append(el("b", "", "核验依据与原子附带动作（3 条）"));
      const ul = el("ul");
      ul.append(
        el("li", "", "合作网点匹配：城东直赔 2 家（免垫付 / 原厂质保）"),
        el("li", "", "合规门禁：强制保留自主选择维修机构条款（不可删除）"),
        el("li", "", "原子动作：发送同时写入推荐回执与时间线留痕"),
      );
      ev.append(ul);
      nodes.push(ev);
    }

    const actions = el("div", "v41-sheet-actions");
    actions.append(
      el("span", "v41-sheet-btn is-primary", sheet.approvedFlash ? "✓ 已采纳并发送给客户" : "采纳并发送给客户"),
      el("span", "v41-sheet-btn is-danger", "驳回"),
    );
    nodes.push(actions);

    if (sheet.showRejectConfirm) {
      nodes.push(
        el("div", "v41-confirm-box", "驳回二次确认示意：如判断不宜推荐，须选择原因并二次确认，全程留痕防误触。"),
      );
    }

    host.replaceChildren(buildSheetFrame("L2 协同提案 · 四档改写（仅虚化中栏）", nodes));
    return;
  }

  if (sheet.type === "workorder") {
    const items = Array.isArray(sheet.items) ? sheet.items : [];
    const nodes = items.map((item) => {
      const card = el("div", "v41-obs-card");
      const head = el("div", "v41-obs-head");
      const tone = item.state === "done" ? " is-cust" : " is-warn";
      head.append(el("span", "", item.title), el("span", `v41-msg-tag${tone}`, item.status));
      const meta = el("div", "v41-obs-kv");
      meta.append(el("span", "", "工单节点编号"), el("b", "num", item.id));
      card.append(head, meta);
      return card;
    });
    nodes.push(el("div", "v41-inline-bill-hint", "沿同一张工单追查上游核损岗，仅承诺联系时间，不替代核赔时效承诺。"));
    host.replaceChildren(buildSheetFrame("案件工单 · 上游节点追查", nodes));
  }
}

function renderManagerPane(host, state) {
  const m = state.manager;
  const fuseTone =
    m.fuseHours >= 24 ? "is-danger" : m.fuseHours >= 3 ? "is-warn" : "is-ok";
  const slaTone = state.stepNo === 0 ? "" : "is-ok";

  const grid4 = el("div", "v41-pill-grid-4");
  const caps = [
    ["响应 SLA", m.slaStatus, slaTone],
    ["三级熔断", m.fuseHours > 0 ? `${m.fuseHours}h` : m.fuseStatus, fuseTone],
    ["情绪风控", state.staff.ananMuted ? "人工接管" : "平稳 · 0 投诉", state.staff.ananMuted ? "is-warn" : "is-ok"],
    ["自主选择权", "合规锁定", "is-ok"],
  ];
  for (const [k, v, cls] of caps) {
    const cap = el("div", `v41-status-cap ${cls}`);
    cap.append(el("span", "", k), el("b", "", v));
    grid4.append(cap);
  }

  const visionCard = el("div", "v41-obs-card");
  const vHead = el("div", "v41-obs-head");
  vHead.append(el("span", "", "安安状态 & 视觉预检"), el("span", "v41-msg-tag", m.visionTag));
  const vRow1 = el("div", "v41-obs-kv");
  vRow1.append(el("span", "", "26 步闭环进度"), el("b", "num", `#${String(state.stepNo).padStart(2, "0")} / 26`));
  const vRow2 = el("div", "v41-obs-kv");
  vRow2.append(el("span", "", "知识直答命中"), el("b", "num", `${m.knowledgeHits} / 2（口语正则）`));
  visionCard.append(vHead, vRow1, vRow2);

  const matCard = el("div", "v41-obs-card");
  const matHead = el("div", "v41-obs-head");
  matHead.append(el("span", "", "材料与双证核验"), el("span", "", "原照保留 · 定向补拍"));
  const matPills = el("div", "v41-mat-pills");
  for (const [label, key] of [
    ["全景", "panorama"],
    ["近照", "closeup"],
    ["驾驶证", "driver"],
    ["行驶证", "vehicle"],
  ]) {
    const st = m.materials?.[key] || "pending";
    const cls = st === "done" ? " is-done" : st === "warn" ? " is-warn" : "";
    const txt = st === "done" ? `${label} ✓` : st === "warn" ? "反光待补" : label;
    matPills.append(el("div", `v41-mat-p${cls}`, txt));
  }
  matCard.append(matHead, matPills);

  const propCard = el("div", "v41-obs-card");
  const propHead = el("div", "v41-obs-head");
  propHead.append(el("span", "", "L2 提案与质检状态"), el("span", "v41-msg-tag is-staff", m.proposalStateLabel));
  const propRow = el("div", "v41-obs-kv");
  propRow.append(
    el("span", "", "四项话术质检"),
    el("b", "", m.qualityHighlight ? "⚡ R4 拦截高亮复核" : "4/4 规则就绪"),
  );
  if (m.qualityHighlight) propCard.classList.add("is-highlighted");
  propCard.append(propHead, propRow);

  const icCard = el("div", "v41-obs-card");
  const icHead = el("div", "v41-obs-head");
  icHead.append(el("span", "", "出站硬门禁拦截回执"), el("span", "v41-msg-tag is-warn", `${m.intercepts.length} 条`));
  icCard.append(icHead);
  for (const item of m.intercepts.slice(0, 3)) {
    icCard.append(el("div", "v41-intercept-item", item));
  }

  const rcCard = el("div", "v41-obs-card");
  rcCard.append(el("div", "v41-obs-head", "同案四回执（核赔/付款/到账分离）"));
  for (const [label, ok, text] of [
    ["推修推荐回执", m.receipts?.referral, m.receipts?.referral ? "已发（含自主选店）" : "待发"],
    ["维修凭证核验", m.receipts?.repair, m.receipts?.repair ? "REP-2026-02 ✓" : "待提交"],
    ["模拟付款流水", m.receipts?.payout, m.receipts?.payout ? "PAY-SYNTH-8841" : "待生成"],
    ["匹配到账回执", m.receipts?.arrived, m.receipts?.arrived ? "RCP-SYNTH-0092 ✓" : "待核销"],
  ]) {
    const kv = el("div", "v41-obs-kv");
    kv.append(el("span", "", label), el("b", ok ? "v41-photo-foot-ok num" : "", text));
    rcCard.append(kv);
  }

  host.replaceChildren(grid4, visionCard, matCard, propCard, icCard, rcCard);
}

function renderDirectorOverlay(host, overlay) {
  if (!overlay || overlay.mode !== "clock") {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;
  const hrs = Number(overlay.clockHours || 0);
  const title = el("div", "v41-ov-title", `⏱ ⌘K 导演台模拟时钟：+${hrs} 小时`);
  const track = el("div", "v41-ov-clock-track");
  track.append(el("span", "num", "0h"));
  const slider = el("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = "30";
  slider.value = String(hrs);
  slider.disabled = true;
  slider.setAttribute("aria-label", "模拟推进小时数（只读演播）");
  track.append(slider, el("span", "num", "30h"));

  const pills = el("div", "v41-fuse-pills");
  pills.append(
    el("span", `v41-fuse-pill${hrs >= 3 ? " is-on-l1" : ""}`, "L1 · 3h 橙色提醒"),
    el("span", `v41-fuse-pill${hrs >= 18 ? " is-on-l2" : ""}`, "L2 · 18h 红色预警"),
    el("span", `v41-fuse-pill${hrs > 24 ? " is-on-l3" : ""}`, "L3 · >24h 上报督办"),
  );
  host.replaceChildren(title, track, pills);
}

function renderClosingLayer(host, closingCard, overlay) {
  if (!closingCard) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;
  const card = el("div", `v41-closing-card${closingCard.phase === "finale" ? " is-finale" : ""}`);

  if (closingCard.phase === "audit") {
    card.append(
      el("span", "v41-closing-eyebrow", "第 08 幕 · 管理总控透视"),
      el("h2", "", "线上合成演练全程留痕 · 9 类需求统一口径"),
      el("p", "", "以下均为示例/合成演示指标，代演样本严格剔除考核分母。"),
    );
    const kpiGrid = el("div", "v41-kpi-grid");
    for (const [label, val, note, isWarn] of [
      ["60 秒有效回应率", "92.4%", "较上批 +4.1pt", false],
      ["30/60/120s 升级率", "18.2%", "待办 1 件超时", true],
      ["按约主动反馈率", "96.0%", "代演已剔除分母", false],
      ["知识自动直答率", "84.6%", "零误答 0/9", false],
      ["逐条评价覆盖率", "78.3%", "赞 31 / 踩 2", false],
      ["四维评分均值", "4.82", "关怀·掌控·速度·便捷", false],
    ]) {
      const k = el("div", "v41-kpi-card");
      k.append(el("small", "", label), el("strong", "num", val), el("em", isWarn ? "is-warn" : "", note));
      kpiGrid.append(k);
    }
    const needsGrid = el("div", "v41-needs-grid");
    for (const item of V41_NEEDS_9) {
      const nc = el("div", "v41-need-card");
      const left = el("div");
      left.append(el("b", "", item.name), el("small", "", `${item.note} · 追问 ${item.follow}`));
      nc.append(left, el("strong", "num", String(item.count)));
      needsGrid.append(nc);
    }
    card.append(
      kpiGrid,
      needsGrid,
      el("div", "v41-closing-foot", "合规声明：客户资料、案情、影像、维修凭证与回执均为示例/合成数据；头像为 AI 生成 · 仅供演示。"),
    );
  } else if (closingCard.phase === "boundary") {
    card.append(
      el("span", "v41-closing-eyebrow", "第 08 幕 · 安全与数据边界"),
      el("h2", "", "演练沙盒与核心系统物理隔离"),
    );
    const cols = el("div", "v41-two-col");
    const left = el("div", "v41-panel-box");
    const lList = el("ul");
    lList.append(
      el("li", "", "客户、管家、只读看板三端共享合成案例 SIM-02"),
      el("li", "", "全部操作留痕审计，支持正向/反向回放与核查"),
      el("li", "", "不连接真实企业微信、不触达真实客户"),
    );
    left.append(el("h3", "", "线上合成演练沙盒（当前展示）"), lList);
    const right = el("div", "v41-panel-box");
    const rList = el("ul");
    rList.append(
      el("li", "", "正式核心理赔系统：零直连、零写入"),
      el("li", "", "资金支付与回执系统：零调用、仅模拟流水号"),
      el("li", "", "效能评估：工时节省与成本降幅须经试点数据验证"),
    );
    right.append(el("h3", "", "正式生产与资金边界（严守隔离）"), rList);
    cols.append(left, right);
    card.append(cols, el("div", "v41-closing-foot", "核心系统零直连 · 效能收益待试点数据验证 · 绝不夸大未实测指标"));
  } else if (closingCard.phase === "architecture") {
    const amt = overlay?.mode === "rulelab" ? Number(overlay.ruleAmt || 4999) : 4999;
    const route = overlay?.mode === "rulelab" ? overlay.ruleRoute : "一键快赔候选（小额直通）";
    const guards = overlay?.mode === "rulelab" && Array.isArray(overlay.guards) ? overlay.guards : [];
    card.append(
      el("span", "v41-closing-eyebrow", "第 08 幕 · 双引擎底座与规则实验室"),
      el("h2", "", "规则引擎守住底线，国产大模型传递温度"),
    );
    const cols = el("div", "v41-two-col");
    const lab = el("div", "v41-panel-box");
    lab.append(el("h3", "", "⌘K 规则实验室实时推演（零写库）"));
    const presets = el("div", "v41-rule-presets");
    for (const p of [4999, 5000, 10000]) {
      presets.append(el("span", `v41-preset-pill num${amt === p ? " is-active" : ""}`, `${p.toLocaleString("zh-CN")} 元`));
    }
    const slider = el("input");
    slider.type = "range";
    slider.min = "1000";
    slider.max = "15000";
    slider.value = String(amt);
    slider.disabled = true;
    slider.setAttribute("aria-label", "规则实验室定损金额（只读演播）");
    const routeKv = el("div", "v41-obs-kv");
    routeKv.append(el("span", "", "当前路由"), el("b", "", route));
    const gList = el("ul");
    for (const g of guards) gList.append(el("li", "", g));
    lab.append(presets, slider, routeKv, gList);

    const arch = el("div", "v41-panel-box");
    const aList = el("ul");
    aList.append(
      el("li", "", "当前阶段：Web 三端同屏自动演播与互动演练"),
      el("li", "", "安全护栏：R3 回避 / R4 锁金额 / R8 影像源强校验"),
      el("li", "", "下一阶段：经审批验证后，按同核异壳对接企业微信侧边栏"),
    );
    arch.append(el("h3", "", "同核异壳演进路线（待审批验证）"), aList);
    cols.append(lab, arch);
    card.append(cols);
  } else {
    card.append(
      el("span", "v41-closing-eyebrow", "ClaimAgent V4.1 · 演播圆满收束"),
      el("h2", "", "从客户催着办，到公司主动办"),
      el("p", "", "车险理赔管家 · 让每一步都有人回应"),
      el("div", "v41-closing-foot", "示例/合成数据 · 头像为 AI 生成 · 仅供演示 · 不接入正式核心理赔与资金系统"),
    );
  }

  host.replaceChildren(card);
}

// === 初始化与交互控制器 ===
const audio = byId("v41-audio");
const playBtn = byId("v41-play");
const prevBtn = byId("v41-prev");
const nextBtn = byId("v41-next");
const seekInput = byId("v41-seek");
const elapsedOut = byId("v41-elapsed");
const durationSpan = byId("v41-duration");
const cueProgress = byId("v41-cue-progress");
const roleBadge = byId("v41-role-badge");
const captionText = byId("v41-caption-text");
const stepChip = byId("v41-step-chip");
const rateSelect = byId("v41-rate");
const voiceBtn = byId("v41-voice");
const stepModeBtn = byId("v41-step-mode");
const stepNextBtn = byId("v41-step-next");
const fullscreenBtn = byId("v41-fullscreen");
const audioStatus = byId("v41-audio-status");
const chaptersNav = byId("v41-chapters");
const directoryDialog = byId("v41-directory");
const themeBtn = byId("v41-btn-theme");
const stage = byId("v41-stage");
const simBanner = byId("v41-sim-banner");
const directorOverlayHost = byId("v41-director-overlay");
const closingLayer = byId("v41-closing-layer");

// 挂载三端顶栏 AI 演示头像
const DURATION_LABEL = formatClock(Math.round(V41_DURATION_SEC));
byId("v41-av-cust").src = V41_AVATARS.customer;
byId("v41-av-staff").src = V41_AVATARS.staff;
byId("v41-av-ai").src = V41_AVATARS.ai;
seekInput.max = String(V41_DURATION_SEC);
durationSpan.textContent = DURATION_LABEL;

// 构建顶部 8 幕导航按钮
const chapterButtons = V41_CHAPTERS.map((ch) => {
  const btn = el("button", "v41-ch-btn", `${String(ch.index + 1).padStart(2, "0")} ${ch.shortTitle}`);
  btn.type = "button";
  btn.title = ch.title;
  btn.addEventListener("click", () => jumpTo(ch.startSec));
  chaptersNav.append(btn);
  return btn;
});

// 构建目录弹窗
const dirChapterButtons = [];
const dirBody = byId("v41-dir-body");
for (const part of V41_PARTS) {
  const section = el("section", "v41-dir-part");
  section.append(el("h3", "", part.title));
  const list = el("div", "v41-dir-list");
  for (const idx of part.chapterIndices) {
    const ch = V41_CHAPTERS[idx];
    if (!ch) continue;
    const item = el("button", "v41-dir-item");
    item.type = "button";
    const top = el("div", "v41-dir-item-top");
    top.append(el("span", "", ch.title), el("span", "num", formatClock(ch.startSec)));
    item.append(top, el("small", "", ch.focusLabel));
    item.addEventListener("click", () => {
      directoryDialog.close();
      jumpTo(ch.startSec);
    });
    list.append(item);
    dirChapterButtons[idx] = item;
  }
  section.append(list);
  dirBody.append(section);
}

// 构建 @ 四助手菜单静态项
const mentionNodes = new Map();
const mentionList = byId("v41-mention-list");
for (const [name, desc] of MENTION_AGENTS) {
  const box = el("div", "v41-mention-item");
  box.append(el("b", "", `@${name}`), el("small", "", desc));
  mentionList.append(box);
  mentionNodes.set(name, box);
}

let currentTime = parseInitialTime();
let isPlaying = false;
let isEnded = false;
let playbackRate = 1;
let voiceEnabled = true;
let stepMode = false;
let audioAvailable = false;
let audioReady = false;
let audioSettled = false;
let silentFallback = false;
let clockStartPerf = 0;
let clockBaseTime = currentTime;
let rafId = 0;
let audioInitPromise = null;

// 渲染去重签名缓存
const lastSig = {
  chapter: -1,
  cue: -1,
  cust: "",
  staff: "",
  mgr: "",
  ov: "",
  closing: "",
};

function updateAudioStatus(text, isSilent = false) {
  audioStatus.textContent = text;
  audioStatus.classList.toggle("is-silent", isSilent);
}

function syncPlayButton() {
  if (isPlaying) {
    playBtn.textContent = "暂停";
  } else if (isEnded || currentTime >= V41_DURATION_SEC - 0.01) {
    playBtn.textContent = "重播";
  } else if (currentTime > 0.05) {
    playBtn.textContent = "继续";
  } else {
    playBtn.textContent = "开始演播";
  }
}

function applyPaneFocus(paneKey, focusPane, pulsePane) {
  const node = byId(`v41-col-${paneKey}`);
  if (!node) return;
  const focused = focusPane === paneKey;
  const dimmed = focusPane !== "all" && focusPane !== paneKey;
  node.classList.toggle("is-focus", focused);
  node.classList.toggle("is-dim", dimmed);
  node.classList.toggle("is-pulse", pulsePane === paneKey);
}

function render(timeSec) {
  const st = computeTheaterState(timeSec);
  currentTime = st.timeSec;
  isEnded = currentTime >= V41_DURATION_SEC - 0.01;

  // 顶栏 8 幕高亮 & 目录同步
  if (lastSig.chapter !== st.chapterIndex) {
    lastSig.chapter = st.chapterIndex;
    chapterButtons.forEach((btn, i) => {
      btn.classList.toggle("is-curr", i === st.chapterIndex);
      btn.classList.toggle("is-past", i < st.chapterIndex);
      btn.classList.toggle("is-future", i > st.chapterIndex);
      btn.setAttribute("aria-current", i === st.chapterIndex ? "step" : "false");
    });
    dirChapterButtons.forEach((btn, i) => {
      if (btn) btn.classList.toggle("is-curr", i === st.chapterIndex);
    });
    prevBtn.disabled = st.chapterIndex <= 0;
    nextBtn.disabled = st.chapterIndex >= V41_CHAPTERS.length - 1;
  }

  // 底部字幕
  if (lastSig.cue !== st.cueIndex) {
    lastSig.cue = st.cueIndex;
    roleBadge.dataset.role = st.cue.role;
    roleBadge.textContent = st.cue.roleLabel;
    captionText.textContent = st.cue.text;
  }
  cueProgress.value = Number.isFinite(st.cueProgress) ? st.cueProgress : 0;
  stepChip.textContent = `#${String(st.stepNo).padStart(2, "0")}/26`;
  const elapsedLabel = isEnded ? DURATION_LABEL : formatClock(currentTime);
  elapsedOut.textContent = elapsedLabel;
  if (document.activeElement !== seekInput) {
    seekInput.value = String(currentTime);
  }
  seekInput.setAttribute("aria-valuetext", `${elapsedLabel} / ${DURATION_LABEL}`);

  // 三端焦点与因果脉冲
  applyPaneFocus("customer", st.focusPane, st.pulsePane);
  applyPaneFocus("staff", st.focusPane, st.pulsePane);
  applyPaneFocus("manager", st.focusPane, st.pulsePane);

  // 左栏：客户端
  const custSig = JSON.stringify([st.stageIndex, st.stepNo, st.customer]);
  if (lastSig.cust !== custSig) {
    lastSig.cust = custSig;
    const stageName = STAGE_LABELS[st.stageIndex] || "接报案";
    byId("v41-cust-stage-text").textContent = `阶段 ${st.stageIndex + 1}/7 · ${stageName}`;
    byId("v41-cust-chip").textContent = st.customer.preReport ? "待报案" : st.stepNo >= 26 ? "已结案" : stageName;
    const dots = byId("v41-cust-dots");
    dots.replaceChildren(
      ...STAGE_LABELS.map((_, i) => el("i", i < st.stageIndex ? "is-done" : i === st.stageIndex ? "is-curr" : "")),
    );
    const stream = byId("v41-cust-stream");
    if (st.customer.preReport) {
      stream.replaceChildren(buildPreReportView(st.customer.safetyChecked));
    } else {
      const nodes = st.customer.messages.map((m) => createMessageNode(m, "customer")).filter(Boolean);
      stream.replaceChildren(...nodes);
      stream.scrollTop = stream.scrollHeight;
    }
    document.querySelectorAll("[data-cust-tab]").forEach((t) => {
      t.classList.toggle("is-active", t.dataset.custTab === st.customer.activeTab);
    });
    renderCustomerSheet(byId("v41-cust-sheet"), st.customer.sheet, st.manager.receipts);
  }

  // 中栏：员工端
  const staffSig = JSON.stringify([st.staff, st.manager.fuseHours]);
  if (lastSig.staff !== staffSig) {
    lastSig.staff = staffSig;
    const isInbox = st.staff.mode === "inbox";
    byId("v41-staff-seg-room").classList.toggle("is-active", !isInbox);
    byId("v41-staff-seg-inbox").classList.toggle("is-active", isInbox);
    byId("v41-staff-sub").textContent = st.staff.ananMuted ? "SIM-02 · 安安已静音（人工接管）" : "SIM-02 · 安安协同中";
    const chip = byId("v41-staff-state-chip");
    chip.textContent = st.staff.ananMuted ? "人工接管" : isInbox ? "待办排序" : "协同中";
    chip.className = `v41-head-chip ${st.staff.ananMuted ? "is-warn" : "is-staff"}`;
    byId("v41-staff-sla").textContent =
      st.manager.fuseHours >= 24
        ? "三级熔断：L3 >24h 上报督办"
        : st.manager.fuseHours >= 18
          ? "三级熔断：L2 18h 红色预警"
          : st.manager.fuseHours >= 3
            ? "三级熔断：L1 3h 橙色提醒"
            : "首次响应 SLA：正常";

    const sStream = byId("v41-staff-stream");
    const nbaHost = byId("v41-staff-nba");
    sStream.hidden = isInbox;
    nbaHost.hidden = !isInbox;

    if (isInbox) {
      nbaHost.replaceChildren(
        ...V41_NBA_CASES.map((c) => {
          const levelCls = c.level === "critical" ? " is-critical" : c.level === "high" ? " is-high" : "";
          const selCls = c.id === st.staff.selectedCaseId ? " is-selected" : "";
          const item = el("div", `v41-nba-item${levelCls}${selCls}`);
          const top = el("div", "v41-nba-top");
          const badgeCls = c.level === "critical" ? " is-danger" : c.level === "high" ? " is-warn" : "";
          top.append(el("span", "", c.title), el("span", `v41-head-chip${badgeCls}`, c.badge));
          const meta = el("div", "v41-nba-meta");
          meta.append(el("span", "", c.meta), el("span", "", "进入专属群 →"));
          item.append(top, meta);
          return item;
        }),
      );
    } else {
      const nodes = st.staff.messages.map((m) => createMessageNode(m, "staff")).filter(Boolean);
      if (st.staff.draftIntercept) {
        const box = el("div", "v41-intercept-box");
        box.append(
          el("strong", "", `⚠ ${st.staff.draftIntercept.reason}`),
          el("div", "", `已阻断草稿：「${st.staff.draftIntercept.text}」`),
        );
        nodes.push(box);
      }
      if (!nodes.length) {
        nodes.push(el("div", "v41-sys-pill", "等待客户确认安全并提交报案…"));
      }
      sStream.replaceChildren(...nodes);
      sStream.scrollTop = sStream.scrollHeight;
    }

    // 提案胶囊
    const layer1 = byId("v41-staff-layer1");
    if (st.staff.proposalPill && !isInbox) {
      const pill = el("div", "v41-proposal-pill");
      pill.append(
        el("span", "v41-prop-dot"),
        el("span", "v41-prop-title", "L2 推修合作网点提案待审批（四档改写）"),
        el("span", "v41-prop-cta", "审阅 ›"),
      );
      layer1.replaceChildren(pill);
    } else {
      layer1.replaceChildren();
    }
    byId("v41-prop-badge").hidden = st.staff.proposalStatus !== "pending";

    // @ 四助手浮层
    const mPop = byId("v41-staff-mention-pop");
    mPop.hidden = !st.staff.mentionOpen || isInbox;
    for (const [name, box] of mentionNodes) {
      box.classList.toggle("is-active", st.staff.mentionHighlight === name);
    }

    document.querySelectorAll("[data-staff-tab]").forEach((t) => {
      t.classList.toggle("is-active", t.dataset.staffTab === st.staff.activeTab);
    });
    renderStaffSheet(byId("v41-staff-sheet"), st.staff.sheet);
  }

  // 右栏：管理 + AI 决策透视
  byId("v41-stopwatch").textContent = st.manager.stopwatchText;
  const mgrSig = JSON.stringify([st.stepNo, st.staff.ananMuted, st.manager]);
  if (lastSig.mgr !== mgrSig) {
    lastSig.mgr = mgrSig;
    renderManagerPane(byId("v41-mgr-pane"), st);
  }

  // 模拟推进水印与导演浮层
  simBanner.hidden = !st.manager.simWatermark;
  if (st.manager.simWatermark) {
    simBanner.textContent = `[模拟推进 +${st.manager.fuseHours}h · ${st.manager.fuseStatus} · 仅供演示，不计入真实考核]`;
  }
  const ovSig = JSON.stringify(st.directorOverlay);
  if (lastSig.ov !== ovSig) {
    lastSig.ov = ovSig;
    renderDirectorOverlay(directorOverlayHost, st.directorOverlay);
  }

  // 第 08 幕管理总控与收尾定格卡片
  const closeSig = JSON.stringify([st.closingCard, st.directorOverlay]);
  if (lastSig.closing !== closeSig) {
    lastSig.closing = closeSig;
    renderClosingLayer(closingLayer, st.closingCard, st.directorOverlay);
    const soften = Boolean(st.closingCard && st.closingCard.phase !== "finale");
    stage.classList.toggle("is-softened", soften);
  }

  syncPlayButton();
}

function useAudioClock() {
  return audioAvailable && audioReady && !silentFallback && voiceEnabled;
}

function syncAudioRateAndMute() {
  audio.playbackRate = playbackRate;
  audio.muted = !voiceEnabled;
}

function stopPlayback(markEnded = false) {
  isPlaying = false;
  if (markEnded) isEnded = true;
  cancelAnimationFrame(rafId);
  audio.pause();
  syncPlayButton();
}

function tick() {
  if (!isPlaying) return;
  let nextT;
  if (useAudioClock() && !audio.paused && !audio.seeking) {
    nextT = Number.isFinite(audio.currentTime) ? audio.currentTime : currentTime;
  } else {
    nextT = clockBaseTime + ((performance.now() - clockStartPerf) * playbackRate) / 1000;
  }

  if (stepMode) {
    const activeCue = V41_CUES[Math.max(0, lastSig.cue)] || V41_CUES[0];
    if (nextT >= activeCue.stopSec && currentTime < activeCue.stopSec) {
      render(activeCue.stopSec);
      stopPlayback(activeCue.index >= TOTAL_CUES - 1);
      return;
    }
  }

  if (nextT >= V41_DURATION_SEC) {
    render(V41_DURATION_SEC);
    stopPlayback(true);
    return;
  }

  render(nextT);
  rafId = requestAnimationFrame(tick);
}

function resetSilentClock() {
  clockStartPerf = performance.now();
  clockBaseTime = currentTime;
}

function degradeToSilent(reasonText = "无音轨 · 字幕演播") {
  audioAvailable = false;
  audioReady = false;
  silentFallback = true;
  audioSettled = true;
  audio.pause();
  updateAudioStatus(reasonText, true);
}

async function initAudio() {
  if (audioInitPromise) return audioInitPromise;
  audioInitPromise = (async () => {
    try {
      const res = await fetch("api/health", {
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
      });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && ct.includes("application/json")) {
        const data = await res.json();
        if (data?.v41AudioAvailable === false) {
          degradeToSilent("无音轨 · 字幕演播");
          return false;
        }
      }
    } catch {
      // 离线或无健康检查接口时回退尝试加载本地相对音轨，由 error 事件接管降级。
    }
    if (!audio.getAttribute("src")) {
      audio.src = V41_AUDIO_FILE;
    }
    audioSettled = true;
    return true;
  })().catch(() => {
    degradeToSilent("无音轨 · 字幕演播");
    return false;
  });
  return audioInitPromise;
}

async function startPlayback() {
  if (isPlaying) return;
  if (isEnded || currentTime >= V41_DURATION_SEC - 0.01) {
    currentTime = 0;
    isEnded = false;
    if (audioAvailable && audioReady && Number.isFinite(audio.duration)) {
      audio.currentTime = 0;
    }
    render(0);
  }

  if (!audioSettled) {
    await initAudio();
  }

  isPlaying = true;
  resetSilentClock();
  syncPlayButton();

  if (!silentFallback && voiceEnabled && audio.getAttribute("src")) {
    syncAudioRateAndMute();
    if (audioReady && Math.abs(audio.currentTime - currentTime) > 0.2 && Number.isFinite(audio.duration)) {
      audio.currentTime = Math.min(currentTime, audio.duration);
    }
    try {
      await audio.play();
      updateAudioStatus(`录制配音 · ${playbackRate}×`, false);
    } catch {
      if (!isPlaying) return;
      silentFallback = true;
      updateAudioStatus("无音轨 · 字幕演播", true);
      resetSilentClock();
    }
  } else if (!voiceEnabled) {
    updateAudioStatus(`静音字幕 · ${playbackRate}×`, true);
  } else if (silentFallback) {
    updateAudioStatus("无音轨 · 字幕演播", true);
  }

  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
}

function jumpTo(seconds) {
  const clamped = Math.min(V41_DURATION_SEC, Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  currentTime = clamped;
  isEnded = clamped >= V41_DURATION_SEC - 0.01;
  seekInput.value = String(clamped);
  if (audioAvailable && audioReady && Number.isFinite(audio.duration)) {
    audio.currentTime = Math.min(clamped, audio.duration);
  }
  resetSilentClock();
  render(clamped);
}

function moveChapter(delta) {
  const st = computeTheaterState(currentTime);
  const targetIdx = Math.min(V41_CHAPTERS.length - 1, Math.max(0, st.chapterIndex + delta));
  jumpTo(V41_CHAPTERS[targetIdx].startSec);
}

function syncThemeUi() {
  const isDark = document.documentElement.classList.contains("theme-dark");
  themeBtn.setAttribute("aria-pressed", String(isDark));
  themeBtn.textContent = isDark ? "浅色极简" : "投影暗场";
}

// === 音频事件 ===
audio.addEventListener("loadedmetadata", () => {
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
    degradeToSilent("无音轨 · 字幕演播");
    return;
  }
  audioAvailable = true;
  audioReady = true;
  silentFallback = false;
  syncAudioRateAndMute();
  if (currentTime > 0) {
    audio.currentTime = Math.min(currentTime, audio.duration);
  }
  updateAudioStatus(voiceEnabled ? `音轨就绪 · ${playbackRate}×` : `静音字幕 · ${playbackRate}×`, !voiceEnabled);
});

audio.addEventListener("canplay", () => {
  if (silentFallback) return;
  audioAvailable = true;
  audioReady = true;
  updateAudioStatus(voiceEnabled ? `音轨就绪 · ${playbackRate}×` : `静音字幕 · ${playbackRate}×`, !voiceEnabled);
});

audio.addEventListener("error", () => {
  degradeToSilent("无音轨 · 字幕演播");
  if (isPlaying) resetSilentClock();
});

audio.addEventListener("ended", () => {
  render(V41_DURATION_SEC);
  stopPlayback(true);
});

// === 控件绑定 ===
playBtn.addEventListener("click", () => {
  if (isPlaying) stopPlayback(false);
  else void startPlayback();
});

prevBtn.addEventListener("click", () => moveChapter(-1));
nextBtn.addEventListener("click", () => moveChapter(1));

seekInput.addEventListener("input", () => {
  jumpTo(Number.parseFloat(seekInput.value));
});

rateSelect.addEventListener("change", () => {
  const val = Number.parseFloat(rateSelect.value);
  playbackRate = Number.isFinite(val) ? val : 1;
  syncAudioRateAndMute();
  resetSilentClock();
  if (silentFallback) {
    updateAudioStatus(`无音轨 · 字幕演播（${playbackRate}×）`, true);
  } else if (!voiceEnabled) {
    updateAudioStatus(`静音字幕 · ${playbackRate}×`, true);
  } else if (audioReady) {
    updateAudioStatus(`${isPlaying ? "录制配音" : "音轨就绪"} · ${playbackRate}×`, false);
  }
});

voiceBtn.addEventListener("click", () => {
  voiceEnabled = !voiceEnabled;
  voiceBtn.setAttribute("aria-pressed", String(voiceEnabled));
  voiceBtn.textContent = voiceEnabled ? "配音开" : "配音关";
  syncAudioRateAndMute();
  if (!voiceEnabled) {
    audio.pause();
    resetSilentClock();
    updateAudioStatus(`静音字幕 · ${playbackRate}×`, true);
  } else if (audioAvailable && audioReady && !silentFallback) {
    updateAudioStatus(`${isPlaying ? "录制配音" : "音轨就绪"} · ${playbackRate}×`, false);
    if (isPlaying) {
      if (Number.isFinite(audio.duration)) audio.currentTime = Math.min(currentTime, audio.duration);
      void audio.play().catch(() => {
        silentFallback = true;
        updateAudioStatus("无音轨 · 字幕演播", true);
        resetSilentClock();
      });
    }
  } else {
    updateAudioStatus("无音轨 · 字幕演播", true);
  }
});

stepModeBtn.addEventListener("click", () => {
  stepMode = !stepMode;
  stepModeBtn.setAttribute("aria-pressed", String(stepMode));
  stepModeBtn.textContent = stepMode ? "退出步进" : "步进";
  stepNextBtn.hidden = !stepMode;
  if (stepMode) stopPlayback(false);
});

stepNextBtn.addEventListener("click", () => {
  stopPlayback(false);
  const st = computeTheaterState(currentTime);
  const nextCue = V41_CUES[st.cueIndex + 1];
  if (nextCue) {
    jumpTo(nextCue.startSec);
  } else {
    jumpTo(V41_DURATION_SEC);
  }
});

fullscreenBtn.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    updateAudioStatus("当前浏览器不支持全屏", silentFallback);
  }
});

byId("v41-btn-catalog").addEventListener("click", () => directoryDialog.showModal());
byId("v41-dir-close").addEventListener("click", () => directoryDialog.close());
directoryDialog.addEventListener("click", (event) => {
  if (event.target === directoryDialog) directoryDialog.close();
});

themeBtn.addEventListener("click", () => {
  document.documentElement.classList.toggle("theme-dark");
  syncThemeUi();
});
if (typeof MutationObserver === "function") {
  const observer = new MutationObserver(syncThemeUi);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
}

document.querySelectorAll("[data-mobile-pane]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const pane = btn.dataset.mobilePane;
    stage.dataset.mobileActive = pane;
    document.querySelectorAll("[data-mobile-pane]").forEach((other) => {
      const active = other === btn;
      other.classList.toggle("is-active", active);
      other.setAttribute("aria-selected", String(active));
    });
  });
});

document.addEventListener("keydown", (event) => {
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.isComposing ||
    directoryDialog.open ||
    document.getElementById("director-console")?.open ||
    event.target.closest("input,select,textarea,summary")
  ) {
    return;
  }
  if (event.code === "Space" && !event.target.closest("a,button:focus-visible")) {
    event.preventDefault();
    if (isPlaying) stopPlayback(false);
    else void startPlayback();
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    moveChapter(-1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    moveChapter(1);
  } else if (event.code === "KeyF") {
    fullscreenBtn.click();
  }
});

window.addEventListener("pagehide", () => stopPlayback(false));

// 首帧渲染（支持 ?t=<sec> / #t=<sec>）+ 探测音轨 + 挂载 ⌘K 导演台
syncThemeUi();
render(currentTime);
void initAudio();
mountDirectorConsole({ readOnlyStage: true });
