// ClaimAgent 总导航路由单一事实源（纯 ESM，零外部依赖，浏览器与 Node 通用）

const deepFreeze = (value) => {
  if (!value || typeof value !== "object") return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
};

export const NAV_GROUPS = deepFreeze([
  { id: "overview", label: "总览与进展", order: 1 },
  { id: "workbench", label: "演练工作台", order: 2 },
  { id: "management", label: "经理与管理", order: 3 },
  { id: "mirror", label: "大屏与观察", order: 4 },
  { id: "ecosystem", label: "验收与生态", order: 5 },
]);

const OFFLINE_LIFECYCLE = "./ClaimAgent-三端全生命周期与体验导览.html";
const OFFLINE_STATUS = "./ClaimAgent-项目动态.html";

export const NAV_ROUTES = deepFreeze([
  // 1. 总览与进展
  {
    id: "lifecycle-overview", groupId: "overview",
    title: "业务全貌：三端协同总览",
    summary: "一句话看懂客户、专属理赔管家与管理员如何协同办案，按「整体 → 局部 → 体验」推进。",
    badge: "首选起点 · 5 屏",
    keywords: ["总览", "业务全貌", "整体", "导览", "生命周期", "三端协同", "overview"],
    hrefKind: "relative", relativePath: "../status/lifecycle.html#screen=overview",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=overview`, onlineOnly: false, probeGate: "none",
  },
  {
    id: "status-overview", groupId: "overview",
    title: "项目动态：整体进度总览",
    summary: "一眼看清项目整体进度、7 个交付阶段完成状态、最新公告与后续重点收口安排。",
    badge: "4 屏动态看板",
    keywords: ["项目动态", "进度", "总览", "看板", "status"],
    hrefKind: "relative", relativePath: "../status/#screen=overview",
    offlineHref: `${OFFLINE_STATUS}#screen=overview`, onlineOnly: false, probeGate: "none",
  },
  {
    id: "lifecycle-parts", groupId: "overview",
    title: "架构演变与 6 个理赔环节边界",
    summary: "三条安全护栏与六环节 × 三角色明细，看清人工智能与人工拍板边界及架构演变。",
    keywords: ["架构演变", "拆局部", "理赔环节", "边界", "安全护栏", "AI边界", "parts"],
    hrefKind: "relative", relativePath: "../status/lifecycle.html#screen=parts",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=parts`, onlineOnly: false, probeGate: "none",
  },
  {
    id: "status-phases", groupId: "overview",
    title: "7 个项目阶段里程碑产出",
    summary: "按第 1 到第 7 阶段逐一查看历史交付、阶段演进与当前封板内容。",
    keywords: ["里程碑", "阶段", "项目动态", "架构演变", "phases"],
    hrefKind: "relative", relativePath: "../status/#screen=phases",
    offlineHref: `${OFFLINE_STATUS}#screen=phases`, onlineOnly: false, probeGate: "none",
  },
  {
    id: "status-updates", groupId: "overview",
    title: "最新动态公告与下一步计划",
    summary: "按标签筛选近期项目更新，并核对接下来三项收口动作。",
    keywords: ["动态公告", "更新", "计划", "收口", "updates"],
    hrefKind: "relative", relativePath: "../status/#screen=updates",
    offlineHref: `${OFFLINE_STATUS}#screen=updates`, onlineOnly: false, probeGate: "none",
  },
  {
    id: "lifecycle-experience", groupId: "overview",
    title: "三端联动互动演播",
    summary: "按 01→06 单人免切号点完建议卡、五项核验、反光补拍与模拟清屏，零写库。",
    badge: "免登录模拟",
    keywords: ["互动演播", "模拟", "免登录", "6步", "体验", "experience"],
    hrefKind: "relative", relativePath: "../status/lifecycle.html#screen=experience",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=experience`, onlineOnly: false, probeGate: "none",
  },

  // 2. 演练工作台
  {
    id: "single-v3", groupId: "workbench",
    title: "8791 单案 26 步实操",
    summary: "现场演示推荐 · 独立专服 #01–#26 双端同号步进，支持经运维脚本复位重跑。",
    badge: "8791 按需启停",
    keywords: ["8791", "单案", "单案实操", "26步", "演练工作台", "v3", "single"],
    hrefKind: "single8791", relativePath: "", onlineOnly: true, probeGate: "single8791",
  },
  {
    id: "injury-v3", groupId: "workbench",
    title: "8792 人伤 18 步实操",
    summary: "双方涉人伤独立专服 · 11 组双轨赔付、现场查勘与人伤调解 #01–#18 步进，支持经运维脚本复位重跑。",
    badge: "8792 人伤专服",
    keywords: ["8792", "人伤", "涉人伤", "单案", "18步", "演练工作台", "v3", "injury", "11组"],
    hrefKind: "injury8792", relativePath: "v3.html", onlineOnly: true, probeGate: "injury8792",
  },
  {
    id: "chat-v3", groupId: "workbench",
    title: "十组常驻多案办理端",
    summary: "十组常驻多案群实操演练工作台，办理客户报案、核验、协商与跟进任务。",
    badge: "十组常驻",
    keywords: ["演练工作台", "办理端", "十组", "常驻", "多案", "群聊", "chat", "v3"],
    hrefKind: "relative", relativePath: "../chat/v3.html", onlineOnly: true, probeGate: "none",
  },
  {
    id: "chat-center", groupId: "workbench",
    title: "理赔演练中心",
    summary: "进入办理席统一入口，按授权角色查看所属会话与合成案例房间。",
    keywords: ["演练中心", "演练工作台", "办理席", "入口", "chat"],
    hrefKind: "relative", relativePath: "../chat/", onlineOnly: true, probeGate: "none",
  },

  // 3. 经理与管理
  {
    id: "manager-workspace", groupId: "management",
    title: "经理工作台（管理总控）",
    summary: "管理总控四合一：指标监控、整改重开、话术直发与模拟时钟导演台。",
    badge: "管理总控",
    keywords: ["经理工作台", "管理总控", "导演台", "整改", "重开", "话术", "manager-workspace"],
    hrefKind: "relative", relativePath: "../chat/manager-workspace.html", onlineOnly: true, probeGate: "none",
  },
  {
    id: "manager-board", groupId: "management",
    title: "经理看板（管理看板）",
    summary: "按批次聚合查看办理进度、质量指标、整改记录与同批活跃组状态。",
    keywords: ["经理看板", "管理看板", "指标", "质量", "看板", "manager"],
    hrefKind: "relative", relativePath: "../chat/manager.html", onlineOnly: true, probeGate: "none",
  },

  // 4. 大屏与观察
  {
    id: "single-live-stage", groupId: "mirror",
    title: "单案超管三端投屏（02 组）",
    summary: "8791 独立专服 02 组三端联动实时镜像投屏，适合现场单案演示。",
    badge: "8791 投屏",
    keywords: ["8791", "单案投屏", "02组", "三端投屏", "实时大屏", "v4-live-stage"],
    hrefKind: "single8791", relativePath: "v4-live-stage.html?pack=02", onlineOnly: true, probeGate: "single8791",
  },
  {
    id: "injury-live-stage", groupId: "mirror",
    title: "人伤超管三端投屏（11 组）",
    summary: "8792 涉人伤独立专服 11 组三端联动实时镜像投屏，完整呈现双轨赔付与回执。",
    badge: "8792 投屏",
    keywords: ["8792", "人伤投屏", "涉人伤", "11组", "三端投屏", "实时大屏", "v4-live-stage", "injury"],
    hrefKind: "injury8792", relativePath: "v4-live-stage.html?pack=11", onlineOnly: true, probeGate: "injury8792",
  },
  {
    id: "v4-live-stage", groupId: "mirror",
    title: "V4 实时大屏（十组三端镜像）",
    summary: "观察会话视角实时同步展示十组客户、管家与管理三端联动状态。",
    badge: "实时大屏",
    keywords: ["V4", "实时大屏", "三端镜像", "十组", "投屏", "观察", "live-stage"],
    hrefKind: "relative", relativePath: "../chat/v4-live-stage.html", onlineOnly: true, probeGate: "none",
  },
  {
    id: "v5-show", groupId: "mirror",
    title: "V5 观察",
    summary: "受控场次开启且当前会话具备范围授权时可用，实时核对批次与分组范围。",
    badge: "受控观察",
    keywords: ["V5", "观察", "V5观察", "受控场次", "scope", "v5-show"],
    hrefKind: "v5Mirror", relativePath: "../chat/v5-show.html", onlineOnly: true, probeGate: "v5Scope",
  },
  {
    id: "v4-show", groupId: "mirror",
    title: "V4 正式路演",
    summary: "原速讲标路演衔接规则分流沙盒与三级熔断模拟时钟水印。",
    badge: "讲标路演",
    keywords: ["V4", "正式路演", "路演", "规则沙盒", "熔断", "v4-show"],
    hrefKind: "relative", relativePath: "../chat/v4-show.html", onlineOnly: true, probeGate: "none",
  },
  {
    id: "v4.1-show", groupId: "mirror",
    title: "V4.1 六分钟剧场",
    summary: "6:02 自动演播剧场，聚焦 AI 自动回复与员工协同。",
    badge: "自动演播",
    keywords: ["V4.1", "六分钟剧场", "自动演播", "AI自动回复", "员工协同", "v4.1-show"],
    hrefKind: "relative", relativePath: "../chat/v4.1-show.html", onlineOnly: true, probeGate: "none",
  },

  // 5. 验收与生态
  {
    id: "readiness-checks", groupId: "ecosystem",
    title: "17 项现场评审打勾单",
    summary: "直达验收清单与 7 项竣工门禁、5 项真机必检，离线可查。",
    keywords: ["验收单", "打勾单", "17项", "评审", "检查清单", "readiness", "checks"],
    hrefKind: "relative", relativePath: "../status/lifecycle.html#screen=readiness&tab=checks",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=readiness&tab=checks`, onlineOnly: false, probeGate: "none",
  },
  {
    id: "plan-submit", groupId: "ecosystem",
    title: "方案收集",
    summary: "外部生态与团队协作提交业务建议、话术补充或演练优化方案。",
    keywords: ["外部生态", "方案收集", "建议", "提交", "话术补充", "plan"],
    hrefKind: "plan", relativePath: "../plan/", onlineOnly: true, probeGate: "plan",
  },
  {
    id: "workbuddy-guide", groupId: "ecosystem",
    title: "需求采访指引",
    summary: "一线理赔岗位访谈提纲与口径记录方法。",
    keywords: ["需求采访", "采访指引", "访谈提纲", "口径记录", "workbuddy"],
    hrefKind: "relative", relativePath: "../workbuddy/", onlineOnly: true, probeGate: "none",
  },
  {
    id: "collab-portal", groupId: "ecosystem",
    title: "协作门户",
    summary: "外部生态协作门户统一入口，仅在线上且服务端显式启用门户时展示。",
    keywords: ["门户", "协作门户", "外部生态", "portal"],
    hrefKind: "portal", relativePath: "../portal/", onlineOnly: true, probeGate: "portal",
  },
]);

