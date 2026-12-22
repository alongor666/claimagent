// 车险理赔管家 V4.1 路演舞台 · 确定性渲染引擎（零 inline style / 零 inline script，严格遵守 CSP）
import { AVATARS, PROPOSAL_STYLES, ROLE_META, SYNTH_BILL, TEAM_MEMBERS } from "./v4.1-show-data.js";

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

function svgDataUri(svgMarkup) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgMarkup);
}

// 合成地库示例照片（纯矢量无外部依赖，Retina 锐利，带「合成影像」标识）
const SYNTH_PHOTOS = {
  panorama: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 360 220">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#28313D"/><stop offset="1" stop-color="#14181F"/></linearGradient></defs>
    <rect width="360" height="220" fill="url(#g)"/>
    <rect x="0" y="138" width="360" height="82" fill="#3A4048"/>
    <path d="M0 156h360M42 138l-38 82M318 138l38 82" stroke="#E5C158" stroke-opacity=".55" stroke-width="3" fill="none"/>
    <rect x="278" y="22" width="46" height="122" rx="4" fill="#636A73"/>
    <rect x="278" y="96" width="46" height="16" fill="#E5C158"/>
    <rect x="278" y="120" width="46" height="12" fill="#222"/>
    <rect x="58" y="92" width="212" height="58" rx="18" fill="#E5EAF0"/>
    <path d="M90 92l24-30h96l26 30z" fill="#CFD7E2"/>
    <path d="M100 90l18-22h84l20 22z" fill="#222C38"/>
    <rect x="130" y="124" width="68" height="18" rx="3" fill="#0B5CAD"/>
    <text x="164" y="137" fill="#fff" font-size="10" font-family="sans-serif" text-anchor="middle">京·合成02</text>
    <rect x="64" y="106" width="28" height="12" rx="4" fill="#C9342B"/>
    <rect x="236" y="106" width="28" height="12" rx="4" fill="#C9342B"/>
    <circle cx="96" cy="150" r="18" fill="#1C1F24"/><circle cx="232" cy="150" r="18" fill="#1C1F24"/>
    <rect x="10" y="10" width="110" height="22" rx="11" fill="#000" fill-opacity=".6"/>
    <text x="65" y="25" fill="#fff" font-size="11" font-family="sans-serif" text-anchor="middle">斜角全景 · 合成示例</text>
  </svg>`),
  glare: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 360 220">
    <defs>
      <radialGradient id="gl" cx="62%" cy="44%" r="36%"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".45" stop-color="#FFEBA8" stop-opacity=".85"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="360" height="220" fill="#2A3038"/>
    <rect x="28" y="34" width="304" height="156" rx="28" fill="#D9DEE6"/>
    <rect x="52" y="68" width="256" height="62" rx="24" fill="#8D1919"/>
    <rect x="64" y="78" width="232" height="42" rx="16" fill="#C9342B"/>
    <path d="M98 118l28 24 44-16 26 22" stroke="#5A636E" stroke-width="4" fill="none" stroke-linecap="round"/>
    <circle cx="222" cy="96" r="78" fill="url(#gl)"/>
    <circle cx="222" cy="96" r="46" fill="none" stroke="#FF453A" stroke-width="3.5" stroke-dasharray="7 5"/>
    <rect x="166" y="156" width="118" height="22" rx="11" fill="#C9342B"/>
    <text x="225" y="171" fill="#fff" font-size="11" font-family="sans-serif" text-anchor="middle">检出强反光 · 遮挡</text>
    <rect x="10" y="10" width="110" height="22" rx="11" fill="#000" fill-opacity=".6"/>
    <text x="65" y="25" fill="#fff" font-size="11" font-family="sans-serif" text-anchor="middle">尾灯近照 · 合成示例</text>
  </svg>`),
  clear: svgDataUri(`<svg xmlns="${SVG_NS}" viewBox="0 0 360 220">
    <rect width="360" height="220" fill="#28313D"/>
    <rect x="28" y="34" width="304" height="156" rx="28" fill="#E4E9F0"/>
    <rect x="52" y="68" width="256" height="62" rx="24" fill="#8D1919"/>
    <rect x="64" y="78" width="232" height="42" rx="16" fill="#D13B32"/>
    <path d="M108 82l18 20-8 16M152 80l14 14 26 8" stroke="#FFFFFF" stroke-opacity=".85" stroke-width="2.5" fill="none"/>
    <path d="M98 142l34 18 46-12 36 16" stroke="#4F5966" stroke-width="4" fill="none" stroke-linecap="round"/>
    <rect x="218" y="156" width="116" height="22" rx="11" fill="#0A8754"/>
    <text x="276" y="171" fill="#fff" font-size="11" font-family="sans-serif" text-anchor="middle">裂纹清晰 · 已过检</text>
    <rect x="10" y="10" width="110" height="22" rx="11" fill="#000" fill-opacity=".6"/>
    <text x="65" y="25" fill="#fff" font-size="11" font-family="sans-serif" text-anchor="middle">侧角补拍 · 合成示例</text>
  </svg>`),
};

