// 车险理赔管家 V4.1 路演舞台 · 确定性渲染引擎（幕 08–11 像素级对齐桌面交互原型；零 inline style / 零 inline script）
import { AVATARS, CORE_SLOGAN, PROPOSAL_STYLES, ROLE_META, STEP_SHORT, SYNTH_BILL, TEAM_MEMBERS } from "./v4.1-show-data.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "dataset" && typeof v === "object") {
      for (const [dk, dv] of Object.entries(v)) {
        if (dv !== null && dv !== undefined && dv !== false) node.dataset[dk] = String(dv);
      }
    } else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" || typeof child === "number" ? String(child) : child);
  }
  return node;
}

function s(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child) node.append(child);
  }
  return node;
}

function svgDataUri(svgMarkup) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgMarkup);
}

// 合成地库示例照片（纯矢量无外部依赖，对齐原型 .photo-card 比例 210×92）
const SYNTH_PHOTOS = {
  panorama: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 210 92">
    <rect width="210" height="92" fill="#DCE4EC"/>
    <rect x="0" y="58" width="210" height="34" fill="#9AA7B5"/>
    <rect x="162" y="14" width="24" height="50" rx="2" fill="#5D6773"/>
    <rect x="162" y="42" width="24" height="10" fill="#E5C158"/>
    <rect x="30" y="34" width="124" height="34" rx="10" fill="#EEF2F6"/>
    <rect x="34" y="42" width="18" height="8" rx="3" fill="#C9342B"/>
    <rect x="74" y="52" width="36" height="10" rx="2" fill="#0B5CAD"/>
    <text x="92" y="60" fill="#fff" font-size="6.5" font-family="sans-serif" text-anchor="middle">合成02</text>
    <text x="8" y="14" font-size="9" fill="#1D1D1F" font-family="sans-serif">合成图 · 车库斜角全景</text>
  </svg>`),
  glare: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 210 92">
    <rect width="210" height="92" fill="#DCE4EC"/>
    <rect x="18" y="24" width="174" height="52" rx="14" fill="#9AA7B5"/>
    <rect x="34" y="34" width="46" height="22" rx="6" fill="#C9342B" opacity=".82"/>
    <circle cx="132" cy="40" r="24" fill="#FFFFFF" opacity=".86"/>
    <circle cx="132" cy="40" r="18" fill="none" stroke="#C9342B" stroke-width="2" stroke-dasharray="4 3"/>
    <text x="10" y="15" font-size="9" fill="#48484A" font-family="sans-serif">合成图 · 尾灯近照（强反光）</text>
  </svg>`),
  clear: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 210 92">
    <rect width="210" height="92" fill="#E3EFE8"/>
    <rect x="18" y="24" width="174" height="52" rx="14" fill="#7D8C9B"/>
    <rect x="34" y="34" width="46" height="22" rx="6" fill="#C9342B"/>
    <path d="M84 48 L128 48" stroke="#FFFFFF" stroke-width="2" stroke-dasharray="4 3"/>
    <text x="10" y="15" font-size="9" fill="#0A8754" font-family="sans-serif">合成图 · 尾灯清晰补拍 ✓</text>
  </svg>`),
};

// iOS 状态栏图标 SVG（对齐桌面原型）
function makeStatusIcons() {
  return h("span", { class: "ios-icons" },
    s("svg", { viewBox: "0 0 16 12", fill: "currentColor" },
      s("rect", { x: 1, y: 8, width: 2.4, height: 3.5, rx: 0.7 }),
      s("rect", { x: 4.6, y: 6, width: 2.4, height: 5.5, rx: 0.7 }),
      s("rect", { x: 8.2, y: 3.5, width: 2.4, height: 8, rx: 0.7 }),
      s("rect", { x: 11.8, y: 1, width: 2.4, height: 10.5, rx: 0.7 }),
    ),
    s("svg", { viewBox: "0 0 16 12", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round" },
      s("path", { d: "M1.5 4.2a9.5 9.5 0 0 1 13 0" }),
      s("path", { d: "M4.2 7a5.8 5.8 0 0 1 7.6 0" }),
      s("circle", { cx: 8, cy: 10, r: 1.1, fill: "currentColor", stroke: "none" }),
    ),
    s("svg", { viewBox: "0 0 22 12", class: "ios-bat" },
      s("rect", { x: 1, y: 1.5, width: 17.5, height: 9, rx: 2.4, fill: "none", stroke: "currentColor", "stroke-width": 1.3, opacity: 0.55 }),
      s("rect", { x: 2.8, y: 3.2, width: 13.8, height: 5.6, rx: 1.2, fill: "currentColor" }),
      s("path", { d: "M19.8 4.2v3.6a1.1 1.1 0 0 0 0-3.6z", fill: "currentColor", opacity: 0.55 }),
    ),
  );
}

// 底栏 4 图标 SVG（严格对齐桌面原型）
function tabIcon(kind) {
  if (kind === "chat") {
    return s("svg", { viewBox: "0 0 24 24" }, s("path", { d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" }));
  }
  if (kind === "progress") {
    return s("svg", { viewBox: "0 0 24 24" }, s("circle", { cx: 12, cy: 12, r: 9 }), s("path", { d: "M12 7v5l3 2" }));
  }
  if (kind === "bill") {
    return s("svg", { viewBox: "0 0 24 24" }, s("path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }), s("path", { d: "M14 2v6h6M8 13h8M8 17h5" }));
  }
  if (kind === "handover") {
    return s("svg", { viewBox: "0 0 24 24" }, s("circle", { cx: 12, cy: 8, r: 4 }), s("path", { d: "M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6" }));
  }
  if (kind === "proposal") {
    return s("svg", { viewBox: "0 0 24 24" }, s("path", { d: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" }));
  }
  if (kind === "workorder") {
    return s("svg", { viewBox: "0 0 24 24" }, s("rect", { x: 4, y: 4, width: 16, height: 16, rx: 3 }), s("path", { d: "M8 10h8M8 14h5" }));
  }
  return s("svg", { viewBox: "0 0 24 24" },
    s("circle", { cx: 6, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }),
    s("circle", { cx: 12, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }),
    s("circle", { cx: 18, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }),
  );
}

const STAGE_LABELS = ["接报案", "入群接待", "查勘取证", "定损推修", "理算核赔", "到账回执", "结案回访"];
const STEP_GROUPS = [
  { label: "1-9", from: 1, to: 9 },
  { label: "10-18", from: 10, to: 18 },
  { label: "19-26", from: 19, to: 26 },
];

// 26 步里程碑与聚焦映射（幕 08–11）
const BEAT_META = {
  intro3: { stepNo: 0, stage: 0, focus: "all" },
  report: { stepNo: 1, stage: 0, focus: "customer" },
  greet: { stepNo: 2, stage: 0, focus: "manager" },
  askPhoto: { stepNo: 4, stage: 1, focus: "customer" },
  photoGuide: { stepNo: 6, stage: 2, focus: "manager" },
  upload: { stepNo: 7, stage: 2, focus: "customer" },
  glare: { stepNo: 8, stage: 2, focus: "customer" },
  rephoto: { stepNo: 9, stage: 2, focus: "customer" },
  passPhoto: { stepNo: 10, stage: 2, focus: "manager" },
  latency: { stepNo: 12, stage: 3, focus: "manager" },
  focusStaff: { stepNo: 12, stage: 3, focus: "staff" },
  inbox: { stepNo: 13, stage: 3, focus: "staff" },
  atMenu: { stepNo: 13, stage: 3, focus: "staff" },
  internalCard: { stepNo: 14, stage: 3, focus: "staff" },
  proposalSheet: { stepNo: 15, stage: 3, focus: "staff" },
  complianceLock: { stepNo: 15, stage: 3, focus: "staff" },
  proposalSent: { stepNo: 16, stage: 3, focus: "all" },
  dispute: { stepNo: 18, stage: 4, focus: "customer" },
  r4Lock: { stepNo: 19, stage: 4, focus: "manager" },
  takeover: { stepNo: 20, stage: 4, focus: "staff" },
  clock: { stepNo: 21, stage: 4, focus: "manager" },
  bill: { stepNo: 22, stage: 5, focus: "customer" },
  triState: { stepNo: 23, stage: 5, focus: "manager" },
  paid: { stepNo: 24, stage: 5, focus: "customer" },
  rating: { stepNo: 26, stage: 6, focus: "all" },
  credits: { stepNo: 26, stage: 6, focus: "all" },
};

const NBA_CASES = [
  { id: "SIM-08", title: "08 · 投诉升级与人工接手", meta: "等待首次人工回应 · 74s", level: "critical", badge: "L3 优先" },
  { id: "SIM-02", title: "02 · 地库倒车碰柱（当前）", meta: "安安协同中 · 含待批提案", level: "high", badge: "当前案" },
  { id: "SIM-07", title: "07 · 等待反馈约定临期", meta: "距下次反馈剩余 03:20", level: "high", badge: "约定预警" },
  { id: "SIM-06", title: "06 · 账单扣减异议", meta: "客户申请白话复核", level: "normal", badge: "待核对" },
  { id: "SIM-04", title: "04 · 申请到场查勘", meta: "常规推进中", level: "normal", badge: "处理中" },
];

const ALL_PHONE_BEATS = Object.keys(BEAT_META);
const beatRank = (beat) => ALL_PHONE_BEATS.indexOf(beat);

function fmtHeader(scene) {
  return h("div", { class: "k-head" },
    h("span", { class: "k-eyebrow" }, `${scene.no} · ${scene.partLabel}`),
    h("h1", { class: "k-title" }, scene.title),
    h("span", { class: "k-badge" }, scene.badge),
  );
}

// === 幕 00：开场封面 ===
function renderS00({ cue, elapsedRatio }) {
  const isMembers = cue.beat === "members";
  const litIdx = isMembers ? Math.min(7, Math.floor(elapsedRatio * 8.4)) : 8;
  return h("section", { class: "k-canvas k-cover" },
    h("div", { class: "k-cover-pill" },
      h("span", { class: "k-dot-live" }),
      "黑客松 · 第二组作品汇报",
    ),
    h("h1", { class: "k-cover-title" }, "车险理赔管家"),
    h("p", { class: "k-cover-sub" }, `基于人工智能的理赔服务管家 · ${CORE_SLOGAN}`),
    h("div", { class: "k-team-grid", dataset: { beat: cue.beat } },
      ...TEAM_MEMBERS.map((name, i) =>
        h("div", {
          class: `k-member ${i === litIdx ? "is-lit" : i < litIdx ? "is-done" : ""}`,
        },
          h("span", { class: "k-member-idx num" }, String(i + 1).padStart(2, "0")),
          h("span", { class: "k-member-name" }, name),
        )
      ),
    ),
    h("div", { class: `k-cover-preview ${cue.beat === "tagline" ? "is-visible" : ""}` },
      h("div", { class: "k-mini-phones", "aria-hidden": "true" },
        h("span", { class: "k-mini-phone is-cust" }, "客户侧创新"),
        h("span", { class: "k-mini-phone is-staff" }, "管理侧辅助"),
        h("span", { class: "k-mini-phone is-mgr" }, "场景延展沉淀"),
      ),
      h("p", { class: "k-cover-note" }, "全程示例/合成数据演练 · 12 幕 6 分钟 · 1:1 复刻最新版三端交互原型"),
    ),
  );
}

// === 幕 01：客户在等什么 ===
function renderS01({ scene, cue }) {
  const resolved = cue.beat === "vision";
  const bubbles = resolved
    ? [["全景已保留", "无需整套重拍"], ["专属管家接棒", "全程有人跟进"], ["预计明日交车", "进度随时可查"]]
    : [["照片清不清？", "反光要不要重拍"], ["现在谁在办？", "换人还得重讲"], ["明天能用车吗？", "悬着心干等消息"]];

  return h("section", { class: "k-canvas" },
    fmtHeader(scene),
    h("div", { class: "k-split" },
      h("div", { class: "k-split-copy" },
        h("p", { class: "k-lead" }, "修车只要半天，"),
        h("p", { class: "k-lead is-accent" }, resolved ? "每一步都有人回应。" : "干等却最煎熬。"),
        h("p", { class: "k-desc" }, "客户最担心的不是小刮擦本身，而是拍完照没人回、换了人还得从头讲一遍。"),
        h("div", { class: `k-callout-box ${resolved ? "is-green" : ""}` },
          h("span", { class: "k-callout-label" }, resolved ? "核心 Slogan · 服务愿景" : "核心痛点"),
          h("strong", {}, resolved ? `${CORE_SLOGAN}——从第一次联系到最后一笔回执，每一步都有人回应。` : "把「不知道谁管、不知道到哪步」的黑盒等待，变成即时确定性。"),
        ),
      ),
      h("div", { class: `k-split-visual ${resolved ? "is-resolved" : ""}` },
        h("div", { class: "k-tilt-phone" },
          h("div", { class: "k-tilt-island" }),
          h("div", { class: "k-tilt-head" },
            h("span", { class: "k-tilt-dot" }),
            resolved ? "车险理赔专属群 · 在线" : "地库刮擦报案 · 等待回应",
          ),
          h("img", { class: "k-tilt-img", src: resolved ? SYNTH_PHOTOS.clear : SYNTH_PHOTOS.glare, alt: "地库尾灯合成示例图" }),
          h("div", { class: "k-tilt-status" },
            resolved ? "安安已接住 · 专属管家跟进中" : "已上传 2 张示例照片 · 等待确认…",
          ),
        ),
        h("div", { class: "k-float-stack" },
          ...bubbles.map(([title, sub], idx) =>
            h("div", { class: `k-float-chip chip-${idx} ${resolved ? "is-green" : "is-anxious"}` },
              h("strong", {}, title),
              h("span", {}, sub),
            )
          ),
        ),
      ),
    ),
  );
}

// === 幕 02：一张照片背后的共创 ===
function renderS02({ scene, cue }) {
  const showMission = cue.beat === "mission" || cue.beat === "boundary";
  const showBoundary = cue.beat === "boundary";
  const roles = ["客服", "查勘", "定损", "流程", "品质"];

  return h("section", { class: "k-canvas" },
    fmtHeader(scene),
    h("div", { class: "k-flow-top" },
      h("div", { class: "k-card k-photo-card" },
        h("span", { class: "k-tag is-warn" }, "起点 · 一张反光近照"),
        h("img", { class: "k-card-img", src: SYNTH_PHOTOS.glare, alt: "尾灯反光近照合成示例" }),
        h("p", { class: "k-muted" }, "全景其实够用，客户却最怕被要求整套重拍。"),
      ),
      h("div", { class: "k-arrow", "aria-hidden": "true" }, "→"),
      h("div", { class: "k-card k-roles-card" },
        h("span", { class: "k-tag is-staff" }, "五岗位 · 两端同案走查"),
        h("div", { class: "k-role-chips" }, ...roles.map((r) => h("span", { class: "k-role-chip" }, r))),
        h("p", { class: "k-muted" }, "对照同一案例，从客户与员工两端逐条拆清责任与凭证。"),
      ),
      h("div", { class: "k-arrow", "aria-hidden": "true" }, "→"),
      h("div", { class: "k-dual-lists" },
        h("div", { class: "k-mini-card is-cust" },
          h("strong", {}, "客户清单（绿）"),
          h("span", {}, "只补 1 张避开反光的尾灯近照，其余免重复提交。"),
        ),
        h("div", { class: "k-mini-card is-staff" },
          h("strong", {}, "内部清单（蓝）"),
          h("span", {}, "历史影像核验、工单与复核依据由公司内部协同调取。"),
        ),
      ),
    ),
    h("div", { class: `k-mission-bar ${showMission ? "is-lit" : "is-dim"}` },
      h("span", { class: "k-mission-tag" }, "项目使命"),
      h("div", { class: "k-mission-shift" },
        h("span", { class: "k-shift-from" }, "客户催着办"),
        h("span", { class: "k-shift-arrow" }, "━━▶"),
        h("strong", { class: "k-shift-to" }, "公司主动办"),
      ),
    ),
    h("div", { class: `k-boundary-grid ${showBoundary ? "is-lit" : "is-dim"}` },
      h("div", { class: "k-card k-boundary-card is-ai" },
        h("span", { class: "k-tag is-ai" }, "智能体 · AI Agent"),
        h("h2", {}, "传递信息 · 任务 · 责任"),
        h("p", {}, "把案情、补件清单与待办随案件准确送达每个岗位，不越权承诺。"),
      ),
      h("div", { class: "k-card k-boundary-card is-staff" },
        h("span", { class: "k-tag is-staff" }, "相应业务岗位 · 真人"),
        h("h2", {}, "专业判断 · 对客承诺"),
        h("p", {}, "涉及责任判定、金额核定、推修沟通与例外决策，由授权人员负责并全程审计。"),
      ),
    ),
  );
}

// === 幕 03：怎么衡量变好了 ===
function renderS03({ scene, cue }) {
  const showMetrics = cue.beat === "metrics";
  return h("section", { class: "k-canvas" },
    fmtHeader(scene),
    h("div", { class: "k-ruler-stack" },
      h("div", { class: "k-dual-cards" },
        h("div", { class: "k-card k-border-cust is-lit" },
          h("span", { class: "k-tag is-cust" }, "客户视角"),
          h("h2", {}, "少重复说 · 进度随时可查"),
          h("p", {}, "不再换一个窗口讲一遍，知道是谁在办、自己要不要动手。"),
        ),
        h("div", { class: "k-card k-border-staff is-lit" },
          h("span", { class: "k-tag is-staff" }, "专属管家视角"),
          h("h2", {}, "一单看全 · 急单自动浮出"),
          h("p", {}, "打开同一张工单即看上游节点、等待时长与协作凭证。"),
        ),
      ),
      h("div", { class: `k-card k-timeline-card ${showMetrics ? "is-lit" : "is-dim"}` },
        h("span", { class: "k-tag is-ink" }, "把等待拆开来量 · 三个硬时间戳"),
        h("div", { class: "k-t-track" },
          h("div", { class: "k-t-node" }, h("span", { class: "k-t-dot" }, "T1"), h("strong", {}, "客户提出请求"), h("small", {}, "原话与案号入账")),
          h("div", { class: "k-t-line" }),
          h("div", { class: "k-t-node" }, h("span", { class: "k-t-dot" }, "T2"), h("strong", {}, "专属管家认领"), h("small", {}, "超时自动升级提醒")),
          h("div", { class: "k-t-line" }),
          h("div", { class: "k-t-node is-accent" }, h("span", { class: "k-t-dot" }, "T3"), h("strong", {}, "首次说清处理安排"), h("small", {}, "伏笔：60s 实时秒表")),
        ),
      ),
      h("div", { class: `k-score-row ${showMetrics ? "is-lit" : "is-dim"}` },
        ...[["关怀", "有没有主动同步进展"], ["掌控", "清不清楚下一步做什么"], ["速度", "首次有效回应有多快"], ["便捷", "少交几遍、少点几次"]].map(([k, v]) =>
          h("div", { class: "k-score-pill" },
            h("span", { class: "k-stars" }, "★★★★★"),
            h("strong", {}, k),
            h("small", {}, v),
          )
        ),
      ),
    ),
  );
}

// === 幕 04：从一线痛点到双引擎方案 ===
function renderS04({ scene, cue }) {
  const step = cue.beat === "pains" ? 1 : cue.beat === "interviews" ? 2 : 3;
  return h("section", { class: "k-canvas" },
    fmtHeader(scene),
    h("div", { class: "k-funnel" },
      h("div", { class: `k-funnel-col ${step >= 1 ? "is-lit" : ""}` },
        h("span", { class: "k-tag is-danger" }, "① 三大真痛点"),
        ...[["自助错位", "强推自助却不贴合真实事故场景与客群"], ["两头紧、中间空", "报案结案紧盯，中间补件复核成黑洞"], ["风控渗漏", "一线夹在客户催办与合规底线之间"]].map(([t, d]) =>
          h("div", { class: "k-card k-compact" }, h("strong", {}, t), h("p", {}, d))
        ),
      ),
      h("div", { class: "k-arrow", "aria-hidden": "true" }, "→"),
      h("div", { class: `k-funnel-col ${step >= 2 ? "is-lit" : "is-dim"}` },
        h("span", { class: "k-tag is-staff" }, "② 访谈技能化收敛"),
        h("div", { class: "k-card k-kpi-card" },
          h("div", { class: "k-kpi-pair" },
            h("div", {}, h("strong", { class: "num" }, "30"), h("span", {}, "份一线需求")),
            h("div", {}, h("strong", { class: "num" }, "10"), h("span", {}, "份原型草稿")),
          ),
          h("p", { class: "k-muted" }, "WorkBuddy 访谈技能一线回收 · 聚类对齐去伪存真"),
        ),
      ),
      h("div", { class: "k-arrow", "aria-hidden": "true" }, "→"),
      h("div", { class: `k-funnel-col ${step >= 3 ? "is-lit" : "is-dim"}` },
        h("span", { class: "k-tag is-cust" }, "③ 克制双引擎方案"),
        h("div", { class: "k-stack-arch" },
          h("div", { class: "k-layer is-cust" }, h("strong", {}, "客户体验层"), h("span", {}, "只对 1 个界面 · 1 位真人")),
          h("div", { class: "k-layer is-ai" }, h("strong", {}, "国产大模型 · DeepSeek"), h("span", {}, "理解口语 · 组织表达 · 传递温度")),
          h("div", { class: "k-layer is-ink" }, h("strong", {}, "确定性规则引擎（硬闸）"), h("span", {}, "守住资格、金额、话术与权限红线")),
        ),
      ),
    ),
  );
}

// === 幕 05：人定方向，模型分工 ===
function renderS05({ scene, cue }) {
  const pipeLit = cue.beat === "pipeline" || cue.beat === "lock";
  const locked = cue.beat === "lock";
  const tools = [
    ["WorkBuddy", "一线需求采集与访谈", ""],
    ["Codex", "代码实现与自动化测试", ""],
    ["DSH", "协同排查与对抗评审", ""],
    ["Antigravity", "规划探索与文稿编排", ""],
    ["DeepSeek", "线上业务推理锁定", "is-ai-lock"],
    ["Cola / 语音模型", "分角色路演语音合成", ""],
  ];
  return h("section", { class: "k-canvas" },
    fmtHeader(scene),
    h("div", { class: "k-bento-top" },
      h("span", { class: "k-human-badge" }, "人类指挥层"),
      h("strong", {}, "定义业务问题  ·  架构与口径拍板  ·  最终验收签收"),
    ),
    h("div", { class: "k-bento-grid" },
      h("div", { class: "k-card k-matrix-wrap" },
        h("span", { class: "k-tag is-ink" }, "多工具与多模型按长板并行"),
        h("div", { class: "k-matrix" },
          ...tools.map(([name, role, cls]) =>
            h("div", { class: `k-tool-chip ${cls}` }, h("strong", {}, name), h("span", {}, role))
          ),
        ),
      ),
      h("div", { class: `k-card k-pipe-wrap ${pipeLit ? "is-lit" : "is-dim"}` },
        h("span", { class: "k-tag is-staff" }, "工程协作硬轨"),
        h("ol", { class: "k-pipe" },
          h("li", { class: pipeLit ? "is-on" : "" }, h("strong", {}, "任务卡立项"), h("span", {}, "无任务卡不开工，边界先写清")),
          h("li", { class: pipeLit ? "is-on" : "" }, h("strong", {}, "独立分支与 Worktree"), h("span", {}, "并行改动物理隔离，互不踩脚")),
          h("li", { class: locked ? "is-lock" : pipeLit ? "is-on" : "" }, h("strong", {}, "PR 评审与主干保护"), h("span", {}, "自动化检查全绿合并，严禁覆盖主干")),
        ),
      ),
    ),
  );
}

// === 幕 06：手机调度多台电脑 ===
function renderS06({ scene, cue }) {
  const protoLit = cue.beat === "protocol";
  const nodes = [
    ["iMac / Air", "开发 · 评审 · 浏览器走查", "主力开发"],
    ["HA-Windows", "企业微信与桌面兼容验证", "实机验证"],
    ["Mac Mini", "获准发布任务常驻执行", "无人值守"],
    ["VPS", "线上合成演练服务托管", "受控部署"],
  ];
  return h("section", { class: "k-canvas" },
    fmtHeader(scene),
    h("div", { class: "k-topo" },
      h("div", { class: "k-card k-topo-phone" },
        h("span", { class: "k-tag is-staff" }, "随身派工台"),
        h("h2", {}, "iPhone / iPad"),
        h("div", { class: "k-mini-pills" },
          h("span", {}, "Orca 会话调度"),
          h("span", {}, "WorkBuddy 采需求"),
          h("span", {}, "UUYC 远程接管"),
        ),
      ),
      h("div", { class: "k-topo-bridge" },
        h("span", { class: "k-bridge-line" }),
        h("div", { class: "k-tailscale-ring" }, h("strong", {}, "Tailscale"), h("small", {}, "加密内网")),
        h("span", { class: "k-bridge-line" }),
      ),
      h("div", { class: "k-topo-nodes" },
        ...nodes.map(([name, desc, badge]) =>
          h("div", { class: "k-node-card" },
            h("div", { class: "k-node-head" }, h("strong", {}, name), h("span", { class: "k-node-badge" }, badge)),
            h("small", {}, desc),
          )
        ),
      ),
    ),
    h("div", { class: `k-proto-bar ${protoLit ? "is-lit" : "is-dim"}` },
      h("div", { class: "k-proto-side" }, h("span", { class: "k-tag is-staff" }, "派单契约"), h("strong", {}, "目标机器 · 操作边界 · 验收条件")),
      h("span", { class: "k-proto-arrows" }, "⇄"),
      h("div", { class: "k-proto-side" }, h("span", { class: "k-tag is-cust" }, "结果回传"), h("strong", {}, "代码版本 · 测试输出 · 发布回执")),
    ),
  );
}

// === 幕 07：四道质量闸与合成边界 ===
function renderS07({ scene, cue, liveSnapshot }) {
  const g12 = true;
  const g34 = ["gates34", "stats", "boundary"].includes(cue.beat);
  const showStats = ["stats", "boundary"].includes(cue.beat);
  const showBoundary = cue.beat === "boundary";

  const latestSha = liveSnapshot?.lastCiSha ? liveSnapshot.lastCiSha.slice(0, 7) : "d487bd7";
  const latestDeploy = liveSnapshot?.lastDeploy || "2026-12-21";
  const latestTests = Number.isFinite(liveSnapshot?.testCount) ? `${liveSnapshot.testCount} 项测试通过` : "80 个测试集持续护航";

  const shields = [
    ["① 稽核治理闸", "单测 + 架构决策记录把关", g12],
    ["② 规则引擎闸", "回答前硬过闸，模型只读备菜", g12],
    ["③ 安全隔离闸", "密钥留受控端，脱敏扫描 0 命中", g34],
    ["④ 同核异壳", "经审批可平滑对接企业微信侧边栏", g34],
  ];

  return h("section", { class: "k-canvas" },
    fmtHeader(scene),
    h("div", { class: "k-shields" },
      ...shields.map(([title, desc, on]) =>
        h("div", { class: `k-shield ${on ? "is-pass" : "is-dim"}` },
          h("span", { class: "k-pass-pill" }, on ? "PASS" : "待点亮"),
          h("strong", {}, title),
          h("p", {}, desc),
        )
      ),
    ),
    h("div", { class: `k-stats-dual ${showStats ? "is-lit" : "is-dim"}` },
      h("div", { class: "k-card k-stat-box" },
        h("span", { class: "k-tag is-ink" }, "首轮黑客松冲刺快照"),
        h("div", { class: "k-stat-row num" },
          h("div", {}, h("strong", {}, "79h"), h("span", {}, "建仓至快照")),
          h("div", {}, h("strong", {}, "42"), h("span", {}, "笔提交")),
          h("div", {}, h("strong", {}, "~3 万"), h("span", {}, "行代码与文档")),
          h("div", {}, h("strong", {}, "243 / 18"), h("span", {}, "起步单测 / ADR")),
        ),
      ),
      h("div", { class: "k-card k-stat-box is-live-accent" },
        h("span", { class: "k-tag is-cust" }, "最新主干实测（只读 status.json）"),
        h("div", { class: "k-stat-row num" },
          h("div", {}, h("strong", {}, latestSha), h("span", {}, "最新主干快照")),
          h("div", {}, h("strong", {}, latestDeploy), h("span", {}, "最近部署")),
          h("div", {}, h("strong", {}, "10 群"), h("span", {}, "同服并行已验")),
        ),
        h("p", { class: "k-muted" }, `${latestTests} · 单方 26 步与涉人伤 18 步隔离部署`),
      ),
    ),
    h("div", { class: `k-boundary-banner ${showBoundary ? "is-pulse" : ""}` },
      h("strong", {}, "线上合成演练边界："),
      "不接入正式核心理赔与真实资金系统 · 工时节省与成本降幅须经试点数据验证 · 即将进入三层创新实战 →",
    ),
  );
}

// === 幕 08–11：1:1 复刻桌面交互原型（三段式红底步骤条 + 三部钛金 iPhone + 36px 可隐身提词器） ===
const NEXT_PROMPTER = {
  1: { role: "staff", label: "发送企微名片与入群欢迎" },
  2: { role: "staff", label: "发送企微名片与入群欢迎" },
  4: { role: "staff", label: "告知两段式拍照要求" },
  6: { role: "customer", label: "上传第 1 组照片（近照略反光）" },
  7: { role: "staff", label: "发出定向补拍提示（原照保留）" },
  8: { role: "customer", label: "补拍清晰近照" },
  9: { role: "staff", label: "影像预检通过并登记双证收单" },
  10: { role: "customer", label: "分步提交驾驶证与行驶证" },
  12: { role: "staff", label: "完成修换复核（核损前锁金额）" },
  13: { role: "staff", label: "触发 L2 推修合作网点提案" },
  14: { role: "staff", label: "在毛玻璃抽屉改写并采纳提案" },
  15: { role: "customer", label: "自主选择合作直赔网点" },
  16: { role: "staff", label: "登记接车、施工与完工进展" },
  18: { role: "staff", label: "按编号核验维修凭证通过" },
  19: { role: "staff", label: "核损通过 · 解锁金额核算" },
  20: { role: "staff", label: "发送透明理算账单与收款核对" },
  21: { role: "customer", label: "打开人机双读透明账单并确认" },
  22: { role: "staff", label: "登记模拟付款流水" },
  23: { role: "staff", label: "核验匹配到账回执" },
  24: { role: "staff", label: "发起结案与四维自愿评价邀请" },
};

function renderPrompterBar(stepNo, which, prompterOn) {
  if (!prompterOn || stepNo <= 0 || stepNo >= 26) return null;
  const info = NEXT_PROMPTER[stepNo];
  if (!info) return null;
  const nextNo = String(stepNo + 1).padStart(2, "0");
  const isMine = (which === "cust" && info.role === "customer") || (which === "staff" && info.role !== "customer");
  const btnCls = isMine ? (which === "staff" ? "staff" : "") : "wait";
  const btnText = isMine ? "点此推进" : (which === "cust" ? "待管家" : "待客户");
  return h("div", { class: "prompter-bar" },
    h("div", { class: "prompter-meta" },
      h("span", { class: "prompter-no num" }, `#${nextNo}`),
      h("span", { class: "prompter-text" }, info.label),
    ),
    h("span", { class: `prompter-btn ${btnCls}` }, btnText),
  );
}