const CLAIMAGENT_NAV_PATH_RE = /^(\/demos\/claimagent(?:-v4-(?:single|injury))?)\/nav(?:\/|$)/;
const UNAVAILABLE_HEALTH_KINDS = new Set(["app_unavailable", "gateway_unavailable", "network_error"]);

const access = (state, label, interactive = false) => ({ state, label, interactive });
const disabledHref = () => ({ href: null, disabled: true });

function readPort(locationLike) {
  if (locationLike?.port !== undefined && locationLike?.port !== null && String(locationLike.port).trim() !== "") {
    return String(locationLike.port).trim();
  }
  if (typeof locationLike?.origin === "string" && locationLike.origin) {
    try {
      return new URL(locationLike.origin).port || "";
    } catch {
      return "";
    }
  }
  return "";
}

function makeOnlineContext(mode, basePath, singlePrefix) {
  return {
    mode,
    basePath,
    healthUrl: "../api/health",
    capabilitiesUrl: "../chat/api/v3/quality?view=capabilities",
    scopeUrl: "../chat/api/v3/quality?view=scope",
    portalUrl: "../portal/",
    planUrl: "../plan/",
    singleHealthUrl: `${singlePrefix}claimagent-v4-single/api/health`,
    singleBaseUrl: `${singlePrefix}chat-v4-single/`,
    injuryHealthUrl: `${singlePrefix}claimagent-v4-injury/api/health`,
    injuryBaseUrl: `${singlePrefix}chat-v4-injury/`,
  };
}