// 26 步里程碑映射（幕 08–11）
const BEAT_META = {
  intro3: { stepNo: 1, focus: "all", progress: 1 },
  report: { stepNo: 2, focus: "customer", progress: 2 },
  greet: { stepNo: 4, focus: "manager", progress: 4 },
  askPhoto: { stepNo: 6, focus: "customer", progress: 6 },
  photoGuide: { stepNo: 7, focus: "manager", progress: 7 },
  upload: { stepNo: 9, focus: "customer", progress: 9 },
  glare: { stepNo: 10, focus: "customer", progress: 10 },
  rephoto: { stepNo: 11, focus: "customer", progress: 11 },
  passPhoto: { stepNo: 12, focus: "manager", progress: 12 },
  latency: { stepNo: 12, focus: "manager", progress: 12 },
  focusStaff: { stepNo: 13, focus: "staff", progress: 13 },
  inbox: { stepNo: 13, focus: "staff", progress: 13 },
  atMenu: { stepNo: 14, focus: "staff", progress: 14 },
  internalCard: { stepNo: 14, focus: "staff", progress: 14 },
  proposalSheet: { stepNo: 15, focus: "staff", progress: 15 },
  complianceLock: { stepNo: 16, focus: "staff", progress: 16 },
  proposalSent: { stepNo: 17, focus: "all", progress: 17 },
  dispute: { stepNo: 18, focus: "customer", progress: 18 },
  r4Lock: { stepNo: 19, focus: "staff", progress: 19 },
  takeover: { stepNo: 20, focus: "staff", progress: 20 },
  clock: { stepNo: 21, focus: "warn", progress: 21 },
  bill: { stepNo: 22, focus: "customer", progress: 22 },
  triState: { stepNo: 23, focus: "manager", progress: 23 },
  paid: { stepNo: 24, focus: "customer", progress: 24 },
  rating: { stepNo: 26, focus: "all", progress: 26 },
  credits: { stepNo: 26, focus: "all", progress: 26 },
};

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
function renderS00({ scene, cue, elapsedRatio }) {
  const isMembers = cue.beat === "members";
  const litIdx = isMembers ? Math.min(7, Math.floor(elapsedRatio * 8.4)) : 8;
  return h("section", { class: "k-canvas k-cover" },
    h("div", { class: "k-cover-pill" },
      h("span", { class: "k-dot-live" }),
      "黑客松 · 第二组作品汇报",
    ),
    h("h1", { class: "k-cover-title" }, "车险理赔管家"),
    h("p", { class: "k-cover-sub" }, "基于人工智能的理赔服务管家 · 让理赔更透明、更高效"),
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
      h("div", { class: "k-mini-phones", ariaHidden: "true" },
        h("span", { class: "k-mini-phone is-cust" }, "客户端"),
        h("span", { class: "k-mini-phone is-staff" }, "专属管家端"),
        h("span", { class: "k-mini-phone is-mgr" }, "只读看板"),
      ),
      h("p", { class: "k-cover-note" }, "全程示例/合成数据演练 · 12 幕 6 分钟 · 聚焦智能自动回复与员工副驾驶"),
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
          h("span", { class: "k-callout-label" }, resolved ? "服务愿景 · 已点亮" : "核心痛点"),
          h("strong", {}, resolved ? "让客户感受到被关怀，从第一次联系到最后一笔回执，每一步都有人回应。" : "把「不知道谁管、不知道到哪步」的黑盒等待，变成即时确定性。"),
        ),
      ),
      h("div", { class: `k-split-visual ${resolved ? "is-resolved" : ""}` },
        h("div", { class: "k-tilt-phone" },
          h("div", { class: "k-tilt-island" }),
          h("div", { class: "k-tilt-head" },
            h("span", { class: "k-tilt-dot" }),
            resolved ? "专属理赔服务群 · 在线" : "地库刮擦报案 · 等待回应",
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
      h("div", { class: "k-arrow", ariaHidden: "true" }, "→"),
      h("div", { class: "k-card k-roles-card" },
        h("span", { class: "k-tag is-staff" }, "五岗位 · 两端同案走查"),
        h("div", { class: "k-role-chips" },
          ...roles.map(r => h("span", { class: "k-role-chip" }, r)),
        ),
        h("p", { class: "k-muted" }, "对照同一案例，从客户与员工两端逐条拆清责任与凭证。"),
      ),
      h("div", { class: "k-arrow", ariaHidden: "true" }, "→"),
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
      h("div", { class: "k-arrow", ariaHidden: "true" }, "→"),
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
      h("div", { class: "k-arrow", ariaHidden: "true" }, "→"),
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
      "不接入正式核心理赔与真实资金系统 · 工时节省与成本降幅须经试点数据验证 · 即将切入三部钛金 iPhone 实战 →",
    ),
  );
}

