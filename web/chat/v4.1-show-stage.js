// 车险理赔管家 V4.1 三分钟纯实战演播舞台（1:1 对齐 29 步深圳南山 SZ-02 原型与管理总控 · 零 inline style / 零 inline script）
import {
  AVATARS,
  CASE_META,
  CORE_SLOGAN,
  DAY_MARKERS,
  MGR_KPI_6,
  NBA_CASES,
  NEEDS_9,
  PROPOSAL_STYLES,
  ROLE_META,
  STEP_SHORT,
  SYNTH_BILL,
} from "./v4.1-show-data.js";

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

// 合成水印实拍示意图 + 陈师傅实时路线地图矢量图（零外链依赖）
const SYNTH_IMAGES = {
  glare: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 210 92">
    <rect width="210" height="92" fill="#DCE4EC"/>
    <rect x="0" y="58" width="210" height="34" fill="#9AA7B5"/>
    <rect x="18" y="24" width="174" height="52" rx="14" fill="#9AA7B5"/>
    <rect x="34" y="34" width="46" height="22" rx="6" fill="#C9342B" opacity=".82"/>
    <circle cx="132" cy="40" r="24" fill="#FFFFFF" opacity=".86"/>
    <circle cx="132" cy="40" r="18" fill="none" stroke="#C9342B" stroke-width="2" stroke-dasharray="4 3"/>
    <text x="10" y="15" font-size="9" fill="#48484A" font-family="sans-serif">水印实拍 · 右后尾灯近照（灯带反光）</text>
  </svg>`),
  clear: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 210 92">
    <rect width="210" height="92" fill="#E3EFE8"/>
    <rect x="18" y="24" width="174" height="52" rx="14" fill="#7D8C9B"/>
    <rect x="34" y="34" width="46" height="22" rx="6" fill="#C9342B"/>
    <path d="M84 48 L128 48" stroke="#FFFFFF" stroke-width="2" stroke-dasharray="4 3"/>
    <text x="10" y="15" font-size="9" fill="#0A8754" font-family="sans-serif">水印实拍 · 尾灯与后杠清晰补拍 ✓</text>
  </svg>`),
  mapEnroute: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 300 92">
    <rect width="300" height="92" fill="#EEF4FA"/>
    <path d="M0 24 H300 M0 68 H300 M68 0 V92 M156 0 V92 M242 0 V92" stroke="#D7E2EE" stroke-width="5"/>
    <path d="M0 24 H300 M0 68 H300 M68 0 V92 M156 0 V92 M242 0 V92" stroke="#FFFFFF" stroke-width="1.5" stroke-dasharray="6 4"/>
    <text x="8" y="15" font-size="8.5" fill="#52657A" font-weight="600" font-family="sans-serif">科苑南路</text>
    <text x="172" y="83" font-size="8.5" fill="#52657A" font-weight="600" font-family="sans-serif">高新南道</text>
    <path d="M68 68 L156 68" fill="none" stroke="#0071E3" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M156 68 L156 24 L224 24" fill="none" stroke="#0071E3" stroke-width="2.5" stroke-dasharray="5 4" stroke-linecap="round"/>
    <circle cx="96" cy="68" r="12" fill="#0071E3" opacity=".2"/>
    <circle cx="96" cy="68" r="6" fill="#0071E3" stroke="#FFFFFF" stroke-width="2"/>
    <rect x="30" y="38" width="118" height="17" rx="8.5" fill="#0071E3"/>
    <text x="89" y="49.5" font-size="8.5" text-anchor="middle" fill="#FFFFFF" font-weight="700" font-family="sans-serif">陈师傅 · 距 2.3 公里</text>
    <circle cx="224" cy="24" r="6.5" fill="#C9342B" stroke="#FFFFFF" stroke-width="2"/>
    <rect x="186" y="37" width="104" height="17" rx="8.5" fill="#FFFFFF" stroke="#C9342B" stroke-width="1"/>
    <text x="238" y="48.5" font-size="8.5" text-anchor="middle" fill="#C9342B" font-weight="700" font-family="sans-serif">云湾广场 B2 层</text>
  </svg>`),
  mapArrived: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 300 92">
    <rect width="300" height="92" fill="#EBF6F0"/>
    <path d="M0 24 H300 M0 68 H300 M68 0 V92 M156 0 V92 M242 0 V92" stroke="#CDE2D6" stroke-width="5"/>
    <path d="M0 24 H300 M0 68 H300 M68 0 V92 M156 0 V92 M242 0 V92" stroke="#FFFFFF" stroke-width="1.5" stroke-dasharray="6 4"/>
    <text x="8" y="15" font-size="8.5" fill="#4B6B5A" font-weight="600" font-family="sans-serif">科苑南路</text>
    <text x="172" y="83" font-size="8.5" fill="#4B6B5A" font-weight="600" font-family="sans-serif">高新南道</text>
    <path d="M68 68 L156 68 L156 24 L218 24" fill="none" stroke="#0A8754" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="218" cy="24" r="14" fill="#0A8754" opacity=".18"/>
    <circle cx="218" cy="24" r="7" fill="#0A8754" stroke="#FFFFFF" stroke-width="2"/>
    <rect x="154" y="38" width="134" height="20" rx="10" fill="#FFFFFF" stroke="#0A8754" stroke-width="1"/>
    <text x="221" y="51.5" font-size="8.8" text-anchor="middle" fill="#0A8754" font-weight="700" font-family="sans-serif">云湾广场 B2 层 · 已到场 ✓</text>
  </svg>`),
};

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