function renderMilestoneRail(stepNo) {
  const grpIdx = stepNo <= 9 ? 0 : stepNo <= 18 ? 1 : 2;
  const grp = STEP_GROUPS[grpIdx];
  const pills = [];
  for (let n = grp.from; n <= grp.to; n++) {
    const cls = n < stepNo ? "is-past" : n === stepNo ? "is-curr" : "is-future";
    pills.push(h("span", { class: `step-btn ${cls}` }, `#${String(n).padStart(2, "0")} ${STEP_SHORT[n]}`));
  }
  return h("div", { class: "t-strip-wrap" },
    h("nav", { class: "milestone-rail", "aria-label": "26 步全流程步骤条" },
      h("span", { class: `step-btn ${stepNo === 0 ? "is-curr" : "is-past"}` }, "#00"),
      h("span", { class: "step-groups" },
        ...STEP_GROUPS.map((g, i) =>
          h("span", { class: i === grpIdx ? "is-grp-active" : "" }, g.label)
        ),
      ),
      h("span", { class: "step-sep", "aria-hidden": "true" }),
      h("span", { class: "step-pills" }, ...pills),
      h("span", { class: "step-live-readout num" }, `#${String(stepNo).padStart(2, "0")}/26`),
    ),
  );
}

function makePhoneChrome({ colKey, role, islandText, islandDot, headerAvatar, headerTitle, headerSub, headRightNode, subbarNode, focusCls, bodyNode, layer1Node, composerNode, tabbarNode, footNode, sheetNode }) {
  return h("section", { class: `phone-col ${focusCls}`, dataset: { col: colKey }, "aria-label": islandText },
    h("span", { class: "hw-btn mute", "aria-hidden": "true" }),
    h("span", { class: "hw-btn vol-up", "aria-hidden": "true" }),
    h("span", { class: "hw-btn vol-dn", "aria-hidden": "true" }),
    h("span", { class: "hw-btn power", "aria-hidden": "true" }),
    h("div", { class: "phone-screen" },
      h("div", { class: "ios-statusbar", "aria-hidden": "true" },
        h("span", { class: "num" }, "9:41"),
        h("span", { class: "ios-island" },
          h("span", { class: `ios-island-dot ${islandDot}` }),
          h("span", {}, islandText),
        ),
        makeStatusIcons(),
      ),
      h("div", { class: "col-head" },
        h("div", { class: "col-title-wrap" },
          h("div", { class: `role-avatar ${role}` },
            h("img", { src: headerAvatar, alt: `${headerTitle}头像` }),
          ),
          h("div", { class: "col-title-text" },
            h("div", { class: "col-title" }, headerTitle),
            h("div", { class: "col-sub" }, headerSub),
          ),
        ),
        headRightNode,
      ),
      subbarNode || null,
      bodyNode,
      layer1Node || null,
      composerNode || null,
      tabbarNode || null,
      footNode || null,
      h("div", { class: "ios-homebar", "aria-hidden": "true" }),
      sheetNode || null,
    ),
  );
}