/**
 * 解析导航运行上下文，严格区分离线文件、挂载子路径、本地跨端口与根挂载。
 */
export function resolveNavContext(locationLike = {}) {
  const protocol = typeof locationLike?.protocol === "string" ? locationLike.protocol.toLowerCase() : "";
  const pathname = typeof locationLike?.pathname === "string" ? locationLike.pathname : "";

  if (protocol === "file:" || locationLike?.offlineBundle === true) {
    return {
      mode: "offline-file",
      basePath: "./",
      healthUrl: null,
      capabilitiesUrl: null,
      scopeUrl: null,
      portalUrl: null,
      planUrl: null,
      singleHealthUrl: null,
      singleBaseUrl: null,
      injuryHealthUrl: null,
      injuryBaseUrl: null,
    };
  }

  const claimagentMatch = CLAIMAGENT_NAV_PATH_RE.exec(pathname);
  if (claimagentMatch) return makeOnlineContext("claimagent-mount", claimagentMatch[1], "../../");

  const port = readPort(locationLike);
  const basePath = pathname.replace(/\/nav(?:\/.*)?$/, "") || "/";
  const mode = protocol === "http:" && port && port !== "80" ? "cross-port-local" : "root-mount";
  return makeOnlineContext(mode, basePath, "../");
}

/**
 * 解析路由在当前上下文下的目标链接；离线不可用或缺失基址时返回禁用态。
 */
export function resolveRouteHref(route, context) {
  if (!route || !context) return disabledHref();

  if (context.mode === "offline-file") {
    return !route.onlineOnly && typeof route.offlineHref === "string" && route.offlineHref
      ? { href: route.offlineHref, disabled: false }
      : disabledHref();
  }

  if (route.hrefKind === "portal") return context.portalUrl ? { href: context.portalUrl, disabled: false } : disabledHref();
  if (route.hrefKind === "plan") return context.planUrl ? { href: context.planUrl, disabled: false } : disabledHref();
  if (route.hrefKind === "single8791") {
    if (!context.singleBaseUrl) return disabledHref();
    const rel = typeof route.relativePath === "string" ? route.relativePath.replace(/^\/+/, "") : "";
    return { href: `${context.singleBaseUrl}${rel}`, disabled: false };
  }
  if (route.hrefKind === "injury8792") {
    if (!context.injuryBaseUrl) return disabledHref();
    const rel = typeof route.relativePath === "string" ? route.relativePath.replace(/^\/+/, "") : "";
    return { href: `${context.injuryBaseUrl}${rel}`, disabled: false };
  }
  return typeof route.relativePath === "string" && route.relativePath
    ? { href: route.relativePath, disabled: false }
    : disabledHref();
}

function evaluateToggleGate(enabled, probeKind, healthKind) {
  if (probeKind === "session_expired") return access("session_expired", "登录已失效");
  if (enabled === true) return access("ready", "已启用", true);
  if (enabled === false) return access("disabled", "未启用");
  if (probeKind === "unavailable" || UNAVAILABLE_HEALTH_KINDS.has(healthKind)) {
    return access("unavailable_session", "暂不可用");
  }
  return access("checking", "检测中");
}

/**
 * 根据运行能力与范围探测结果评估入口可用态：
 * - 离线禁用全部 onlineOnly；
 * - 仅显式布尔 false 标 disabled「未启用」；
 * - V5 403 标 unavailable_session「当前会话不可用」；
 * - opaqueredirect / 401 标 session_expired「登录已失效」。
 */
export function evaluateRouteAccess(route, capabilities = {}, scopeProbe = {}) {
  const caps = capabilities && typeof capabilities === "object" ? capabilities : {};
  const scope = scopeProbe && typeof scopeProbe === "object" ? scopeProbe : {};

  if (!route) return access("disabled", "未启用");
  if (caps.offline === true) {
    return route.onlineOnly ? access("offline", "需联网登录") : access("ready", "离线可访问", true);
  }
  if (route.onlineOnly && caps.healthKind === "session_expired") {
    return access("session_expired", "登录已失效");
  }

  switch (route.probeGate) {
    case "portal":
      return evaluateToggleGate(caps.portalEnabled, caps.portalProbeKind, caps.healthKind);
    case "plan":
      return evaluateToggleGate(caps.planEnabled, caps.planProbeKind, caps.healthKind);
    case "single8791":
      if (caps.singleReady === true) return access("ready", "8791 在线 · 推荐", true);
      if (caps.singleReady === false) return access("offline", "独立单案服务离线或未挂载");
      return access("checking", "检测 8791 状态");
    case "injury8792":
      if (caps.injuryReady === true) return access("ready", "8792 在线 · 推荐", true);
      if (caps.injuryReady === false) return access("offline", "人伤专服离线或未挂载");
      return access("checking", "检测 8792 状态");
    case "v5Scope":
      if (scope.kind === "session_expired") return access("session_expired", "登录已失效");
      if (scope.kind === "forbidden") return access("unavailable_session", "当前会话不可用");
      if (scope.kind === "unavailable") return access("unavailable_session", "受控范围暂不可用");
      if (scope.kind === "ok") {
        return scope.observer === true || Array.isArray(scope.packs)
          ? access("ready", "可访问", true)
          : access("unavailable_session", "当前会话不可用");
      }
      return access("checking", "检测受控范围");
    default:
      return access("ready", "可访问", true);
  }
}