// === 幕 08–11：三部钛金 iPhone 自动演播剧场 ===
function makePhoneChrome({ role, islandText, islandDot, headerAvatar, headerTitle, headerSub, badgeText, focusCls, bodyNode, bottomNode }) {
  return h("section", { class: `p-col ${focusCls}`, ariaLabel: headerTitle },
    h("span", { class: "p-hw p-mute", ariaHidden: "true" }),
    h("span", { class: "p-hw p-vol-up", ariaHidden: "true" }),
    h("span", { class: "p-hw p-vol-dn", ariaHidden: "true" }),
    h("span", { class: "p-hw p-power", ariaHidden: "true" }),
    h("div", { class: "p-screen" },
      h("div", { class: "p-status" },
        h("span", { class: "num" }, "09:41"),
        h("span", { class: "p-island" },
          h("span", { class: `p-island-dot ${islandDot}` }),
          islandText,
        ),
        h("span", { class: "p-sig num" }, "5G · 100%"),
      ),
      h("div", { class: "p-head" },
        h("img", { class: `p-avatar is-${role}`, src: headerAvatar, alt: `${headerTitle}头像` }),
        h("div", { class: "p-head-meta" },
          h("strong", {}, headerTitle),
          h("small", {}, headerSub),
        ),
        badgeText ? h("span", { class: `p-pill is-${role}` }, badgeText) : null,
      ),
      h("div", { class: "p-body" }, bodyNode),
      bottomNode || h("div", { class: "p-foot-spacer" }),
      h("div", { class: "p-homebar", ariaHidden: "true" }, h("span", {})),
    ),
  );
}

function bubble(role, who, text, extraChild = null, tag = "") {
  const cls = role === "c" ? "is-cust" : role === "w" ? "is-staff" : role === "a" ? "is-ai" : "is-sys";
  return h("div", { class: `p-msg ${cls}` },
    h("div", { class: "p-msg-meta" },
      h("span", { class: "p-msg-who" }, who),
      tag ? h("span", { class: "p-msg-tag" }, tag) : null,
    ),
    h("div", { class: "p-bubble" },
      h("p", {}, text),
      extraChild,
    ),
  );
}