function renderMsgRow({ side, role, who, text, time, tag = "", photo = "", billInline = false, highlighted = false, showReact = false }) {
  const avatarKey = role === "customer" ? "customer" : role === "staff" ? "staff" : "ai";
  const bubbleCls = role === "customer" ? "cust" : role === "staff" ? "staff" : "ai";
  return h("div", { class: `msg-row ${side === "right" ? "is-right" : "is-left"} ${role === "ai" ? "is-ai" : ""}` },
    h("img", { class: `chat-avatar ${bubbleCls}`, src: AVATARS[avatarKey], alt: `${who}头像` }),
    h("div", { class: "msg-content" },
      h("div", { class: "msg-meta" },
        h("span", { class: "msg-sender" }, who),
        h("span", { class: "num" }, time),
      ),
      h("div", { class: `msg-bubble ${bubbleCls} ${highlighted ? "is-highlighted" : ""}` },
        h("span", {}, text),
        tag ? h("div", { class: "msg-tag-wrap" }, h("span", { class: `msg-tag ${role === "staff" ? "staff" : role === "customer" ? "cust" : ""}` }, tag)) : null,
        photo ? h("div", { class: "photo-card" },
          h("img", { src: SYNTH_PHOTOS[photo], alt: photo === "glare" ? "尾灯反光近照" : "清晰补拍近照" }),
          h("div", { class: "photo-card-foot" },
            h("span", {}, "合成影像"),
            h("span", {}, photo === "glare" ? "需补拍 1 张" : "预检通过"),
          ),
        ) : null,
        billInline ? h("div", { class: "inline-card" },
          h("span", { class: "inline-card-sub" }, "核定赔款（示例/合成）"),
          h("span", { class: "inline-card-amt num" }, "¥2,850.00"),
          h("span", { class: "inline-card-ok" }, "含免赔拆解与个人 AI 验真 JSON"),
          h("span", { class: "inline-card-btn cust" }, "查看人机双读透明账单"),
        ) : null,
      ),
      showReact ? h("div", { class: "msg-actions" },
        h("span", { class: "msg-react" }, "👍 赞"),
        h("span", { class: "msg-react" }, "👎 踩"),
      ) : null,
    ),
  );
}