// ============================================================================
// Codex 风格全站统一应用壳单一事实源（1/2/3 级目录、跨服路径与三态视角模型）
// 注：新增 Codex 结构均使用 `label` 而非 `title`，保持与 portal-sync 路由盘点正则隔离。
// ============================================================================

export const CODEX_TOP_ENTRIES = deepFreeze([
  {
    id: "v4-roadshow",
    routeId: "v4-show",
    icon: "▶",
    label: "V4 正式路演",
    targetKind: "mainChat",
    path: "v4-show.html",
    onlineOnly: true,
    capabilityGate: "none",
  },
  {
    id: "lifecycle-guide",
    routeId: "lifecycle-overview",
    icon: "◎",
    label: "30 秒全貌与沙盘",
    targetKind: "mainClaimagent",
    path: "status/lifecycle.html",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=overview`,
    standaloneHref: "#screen=overview",
    onlineOnly: false,
    capabilityGate: "none",
  },
  {
    id: "project-status",
    routeId: "status-overview",
    icon: "⊞",
    label: "项目动态与进展",
    targetKind: "mainClaimagent",
    path: "status/",
    offlineHref: `${OFFLINE_STATUS}#screen=overview`,
    standaloneHref: null,
    onlineOnly: false,
    capabilityGate: "none",
  },
  {
    id: "manager-control",
    routeId: "manager-workspace",
    icon: "⚖",
    label: "质检与管理总控",
    targetKind: "mainChat",
    path: "manager-workspace.html",
    onlineOnly: true,
    capabilityGate: "manager",
    crossPortToMain: true,
  },
]);