function buildCustomerBody(beat, r, elapsedRatio) {
  const msgs = [];
  if (r >= beatRank("report")) {
    msgs.push(bubble("c", "客户", "地库倒车蹭到柱子，尾灯刮了，人没事、车能开。"));
  }
  if (r >= beatRank("greet")) {
    msgs.push(bubble("a", "安安 · AI 管家", "已确认安全并建群带入案情，不用重说，专属管家会全程跟进。", null, "先问人再问车"));
  }
  if (r >= beatRank("askPhoto")) {
    msgs.push(bubble("c", "客户", "我选自助拍照。尾灯被撞了怎么拍，还要准备什么材料？"));
  }
  if (r >= beatRank("photoGuide")) {
    msgs.push(bubble("a", "安安 · AI 管家", "安全位置拍 1 张带车牌全景 + 1–2 张近照，避开反光；再传驾驶证、行驶证。",
      h("div", { class: "p-mini-check" }, "✓ 口语提问有据直答 · 附现场查勘备选"),
    ));
  }
  if (r >= beatRank("upload")) {
    const kept = r >= beatRank("glare");
    msgs.push(bubble("c", "客户", "上传 2 张示例照片（合成影像）",
      h("div", { class: "p-photo-row" },
        h("figure", { class: `p-thumb ${kept ? "is-kept" : ""}` },
          h("img", { src: SYNTH_PHOTOS.panorama, alt: "带车牌全景照" }),
          h("figcaption", {}, kept ? "✓ 全景已保留" : "斜角全景"),
        ),
        h("figure", { class: `p-thumb ${kept && r < beatRank("passPhoto") ? "is-glare" : ""}` },
          h("img", { src: SYNTH_PHOTOS.glare, alt: "尾灯反光近照" }),
          h("figcaption", {}, kept ? "⚠ 强反光待补" : "尾灯近照"),
        ),
      ),
    ));
  }
  if (r >= beatRank("glare") && r < beatRank("passPhoto")) {
    msgs.push(bubble("a", "安安 · AI 管家", "全景合格已保留。尾灯近照反光强，避开反光只补这一张即可。", null, "单张定向补传"));
  }
  if (r >= beatRank("rephoto")) {
    msgs.push(bubble("c", "客户", "侧一点重拍了一张，清楚吗？",
      h("div", { class: "p-photo-row" },
        h("figure", { class: `p-thumb ${r >= beatRank("passPhoto") ? "is-kept" : ""}` },
          h("img", { src: SYNTH_PHOTOS.clear, alt: "清晰补拍近照" }),
          h("figcaption", {}, r >= beatRank("passPhoto") ? "✓ 清晰过检" : "侧角补拍"),
        ),
      ),
    ));
  }
  if (r >= beatRank("passPhoto")) {
    msgs.push(bubble("a", "安安 · AI 管家", "过检！裂纹擦痕清晰，材料齐备，马上转定损。", null, "540ms 复检通过"));
  }
  if (r >= beatRank("proposalSent")) {
    msgs.push(bubble("w", "专属管家", "为您整理了 2 家合作直赔网点参考（免垫付/质保）。您可自主选择维修机构，权益不变。", null, "L2 已审阅发送"));
  }
  if (r >= beatRank("dispute")) {
    msgs.push(bubble("c", "客户", "修完大概赔多少，为啥扣免赔？我想找人工。"));
  }
  if (r >= beatRank("takeover")) {
    msgs.push(bubble("w", "专属管家", "我来专人跟进。核损前不预估金额，已沿同一工单追查上游，核准后立刻同步您。", null, "L3 人工接管"));
  }
  if (r >= beatRank("bill")) {
    const showJson = beat === "bill" && elapsedRatio > 0.56;
    msgs.push(h("div", { class: "p-bill-card" },
      h("div", { class: "p-bill-head" },
        h("strong", {}, showJson ? "结构化验真 JSON（供个人 AI）" : "人机双读透明账单（示例）"),
        h("span", { class: "p-bill-tag" }, showJson ? "JSON 视图" : "白话视图"),
      ),
      showJson
        ? h("pre", { class: "p-json" }, SYNTH_BILL.verifyJson)
        : h("div", { class: "p-bill-rows num" },
            h("div", {}, h("span", {}, "核定损失合计"), h("strong", {}, "¥3,000")),
            h("div", {}, h("span", {}, "免赔额（示例）"), h("strong", { class: "is-warn-txt" }, "− ¥150")),
            h("div", { class: "p-bill-total" }, h("span", {}, "应赔付金额"), h("strong", {}, "¥2,850")),
            h("small", { class: "p-muted" }, `凭证 ${SYNTH_BILL.repairVoucher} · ${SYNTH_BILL.receiptId}`),
          ),
    ));
  }
  if (r >= beatRank("paid")) {
    msgs.push(bubble("w", "专属管家", "您的 ¥2,850 赔款已到账，电子回执已发群内，祝出行平安。", null, "见回执报喜"));
  }
  if (r >= beatRank("rating")) {
    msgs.push(h("div", { class: "p-rating-card" },
      h("strong", {}, "四维自愿评价（结案 · #26/26）"),
      h("div", { class: "p-rating-grid" },
        h("span", {}, "关怀 ★★★★★"),
        h("span", {}, "掌控 ★★★★★"),
        h("span", {}, "速度 ★★★★★"),
        h("span", {}, "便捷 ★★★★★"),
      ),
    ));
  }

  return h("div", { class: "p-chat-stream" }, ...msgs);
}