function makeMessages(r) {
  const list = [];
  if (r >= beatRank("report")) {
    list.push({ type: "msg", role: "customer", who: "客户", text: "已确认现场安全、无人伤，地库倒车蹭到柱子，尾灯刮了，车能开。", time: "09:41:02" });
  }
  if (r >= beatRank("greet")) {
    list.push({ type: "sys", text: "已建立专属理赔群（SIM-02），安安（AI 理赔管家）与专属理赔管家已待命。" });
    list.push({ type: "msg", role: "ai", who: "安安（AI 理赔管家）", text: "您好，我是安安。已确认安全智能建群并带入案情，进度实时通知，不用再重复。", time: "09:41:04", tag: "报案即智能建群" });
  }
  if (r >= beatRank("askPhoto")) {
    list.push({ type: "msg", role: "customer", who: "客户", text: "我选自助拍照。尾灯被撞了怎么拍，还要准备什么材料？", time: "09:41:12" });
  }
  if (r >= beatRank("photoGuide")) {
    list.push({ type: "msg", role: "ai", who: "安安（AI 理赔管家）", text: "安全位置拍：① 45° 斜角全景 1 张；② 受损近照 1–2 张避开反光。随后分步传驾驶证、行驶证即可。", time: "09:41:14", tag: "知识直答 · 查勘照片与材料" });
  }
  if (r >= beatRank("upload")) {
    list.push({ type: "msg", role: "customer", who: "客户", text: "这是全景和尾灯受损近照，帮看看行不行。", time: "09:41:28", photo: "glare" });
  }
  if (r >= beatRank("glare")) {
    list.push({ type: "msg", role: "ai", who: "安安（AI 理赔管家）", text: "全景照合格已保留，不用重拍！尾灯近照反光较强，避开反光只补这一张即可。", time: "09:41:29", tag: "DeepSeek Flash · 620ms 检出反光" });
  }
  if (r >= beatRank("rephoto")) {
    list.push({ type: "msg", role: "customer", who: "客户", text: "确实反光了，侧一点重拍了一张，清楚吗？", time: "09:41:45", photo: "clear" });
  }
  if (r >= beatRank("passPhoto")) {
    list.push({ type: "msg", role: "ai", who: "安安（AI 理赔管家）", text: "过检！裂纹擦痕清晰，材料齐备，进度已更新，马上转入定损环节。", time: "09:41:46", tag: "DeepSeek Flash · 540ms 过检" });
  }
  if (r >= beatRank("proposalSent")) {
    list.push({ type: "msg", role: "staff", who: "专属理赔管家", text: "为您整理了 2 家合作直赔网点参考（免垫付/原厂质保）。您可自主选择维修机构，权益不变。", time: "09:42:10", tag: "L2 已采纳 · 更温和" });
  }
  if (r >= beatRank("dispute")) {
    list.push({ type: "msg", role: "customer", who: "客户", text: "等半天了，到底赔多少、为啥扣免赔？我要找人工！", time: "09:42:32" });
  }
  if (r >= beatRank("r4Lock")) {
    list.push({ type: "sys", text: "系统已自动识别异常/焦急情绪，安安静音待命，已转接专属理赔管家。" });
  }
  if (r >= beatRank("takeover")) {
    list.push({ type: "msg", role: "staff", who: "专属理赔管家", text: "由我专人跟进。核损前不预估金额，我沿同一工单追查上游，核准立刻同步您。", time: "09:42:43", tag: "L3 人工接管 · 42.8s 响应" });
  }
  if (r >= beatRank("bill")) {
    list.push({ type: "msg", role: "staff", who: "专属理赔管家", text: "核损通过，理算账单已生成，请核对透明拆解明细与验真数据。", time: "09:43:10", billInline: true });
  }
  if (r >= beatRank("paid")) {
    list.push({ type: "msg", role: "staff", who: "专属理赔管家", text: "您的 ¥2,850.00 赔款已到账，电子回执 RCP-SYNTH-0092 已发群内，祝出行平安。", time: "09:43:35", tag: "见回执解锁报喜" });
  }
  return list;
}