export const CODEX_OFFLINE_EXTRA = deepFreeze([
  {
    id: "readiness-checks",
    routeId: "readiness-checks",
    icon: "✓",
    label: "17 项现场验收单",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=readiness&tab=checks`,
    standaloneHref: "#screen=readiness&tab=checks",
    onlineOnly: false,
    capabilityGate: "none",
  },
]);

export const CODEX_WORKSPACES = deepFreeze([
  {
    id: "single-8791",
    instance: "single",
    port: "8791",
    label: "车损单案 · 26 步（8791）",
    shortLabel: "车损单案 (8791)",
    packId: "02",
    items: [
      {
        id: "single-02",
        label: "02 组 · 倒车碰柱",
        targetKind: "singleChat",
        smartDefault: true,
        stagePath: "v4-live-stage.html?session=v4-single-live&pack=02",
        deskPath: "v3.html",
        onlineOnly: true,
        capabilityGate: "none",
      },
    ],
  },
  {
    id: "injury-8792",
    instance: "injury",
    port: "8792",
    label: "人伤单案 · 18 步（8792）",
    shortLabel: "人伤单案 (8792)",
    packId: "11",
    items: [
      {
        id: "injury-11",
        label: "11 组 · 双方涉人伤",
        targetKind: "injuryChat",
        smartDefault: true,
        stagePath: "v4-live-stage.html?pack=11",
        deskPath: "v3.html",
        onlineOnly: true,
        capabilityGate: "none",
      },
    ],
  },
  {
    id: "main-8790",
    instance: "main",
    port: "8790",
    label: "十组常驻多案（8790）",
    shortLabel: "十组常驻多案 (8790)",
    packId: null,
    items: [
      {
        id: "main-seat",
        routeId: "chat-v3",
        label: "我的服务群",
        targetKind: "mainChat",
        path: "v3.html",
        onlineOnly: true,
        capabilityGate: "seat",
      },
      {
        id: "main-stage",
        routeId: "v4-live-stage",
        label: "十组同案镜像大屏",
        targetKind: "mainChat",
        path: "v4-live-stage.html",
        onlineOnly: true,
        capabilityGate: "liveStage",
      },
      {
        id: "main-v5",
        routeId: "v5-show",
        label: "V5 同案观察复盘",
        targetKind: "mainChat",
        path: "v5-show.html",
        onlineOnly: true,
        capabilityGate: "observer",
      },
    ],
  },
]);

export const CODEX_FOOTER_LINKS = deepFreeze([
  {
    id: "workbuddy-guide",
    routeId: "workbuddy-guide",
    icon: "✎",
    label: "需求采访指引",
    targetKind: "mainClaimagent",
    path: "workbuddy/",
    onlineOnly: true,
  },
  {
    id: "project-nav",
    icon: "▤",
    label: "项目总导航",
    targetKind: "mainClaimagent",
    path: "nav/",
    offlineHref: "./ClaimAgent-总导航.html",
    standaloneHref: null,
    onlineOnly: false,
  },
]);

const KNOWN_SHELL_VIEWS = new Set(["stage", "hub", "manager", "guide", "roadshow", "desk", "nav", "workbuddy"]);

function decodePathnameSafe(pathname = "/") {
  const raw = String(pathname ?? "/");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function detectShellView(pathname = "/", explicitView = "") {
  const cleanExplicit = String(explicitView ?? "").trim().toLowerCase();
  if (KNOWN_SHELL_VIEWS.has(cleanExplicit)) return cleanExplicit;
  const p = decodePathnameSafe(pathname).toLowerCase();
  if (p.includes("v4-live-stage") || p.includes("v5-show")) return "stage";
  if (p.includes("v4-show") || p.includes("v4.1-show")) return "roadshow";
  if (/(?:^|\/)v3(?:\.html)?(?:$|[?#])/.test(p)) return "desk";
  if (p.includes("manager")) return "manager";
  if (p.includes("lifecycle") || /\/status(?:\/|$)/.test(p) || p.includes("项目动态") || p.includes("全生命周期")) return "guide";
  if (/\/workbuddy(?:\/|$)/.test(p)) return "workbuddy";
  if (/\/nav(?:\/|$)/.test(p) || p.includes("总导航")) return "nav";
  return "hub";
}

function parseScreenHash(hash = "") {
  const raw = String(hash ?? "").replace(/^#/, "");
  if (!raw) return "";
  if (raw.includes("=")) {
    const params = new URLSearchParams(raw);
    return (params.get("screen") || "").trim().toLowerCase();
  }
  return raw.trim().toLowerCase();
}

/**
 * 解析全站任意页面路径下的 Codex 应用壳上下文（实例归属、跨服基址与健康/能力探测路径）。
 */
export function resolveShellContext({
  pathname = "/",
  protocol = "https:",
  offlineBundle = false,
  offlineSuite = false,
} = {}) {
  const isOffline = String(protocol || "").toLowerCase() === "file:" || Boolean(offlineBundle);
  if (isOffline) {
    return {
      offline: true,
      offlineSuite: Boolean(offlineSuite),
      instance: "main",
      currentChatBase: null,
      mainChatBase: null,
      mainClaimagentBase: null,
      singleChatBase: null,
      injuryChatBase: null,
      healthUrl: null,
      mainHealthUrl: null,
      singleHealthUrl: null,
      injuryHealthUrl: null,
      capabilitiesUrl: null,
    };
  }

  const p = String(pathname || "/");
  const isSingle = /\/(?:chat|claimagent)-v4-single(?:\/|$)/.test(p);
  const isInjury = /\/(?:chat|claimagent)-v4-injury(?:\/|$)/.test(p);
  const instance = isSingle ? "single" : isInjury ? "injury" : "main";

  // 1. /demos/chat-v4-(single|injury)/...
  if (/^\/demos\/chat-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance,
      currentChatBase: "",
      mainChatBase: "../claimagent/chat/",
      mainClaimagentBase: "../claimagent/",
      singleChatBase: isSingle ? "" : "../chat-v4-single/",
      injuryChatBase: isInjury ? "" : "../chat-v4-injury/",
      healthUrl: "api/health",
      mainHealthUrl: "../claimagent/api/health",
      singleHealthUrl: isSingle ? "api/health" : "../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "api/health" : "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  // 2. /demos/claimagent-v4-(single|injury)/chat/...
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance,
      currentChatBase: "",
      mainChatBase: "../../claimagent/chat/",
      mainClaimagentBase: "../../claimagent/",
      singleChatBase: isSingle ? "" : "../../chat-v4-single/",
      injuryChatBase: isInjury ? "" : "../../chat-v4-injury/",
      healthUrl: "api/health",
      mainHealthUrl: "../../claimagent/api/health",
      singleHealthUrl: isSingle ? "api/health" : "../../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "api/health" : "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  // 3. /demos/claimagent-v4-(single|injury)/(status|nav|workbuddy|plan)/...
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance,
      currentChatBase: "../chat/",
      mainChatBase: "../../claimagent/chat/",
      mainClaimagentBase: "../../claimagent/",
      singleChatBase: isSingle ? "../chat/" : "../../chat-v4-single/",
      injuryChatBase: isInjury ? "../chat/" : "../../chat-v4-injury/",
      healthUrl: "../api/health",
      mainHealthUrl: "../../claimagent/api/health",
      singleHealthUrl: isSingle ? "../api/health" : "../../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "../api/health" : "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "../chat/api/v3/quality?view=capabilities",
    };
  }
  // 4. /demos/claimagent-v4-(single|injury)/ (顶层)
  if (/^\/demos\/claimagent-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance,
      currentChatBase: "chat/",
      mainChatBase: "../claimagent/chat/",
      mainClaimagentBase: "../claimagent/",
      singleChatBase: isSingle ? "chat/" : "../chat-v4-single/",
      injuryChatBase: isInjury ? "chat/" : "../chat-v4-injury/",
      healthUrl: "api/health",
      mainHealthUrl: "../claimagent/api/health",
      singleHealthUrl: isSingle ? "api/health" : "../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "api/health" : "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "chat/api/v3/quality?view=capabilities",
    };
  }
  // 5. /demos/chat/...（8790 独立群挂载）
  if (/^\/demos\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance: "main",
      currentChatBase: "",
      mainChatBase: "",
      mainClaimagentBase: "../claimagent/",
      singleChatBase: "../chat-v4-single/",
      injuryChatBase: "../chat-v4-injury/",
      healthUrl: "api/health",
      mainHealthUrl: "api/health",
      singleHealthUrl: "../claimagent-v4-single/api/health",
      injuryHealthUrl: "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  // 6. /demos/claimagent/chat/...
  if (/^\/demos\/claimagent\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance: "main",
      currentChatBase: "",
      mainChatBase: "",
      mainClaimagentBase: "../",
      singleChatBase: "../../chat-v4-single/",
      injuryChatBase: "../../chat-v4-injury/",
      healthUrl: "api/health",
      mainHealthUrl: "api/health",
      singleHealthUrl: "../../claimagent-v4-single/api/health",
      injuryHealthUrl: "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  // 7. /demos/claimagent/(status|nav|workbuddy|plan)/...
  if (/^\/demos\/claimagent\/(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance: "main",
      currentChatBase: "../chat/",
      mainChatBase: "../chat/",
      mainClaimagentBase: "../",
      singleChatBase: "../../chat-v4-single/",
      injuryChatBase: "../../chat-v4-injury/",
      healthUrl: "../api/health",
      mainHealthUrl: "../api/health",
      singleHealthUrl: "../../claimagent-v4-single/api/health",
      injuryHealthUrl: "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "../chat/api/v3/quality?view=capabilities",
    };
  }
  // 8. /chat/...（根挂载）
  if (/^\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance: "main",
      currentChatBase: "",
      mainChatBase: "",
      mainClaimagentBase: "../",
      singleChatBase: "../chat-v4-single/",
      injuryChatBase: "../chat-v4-injury/",
      healthUrl: "api/health",
      mainHealthUrl: "api/health",
      singleHealthUrl: "../claimagent-v4-single/api/health",
      injuryHealthUrl: "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  // 9. /(status|nav|workbuddy|plan)/...（根挂载子目录）
  if (/^\/(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      offlineSuite: false,
      instance: "main",
      currentChatBase: "../chat/",
      mainChatBase: "../chat/",
      mainClaimagentBase: "../",
      singleChatBase: "../chat-v4-single/",
      injuryChatBase: "../chat-v4-injury/",
      healthUrl: "../api/health",
      mainHealthUrl: "../api/health",
      singleHealthUrl: "../claimagent-v4-single/api/health",
      injuryHealthUrl: "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "../chat/api/v3/quality?view=capabilities",
    };
  }
  // 10. 根路径或 /demos/claimagent/ 顶层
  const isDemosRoot = /^\/demos\/claimagent(?:\/|$)/.test(p);
  return {
    offline: false,
    offlineSuite: false,
    instance: "main",
    currentChatBase: "chat/",
    mainChatBase: "chat/",
    mainClaimagentBase: "",
    singleChatBase: isDemosRoot ? "../chat-v4-single/" : "chat-v4-single/",
    injuryChatBase: isDemosRoot ? "../chat-v4-injury/" : "chat-v4-injury/",
    healthUrl: "api/health",
    mainHealthUrl: "api/health",
    singleHealthUrl: isDemosRoot ? "../claimagent-v4-single/api/health" : "claimagent-v4-single/api/health",
    injuryHealthUrl: isDemosRoot ? "../claimagent-v4-injury/api/health" : "claimagent-v4-injury/api/health",
    capabilitiesUrl: "chat/api/v3/quality?view=capabilities",
  };
}

function resolveTargetHref(targetKind, relPath, ctx) {
  const clean = String(relPath || "").replace(/^\/+/, "");
  if (targetKind === "mainChat") return ctx.mainChatBase !== null ? `${ctx.mainChatBase}${clean}` : null;
  if (targetKind === "mainClaimagent") return ctx.mainClaimagentBase !== null ? `${ctx.mainClaimagentBase}${clean}` : null;
  if (targetKind === "singleChat") return ctx.singleChatBase !== null ? `${ctx.singleChatBase}${clean}` : null;
  if (targetKind === "injuryChat") return ctx.injuryChatBase !== null ? `${ctx.injuryChatBase}${clean}` : null;
  return ctx.currentChatBase !== null ? `${ctx.currentChatBase}${clean}` : null;
}

function normalizeServiceStatus(raw, isCurrent) {
  if (raw === true || raw === "online") return "online";
  if (raw === false || raw === "offline") return "offline";
  if (raw === "standby") return "standby";
  if (isCurrent) return "online";
  return "checking";
}

/**
 * 严格按能力层级推导全站统一角色标签：
 * liveStage -> 超管只读观察席；manager -> 管理观察席；observer -> 受控观察席；seat -> 一线办理席；其余 -> 平台访问视角。
 */
export function deriveCodexRoleLabel(capabilities, offline = false) {
  if (offline) return "离线预览";
  if (!capabilities || typeof capabilities !== "object") return "平台会话";
  if (capabilities.liveStage === true) return "超管只读观察席";
  if (capabilities.manager === true) return "管理观察席";
  if (capabilities.observer === true) return "受控观察席";
  if (capabilities.seat === true) return "一线办理席";
  return "平台访问视角";
}

/**
 * 纯函数：计算 Codex 应用壳完整视图模型（一级全局入口、二级演练工作区、三级顶栏视角切换、面包屑与底部入口）。
 */
export function resolveShellModel({
  pathname = "/",
  search = "",
  hash = "",
  protocol = "https:",
  offlineBundle = false,
  offlineSuite = false,
  explicitView = "",
  shellMode = "",
  capabilities = null,
  services = null,
} = {}) {
  const ctx = resolveShellContext({ pathname, protocol, offlineBundle, offlineSuite });
  const p = decodePathnameSafe(pathname).toLowerCase();
  const view = detectShellView(p, explicitView);
  const isV5 = p.includes("v5-show");
  const isV41 = p.includes("v4.1-show");
  const isManagerBoard = /(?:^|\/)manager\.html(?:$|[?#])/.test(p);
  const isLifecyclePage = p.includes("lifecycle") || (ctx.offline && !p.includes("项目动态") && !/\/status\/?(?:index\.html)?$/.test(p));
  const isStatusPage = !isLifecyclePage && (p.includes("项目动态") || /\/status\/?(?:index\.html)?$/.test(p));
  const activeScreen = parseScreenHash(hash);

  const cleanMode = String(shellMode || "").trim().toLowerCase();
  const resolvedShellMode = cleanMode === "expanded" || cleanMode === "collapsed"
    ? cleanMode
    : (view === "stage" || view === "roadshow" || view === "desk" ? "collapsed" : "expanded");
  const compactTopbar = resolvedShellMode === "collapsed" || view === "stage" || view === "roadshow" || view === "desk";

  const caps = capabilities && typeof capabilities === "object" ? capabilities : null;
  const svc = services && typeof services === "object" ? services : {};
  const serviceStatus = {
    main: ctx.offline ? "offline" : normalizeServiceStatus(svc.main, ctx.instance === "main"),
    single: ctx.offline ? "offline" : normalizeServiceStatus(svc.single, ctx.instance === "single"),
    injury: ctx.offline ? "offline" : normalizeServiceStatus(svc.injury, ctx.instance === "injury"),
  };

  // 1. 顶部 4 项全局平铺入口（离线模式仅保留离线可达项 + 17 项验收单）
  const topEntries = [];
  for (const entry of CODEX_TOP_ENTRIES) {
    if (ctx.offline) {
      if (entry.onlineOnly) continue;
      const href = ctx.offlineSuite ? entry.offlineHref : entry.standaloneHref;
      if (!href && !ctx.offlineSuite) continue;
      const active = (entry.id === "lifecycle-guide" && isLifecyclePage && activeScreen !== "readiness")
        || (entry.id === "project-status" && isStatusPage);
      topEntries.push({
        id: entry.id,
        icon: entry.icon,
        label: entry.label,
        href: href || null,
        railView: entry.id === "lifecycle-guide" ? "guide" : entry.id === "manager-control" ? "manager" : entry.id,
        active,
        visible: Boolean(href),
        disabled: !href,
      });
      continue;
    }

    const visible = entry.capabilityGate === "manager" ? caps?.manager === true : true;
    const href = resolveTargetHref(entry.targetKind, entry.path, ctx);
    const active = (entry.id === "v4-roadshow" && view === "roadshow")
      || (entry.id === "lifecycle-guide" && view === "guide" && !isStatusPage)
      || (entry.id === "project-status" && view === "guide" && isStatusPage)
      || (entry.id === "manager-control" && view === "manager");
    topEntries.push({
      id: entry.id,
      icon: entry.icon,
      label: entry.label,
      href,
      railView: entry.id === "lifecycle-guide" ? "guide" : entry.id === "manager-control" ? "manager" : entry.id,
      active,
      visible,
      disabled: !href,
    });
  }

  if (ctx.offline) {
    for (const extra of CODEX_OFFLINE_EXTRA) {
      const href = ctx.offlineSuite
        ? (isLifecyclePage ? extra.standaloneHref : extra.offlineHref)
        : extra.standaloneHref;
      topEntries.push({
        id: extra.id,
        icon: extra.icon,
        label: extra.label,
        href,
        railView: "readiness",
        active: isLifecyclePage && activeScreen === "readiness",
        visible: Boolean(href),
        disabled: !href,
      });
    }
  }

  // 2. 中部「演练工作区」（仅在线模式展示 3 个实例对象）
  const workspaces = ctx.offline ? [] : CODEX_WORKSPACES.map(ws => {
    const st = serviceStatus[ws.instance];
    const items = [];
    for (const item of ws.items) {
      let visible = true;
      if (item.capabilityGate === "seat") visible = caps ? caps.seat === true || (ctx.instance === "main" && view === "desk") : true;
      else if (item.capabilityGate === "liveStage") visible = caps ? caps.liveStage === true || (ctx.instance === "main" && view === "stage" && !isV5) : (ctx.instance === "main" && view === "stage" && !isV5);
      else if (item.capabilityGate === "observer") visible = caps ? caps.observer === true || isV5 : isV5;

      const rawPath = item.smartDefault
        ? (caps?.liveStage === true ? item.stagePath : item.deskPath)
        : item.path;
      const isReachable = st === "online";
      const href = isReachable ? resolveTargetHref(item.targetKind, rawPath, ctx) : null;
      const active = (ws.instance === "single" && ctx.instance === "single" && (view === "stage" || view === "desk"))
        || (ws.instance === "injury" && ctx.instance === "injury" && (view === "stage" || view === "desk"))
        || (item.id === "main-seat" && ctx.instance === "main" && view === "desk")
        || (item.id === "main-stage" && ctx.instance === "main" && view === "stage" && !isV5)
        || (item.id === "main-v5" && isV5);
      const hint = !isReachable
        ? (st === "offline" ? "离线" : st === "standby" ? "按需" : "检测中")
        : item.smartDefault
          ? (caps?.liveStage === true ? "大屏" : "办理")
          : "";
      items.push({
        id: item.id,
        label: item.label,
        href,
        hint,
        railView: item.id === "main-stage" ? "stage" : item.id === "main-seat" ? "desk" : item.id,
        active,
        visible,
        disabled: !href,
      });
    }
    // 8790 兜底：若当前角色（如纯经理席）无办理/大屏/观察子项，补展示「实时管理看板」或「演练中心总览」
    if (ws.instance === "main" && items.every(i => !i.visible)) {
      const fallbackPath = caps?.manager === true ? "manager.html" : "";
      const fallbackLabel = caps?.manager === true ? "实时管理看板" : "演练中心总览";
      const href = st === "online" ? resolveTargetHref("mainChat", fallbackPath, ctx) : null;
      items.push({
        id: "main-fallback",
        label: fallbackLabel,
        href,
        hint: st === "online" ? "" : "离线",
        railView: caps?.manager === true ? "manager" : "hub",
        active: caps?.manager === true ? (ctx.instance === "main" && isManagerBoard) : false,
        visible: true,
        disabled: !href,
      });
    }
    const hubTargetKind = ws.instance === "single" ? "singleChat" : ws.instance === "injury" ? "injuryChat" : "mainChat";
    const hubHref = st === "online" ? (resolveTargetHref(hubTargetKind, "", ctx) || "./") : null;
    const hubActive = ctx.instance === ws.instance && view === "hub";
    return {
      id: ws.id,
      instance: ws.instance,
      port: ws.port,
      label: ws.label,
      shortLabel: ws.shortLabel,
      status: st,
      current: ctx.instance === ws.instance,
      hubHref,
      hubActive,
      items,
    };
  });

  // 3. 顶栏面包屑
  const breadcrumbs = (() => {
    if (view === "roadshow") return [{ label: isV41 ? "V4.1 六分钟剧场" : "V4 正式路演" }];
    if (view === "workbuddy") return [{ label: "需求采访指引" }];
    if (view === "nav") return [{ label: "项目总导航" }];
    if (view === "guide") {
      if (isStatusPage) return [{ label: "项目动态与进展" }];
      const subLabel = activeScreen === "parts"
        ? "6 环节边界"
        : activeScreen === "experience"
          ? "6 步沙盘"
          : activeScreen === "readiness"
            ? "17 项现场验收单"
            : "30 秒全貌";
      return [{ label: "30 秒全貌与沙盘" }, { label: subLabel }];
    }
    if (view === "manager") {
      return [{ label: "质检与管理总控" }, { label: isManagerBoard ? "实时管理看板" : "管理总控工作台" }];
    }
    if (ctx.instance === "single") {
      return [{ label: "车损单案 (8791)" }, { label: "02 组 · 倒车碰柱" }];
    }
    if (ctx.instance === "injury") {
      return [{ label: "人伤单案 (8792)" }, { label: "11 组 · 双方涉人伤" }];
    }
    if (isV5) return [{ label: "十组常驻多案 (8790)" }, { label: "V5 同案观察复盘" }];
    if (view === "stage") return [{ label: "十组常驻多案 (8790)" }, { label: "十组同案镜像大屏" }];
    if (view === "desk") return [{ label: "十组常驻多案 (8790)" }, { label: "我的服务群" }];
    return [{ label: "十组常驻多案 (8790)" }, { label: "演练中心总览" }];
  })();

  // 4. 顶栏中间 3 级视角分段切换器
  const viewSegments = (() => {
    if (view === "guide") {
      const lifePrefix = ctx.offline
        ? (isLifecyclePage ? "" : (ctx.offlineSuite ? OFFLINE_LIFECYCLE : ""))
        : (isLifecyclePage ? "" : "lifecycle.html");
      const statusHref = ctx.offline
        ? (isStatusPage ? "#screen=overview" : (ctx.offlineSuite ? `${OFFLINE_STATUS}#screen=overview` : null))
        : (isStatusPage ? "#screen=overview" : "./");
      const segs = [
        { id: "guide-overview", railView: "guide", label: "30 秒全貌", href: `${lifePrefix}#screen=overview`, active: !isStatusPage && (!activeScreen || activeScreen === "overview"), visible: true },
        { id: "guide-parts", railView: "guide-parts", label: "6 环节边界", href: `${lifePrefix}#screen=parts`, active: !isStatusPage && activeScreen === "parts", visible: true },
        { id: "guide-experience", railView: "guide-experience", label: "6 步沙盘", href: `${lifePrefix}#screen=experience`, active: !isStatusPage && activeScreen === "experience", visible: true },
      ];
      if (statusHref) {
        segs.push({ id: "guide-status", railView: "status", label: "项目动态", href: statusHref, active: isStatusPage, visible: true });
      }
      return segs;
    }
    if (ctx.offline) {
      return [{ id: "offline-overview", railView: "guide", label: "30 秒全貌", href: "#screen=overview", active: true, visible: true }];
    }
    if (view === "manager") {
      return [
        { id: "mgr-workspace", railView: "manager", label: "管理总控工作台", href: resolveTargetHref("mainChat", "manager-workspace.html", ctx), active: !isManagerBoard, visible: true },
        { id: "mgr-board", railView: "manager-board", label: "实时管理看板", href: resolveTargetHref("mainChat", "manager.html", ctx), active: isManagerBoard, visible: true },
      ];
    }
    if (view === "roadshow") {
      return [
        { id: "seg-roadshow", railView: "roadshow", label: "V4 正式路演", href: resolveTargetHref("current", "v4-show.html", ctx), active: !isV41, visible: true },
        { id: "seg-roadshow-v41", railView: "roadshow", label: "V4.1 六分钟剧场", href: resolveTargetHref("current", "v4.1-show.html", ctx), active: isV41, visible: true },
        { id: "seg-guide", railView: "guide", label: "30 秒全貌", href: resolveTargetHref("mainClaimagent", "status/lifecycle.html", ctx), active: false, visible: true },
        { id: "seg-stage", railView: "stage", label: "三端大屏", href: resolveTargetHref("current", "v4-live-stage.html", ctx), active: false, visible: caps?.liveStage === true },
      ];
    }
    if (view === "workbuddy") {
      return [
        { id: "seg-workbuddy", railView: "workbuddy", label: "需求采访指引", href: resolveTargetHref("mainClaimagent", "workbuddy/", ctx), active: true, visible: true },
        { id: "seg-hub", railView: "hub", label: "演练中心", href: resolveTargetHref("mainChat", "", ctx) || "./", active: false, visible: true },
        { id: "seg-nav", railView: "nav", label: "项目总导航", href: resolveTargetHref("mainClaimagent", "nav/", ctx), active: false, visible: true },
      ];
    }
    // 演练场次页（hub / desk / stage）：[办案席 | 三端大屏 | 管理看板] 按权限控显
    const stageQuery = ctx.instance === "single"
      ? "v4-live-stage.html?session=v4-single-live&pack=02"
      : ctx.instance === "injury"
        ? "v4-live-stage.html?pack=11"
        : "v4-live-stage.html";
    return [
      {
        id: "session-desk",
        railView: "desk",
        label: "办案席",
        href: resolveTargetHref("current", "v3.html", ctx),
        active: view === "desk",
        visible: caps ? caps.seat === true || view === "desk" : true,
      },
      {
        id: "session-stage",
        railView: "stage",
        label: "三端大屏",
        href: resolveTargetHref("current", stageQuery, ctx),
        active: view === "stage" && !isV5,
        visible: caps ? caps.liveStage === true || (view === "stage" && !isV5) : (view === "stage" && !isV5),
      },
      {
        id: "session-manager",
        railView: "manager",
        label: "管理看板",
        href: resolveTargetHref("mainChat", "manager.html", ctx),
        active: false,
        visible: caps?.manager === true,
      },
    ];
  })();

  // 5. 底部轻入口
  const footerLinks = CODEX_FOOTER_LINKS.map(item => {
    if (ctx.offline) {
      if (item.onlineOnly) return null;
      const href = ctx.offlineSuite ? item.offlineHref : item.standaloneHref;
      if (!href) return null;
      return { id: item.id, icon: item.icon, label: item.label, href, active: false, visible: true, disabled: false };
    }
    const href = resolveTargetHref(item.targetKind, item.path, ctx);
    const active = (item.id === "workbuddy-guide" && view === "workbuddy")
      || (item.id === "project-nav" && view === "nav");
    return { id: item.id, icon: item.icon, label: item.label, href, active, visible: Boolean(href), disabled: !href };
  }).filter(Boolean);

  const overviewHref = ctx.offline ? null : (resolveTargetHref("current", "", ctx) || "./");
  const serviceList = [
    { id: "main", port: "8790", label: "十组常驻多案", status: serviceStatus.main },
    { id: "single", port: "8791", label: "车损单案 26 步", status: serviceStatus.single },
    { id: "injury", port: "8792", label: "人伤单案 18 步", status: serviceStatus.injury },
  ];

  return {
    offline: ctx.offline,
    offlineSuite: ctx.offlineSuite,
    instance: ctx.instance,
    view,
    search: String(search || ""),
    shellMode: resolvedShellMode,
    compactTopbar,
    showDirector: !ctx.offline,
    breadcrumbs,
    topEntries,
    workspaces,
    viewSegments,
    footerLinks,
    overviewHref,
    serviceList,
    context: ctx,
  };
}