function buildStaffBody(beat, r, elapsedRatio) {
  // 待办收件箱视图
  if (beat === "inbox" || beat === "focusStaff") {
    return h("div", { class: "p-inbox" },
      h("div", { class: "p-seg" }, h("span", {}, "本案 SIM-02"), h("span", { class: "is-active" }, "待办收件箱 (3)")),
      h("div", { class: "p-todo is-urgent" },
        h("div", { class: "p-todo-top" }, h("strong", {}, "SIM-08 · 投诉升级"), h("span", { class: "p-todo-timer num" }, "已等 74s")),
        h("p", {}, "客户连续追问理算周期，建议优先人工安抚接手。"),
      ),
      h("div", { class: "p-todo is-staff" },
        h("div", { class: "p-todo-top" }, h("strong", {}, "SIM-02 · 待批推修提案"), h("span", { class: "p-todo-chip" }, "当前本案")),
        h("p", {}, "2 家合作直赔网点已匹配，含自主选择合规条款。"),
      ),
      h("div", { class: "p-todo" },
        h("div", { class: "p-todo-top" }, h("strong", {}, "SIM-07 · 约定反馈临期"), h("span", { class: "p-todo-chip" }, "剩 18 分")),
        h("p", {}, "定损结论待复核回填，需提前向客户同步状态。"),
      ),
    );
  }

  const showAtMenu = beat === "atMenu";
  const showInternal = r >= beatRank("internalCard");
  const showSheet = beat === "proposalSheet" || beat === "complianceLock";
  const styleIdx = beat === "proposalSheet" ? Math.min(3, Math.floor(elapsedRatio * 4)) : 1;
  const activeStyle = PROPOSAL_STYLES[styleIdx];
  const lockHighlight = beat === "complianceLock";
  const showR4 = beat === "r4Lock" || beat === "takeover";

  const mainChildren = [
    h("div", { class: "p-seg" }, h("span", { class: "is-active" }, "本案 SIM-02"), h("span", {}, "待办 (3)")),
  ];

  if (r < beatRank("atMenu")) {
    mainChildren.push(
      h("div", { class: "p-obs-card" },
        h("strong", {}, "安安已接住前置流程"),
        h("p", {}, "报案摘要、拍照引导与 620ms/540ms 视觉预检自动完成，等待管家介入协同。"),
      ),
    );
  }

  if (showInternal) {
    mainChildren.push(
      h("div", { class: "p-internal-card" },
        h("div", { class: "p-internal-head" },
          h("strong", {}, "🔒 内部协同 · 客户不可见"),
          h("span", {}, "零泄漏隔离"),
        ),
        h("p", {}, h("b", {}, "@查勘助手："), "双证齐全，尾灯近照 540ms 复检通过，建议直接转入定损。"),
        h("p", {}, h("b", {}, "@维修助手："), "已匹配 2 家合作直赔网点，支持免垫付及原厂质保。"),
      ),
    );
  }

  if (showAtMenu) {
    mainChildren.push(
      h("div", { class: "p-at-menu" },
        ...[["@关心助手", "情绪安抚与回访草稿"], ["@统筹助手", "跨岗节点与时效催办"], ["@查勘助手", "影像与双证缺口核查"], ["@维修助手", "合作网点与工期匹配"]].map(([k, v]) =>
          h("div", { class: "p-at-row" }, h("strong", {}, k), h("span", {}, v))
        ),
      ),
    );
  }

  if (showR4) {
    mainChildren.push(
      h("div", { class: "p-gate-alert" },
        h("div", { class: "p-gate-head" }, h("strong", {}, "⛔ R4 出站硬门禁 · 核损前锁金额"), h("span", {}, "已拦截")),
        h("p", {}, "草稿含「大概能赔三千」→ 触发违规高亮，禁止在核损通过前作出金额承诺。"),
      ),
      h("div", { class: "p-workorder-card" },
        h("strong", {}, "同一工单 · 上游追踪"),
        h("div", { class: "p-wo-row" }, h("span", {}, "查勘影像核验"), h("b", { class: "is-cust-txt" }, "已完成")),
        h("div", { class: "p-wo-row" }, h("span", {}, "定损与免赔依据"), h("b", { class: "is-warn-txt" }, "核准中")),
      ),
    );
  }

  if (r >= beatRank("proposalSent") && !showSheet && !showR4) {
    mainChildren.push(
      h("div", { class: "p-obs-card is-done" },
        h("strong", {}, "✓ L2 推修提案已采纳发送"),
        h("p", {}, "已原子写入推荐回执（含自主选择维修机构条款），驳回路径须经二次确认。"),
      ),
    );
  }

  // 吸底唤醒胶囊
  if (r >= beatRank("internalCard") && r < beatRank("proposalSent") && !showSheet) {
    mainChildren.push(
      h("div", { class: "p-prop-pill" },
        h("span", { class: "p-prop-dot" }),
        h("span", {}, "L2 推修合作网点提案待审批"),
        h("b", {}, "审阅 ›"),
      ),
    );
  }

  // 栏内毛玻璃抽屉（仅虚化中栏内部）
  const wrap = h("div", { class: "p-staff-wrap" }, h("div", { class: "p-staff-scroll" }, ...mainChildren));
  if (showSheet) {
    wrap.append(
      h("div", { class: "p-glass-backdrop" },
        h("div", { class: "p-glass-sheet" },
          h("div", { class: "p-sheet-head" },
            h("strong", {}, "L2 推修合作网点提案"),
            h("span", { class: "p-pill is-staff" }, "3 条核验依据"),
          ),
          h("div", { class: "p-style-tabs" },
            ...PROPOSAL_STYLES.map((st, idx) =>
              h("span", { class: idx === styleIdx ? "is-active" : "" }, st.label)
            ),
          ),
          h("div", { class: "p-draft-box" },
            h("span", {}, activeStyle.prefix),
            h("span", { class: `p-locked-clause ${lockHighlight ? "is-locked-glow" : ""}` },
              "🔒 ", activeStyle.lockedClause,
            ),
          ),
          h("div", { class: "p-sheet-meta" }, "依据：① 合作网点匹配 · ② 合规锁不可删 · ③ 原子写入回执"),
          h("div", { class: "p-sheet-actions" },
            h("span", { class: "p-btn-ghost" }, "驳回（二次确认）"),
            h("span", { class: "p-btn-primary" }, "采纳并发送"),
          ),
        ),
      ),
    );
  }
  return wrap;
}