function buildCustomerColumn(beat, r, stageIdx, stepNo, focusCls, elapsedRatio, prompterOn) {
  const showPreReport = beat === "intro3";
  const messages = makeMessages(r);
  const activeTab = beat === "bill" ? "bill" : beat === "dispute" ? "handover" : beat === "rating" ? "progress" : "chat";

  const bodyNode = showPreReport
    ? h("div", { class: "stream" },
        h("div", { class: "pre-report" },
          h("div", { class: "pre-card" },
            h("h3", {}, "报案前安全确认"),
            h("p", {}, "先问人、再问车：确认人员安全后展开车况（示例/合成案件）。"),
            h("div", { class: "check-row" },
              h("span", { class: "fake-chk" }, "✓"),
              h("span", {}, "我已确认现场处于安全区域，无人受伤且无二次事故风险"),
            ),
            h("div", { class: "pre-fields" },
              h("div", { class: "field-line" }, h("span", {}, "事故类型"), h("b", {}, "单方轻微刮擦 / 倒车碰柱")),
              h("div", { class: "field-line" }, h("span", {}, "车辆状态"), h("b", {}, "可正常安全移动")),
              h("div", { class: "field-line" }, h("span", {}, "救援需求"), h("b", {}, "暂不需要道路救援")),
            ),
            h("div", { class: "btn-primary" }, "提交合成报案并建群"),
            h("div", { class: "btn-ghost" }, "一键填入示例并提交（#01）"),
          ),
          h("div", { class: "sys-pill" }, "真实产品外壳 · 关闭左侧「提词器」即可体验零演示噪点界面"),
        ),
      )
    : h("div", { class: "stream" },
        ...messages.map((m) =>
          m.type === "sys"
            ? h("div", { class: "sys-pill" }, m.text)
            : renderMsgRow({
                side: m.role === "customer" ? "right" : "left",
                role: m.role,
                who: m.who,
                text: m.text,
                time: m.time,
                tag: m.tag || "",
                photo: m.photo || "",
                billInline: Boolean(m.billInline),
                showReact: m.role !== "customer",
              })
        ),
      );

  // 客户端毛玻璃 Bottom Sheet（D22 透明账单 / D25 四维评价）
  let sheetNode = null;
  if (beat === "bill") {
    const showJson = elapsedRatio > 0.55;
    sheetNode = h("div", { class: "sheet-layer" },
      h("div", { class: "sheet-backdrop" }),
      h("div", { class: "sheet-panel", role: "dialog", "aria-label": "人机双读透明理算账单" },
        h("div", { class: "sheet-grabber" }),
        h("div", { class: "sheet-head" },
          h("h4", {}, "人机双读透明理算账单"),
          h("span", { class: "sheet-close" }, "✕"),
        ),
        h("div", { class: "sheet-body" },
          h("div", { class: "seg-ctrl" },
            h("span", { class: !showJson ? "is-active" : "" }, "白话账单（给客户）"),
            h("span", { class: showJson ? "is-active" : "" }, "验真 JSON（给个人 AI）"),
          ),
          showJson
            ? h("pre", { class: "json-box" }, SYNTH_BILL.verifyJson)
            : h("div", { class: "obs-card" },
                h("div", { class: "obs-kv" }, h("span", {}, "核定维修损失"), h("b", { class: "num" }, "¥3,000.00")),
                h("div", { class: "obs-kv" }, h("span", {}, "约定免赔扣减"), h("b", { class: "num is-warn-txt" }, "− ¥150.00")),
                h("div", { class: "obs-divider" }),
                h("div", { class: "obs-kv" }, h("b", {}, "应赔付金额"), h("strong", { class: "num bill-amt-green" }, "¥2,850.00")),
                h("div", { class: "obs-note" }, "注：示例/合成数字；核赔、付款与到账回执三态分离记录。"),
              ),
          h("div", { class: "btn-primary" }, "确认账单并继续（#22）"),
        ),
      ),
    );
  } else if (beat === "rating") {
    sheetNode = h("div", { class: "sheet-layer" },
      h("div", { class: "sheet-backdrop" }),
      h("div", { class: "sheet-panel", role: "dialog", "aria-label": "结案四维自愿评价" },
        h("div", { class: "sheet-grabber" }),
        h("div", { class: "sheet-head" },
          h("h4", {}, "结案四维自愿评价（统一口径）"),
          h("span", { class: "sheet-close" }, "✕"),
        ),
        h("div", { class: "sheet-body" },
          ...["关怀", "掌控感", "速度", "便捷"].map((lbl) =>
            h("div", { class: "star-row" },
              h("span", { class: "star-lbl" }, lbl),
              h("span", { class: "stars" }, "★★★★★"),
            )
          ),
          h("div", { class: "btn-primary" }, "评价已提交 · 全流程闭环"),
        ),
      ),
    );
  }

  const custPrompter = showPreReport ? null : renderPrompterBar(stepNo, "cust", prompterOn);

  return makePhoneChrome({
    colKey: "customer",
    role: "cust",
    islandText: "客户端",
    islandDot: "cust",
    headerAvatar: AVATARS.customer,
    headerTitle: "车险理赔专属群",
    headerSub: "示例/合成 · 单方地库碰柱",
    headRightNode: h("span", { class: "head-chip cust" }, stepNo === 0 ? "待报案" : beat === "rating" || beat === "credits" ? "已结案" : STAGE_LABELS[stageIdx]),
    subbarNode: h("div", { class: "col-subbar" },
      h("span", {}, `阶段 ${stageIdx + 1}/7 · ${STAGE_LABELS[stageIdx]}`),
      h("span", { class: "stage-dots" },
        ...STAGE_LABELS.map((_, i) =>
          h("i", { class: i < stageIdx ? "done" : i === stageIdx ? "curr" : "" })
        ),
      ),
    ),
    focusCls,
    bodyNode,
    layer1Node: custPrompter ? h("div", { class: "layer1-slot" }, custPrompter) : null,
    composerNode: showPreReport ? null : h("div", { class: "composer-wrap" },
      h("div", { class: "composer" },
        h("div", { class: "composer-input" }, "问安安或留言…"),
        h("div", { class: "composer-send" }, "发送"),
      ),
    ),
    tabbarNode: h("nav", { class: "tabbar", "aria-label": "客户快捷服务" },
      ...[["chat", "会话"], ["progress", "进度"], ["bill", "账单"], ["handover", "找人工"]].map(([k, lbl]) =>
        h("div", { class: `tab-btn is-cust ${activeTab === k ? "is-active" : ""}` },
          h("span", { class: "tab-ico" }, tabIcon(k)),
          h("span", {}, lbl),
        )
      ),
    ),
    sheetNode,
  });
}