function tabIcon(kind) {
  if (kind === "chat") return s("svg", { viewBox: "0 0 24 24" }, s("path", { d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" }));
  if (kind === "progress") return s("svg", { viewBox: "0 0 24 24" }, s("circle", { cx: 12, cy: 12, r: 9 }), s("path", { d: "M12 7v5l3 2" }));
  if (kind === "bill") return s("svg", { viewBox: "0 0 24 24" }, s("path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }), s("path", { d: "M14 2v6h6M8 13h8M8 17h5" }));
  if (kind === "handover") return s("svg", { viewBox: "0 0 24 24" }, s("circle", { cx: 12, cy: 8, r: 4 }), s("path", { d: "M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6" }));
  if (kind === "proposal") return s("svg", { viewBox: "0 0 24 24" }, s("path", { d: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" }));
  if (kind === "workorder") return s("svg", { viewBox: "0 0 24 24" }, s("rect", { x: 4, y: 4, width: 16, height: 16, rx: 3 }), s("path", { d: "M8 10h8M8 14h5" }));
  return s("svg", { viewBox: "0 0 24 24" },
    s("circle", { cx: 6, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }),
    s("circle", { cx: 12, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }),
    s("circle", { cx: 18, cy: 12, r: 1.5, fill: "currentColor", stroke: "none" }),
  );
}

const STAGE_LABELS = ["接报案", "入群派工", "查勘取证", "定损推修", "理算核赔", "到账回执", "结案回访"];
const STEP_GROUPS = [
  { label: "1-10", from: 1, to: 10 },
  { label: "11-20", from: 11, to: 20 },
  { label: "21-29", from: 21, to: 29 },
];

const SINGLE_CUST_BEATS = new Set([
  "sz_report",
  "sz_report_card",
  "sz_dispatch",
  "sz_map_enroute",
  "sz_first_reply",
  "sz_ask_photo",
  "sz_photo_guide",
  "sz_glare",
  "sz_pass",
]);
const MGR_HUB_BEATS = new Set(["sz_mgr_hub", "sz_mgr_hub_needs"]);

export function resolveAutoLayout(beat) {
  if (SINGLE_CUST_BEATS.has(beat)) return "single-customer";
  if (MGR_HUB_BEATS.has(beat)) return "manager-hub";
  return "stage";
}

// 29 步深圳南山 SZ-02 演播节拍与聚焦映射
const BEAT_ORDER = [
  "sz_report",
  "sz_report_card",
  "sz_dispatch",
  "sz_map_enroute",
  "sz_first_reply",
  "sz_ask_photo",
  "sz_photo_guide",
  "sz_glare",
  "sz_pass",
  "sz_expand3",
  "sz_arrived",
  "sz_docs",
  "sz_inbox",
  "sz_internal_at",
  "sz_proposal_pill",
  "sz_proposal_sheet",
  "sz_dispute_r4",
  "sz_approved",
  "sz_t1_progress",
  "sz_bill_sheet",
  "sz_handover_ask",
  "sz_handover_mute",
  "sz_pickup_auth",
  "sz_t2_settle",
  "sz_mgr_hub",
  "sz_mgr_hub_needs",
  "sz_credits",
];

const BEAT_META = {
  sz_report: { stepNo: 1, stage: 0, focus: "customer" },
  sz_report_card: { stepNo: 3, stage: 0, focus: "customer" },
  sz_dispatch: { stepNo: 4, stage: 1, focus: "customer" },
  sz_map_enroute: { stepNo: 5, stage: 1, focus: "customer" },
  sz_first_reply: { stepNo: 6, stage: 1, focus: "customer" },
  sz_ask_photo: { stepNo: 7, stage: 2, focus: "customer" },
  sz_photo_guide: { stepNo: 7, stage: 2, focus: "customer" },
  sz_glare: { stepNo: 9, stage: 2, focus: "customer" },
  sz_pass: { stepNo: 10, stage: 2, focus: "customer" },
  sz_expand3: { stepNo: 10, stage: 2, focus: "all" },
  sz_arrived: { stepNo: 11, stage: 2, focus: "staff" },
  sz_docs: { stepNo: 14, stage: 2, focus: "manager" },
  sz_inbox: { stepNo: 14, stage: 3, focus: "staff" },
  sz_internal_at: { stepNo: 15, stage: 3, focus: "staff" },
  sz_proposal_pill: { stepNo: 15, stage: 3, focus: "staff" },
  sz_proposal_sheet: { stepNo: 16, stage: 3, focus: "staff" },
  sz_dispute_r4: { stepNo: 19, stage: 4, focus: "manager" },
  sz_approved: { stepNo: 20, stage: 4, focus: "manager" },
  sz_t1_progress: { stepNo: 22, stage: 4, focus: "customer" },
  sz_bill_sheet: { stepNo: 23, stage: 5, focus: "customer" },
  sz_handover_ask: { stepNo: 24, stage: 5, focus: "customer" },
  sz_handover_mute: { stepNo: 24, stage: 5, focus: "manager" },
  sz_pickup_auth: { stepNo: 25, stage: 5, focus: "staff" },
  sz_t2_settle: { stepNo: 27, stage: 5, focus: "manager" },
  sz_mgr_hub: { stepNo: 27, stage: 6, focus: "all" },
  sz_mgr_hub_needs: { stepNo: 28, stage: 6, focus: "all" },
  sz_credits: { stepNo: 29, stage: 6, focus: "all" },
};

const beatRank = (beat) => BEAT_ORDER.indexOf(beat);

const NEXT_PROMPTER = {
  1: { role: "staff", label: "安安发送《报案信息核验卡》" },
  3: { role: "customer", label: "确认报案信息无误并派工" },
  4: { role: "staff", label: "1 分钟派工完成 · 发送地图" },
  5: { role: "staff", label: "28.4 秒暖心首响提醒挪车" },
  6: { role: "customer", label: "询问地库挪车前拍照要求" },
  7: { role: "customer", label: "水印实拍上传（近照反光）" },
  9: { role: "customer", label: "补拍清晰尾灯与后杠近照" },
  10: { role: "staff", label: "陈师傅到场查勘并提示隐损" },
  11: { role: "customer", label: "分步提交驾驶证与行驶证" },
  14: { role: "staff", label: "拟定 2 家南山合作直赔网点" },
  15: { role: "staff", label: "4 档语气润色并锁死自主选店" },
  16: { role: "customer", label: "选定网点预约接车拆检" },
  19: { role: "staff", label: "核损通过解锁 3,000 元定损" },
  20: { role: "staff", label: "T+1 主动播报备件与烤漆进度" },
  22: { role: "staff", label: "发送 0 免赔直赔透明账单" },
  23: { role: "customer", label: "追问喷漆质保与垫付细则" },
  24: { role: "customer", label: "签《直赔转账授权书》提车" },
  25: { role: "staff", label: "T+2 核验回执结清 3,000 元" },
  27: { role: "staff", label: "管理总控巡检与九类诉求复盘" },
  28: { role: "customer", label: "四维五星自愿评价闭环" },
};

function renderPrompterBar(stepNo, which, prompterOn) {
  if (!prompterOn || stepNo <= 0 || stepNo >= 29) return null;
  const info = NEXT_PROMPTER[stepNo];
  if (!info) return null;
  const nextNo = String(stepNo + 1).padStart(2, "0");
  const isMine = (which === "cust" && info.role === "customer") || (which === "staff" && info.role !== "customer");
  const btnCls = isMine ? (which === "staff" ? "staff" : "") : "wait";
  const btnText = isMine ? "下一步" : (which === "cust" ? "待管家" : "待客户");
  return h("div", { class: "prompter-bar" },
    h("div", { class: "prompter-meta" },
      h("span", { class: "prompter-no num" }, `#${nextNo}`),
      h("span", { class: "prompter-text" }, info.label),
    ),
    h("span", { class: `prompter-btn ${btnCls}` }, btnText),
  );
}

function renderMilestoneRail(stepNo) {
  const grpIdx = stepNo <= 10 ? 0 : stepNo <= 20 ? 1 : 2;
  const grp = STEP_GROUPS[grpIdx];
  const pills = [];
  for (let n = grp.from; n <= grp.to; n++) {
    const cls = n < stepNo ? "is-past" : n === stepNo ? "is-curr" : "is-future";
    pills.push(h("span", { class: `step-btn ${cls}` }, `#${String(n).padStart(2, "0")} ${STEP_SHORT[n]}`));
  }
  return h("div", { class: "t-strip-wrap" },
    h("nav", { class: "milestone-rail", "aria-label": "29 步深圳南山全流程步骤条" },
      h("span", { class: "step-groups" },
        ...STEP_GROUPS.map((g, i) =>
          h("span", { class: i === grpIdx ? "is-grp-active" : "" }, g.label)
        ),
      ),
      h("span", { class: "step-sep", "aria-hidden": "true" }),
      h("span", { class: "step-pills" }, ...pills),
      h("span", { class: "step-live-readout num" }, `#${String(stepNo).padStart(2, "0")}/29`),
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

// === 新版 23:06 原型四大业务卡片构建器（严格零 inline style） ===
function makeReportCard(confirmed) {
  return h("div", { class: "report-card", dataset: { card: "report" } },
    h("div", { class: "report-card-head" },
      h("div", {},
        h("div", { class: "report-card-title" }, "报案信息核验卡"),
        h("div", { class: "report-card-chan" }, `报案入口：${CASE_META.channelLabel}`),
      ),
      h("span", { class: "report-no-chip" }, CASE_META.reportNo),
    ),
    h("div", { class: "report-kv-grid" },
      h("div", { class: "report-kv" }, h("span", {}, "客户尊称"), h("b", {}, CASE_META.customerHonorific)),
      h("div", { class: "report-kv" }, h("span", {}, "出险时间"), h("b", {}, CASE_META.incidentTime)),
      h("div", { class: "report-kv" }, h("span", {}, "车牌号码"), h("b", { class: "num" }, CASE_META.plateMasked)),
      h("div", { class: "report-kv" }, h("span", {}, "事故概况"), h("b", {}, CASE_META.accidentShort)),
      h("div", { class: "report-kv" }, h("span", {}, "交强险状态"), h("b", { class: "ok" }, "有效（承保正常）")),
      h("div", { class: "report-kv" }, h("span", {}, "商业险状态"), h("b", { class: "ok" }, "车损险有效 · 0 免赔")),
      h("div", { class: "report-kv" }, h("span", {}, "现场与车况"), h("b", {}, "人员平安 · 可短距挪车")),
      h("div", { class: "report-kv" }, h("span", {}, "拖车救援"), h("b", {}, "暂无需拖车")),
    ),
    h("div", { class: "geo-link-row" },
      h("span", { class: "geo-link-main" }, h("span", {}, "📍"), h("span", {}, CASE_META.geoShort)),
      h("span", {}, "已定位"),
    ),
    confirmed
      ? h("div", { class: "report-confirm-status is-done" }, "✓ 已确认报案信息无误")
      : h("div", { class: "report-confirm-btn" }, "确认报案信息无误"),
    h("div", { class: "report-card-foot" },
      h("span", {}, "快赔承诺：", h("b", {}, "单方万元以下 · 资料齐全后 1 个工作日内直赔付款"), "。"),
    ),
  );
}

function makeDispatchCard(isDone, cueRatio) {
  const pct = isDone ? 100 : Math.min(96, Math.max(12, Math.round(12 + cueRatio * 84)));
  const remainSec = isDone ? 0 : Math.max(3, Math.round(58 - cueRatio * 54));
  const timerTxt = isDone ? "派工完成" : `00:${String(remainSec).padStart(2, "0")}`;
  return h("div", { class: `dispatch-card ${isDone ? "is-done" : ""}`, dataset: { card: "dispatch" } },
    h("div", { class: "dispatch-head" },
      h("span", { class: "dispatch-title-wrap" },
        h("span", { class: "dispatch-dot" }),
        h("span", {}, isDone ? "已就近为您完成派工" : "正在就近为您派工"),
      ),
      h("span", { class: `dispatch-countdown-num ${isDone ? "is-done" : ""}` }, timerTxt),
    ),
    h("div", { class: "dispatch-desc" },
      isDone
        ? `已指派深圳南山片区${CASE_META.surveyorName}（工号 ${CASE_META.surveyorCode}），位置与预计到达时间已同步。`
        : "已收到您的确认，正匹配深圳南山片区最近查勘员，预计 1 分钟内自动回复姓名与定位…",
    ),
    h("progress", { class: "dispatch-progress", max: 100, value: pct, "aria-label": "派工倒计时进度" }),
  );
}

function makeTrackerCard(arrived) {
  return h("div", { class: "tracker-card", dataset: { card: "tracker" } },
    h("div", { class: "tracker-head" },
      h("div", { class: "tracker-who" },
        h("strong", {}, `现场查勘员 · ${CASE_META.surveyorName}（工号 ${CASE_META.surveyorCode}）`),
        h("small", {}, arrived ? `已抵达：${CASE_META.geoShort}` : `${CASE_META.surveyorLocation} → 云湾广场 B2 层`),
      ),
      h("span", { class: `tracker-eta ${arrived ? "is-arrived" : ""}` }, arrived ? "已到场 · 查勘完成" : "预计 10–12 分钟到达"),
    ),
    h("div", { class: "tracker-map" },
      h("img", {
        src: arrived ? SYNTH_IMAGES.mapArrived : SYNTH_IMAGES.mapEnroute,
        alt: arrived ? "查勘员陈师傅已到场地图" : "查勘员陈师傅实时路线地图",
      }),
    ),
    h("div", { class: "tracker-foot" },
      h("span", {}, arrived ? "0.0 公里 · 已到场 · 查勘完成" : "距您 2.3 公里 · 管家在线统筹"),
      h("span", { class: "tracker-foot-pill" }, arrived ? "隐损待拆检" : "实时路线"),
    ),
  );
}

function makeSlaPromiseCard(stepNo) {
  const rows = [
    { no: 1, title: "极速查勘（T+0）", desc: "1 分钟派工；陈师傅约 10–12 分钟到达", done: stepNo >= 11, curr: stepNo >= 4 && stepNo < 11 },
    { no: 2, title: "接车核损（T+0）", desc: "14:00 前接车，18:00 前主动同步核损", done: stepNo >= 20, curr: stepNo >= 15 && stepNo < 20 },
    { no: 3, title: "免垫提车（T+1）", desc: "11:00 前播报施工，签授权 0 垫付提车", done: stepNo >= 25, curr: stepNo >= 21 && stepNo < 25 },
    { no: 4, title: "直赔结清（T+2）", desc: "1 个工作日内付款，见银行回执核销", done: stepNo >= 27, curr: stepNo >= 25 && stepNo < 27 },
  ];
  return h("div", { class: "sla-promise-card", dataset: { card: "sla-promise" } },
    h("div", { class: "sla-promise-head" },
      h("strong", {}, "本案服务时效承诺卡"),
      h("span", { class: "direct-pay-badge" }, "0 免赔直赔"),
    ),
    h("div", { class: "sla-list" },
      ...rows.map((it) =>
        h("div", { class: `sla-row ${it.done ? "is-done" : it.curr ? "is-curr" : ""}` },
          h("span", { class: "sla-dot" }, it.done ? "✓" : String(it.no)),
          h("span", {}, h("b", {}, `${it.title}：`), it.desc),
        )
      ),
    ),
  );
}

function renderMsgRow({ side, role, who, text, time, tag = "", photo = "", billInline = false, cardNode = null, showReact = false }) {
  const avatarKey = role === "customer" ? "customer" : role === "staff" ? "staff" : "ai";
  const bubbleCls = role === "customer" ? "cust" : role === "staff" ? "staff" : "ai";
  const isCard = Boolean(cardNode);
  return h("div", { class: `msg-row ${side === "right" ? "is-right" : "is-left"} ${role === "ai" ? "is-ai" : ""} ${isCard ? "is-card" : ""}` },
    h("img", { class: `chat-avatar ${bubbleCls}`, src: AVATARS[avatarKey], alt: `${who}头像` }),
    h("div", { class: "msg-content" },
      h("div", { class: "msg-meta" },
        h("span", { class: "msg-sender" }, who),
        h("span", { class: "num" }, time),
      ),
      h("div", { class: `msg-bubble ${bubbleCls}` },
        text ? h("span", {}, text) : null,
        cardNode || null,
        tag ? h("div", { class: "msg-tag-wrap" }, h("span", { class: `msg-tag ${role === "staff" ? "staff" : role === "customer" ? "cust" : ""}` }, tag)) : null,
        photo ? h("div", { class: "photo-card" },
          h("img", { src: SYNTH_IMAGES[photo], alt: photo === "glare" ? "尾灯灯带反光近照" : "尾灯清晰补拍近照" }),
          h("div", { class: "photo-card-foot" },
            h("span", {}, "实时水印实拍"),
            h("span", {}, photo === "glare" ? "检出反光 · 补 1 张" : "540ms 过检 ✓"),
          ),
        ) : null,
        billInline ? h("div", { class: "inline-card" },
          h("span", { class: "inline-card-sub" }, "0 免赔合作直赔（示例/合成）"),
          h("span", { class: "inline-card-amt num" }, "保险直付 ¥3,000.00"),
          h("span", { class: "inline-card-ok" }, "林先生自付 ¥0.00 · 附个人 AI 验真 JSON"),
          h("span", { class: "inline-card-btn" }, "查看透明账单并签授权"),
        ) : null,
      ),
      showReact && !isCard ? h("div", { class: "msg-actions" },
        h("span", { class: "msg-react" }, "👍 赞"),
        h("span", { class: "msg-react" }, "👎 踩"),
      ) : null,
    ),
  );
}

function makeMessages(r, cueRatio, viewRole = "customer") {
  const list = [];
  const arrived = r >= beatRank("sz_arrived");
  const dispatchDone = r >= beatRank("sz_map_enroute");
  const reportConfirmed = r >= beatRank("sz_dispatch");

  if (r >= beatRank("sz_report")) {
    list.push({ type: "day", text: DAY_MARKERS["T+0"] });
    list.push({
      type: "msg", role: "customer", who: "林先生", time: "09:40:12",
      text: "刚在深圳南山·云湾广场地下车库 B2 层倒车碰柱，人平安，右后尾灯碎了、后杠裂了，麻烦安排现场查勘。",
    });
    list.push({
      type: "sys",
      text: "官微报案已受理（CLM-2026-SZ02）· 专属群 SZ-02 已创建，林先生、专属管家与安安同步进群。",
    });
  }
  if (r >= beatRank("sz_report_card") && r <= beatRank("sz_first_reply")) {
    list.push({
      type: "msg", role: "ai", who: "安安（智能管家）", time: "09:40:15",
      text: "您好林先生，我是安安。已带入报案信息，请核对无误后确认派工：",
      cardNode: makeReportCard(reportConfirmed),
    });
  }
  if (r >= beatRank("sz_dispatch") && r <= beatRank("sz_ask_photo")) {
    list.push({
      type: "block",
      node: makeDispatchCard(dispatchDone, cueRatio),
    });
  }
  if (r >= beatRank("sz_map_enroute") && (r <= beatRank("sz_photo_guide") || r === beatRank("sz_arrived"))) {
    list.push({
      type: "block",
      node: makeTrackerCard(arrived),
    });
  }
  if (r >= beatRank("sz_first_reply")) {
    list.push({
      type: "msg", role: "staff", who: viewRole === "staff" ? "我（专属管家）" : "专属管家", time: "09:40:43",
      text: "林先生人没事就好！陈师傅已在途中；若挡住通道，挪车前先拍留证照就能安心靠边等。",
      tag: "首次有效响应 · 28.4 秒",
    });
  }
  if (r >= beatRank("sz_ask_photo") && r <= beatRank("sz_arrived")) {
    list.push({
      type: "msg", role: "customer", who: "林先生", time: "09:41:06",
      text: "后面有车等着，挪车前照片怎么拍才合规？",
    });
  }
  if (r >= beatRank("sz_photo_guide") && r <= beatRank("sz_arrived")) {
    list.push({
      type: "msg", role: "ai", who: "安安（智能管家）", time: "09:41:08",
      text: "请用群内实时水印相机拍：① 45° 带车牌立柱全景 1 张；② 受损近照 1–2 张避开反光。",
      tag: "贴心指引 · 水印实拍规范",
    });
  }
  if (r >= beatRank("sz_glare") && r <= beatRank("sz_docs")) {
    list.push({
      type: "msg", role: "customer", who: "林先生", time: "09:41:28",
      text: "刚拍完全景和尾灯近照，帮看看行不行？", photo: "glare",
    });
    list.push({
      type: "msg", role: "ai", who: "安安（智能管家）", time: "09:41:29",
      text: "全景拍得很清楚已留好，不用重拍！只是尾灯近照灯带反光，只补这一张就行。",
      tag: "影像预检 · 620ms 检出反光",
    });
  }
  if (r >= beatRank("sz_pass") && r <= beatRank("sz_docs")) {
    list.push({
      type: "msg", role: "customer", who: "林先生", time: "09:41:45",
      text: "侧身避开灯带重拍了一张，清楚了吗？", photo: "clear",
    });
    list.push({
      type: "msg", role: "ai", who: "安安（智能管家）", time: "09:41:46",
      text: "这张非常清楚！可安心挪车到空位等陈师傅检查内侧隐损。",
      tag: "影像预检 · 540ms 过检",
    });
  }
  if (r >= beatRank("sz_arrived")) {
    list.push({
      type: "msg", role: "staff", who: viewRole === "staff" ? "我（专属管家）" : "专属管家", time: "09:53:10",
      text: "陈师傅已抵达云湾广场 B2 层，提示后杠内侧倒车雷达支架疑似受压变形，建议进厂拆检确认。",
      tag: "查勘到场 · 提示内侧隐损",
    });
  }
  if (r >= beatRank("sz_docs")) {
    list.push({
      type: "msg", role: "ai", who: "安安（智能管家）", time: "09:56:04",
      text: "已核对：全景、清晰近照、驾驶证已齐；补交行驶证即达快赔条件，4 项已收齐！",
      tag: "清单直答 · 四项收单齐备",
    });
  }
  if (r >= beatRank("sz_dispute_r4")) {
    list.push({
      type: "msg", role: "customer", who: "林先生", time: "15:20:08",
      text: "后杠都裂了为何是修复不是换新？大概赔多少钱？",
    });
    list.push({
      type: "msg", role: "staff", who: viewRole === "staff" ? "我（专属管家）" : "专属管家", time: "15:21:02",
      text: "已登记修换复核。核损正式通过前系统锁金额、不报预估数，定稿立刻同步您。",
      tag: "修换复核 · 核损前锁金额",
    });
  }
  if (r >= beatRank("sz_approved")) {
    list.push({
      type: "sys",
      text: "后台核损正式通过（定损锁解除）· 核定维修总损失 ¥3,000.00（商业车损险 0 免赔）。",
    });
  }
  if (r >= beatRank("sz_t1_progress")) {
    list.push({ type: "day", text: DAY_MARKERS["T+1"] });
    list.push({
      type: "msg", role: "staff", who: viewRole === "staff" ? "我（专属管家）" : "专属管家", time: "10:42:00",
      text: "按约主动播报：尾灯备件已到店、雷达支架已复位，后杠正在无尘烤漆房作业；已回传完工凭证 REP-2026-02。",
      tag: "T+1 按约播报 · REP-2026-02",
    });
  }
  if (r >= beatRank("sz_bill_sheet")) {
    list.push({
      type: "msg", role: "staff", who: viewRole === "staff" ? "我（专属管家）" : "专属管家", time: "16:30:10",
      text: "合作网点按时完工，已发 0 免赔合作直赔透明账单，请核对明细：",
      billInline: true,
    });
  }
  if (r >= beatRank("sz_handover_ask")) {
    list.push({
      type: "msg", role: "customer", who: "林先生", time: "16:35:04",
      text: "喷漆质保多久？一会儿过去提车真的不用先垫钱吧？",
    });
  }
  if (r >= beatRank("sz_handover_mute")) {
    list.push({
      type: "msg", role: "ai", who: "安安（智能管家）", time: "16:35:06",
      text: "喷漆质保细则与交车衔接交由专属管家确认更稳妥，我先安静静音不打扰沟通。",
      tag: "温和交棒 · 安安已静音",
    });
  }
  if (r >= beatRank("sz_pickup_auth")) {
    list.push({
      type: "msg", role: "staff", who: viewRole === "staff" ? "我（专属管家）" : "专属管家", time: "16:35:45",
      text: "质保写进交接单；线上签好《直赔转账授权书》，¥3,000 直付网点，您当场自付 ¥0 直接开走！",
      tag: "已签授权 · 0 垫付提车",
    });
  }
  if (r >= beatRank("sz_t2_settle")) {
    list.push({ type: "day", text: DAY_MARKERS["T+2"] });
    list.push({
      type: "msg", role: "staff", who: viewRole === "staff" ? "我（专属管家）" : "专属管家", time: "14:18:22",
      text: "银行到账回执 RCP-2026-0092 已核验完成！¥3,000.00 已足额结清至合作网点（流水 PAY-2026-8841），三态核销圆满结案。",
      tag: "核赔·付款·到账三态核销",
    });
  }
  return list;
}

function buildCustomerColumn(beat, r, stageIdx, stepNo, focusCls, cueRatio, prompterOn) {
  const messages = makeMessages(r, cueRatio, "customer");
  const activeTab = beat === "sz_bill_sheet" ? "bill" : (beat === "sz_handover_ask" || beat === "sz_handover_mute") ? "handover" : beat === "sz_credits" ? "progress" : "chat";

  const bodyNode = h("div", { class: "stream" },
    ...messages.map((m) => {
      if (m.type === "day") return h("div", { class: "day-pill" }, m.text);
      if (m.type === "sys") return h("div", { class: "sys-pill" }, m.text);
      if (m.type === "block") return m.node;
      return renderMsgRow({
        side: m.role === "customer" ? "right" : "left",
        role: m.role,
        who: m.who,
        text: m.text,
        time: m.time,
        tag: m.tag || "",
        photo: m.photo || "",
        billInline: Boolean(m.billInline),
        cardNode: m.cardNode || null,
        showReact: m.role !== "customer",
      });
    }),
  );

  // 客户端毛玻璃 Bottom Sheet（T+1 0免赔直赔透明账单 + JSON / 结案四维评价）
  let sheetNode = null;
  if (beat === "sz_bill_sheet") {
    const showJson = cueRatio > 0.52;
    sheetNode = h("div", { class: "sheet-layer" },
      h("div", { class: "sheet-backdrop" }),
      h("div", { class: "sheet-panel", role: "dialog", "aria-label": "0 免赔合作直赔透明账单" },
        h("div", { class: "sheet-grabber" }),
        h("div", { class: "sheet-head" },
          h("h4", {}, "0 免赔合作直赔透明账单"),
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
                ...SYNTH_BILL.items.map((it) =>
                  h("div", { class: "obs-kv" }, h("span", {}, it.name), h("b", { class: "num" }, `¥${it.amount.toLocaleString()}.00`))
                ),
                h("div", { class: "obs-divider" }),
                h("div", { class: "obs-kv" }, h("span", {}, "保险直付维修厂"), h("strong", { class: "num bill-amt-green" }, "¥3,000.00")),
                h("div", { class: "obs-kv" }, h("b", {}, "林先生当场自付"), h("strong", { class: "num is-cust-txt" }, "¥0.00（0 免赔）")),
                h("div", { class: "obs-note" }, "签署《直赔转账授权书》即可 0 垫付开走；示例/合成数字。"),
              ),
          h("div", { class: "btn-primary" }, "核对无误并签《直赔转账授权书》"),
        ),
      ),
    );
  } else if (beat === "sz_credits") {
    sheetNode = h("div", { class: "sheet-layer" },
      h("div", { class: "sheet-backdrop" }),
      h("div", { class: "sheet-panel", role: "dialog", "aria-label": "结案四维自愿评价" },
        h("div", { class: "sheet-grabber" }),
        h("div", { class: "sheet-head" },
          h("h4", {}, "结案四维自愿评价"),
          h("span", { class: "sheet-close" }, "✕"),
        ),
        h("div", { class: "sheet-body" },
          ...["关怀", "掌控感", "速度", "便捷"].map((lbl) =>
            h("div", { class: "star-row" },
              h("span", { class: "star-lbl" }, lbl),
              h("span", { class: "stars" }, "★★★★★"),
            )
          ),
          h("div", { class: "btn-primary" }, "评价已提交 · 圆满闭环"),
        ),
      ),
    );
  }

  const custPrompter = renderPrompterBar(stepNo, "cust", prompterOn);
  return makePhoneChrome({
    colKey: "customer",
    role: "cust",
    islandText: "客户端",
    islandDot: "cust",
    headerAvatar: AVATARS.customer,
    headerTitle: "车险理赔专属群",
    headerSub: "SZ-02 · 深圳南山 0 免赔直赔",
    headRightNode: h("span", { class: "head-chip cust" }, stepNo >= 28 ? "已结案" : STAGE_LABELS[stageIdx]),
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
    composerNode: h("div", { class: "composer-wrap" },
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

function buildStaffColumn(beat, r, stepNo, focusCls, elapsedRatio, cueRatio, prompterOn) {
  const isInbox = beat === "sz_inbox";
  const showAtPop = beat === "sz_internal_at";
  const showInternal = r >= beatRank("sz_internal_at");
  const showPropPill = beat === "sz_proposal_pill" || beat === "sz_internal_at";
  const showSheet = beat === "sz_proposal_sheet";
  const styleIdx = showSheet ? Math.min(3, Math.floor(elapsedRatio * 4)) : 1;
  const activeStyle = PROPOSAL_STYLES[styleIdx];
  const propBadge = showPropPill || showSheet;
  const activeTab = showSheet ? "proposal" : (beat === "sz_dispute_r4" || beat === "sz_handover_mute") ? "workorder" : "chat";
  const aiMuted = r >= beatRank("sz_handover_mute");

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
    const messages = makeMessages(r, cueRatio, "staff");
    const rows = messages.map((m) => {
      if (m.type === "day") return h("div", { class: "day-pill" }, m.text);
      if (m.type === "sys") return h("div", { class: "sys-pill" }, m.text);
      if (m.type === "block") return m.node;
      return renderMsgRow({
        side: m.role === "staff" ? "right" : "left",
        role: m.role,
        who: m.who,
        text: m.text,
        time: m.time,
        tag: m.tag || "",
        photo: m.photo || "",
        cardNode: m.cardNode || null,
      });
    });
    if (showInternal) {
      rows.push(
        h("div", { class: "msg-row is-internal" },
          h("div", { class: "msg-card-internal" },
            h("span", { class: "msg-tag warn" }, "🔒 内部协同 · 客户不可见"),
            h("div", { class: "internal-lines" },
              h("div", {}, h("b", {}, "@关心 / @统筹："), "紧盯 60 秒首响与 T+0 18:00 前拆检同步。"),
              h("div", {}, h("b", {}, "@查勘 / @维修："), "匹配 2 家南山直赔网点，锁定自主选店权。"),
            ),
          ),
        ),
      );
    }
    if (beat === "sz_dispute_r4") {
      rows.push(
        h("div", { class: "msg-row is-internal" },
          h("div", { class: "gate-alert-card" },
            h("span", { class: "msg-tag danger" }, "⛔ R4 出站硬门禁 · 已拦截"),
            h("div", { class: "internal-lines" }, "核损尚未正式通过，已阻断含预估赔付金额的草稿，待复核定稿后解锁。"),
          ),
        ),
      );
    }
    bodyNode = h("div", { class: "stream" }, ...rows);
  }

  const staffPrompter = !isInbox ? renderPrompterBar(stepNo, "staff", prompterOn) : null;
  const layer1Node = !isInbox && (showPropPill || staffPrompter)
    ? h("div", { class: "layer1-slot" },
        showPropPill ? h("div", { class: "proposal-pill" },
          h("span", { class: "proposal-pill-main" },
            h("span", { class: "proposal-dot" }),
            h("span", { class: "proposal-pill-title" }, "L2 推修合作网点提案待批（2 家南山直赔网点）"),
          ),
          h("span", { class: "proposal-pill-cta" }, "润色 ›"),
        ) : null,
        staffPrompter,
      )
    : null;

  const composerWrap = isInbox ? null : h("div", { class: "composer-wrap" },
    showAtPop ? h("div", { class: "mention-pop" },
      h("div", { class: "mention-head" }, "@ 四位后台协同助手（琥珀内部卡 · 与客户物理隔离）"),
      ...[["@关心助手", "情绪安抚与温度话术"], ["@统筹助手", "时效预警与排期督办"], ["@查勘助手", "反光补拍与雷达隐损"], ["@维修助手", "南山网点与自主选店"]].map(([k, v]) =>
        h("div", { class: "mention-item" }, h("b", {}, k), h("small", {}, v))
      ),
    ) : null,
    h("div", { class: "composer" },
      h("div", { class: "composer-at" }, "@"),
      h("div", { class: "composer-input" }, "回复林先生，或输入 @ 呼叫助手…"),
      h("div", { class: "composer-send staff" }, "发送"),
    ),
  );

  let sheetNode = null;
  if (showSheet) {
    const lockGlow = elapsedRatio >= 0.45;
    sheetNode = h("div", { class: "sheet-layer" },
      h("div", { class: "sheet-backdrop" }),
      h("div", { class: "sheet-panel", role: "dialog", "aria-label": "推修提案 · 4 档语气润色" },
        h("div", { class: "sheet-grabber" }),
        h("div", { class: "sheet-head" },
          h("h4", {}, "推修提案 · 4 档语气润色"),
          h("span", { class: "sheet-close" }, "✕"),
        ),
        h("div", { class: "sheet-body" },
          h("div", { class: "sheet-tip" }, "随点随切表达风格，合规底线条款全程锁死禁删改："),
          h("div", { class: "seg-ctrl" },
            ...PROPOSAL_STYLES.map((st, idx) => h("span", { class: idx === styleIdx ? "is-active" : "" }, st.label)),
          ),
          h("div", { class: "draft-box" },
            h("span", {}, activeStyle.prefix),
            h("span", { class: `locked-clause ${lockGlow ? "is-locked-glow" : ""}` }, `🔒 ${activeStyle.lockedClause}`),
          ),
          h("div", { class: "ev-summary" },
            h("span", { class: "ev-summary-arrow" }, "▶"),
            h("span", {}, "已关联：陈师傅查勘记录 + 四项收单齐备回执"),
          ),
          h("div", { class: "sheet-btn-row" },
            h("span", { class: "btn-primary staff" }, "采纳并发送给林先生"),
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
    headerSub: `${CASE_META.caseId} · ${CASE_META.customerHonorific} · ${CASE_META.plateMasked}`,
    headRightNode: h("span", { class: "mini-seg" },
      h("span", { class: !isInbox ? "is-active" : "" }, "本案"),
      h("span", { class: isInbox ? "is-active" : "" }, "待办"),
    ),
    subbarNode: h("div", { class: "col-subbar" },
      h("span", { class: aiMuted ? "is-warn-txt" : "" }, aiMuted ? "安安已温和交棒静音 · 人工接管" : "首响 28.4 秒 · 在线统筹中"),
      h("span", { class: "head-chip staff" }, isInbox ? "急单置顶" : "自由 + 提词"),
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

function buildManagerColumn(beat, r, stepNo, focusCls) {
  const aiMuted = r >= beatRank("sz_handover_mute");
  const arrived = r >= beatRank("sz_arrived");
  const approved = r >= beatRank("sz_approved");
  const docsDone = r >= beatRank("sz_docs");
  const settled = r >= beatRank("sz_t2_settle");
  const authDone = r >= beatRank("sz_pickup_auth");
  const stopwatch = beat === "sz_inbox" ? "01:14" : "00:28.4";
  const intercepts = r >= beatRank("sz_t2_settle")
    ? ["无回执禁报到账：已拦截提前报喜", "R4 门禁拦截：核损前阻断预估价"]
    : r >= beatRank("sz_dispute_r4")
      ? ["R4 门禁拦截：核损前已阻断预估价", "无回执禁报到账门禁已就绪"]
      : ["R4 门禁已就绪（核损前锁金额）", "无回执禁报到账门禁已就绪"];

  const mgrCards = [
    h("div", { class: "pill-grid-4" },
      h("div", { class: "status-cap ok" }, h("span", {}, "派工 / 首响"), h("b", {}, "1 分钟 / 28.4s")),
      h("div", { class: "status-cap ok" }, h("span", {}, "三级预警"), h("b", {}, "3h/18h/>24h")),
      h("div", { class: `status-cap ${aiMuted ? "warn" : "ok"}` }, h("span", {}, "安安状态"), h("b", {}, aiMuted ? "已静音交棒" : "协同活跃中")),
      h("div", { class: "status-cap ok" }, h("span", {}, "自主选择权"), h("b", {}, "锁死禁删改")),
    ),

    h("div", { class: "obs-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "官微报案与查勘核损状态"),
        h("span", { class: "msg-tag" }, arrived ? "已到场 ✓" : "在途 2.3km"),
      ),
      h("div", { class: "obs-kv" }, h("span", {}, "报案单号"), h("b", { class: "num" }, CASE_META.reportNo)),
      h("div", { class: "obs-kv" }, h("span", {}, "查勘员"), h("b", {}, `${CASE_META.surveyorName}（${CASE_META.surveyorCode}）`)),
      h("div", { class: "obs-kv" }, h("span", {}, "核损与 R4 门禁"), h("b", { class: approved ? "is-cust-txt" : "is-warn-txt" }, approved ? "已通过 · ¥3,000 解锁" : "未核损 · 锁金额")),
    ),

    h("div", { class: "obs-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "四项基础材料核验"),
        h("span", { class: "obs-sub-lbl" }, "全景留存 · 定向补拍"),
      ),
      h("div", { class: "mat-pills" },
        h("div", { class: "mat-p done" }, "全景 ✓"),
        h("div", { class: "mat-p done" }, "近照 ✓"),
        h("div", { class: `mat-p ${docsDone ? "done" : ""}` }, "驾驶证"),
        h("div", { class: `mat-p ${docsDone ? "done" : ""}` }, "行驶证"),
      ),
    ),

    makeSlaPromiseCard(stepNo),

    h("div", { class: "obs-card" },
      h("div", { class: "obs-card-head" },
        h("span", {}, "出站硬门禁实时拦截回执"),
        h("span", { class: "msg-tag warn" }, `${intercepts.length} 条`),
      ),
      ...intercepts.map((t) => h("div", { class: "intercept-line" }, t)),
    ),

    h("div", { class: "obs-card" },
      h("div", { class: "obs-card-head" }, h("span", {}, "同案四回执（核赔/付款/到账分离）")),
      h("div", { class: "obs-kv" }, h("span", {}, "维修凭证"), h("b", { class: r >= beatRank("sz_t1_progress") ? "is-cust-txt num" : "num" }, r >= beatRank("sz_t1_progress") ? "REP-2026-02 ✓" : "待回传")),
      h("div", { class: "obs-kv" }, h("span", {}, "直赔授权"), h("b", { class: authDone ? "is-cust-txt" : "" }, authDone ? "《直赔转账授权书》✓" : "待签署")),
      h("div", { class: "obs-kv" }, h("span", {}, "付款流水"), h("b", { class: settled ? "is-cust-txt num" : "num" }, settled ? "PAY-2026-8841" : "待核赔发起")),
      h("div", { class: "obs-kv" }, h("span", {}, "到账回执"), h("b", { class: settled ? "is-cust-txt num" : "num" }, settled ? "RCP-2026-0092 ✓" : "见回执核销")),
    ),
  ];

  return makePhoneChrome({
    colKey: "manager",
    role: "mgr",
    islandText: "案件看板",
    islandDot: "mgr",
    headerAvatar: AVATARS.ai,
    headerTitle: "管理与智能决策透视",
    headerSub: "只读实时镜像 · 切后台自动清屏",
    headRightNode: h("span", { class: "head-chip num is-stopwatch" }, stopwatch),
    focusCls,
    bodyNode: h("div", { class: "mgr-scroll" }, ...mgrCards),
    footNode: h("div", { class: "obs-foot" },
      h("span", {}, "只读巡检 · 头像由人工智能生成仅供演示"),
      h("span", { class: "obs-shield-pill" }, "测试清屏保护"),
    ),
  });
}

// === 第 6 幕宽屏：理赔服务管理总控中心（1:1 对齐 23:06 原型 #view-manager） ===
function renderManagerHubStage({ cue, cueRatio }) {
  const isNeedsTab = cue.beat === "sz_mgr_hub_needs";
  const focusKpi = cue.id === "B033";
  const focusDrawer = cue.id === "B034";
  const focusEsc = cue.id === "B035";
  const escStage = focusEsc ? (cueRatio < 0.34 ? 1 : cueRatio < 0.67 ? 2 : 3) : 0;
  const curCase = NBA_CASES[0]; // SZ-08 重点红灯示范

  return h("section", { class: "wide-stage", "aria-label": "理赔服务管理总控中心" },
    h("div", { class: "wide-inner" },
      h("div", { class: "wide-hero" },
        h("div", {},
          h("h1", {}, "理赔服务管理总控中心"),
          h("p", {}, "整合实时服务巡检、九类客户诉求洞察与统计口径基准（示例/合成数据）"),
        ),
        h("div", { class: "seg-ctrl wide-subtabs" },
          h("span", { class: !isNeedsTab ? "is-active" : "" }, "实时服务巡检"),
          h("span", { class: isNeedsTab ? "is-active" : "" }, "九类诉求与复盘"),
          h("span", {}, "统计口径基准"),
        ),
      ),

      h("div", { class: "kpi-6" },
        ...MGR_KPI_6.map((k) => {
          const lit = focusKpi && (k.key === "reply60" || k.key === "proactive");
          return h("div", { class: `kpi-card ${lit ? "is-kpi-focus" : ""}` },
            h("small", {}, k.label),
            h("strong", { class: "num" }, k.value),
            h("em", { class: k.warn ? "warn" : "" }, k.sub),
          );
        }),
      ),

      isNeedsTab
        ? h("div", { class: "needs-stage" },
            h("div", { class: "panel-box is-ext-focus" },
              h("h3", {},
                h("span", {}, "统一九类客户诉求分布（沉淀规则引擎与知识库）"),
                h("span", { class: "panel-head-sub" }, "含二次追问与工单重开计数"),
              ),
              h("div", { class: "needs-9" },
                ...NEEDS_9.map((n) =>
                  h("div", { class: "need-card" },
                    h("div", { class: "need-card-head" },
                      h("b", {}, n.name),
                      h("strong", { class: "num" }, String(n.count)),
                    ),
                    h("small", {}, `${n.note} · 追问 ${n.follow} 次`),
                  )
                ),
              ),
            ),
            h("div", { class: "sandbox-grid" },
              h("div", { class: "panel-box" },
                h("h3", {}, h("span", {}, "近期客户单条反馈原声"), h("span", { class: "head-chip cust" }, "评价分栏")),
                h("div", { class: "obs-kv" }, h("span", {}, "SZ-02 · 好评"), h("b", {}, "“拍完照温和提醒反光，全景还帮我留着”")),
                h("div", { class: "obs-kv" }, h("span", {}, "SZ-06 · 待改进"), h("b", {}, "“账单免赔条款希望再用大白话讲透”")),
              ),
              h("div", { class: "panel-box is-ext-focus" },
                h("h3", {}, h("span", {}, "场景延展：反哺推修与返修"), h("span", { class: "head-chip staff" }, "平滑复用")),
                h("div", { class: "obs-kv" }, h("span", {}, "推修（合作网点）"), h("b", { class: "is-cust-txt" }, "已在 SZ-02 实演（锁死自主选店）")),
                h("div", { class: "obs-kv" }, h("span", {}, "返修等更多车险服务"), h("b", { class: "is-staff-txt" }, "复用规则引擎与知识库平滑延伸")),
              ),
            ),
          )
        : h("div", { class: "mgr-grid" },
            h("div", { class: "panel-box" },
              h("h3", {},
                h("span", {}, "全批重点关注队列（按紧迫度排序）"),
                h("span", { class: "panel-head-sub" }, "点击任意案件原地穿透取证"),
              ),
              h("div", { class: "mgr-queue-list" },
                ...NBA_CASES.map((c, idx) =>
                  h("div", { class: `queue-row ${idx === 0 ? "is-sel" : ""}` },
                    h("span", { class: `q-light ${c.level === "critical" ? "danger" : c.level === "high" ? "warn" : ""}` }),
                    h("div", { class: "queue-row-text" },
                      h("b", {}, c.title),
                      h("small", {}, c.meta),
                    ),
                    h("span", { class: `head-chip ${idx === 0 ? "danger" : idx === 1 ? "cust" : ""}` }, c.badge),
                  )
                ),
              ),
              h("div", { class: "esc-strip" },
                h("div", { class: `esc-pill ${escStage >= 1 ? "is-l1" : ""}` },
                  h("b", { class: "num" }, "L1 · 3 小时"),
                  h("span", {}, "提醒责任岗位并留痕"),
                ),
                h("div", { class: `esc-pill ${escStage >= 2 ? "is-l2" : ""}` },
                  h("b", { class: "num" }, "L2 · 18 小时"),
                  h("span", {}, "红色预警至机构经理"),
                ),
                h("div", { class: `esc-pill ${escStage >= 3 ? "is-l3" : ""}` },
                  h("b", { class: "num" }, "L3 · 超 24 小时"),
                  h("span", {}, "上报分公司管理岗"),
                ),
              ),
            ),

            h("div", { class: `panel-box ${focusDrawer ? "is-panel-focus" : ""}` },
              h("h3", {},
                h("span", {}, `原地穿透取证与服务督办 · ${curCase.id}`),
                h("span", { class: "head-chip staff" }, "主管督办"),
              ),
              h("div", { class: "obs-kv" }, h("span", {}, "案件摘要"), h("b", {}, curCase.title)),
              h("div", { class: "obs-kv" }, h("span", {}, "当前时效进展"), h("b", { class: "is-danger-txt" }, curCase.meta)),
              h("div", { class: "obs-card obs-card-muted" },
                h("div", { class: "obs-card-head" }, "会话原话穿透核查（无需跳页）"),
                h("p", { class: "obs-quote" }, "「第 1 张斜后 45° 全景拍得很清楚，已妥善留存不用重拍；麻烦稍微侧半步避开灯光，只补拍 1 张清晰的近照就好。」"),
              ),
              h("div", { class: "obs-card" },
                h("div", { class: "obs-card-head" }, "服务改进督办指派（关联本案证据）"),
                h("div", { class: "rem-input-mock" }, "要求：升级案件须在 60 秒内给出温暖明确首次回应"),
                h("div", { class: `rem-status-pill ${focusDrawer || focusEsc ? "is-sent" : ""}` },
                  focusDrawer || focusEsc ? "✓ 已下发督办工单至专属管家端并留痕" : "下发督办工单至专属管家端",
                ),
              ),
              h("div", { class: "obs-card" },
                h("div", { class: "obs-card-head" },
                  h("span", {}, "标准话术双审与发布"),
                  h("span", { class: "msg-tag" }, "五岗分立"),
                ),
                h("p", { class: "obs-note" }, "话术提报 → 业务初审 → 合规终审 → 发布/撤回；正式环境强制校验各岗位账号互不重合。"),
              ),
            ),
          ),
    ),
  );
}

function renderTheater({ cue, elapsedRatio, cueRatio, stageLayout = "auto", prompterOn = true }) {
  const beat = cue.beat;
  const effectiveLayout = stageLayout === "auto" ? resolveAutoLayout(beat) : stageLayout;
  if (effectiveLayout === "manager-hub") {
    return renderManagerHubStage({ cue, cueRatio });
  }

  const r = beatRank(beat);
  const meta = BEAT_META[beat] || { stepNo: 1, stage: 0, focus: "all" };
  const focusCust = meta.focus === "customer" ? "pulse-cust" : "";
  const focusStaff = meta.focus === "staff" ? "pulse-staff" : "";
  const focusMgr = meta.focus === "manager" ? "pulse-ai" : "";
  const isCredits = beat === "sz_credits";

  return h("section", { class: `t-stage ${isCredits ? "is-credits" : ""}` },
    renderMilestoneRail(meta.stepNo),
    h("div", { class: "t-phones", dataset: { layout: effectiveLayout } },
      buildCustomerColumn(beat, r, meta.stage, meta.stepNo, focusCust, cueRatio, prompterOn),
      buildStaffColumn(beat, r, meta.stepNo, focusStaff, elapsedRatio, cueRatio, prompterOn),
      buildManagerColumn(beat, r, meta.stepNo, focusMgr),
    ),
    isCredits ? h("div", { class: "t-credits-overlay" },
      h("div", { class: "t-credits-card" },
        h("span", { class: "t-credits-pill" }, "深圳南山 SZ-02 · 三天全流程闭环收官"),
        h("div", { class: "t-credits-stars-row" },
          ...["关怀", "掌控感", "速度", "便捷"].map((lbl) =>
            h("span", { class: "t-star-chip" }, lbl, h("b", {}, "★★★★★"))
          ),
        ),
        h("h2", { class: "t-credits-title" }, CORE_SLOGAN),
        h("p", { class: "t-credits-sub" }, "车险理赔管家，有速度、更有温度！"),
        h("div", { class: "t-credits-meta" },
          h("div", {}, h("strong", {}, "客户屏实演"), h("span", {}, "T+0 建群派工 · 620ms 检反光单张补拍")),
          h("div", {}, h("strong", {}, "三端同屏协同"), h("span", {}, "推修润色锁底线 · R4 锁额与静音交棒")),
          h("div", {}, h("strong", {}, "管理总控闭环"), h("span", {}, "见回执核销 · 分级督办与九类诉求延展")),
        ),
        h("p", { class: "t-credits-note" }, "全程深圳南山 SZ-02 示例/合成演练 · 头像由人工智能生成仅供演示"),
      ),
    ) : null,
  );
}

export function renderV41Stage(stageEl, ctx) {
  const node = renderTheater(ctx);
  stageEl.replaceChildren(node);
  for (const scroller of stageEl.querySelectorAll(".stream, .mgr-scroll")) {
    scroller.scrollTop = scroller.scrollHeight;
  }
}

export { ROLE_META };