function buildManagerBody(beat, r, elapsedRatio) {
  const isSilent = r >= beatRank("r4Lock") && r < beatRank("bill");
  const clockStage = beat === "clock" ? (elapsedRatio < 0.33 ? 1 : elapsedRatio < 0.66 ? 2 : 3) : 0;
  const slaSec = beat === "inbox" ? 42 + Math.floor(elapsedRatio * 14) : 18;
  const triState = r >= beatRank("paid") ? 3 : r >= beatRank("triState") ? 2 : r >= beatRank("bill") ? 1 : 0;

  const cards = [];

  // 实时 SLA / 预检耗时
  if (beat === "inbox" || beat === "focusStaff") {
    cards.push(h("div", { class: "p-obs-card is-alert" },
      h("div", { class: "p-obs-head" }, h("strong", {}, "60s 首次有效回应 SLA"), h("span", { class: "num p-sla-live" }, `00:${String(slaSec).padStart(2, "0")}`)),
      h("p", {}, "实时监控多案首响倒计时（250ms 刷新），急单 SIM-08 优先置顶。"),
    ));
  }

  cards.push(h("div", { class: "p-obs-card" },
    h("div", { class: "p-obs-head" },
      h("strong", {}, "AI 决策与状态透视"),
      h("span", { class: `p-pill ${isSilent ? "is-warn" : "is-ai"}` }, isSilent ? "静默 · L3 接管" : "安安活跃中"),
    ),
    h("div", { class: "p-kv" }, h("span", {}, "当前案号"), h("b", { class: "num" }, "SIM-02")),
    h("div", { class: "p-kv" }, h("span", {}, "视觉预检"), h("b", { class: r >= beatRank("upload") ? "is-cust-txt num" : "" }, r >= beatRank("passPhoto") ? "620ms 检出 / 540ms 过检" : r >= beatRank("glare") ? "620ms 检出反光" : "待上传")),
    h("div", { class: "p-kv" }, h("span", {}, "隔离状态"), h("b", { class: r >= beatRank("internalCard") ? "is-cust-txt" : "" }, r >= beatRank("internalCard") ? "内部卡物理隔离 · 0 泄漏" : "双端严格分域")),
    h("div", { class: "p-kv" }, h("span", {}, "R4 金额锁"), h("b", { class: r >= beatRank("bill") ? "is-cust-txt" : "is-warn-txt" }, r >= beatRank("bill") ? "核损完成 · 已解锁" : "核损前 · 锁定禁承诺")),
  ));

  // 模拟时钟三级督办
  if (beat === "clock") {
    cards.push(h("div", { class: "p-clock-card" },
      h("div", { class: "p-obs-head" }, h("strong", {}, "⌘K 模拟时钟 · 三级督办"), h("span", { class: "p-pill is-warn" }, "模拟推进")),
      h("div", { class: `p-esc-row ${clockStage >= 1 ? "is-l1" : ""}` }, h("span", { class: "num" }, "满 3h"), h("strong", {}, "橙色提醒 · 责任岗位")),
      h("div", { class: `p-esc-row ${clockStage >= 2 ? "is-l2" : ""}` }, h("span", { class: "num" }, "满 18h"), h("strong", {}, "红色预警 · 理赔经理")),
      h("div", { class: `p-esc-row ${clockStage >= 3 ? "is-l3" : ""}` }, h("span", { class: "num" }, "> 24h"), h("strong", {}, "上报分公司管理岗熔断")),
    ));
  }

  // 三态分离核销
  cards.push(h("div", { class: "p-obs-card" },
    h("div", { class: "p-obs-head" }, h("strong", {}, "核赔 · 付款 · 回执三态分离"), h("span", { class: "p-pill is-cust" }, `${triState}/3`)),
    h("div", { class: `p-tri-row ${triState >= 1 ? "is-green" : ""}` }, h("span", {}, triState >= 1 ? "●" : "○"), "核赔通过", h("b", { class: "num" }, "¥2,850")),
    h("div", { class: `p-tri-row ${triState >= 2 ? "is-green" : ""}` }, h("span", {}, triState >= 2 ? "●" : "○"), "模拟付款流水", h("b", { class: "num" }, SYNTH_BILL.payFlow)),
    h("div", { class: `p-tri-row ${triState >= 3 ? "is-green" : ""}` }, h("span", {}, triState >= 3 ? "●" : "○"), "合成到账回执", h("b", { class: "num" }, SYNTH_BILL.receiptId)),
  ));

  return h("div", { class: "p-mgr-scroll" }, ...cards);
}