function buildStaffColumn(beat, r, stepNo, focusCls, simHours, elapsedRatio, prompterOn) {
  const isInbox = beat === "focusStaff" || beat === "inbox";
  const showAtPop = beat === "atMenu";
  const showInternal = r >= beatRank("internalCard");
  const showPropPill = beat === "internalCard";
  const showSheet = beat === "proposalSheet" || beat === "complianceLock";
  const styleIdx = beat === "proposalSheet" ? Math.min(3, Math.floor(elapsedRatio * 4)) : 1;
  const activeStyle = PROPOSAL_STYLES[styleIdx];
  const propBadge = showPropPill || showSheet;
  const activeTab = showSheet ? "proposal" : beat === "takeover" || beat === "r4Lock" ? "workorder" : "chat";
  const slaLabel = simHours >= 24 ? "三级熔断：L3 >24h" : simHours >= 18 ? "三级熔断：L2 18h" : simHours >= 3 ? "三级熔断：L1 3h" : "首次响应 SLA：正常";

  let bodyNode;
  if (isInbox) {
    bodyNode = h("div", { class: "nba-list" },
      ...NBA_CASES.map((c) =>
        h("div", { class: `nba-item ${c.level}` },
          h("div", { class: "nba-item-top" },
            h("span", {}, c.title),
            h("span", { class: `head-chip ${c.level === "critical" ? "danger" : c.level === "high" ? "warn" : ""}` }, c.badge),
          ),
          h("div", { class: "nba-item-sub" },
            h("span", {}, c.meta),
            h("span", {}, "进入专属群 →"),
          ),
        )
      ),
    );
  } else {
    const messages = makeMessages(r);
    const rows = messages.map((m) =>
      m.type === "sys"
        ? h("div", { class: "sys-pill" }, m.text)
        : renderMsgRow({
            side: m.role === "staff" ? "right" : "left",
            role: m.role,
            who: m.role === "staff" ? "我（专属理赔管家）" : m.who,
            text: m.text,
            time: m.time,
            tag: m.tag || "",
            photo: m.photo || "",
          })
    );
    if (showInternal) {
      rows.push(
        h("div", { class: "msg-row is-internal" },
          h("div", { class: "msg-card-internal" },
            h("span", { class: "msg-tag warn" }, "🔒 内部协同 · 客户不可见"),
            h("div", { class: "internal-lines" },
              h("div", {}, h("b", {}, "@查勘助手："), "双证齐全，尾灯近照 540ms 过检，建议转定损。"),
              h("div", {}, h("b", {}, "@维修助手："), "匹配 2 家合作直赔网点，务必保留自主选择权。"),
            ),
          ),
        ),
      );
    }
    if (beat === "r4Lock" || beat === "takeover") {
      rows.push(
        h("div", { class: "msg-row is-internal" },
          h("div", { class: "gate-alert-card" },
            h("span", { class: "msg-tag danger" }, "⛔ R4 出站硬门禁 · 已拦截"),
            h("div", { class: "internal-lines" }, "草稿含「大概赔三千」触发拦截，核损正式通过前禁止承诺金额；同一工单已锁定追查上游。"),
          ),
        ),
      );
    }
    bodyNode = h("div", { class: "stream" },
      ...(rows.length ? rows : [h("div", { class: "sys-pill" }, "等待客户从左侧提交报案…")]),
    );
  }

  const staffPrompter = !isInbox ? renderPrompterBar(stepNo, "staff", prompterOn) : null;
  const layer1Node = !isInbox && (showPropPill || staffPrompter)
    ? h("div", { class: "layer1-slot" },
        showPropPill ? h("div", { class: "proposal-pill" },
          h("span", { class: "proposal-pill-main" },
            h("span", { class: "proposal-dot" }),
            h("span", { class: "proposal-pill-title" }, "L2 推修合作网点提案待审批（支持 AI 三风格改写）"),
          ),
          h("span", { class: "proposal-pill-cta" }, "审阅 ›"),
        ) : null,
        staffPrompter,
      )
    : null;

  const composerWrap = isInbox ? null : h("div", { class: "composer-wrap" },
    showAtPop ? h("div", { class: "mention-pop" },
      h("div", { class: "mention-head" }, "@ 后台协同助手（仅管家可见，与客户物理隔离）"),
      ...[["@关心助手", "情绪安抚话术建议"], ["@统筹助手", "SLA / 升级与排期核对"], ["@查勘助手", "反光补拍与双证缺口"], ["@维修助手", "合作网点与自主选择权"]].map(([k, v]) =>
        h("div", { class: "mention-item" }, h("b", {}, k), h("small", {}, v))
      ),
    ) : null,
    h("div", { class: "composer" },
      h("div", { class: "composer-at" }, "@"),
      h("div", { class: "composer-input" }, "回复客户，或输入 @ 呼叫助手…"),
      h("div", { class: "composer-send staff" }, "发送"),
    ),
  );

  // 管家端栏内毛玻璃 Bottom Sheet（推修提案 AI 三风格改写）
  let sheetNode = null;
  if (showSheet) {
    const lockGlow = beat === "complianceLock";
    sheetNode = h("div", { class: "sheet-layer" },
      h("div", { class: "sheet-backdrop" }),
      h("div", { class: "sheet-panel", role: "dialog", "aria-label": "L2 协同提案 · AI 三风格改写" },
        h("div", { class: "sheet-grabber" }),
        h("div", { class: "sheet-head" },
          h("h4", {}, "L2 协同提案 · AI 三风格改写"),
          h("span", { class: "sheet-close" }, "✕"),
        ),
        h("div", { class: "sheet-body" },
          h("div", { class: "sheet-tip" }, "一键切换表达风格（吸纳经典版精华），不改变核心合规权益条款："),
          h("div", { class: "seg-ctrl" },
            ...PROPOSAL_STYLES.map((st, idx) => h("span", { class: idx === styleIdx ? "is-active" : "" }, st.label)),
          ),
          h("div", { class: "draft-box" },
            h("span", {}, activeStyle.prefix),
            h("span", { class: `locked-clause ${lockGlow ? "is-locked-glow" : ""}` }, `🔒 ${activeStyle.lockedClause}`),
          ),
          h("div", { class: "ev-summary" },
            h("span", { class: "ev-summary-arrow" }, "▶"),
            h("span", {}, "查看核验依据与原子附带动作（3 条）"),
          ),
          h("div", { class: "sheet-btn-row" },
            h("span", { class: "btn-primary staff" }, "采纳并发送给客户"),
            h("span", { class: "btn-danger" }, "驳回"),
          ),
        ),
      ),
    );
  }

  return makePhoneChrome({
    colKey: "staff",
    role: "staff",
    islandText: "管家端",
    islandDot: "staff",
    headerAvatar: AVATARS.staff,
    headerTitle: "专属理赔管家",
    headerSub: "SIM-02 · 安安协同中",
    headRightNode: h("span", { class: "mini-seg" },
      h("span", { class: !isInbox ? "is-active" : "" }, "本案"),
      h("span", { class: isInbox ? "is-active" : "" }, "待办"),
    ),
    subbarNode: h("div", { class: "col-subbar" },
      h("span", { class: simHours > 0 ? "is-warn-txt" : "" }, slaLabel),
      h("span", { class: "head-chip staff" }, "自由 + 提词"),
    ),
    focusCls,
    bodyNode,
    layer1Node,
    composerNode: composerWrap,
    tabbarNode: h("nav", { class: "tabbar", "aria-label": "管家底栏 4 入口" },
      ...[["chat", "消息"], ["proposal", "提案"], ["workorder", "工单"], ["more", "更多"]].map(([k, lbl]) =>
        h("div", { class: `tab-btn ${activeTab === k ? "is-active" : ""}` },
          h("span", { class: "tab-ico" }, tabIcon(k)),
          h("span", {}, lbl),
          k === "proposal" && propBadge ? h("span", { class: "tab-badge" }, "1") : null,
        )
      ),
    ),
    sheetNode,
  });
}

function buildManagerColumn(beat, r, stepNo, focusCls, simHours, elapsedRatio) {
  const isEmotionAlert = beat === "dispute" || beat === "r4Lock" || beat === "takeover";
  const clockStage = beat === "clock" ? (elapsedRatio < 0.33 ? 1 : elapsedRatio < 0.66 ? 2 : 3) : 0;
  const fuseInfo = simHours >= 24 ? ["danger", "L3 >24h"] : simHours >= 18 ? ["warn", "L2 18h"] : simHours >= 3 ? ["warn", "L1 3h"] : ["ok", "正常"];
  const stopwatch = beat === "intro3" ? "00:00.0" : beat === "inbox" ? `00:${String(31 + Math.floor(elapsedRatio * 9)).padStart(2, "0")}.4` : r >= beatRank("takeover") ? "00:42.8" : "00:18.2";
  const visionTag = r >= beatRank("passPhoto") ? "DeepSeek Flash · 540ms 通过" : r >= beatRank("glare") ? "DeepSeek Flash · 620ms 反光" : "待提交合成影像";
  const p1Done = r >= beatRank("upload");
  const p2Done = r >= beatRank("rephoto");
  const d1Done = r >= beatRank("passPhoto");
  const propLabel = r >= beatRank("proposalSent") ? "已采纳发送" : r >= beatRank("internalCard") ? "待管家审批" : "暂未触发";
  const intercepts = r >= beatRank("triState")
    ? ["出站门禁护栏：已拦截无回执提前报到账", "R4 门禁拦截：提前报固定金额（已阻断）"]
    : r >= beatRank("r4Lock")
      ? ["R4 门禁拦截：提前报固定金额（已阻断）", "异常/情绪识别：已触发安安静音转人工"]
      : ["R4 门禁已就绪（核损前锁金额）", "无回执禁报到账门禁已就绪"];

  const mgrCards = [
    // 1. 2×2 四胶囊（1:1 对齐原型 .pill-grid-4；情绪风控动态变红！）
    h("div", { class: "pill-grid-4" },
      h("div", { class: `status-cap ${stepNo === 0 ? "" : "ok"}` },
        h("span", {}, "响应 SLA"),
        h("b", {}, stepNo === 0 ? "待报案" : r >= beatRank("takeover") ? "42.8s 达标" : "计时监控中"),
      ),
      h("div", { class: `status-cap ${fuseInfo[0]}` },
        h("span", {}, "三级熔断"),
        h("b", {}, fuseInfo[1]),
      ),
      h("div", { class: `status-cap ${isEmotionAlert ? "danger" : "ok"}` },
        h("span", {}, "情绪风控"),
        h("b", {}, isEmotionAlert ? "异常/焦急 · 转人工" : "平稳 · 0 投诉"),
      ),
      h("div", { class: "status-cap ok" },
        h("span", {}, "自主选择权"),
        h("b", {}, "合规强制保留"),
      ),
    ),

    // 2. 安安状态 & 视觉预检卡
    h("div", { class: "obs-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "安安状态 & 视觉预检"),
        h("span", { class: "msg-tag" }, visionTag),
      ),
      h("div", { class: "obs-kv" }, h("span", {}, "当前步骤进度"), h("b", { class: "num" }, `#${String(stepNo).padStart(2, "0")} / 26`)),
      h("div", { class: "obs-kv" }, h("span", {}, "四层事实状态"), h("b", {}, stepNo === 0 ? "待报案" : stepNo >= 11 ? "齐全（可推修）" : "核验中")),
      h("div", { class: "obs-kv" }, h("span", {}, "知识直答命中"), h("b", {}, r >= beatRank("photoGuide") ? "2 / 2（含口语正则）" : "待提问")),
      h("div", { class: "obs-kv" }, h("span", {}, "安安状态"), h("b", { class: isEmotionAlert ? "is-danger-txt" : "is-cust-txt" }, isEmotionAlert ? "静默待命 · L3 接管" : "协同活跃中")),
    ),

    // 3. 4 宫格材料与双证核验胶囊
    h("div", { class: "obs-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "材料与双证核验进度"),
        h("span", { class: "obs-sub-lbl" }, "原照保留 · 定向补拍"),
      ),
      h("div", { class: "mat-pills" },
        h("div", { class: `mat-p ${p1Done ? "done" : ""}` }, "全景"),
        h("div", { class: `mat-p ${p2Done ? "done" : p1Done ? "warn" : ""}` }, p2Done ? "近照 ✓" : p1Done ? "反光待补" : "近照"),
        h("div", { class: `mat-p ${d1Done ? "done" : ""}` }, "驾驶证"),
        h("div", { class: `mat-p ${d1Done ? "done" : ""}` }, "行驶证"),
      ),
    ),
  ];

  // 4. 分级督办追溯卡（D21）或 场景延展卡（D25）或 L2 证据链卡
  if (beat === "clock") {
    mgrCards.push(h("div", { class: "obs-card esc-trace-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "超时分级预警与逐级督办追溯"),
        h("span", { class: "msg-tag warn" }, "模拟推进"),
      ),
      h("div", { class: `esc-row ${clockStage >= 1 ? "is-l1" : ""}` }, h("span", { class: "num" }, "L1 · 3h"), h("b", {}, "橙色提醒 → 责任岗位留痕")),
      h("div", { class: `esc-row ${clockStage >= 2 ? "is-l2" : ""}` }, h("span", { class: "num" }, "L2 · 18h"), h("b", {}, "红色预警 → 机构理赔经理")),
      h("div", { class: `esc-row ${clockStage >= 3 ? "is-l3" : ""}` }, h("span", { class: "num" }, "L3 · >24h"), h("b", {}, "升级上报 → 分公司管理岗")),
    ));
  } else if (beat === "rating" || beat === "credits") {
    mgrCards.push(h("div", { class: "obs-card ext-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "场景延展（规则引擎 + 知识库）"),
        h("span", { class: "msg-tag cust" }, "可平滑复用"),
      ),
      h("div", { class: "obs-kv" }, h("span", {}, "推修（合作网点）"), h("b", { class: "is-cust-txt" }, "已实演 (#14–#17)")),
      h("div", { class: "obs-kv" }, h("span", {}, "返修等更多车险服务"), h("b", { class: "is-staff-txt" }, "平滑延展方向")),
    ));
  } else {
    mgrCards.push(h("div", { class: "obs-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "L2 提案证据链与采纳状态"),
        h("span", { class: "msg-tag staff" }, propLabel),
      ),
      h("div", { class: "obs-kv" }, h("span", {}, "采纳率（批内合成）"), h("b", { class: "num" }, "88.9%（8/9）")),
      h("div", { class: "obs-kv" }, h("span", {}, "改写风格"), h("b", {}, r >= beatRank("proposalSent") ? "更温和" : "原稿")),
    ));
  }

  // 5. 出站硬门禁实时拦截回执
  mgrCards.push(h("div", { class: "obs-card" },
    h("div", { class: "obs-card-head" },
      h("span", {}, "出站硬门禁实时拦截回执"),
      h("span", { class: "msg-tag warn" }, `${intercepts.length} 条`),
    ),
    ...intercepts.map((t) => h("div", { class: "intercept-line" }, t)),
  ));

  // 6. 同案四回执（核赔/付款/到账分离）
  mgrCards.push(h("div", { class: "obs-card" },
    h("div", { class: "obs-card-head" }, h("span", {}, "同案四回执（核赔/付款/到账分离）")),
    h("div", { class: "obs-kv" }, h("span", {}, "合作网点推荐"), h("b", {}, r >= beatRank("proposalSent") ? "已发（含自主选店）" : "待发")),
    h("div", { class: "obs-kv" }, h("span", {}, "合成维修凭证"), h("b", { class: r >= beatRank("bill") ? "is-cust-txt num" : "num" }, r >= beatRank("bill") ? "REP-2026-02 ✓" : "待提交")),
    h("div", { class: "obs-kv" }, h("span", {}, "模拟付款流水"), h("b", { class: r >= beatRank("triState") ? "is-cust-txt num" : "num" }, r >= beatRank("triState") ? "PAY-SYNTH-8841" : "待生成")),
    h("div", { class: "obs-kv" }, h("span", {}, "匹配到账回执"), h("b", { class: r >= beatRank("paid") ? "is-cust-txt num" : "num" }, r >= beatRank("paid") ? "RCP-SYNTH-0092 ✓" : "待核验")),
  ));

  return makePhoneChrome({
    colKey: "manager",
    role: "mgr",
    islandText: "案件看板",
    islandDot: "mgr",
    headerAvatar: AVATARS.ai,
    headerTitle: "管理 + AI 决策透视",
    headerSub: "只读投屏 · 切后台自动清屏",
    headRightNode: h("span", { class: "head-chip num is-stopwatch" }, stopwatch),
    focusCls,
    bodyNode: h("div", { class: "mgr-scroll" }, ...mgrCards),
    footNode: h("div", { class: "obs-foot" },
      h("span", {}, "只读投影 · 头像由人工智能生成仅供演示"),
      h("span", { class: "obs-shield-pill" }, "测试清屏保护"),
    ),
  });
}