function renderTheater({ scene, cue, elapsedRatio }) {
  const beat = cue.beat;
  const r = beatRank(beat);
  const meta = BEAT_META[beat] || { stepNo: 1, focus: "all", progress: 1 };
  const focusCust = meta.focus === "customer" || meta.focus === "all" ? "is-focus-cust" : "is-dim-col";
  const focusStaff = meta.focus === "staff" || meta.focus === "all" ? "is-focus-staff" : "is-dim-col";
  const focusMgr = meta.focus === "manager" || meta.focus === "warn" || meta.focus === "all"
    ? (meta.focus === "warn" ? "is-focus-warn" : "is-focus-mgr")
    : "is-dim-col";
  const isCredits = beat === "credits";
  const isClock = beat === "clock";

  return h("section", { class: `t-stage ${isCredits ? "is-credits" : ""}` },
    h("div", { class: "t-strip" },
      h("div", { class: "t-strip-left" },
        h("span", { class: "k-eyebrow" }, `${scene.no} · ${scene.badge}`),
        h("strong", { class: "t-strip-title" }, scene.title),
      ),
      h("div", { class: "t-strip-right" },
        isClock ? h("span", { class: "t-sim-watermark" }, "⚠ 模拟推进 · 演练时钟") : null,
        h("span", { class: "t-step-pill num" }, `步骤 #${String(meta.stepNo).padStart(2, "0")} / 26`),
        h("progress", { class: "t-step-bar", max: "26", value: String(meta.progress) }),
      ),
    ),

    h("div", { class: "t-phones" },
      makePhoneChrome({
        role: "customer",
        islandText: "客户端",
        islandDot: "is-cust",
        headerAvatar: AVATARS.customer,
        headerTitle: "专属理赔服务群",
        headerSub: "SIM-02 · 地库倒车碰柱",
        badgeText: r >= beatRank("rating") ? "已结案" : "合成案例",
        focusCls: focusCust,
        bodyNode: buildCustomerBody(beat, r, elapsedRatio),
      }),
      makePhoneChrome({
        role: "staff",
        islandText: "员工端",
        islandDot: "is-staff",
        headerAvatar: AVATARS.staff,
        headerTitle: "专属理赔管家",
        headerSub: "副驾驶辅助 · 人工拍板",
        badgeText: r >= beatRank("r4Lock") ? "人工接管" : "待办 3",
        focusCls: focusStaff,
        bodyNode: buildStaffBody(beat, r, elapsedRatio),
      }),
      makePhoneChrome({
        role: "manager",
        islandText: "看板",
        islandDot: "is-ai",
        headerAvatar: AVATARS.ai,
        headerTitle: "安安与管理透视",
        headerSub: "只读投影 · 头像由人工智能生成仅供演示",
        badgeText: "只读",
        focusCls: focusMgr,
        bodyNode: buildManagerBody(beat, r, elapsedRatio),
      }),
    ),

    isCredits ? h("div", { class: "t-credits-overlay" },
      h("div", { class: "t-credits-card" },
        h("span", { class: "k-cover-pill" }, "片尾收束 · 制作彩蛋"),
        h("h2", { class: "t-credits-title" }, "从客户催着办，到公司主动办"),
        h("p", { class: "t-credits-sub" }, "车险理赔管家 · 让每一步都有人回应"),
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
  // 三端同屏剧场：始终把最新消息/卡片滚动至可视底部，保证关键动作（如补拍、透明账单、四维评价）居中清晰可见
  for (const scroller of stageEl.querySelectorAll(".p-chat-stream, .p-staff-scroll, .p-mgr-scroll")) {
    scroller.scrollTop = scroller.scrollHeight;
  }
}

export { ROLE_META };