function renderTheater({ cue, elapsedRatio, stageLayout = "stage", prompterOn = true }) {
  const beat = cue.beat;
  const r = beatRank(beat);
  const meta = BEAT_META[beat] || { stepNo: 0, stage: 0, focus: "all" };
  const simHours = beat === "clock" ? (elapsedRatio < 0.33 ? 3 : elapsedRatio < 0.66 ? 18 : 25) : 0;
  const focusCust = meta.focus === "customer" ? "pulse-cust" : "";
  const focusStaff = meta.focus === "staff" ? "pulse-staff" : "";
  const focusMgr = meta.focus === "manager" ? "pulse-ai" : "";
  const isCredits = beat === "credits";

  return h("section", { class: `t-stage ${isCredits ? "is-credits" : ""}` },
    renderMilestoneRail(meta.stepNo),
    h("div", { class: "t-phones", dataset: { layout: stageLayout } },
      buildCustomerColumn(beat, r, meta.stage, meta.stepNo, focusCust, elapsedRatio, prompterOn),
      buildStaffColumn(beat, r, meta.stepNo, focusStaff, simHours, elapsedRatio, prompterOn),
      buildManagerColumn(beat, r, meta.stepNo, focusMgr, simHours, elapsedRatio),
    ),
    isCredits ? h("div", { class: "t-credits-overlay" },
      h("div", { class: "t-credits-card" },
        h("span", { class: "k-cover-pill" }, "核心 Slogan · 三层创新闭环"),
        h("h2", { class: "t-credits-title" }, CORE_SLOGAN),
        h("p", { class: "t-credits-sub" }, "客户侧智能接待 · 管理侧辅助督办 · 规则知识平滑延展"),
        h("div", { class: "t-credits-meta" },
          h("div", {}, h("strong", {}, "剧场编排"), h("span", {}, "Codex 网页分镜与双模舞台")),
          h("div", {}, h("strong", {}, "配音合轨"), h("span", {}, "语音模型配音 · FFmpeg 合轨")),
          h("div", {}, h("strong", {}, "合规声明"), h("span", {}, "示例/合成数据 · 头像由人工智能生成")),
        ),
        h("p", { class: "t-credits-team" }, `黑客松第二组：${TEAM_MEMBERS.join(" · ")}`),
      ),
    ) : null,
  );
}

export function renderV41Stage(stageEl, ctx) {
  const { scene } = ctx;
  let node;
  if (scene.id === "s00") node = renderS00(ctx);
  else if (scene.id === "s01") node = renderS01(ctx);
  else if (scene.id === "s02") node = renderS02(ctx);
  else if (scene.id === "s03") node = renderS03(ctx);
  else if (scene.id === "s04") node = renderS04(ctx);
  else if (scene.id === "s05") node = renderS05(ctx);
  else if (scene.id === "s06") node = renderS06(ctx);
  else if (scene.id === "s07") node = renderS07(ctx);
  else node = renderTheater(ctx);
  stageEl.replaceChildren(node);
  // 三端同屏剧场：始终把最新消息/卡片滚动至可视底部，保证关键动作居中清晰可见
  for (const scroller of stageEl.querySelectorAll(".stream, .mgr-scroll")) {
    scroller.scrollTop = scroller.scrollHeight;
  }
}

export { ROLE_META };
