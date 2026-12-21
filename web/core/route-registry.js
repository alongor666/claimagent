// ClaimAgent 总导航路由单一事实源（纯 ESM，零外部依赖，浏览器与 Node 通用）

const deepFreeze = (value) => {
  if (!value || typeof value !== "object") return value;
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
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
    id: "lifecycle-overview",
    groupId: "overview",
    title: "业务全貌：三端协同总览",
    summary: "一句话看懂客户、专属理赔管家与管理员如何协同办案，按「整体 → 局部 → 体验」推进。",
    badge: "首选起点 · 5 屏",
    keywords: ["总览", "业务全貌", "整体", "导览", "生命周期", "三端协同", "overview"],
    hrefKind: "relative",
    relativePath: "../status/lifecycle.html#screen=overview",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=overview`,
    onlineOnly: false,
    probeGate: "none",
  },
  {
    id: "status-overview",
    groupId: "overview",
    title: "项目动态：整体进度总览",
    summary: "一眼看清项目整体进度、7 个交付阶段完成状态、最新公告与后续重点收口安排。",
    badge: "4 屏动态看板",
    keywords: ["项目动态", "进度", "总览", "看板", "status"],
    hrefKind: "relative",
    relativePath: "../status/#screen=overview",
    offlineHref: `${OFFLINE_STATUS}#screen=overview`,
    onlineOnly: false,
    probeGate: "none",
  },
  {
    id: "lifecycle-parts",
    groupId: "overview",
    title: "架构演变与 6 个理赔环节边界",
    summary: "三条安全护栏与六环节 × 三角色明细，看清人工智能与人工拍板边界及架构演变。",
    keywords: ["架构演变", "拆局部", "理赔环节", "边界", "安全护栏", "AI边界", "parts"],
    hrefKind: "relative",
    relativePath: "../status/lifecycle.html#screen=parts",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=parts`,
    onlineOnly: false,
    probeGate: "none",
  },
  {
    id: "status-phases",
    groupId: "overview",
    title: "7 个项目阶段里程碑产出",
    summary: "按第 1 到第 7 阶段逐一查看历史交付、阶段演进与当前封板内容。",
    keywords: ["里程碑", "阶段", "项目动态", "架构演变", "phases"],
    hrefKind: "relative",
    relativePath: "../status/#screen=phases",
    offlineHref: `${OFFLINE_STATUS}#screen=phases`,
    onlineOnly: false,
    probeGate: "none",
  },
  {
    id: "status-updates",
    groupId: "overview",
    title: "最新动态公告与下一步计划",
    summary: "按标签筛选近期项目更新，并核对接下来三项收口动作。",
    keywords: ["动态公告", "更新", "计划", "收口", "updates"],
    hrefKind: "relative",
    relativePath: "../status/#screen=updates",
    offlineHref: `${OFFLINE_STATUS}#screen=updates`,
    onlineOnly: false,
    probeGate: "none",
  },
  {
    id: "lifecycle-experience",
    groupId: "overview",
    title: "三端联动互动演播",
    summary: "按 01→06 单人免切号点完建议卡、五项核验、反光补拍与模拟清屏，零写库。",
    badge: "免登录模拟",
    keywords: ["互动演播", "模拟", "免登录", "6步", "体验", "experience"],
    hrefKind: "relative",
    relativePath: "../status/lifecycle.html#screen=experience",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=experience`,
    onlineOnly: false,
    probeGate: "none",
  },

  // 2. 演练工作台
  {
    id: "single-v3",
    groupId: "workbench",
    title: "8791 单案 26 步实操",
    summary: "现场演示推荐 · 独立专服 #01–#26 双端同号步进，支持经运维脚本复位重跑。",
    badge: "8791 按需启停",
    keywords: ["8791", "单案", "单案实操", "26步", "演练工作台", "v3", "single"],
    hrefKind: "single8791",
    relativePath: "",
    onlineOnly: true,
    probeGate: "single8791",
  },
  {
    id: "chat-v3",
    groupId: "workbench",
    title: "十组常驻多案办理端",
    summary: "十组常驻多案群实操演练工作台，办理客户报案、核验、协商与跟进任务。",
    badge: "十组常驻",
    keywords: ["演练工作台", "办理端", "十组", "常驻", "多案", "群聊", "chat", "v3"],
    hrefKind: "relative",
    relativePath: "../chat/v3.html",
    onlineOnly: true,
    probeGate: "none",
  },
  {
    id: "chat-center",
    groupId: "workbench",
    title: "理赔演练中心",
    summary: "进入办理席统一入口，按授权角色查看所属会话与合成案例房间。",
    keywords: ["演练中心", "演练工作台", "办理席", "入口", "chat"],
    hrefKind: "relative",
    relativePath: "../chat/",
    onlineOnly: true,
    probeGate: "none",
  },

  // 3. 经理与管理
  {
    id: "manager-workspace",
    groupId: "management",
    title: "经理工作台（管理总控）",
    summary: "管理总控四合一：指标监控、整改重开、话术直发与模拟时钟导演台。",
    badge: "管理总控",
    keywords: ["经理工作台", "管理总控", "导演台", "整改", "重开", "话术", "manager-workspace"],
    hrefKind: "relative",
    relativePath: "../chat/manager-workspace.html",
    onlineOnly: true,
    probeGate: "none",
  },
  {
    id: "manager-board",
    groupId: "management",
    title: "经理看板（管理看板）",
    summary: "按批次聚合查看办理进度、质量指标、整改记录与同批活跃组状态。",
    keywords: ["经理看板", "管理看板", "指标", "质量", "看板", "manager"],
    hrefKind: "relative",
    relativePath: "../chat/manager.html",
    onlineOnly: true,
    probeGate: "none",
  },

  // 4. 大屏与观察
  {
    id: "single-live-stage",
    groupId: "mirror",
    title: "单案超管三端投屏（02 组）",
    summary: "8791 独立专服 02 组三端联动实时镜像投屏，适合现场单案演示。",
    badge: "8791 投屏",
    keywords: ["8791", "单案投屏", "02组", "三端投屏", "实时大屏", "v4-live-stage"],
    hrefKind: "single8791",
    relativePath: "v4-live-stage.html?pack=02",
    onlineOnly: true,
    probeGate: "single8791",
  },
  {
    id: "v4-live-stage",
    groupId: "mirror",
    title: "V4 实时大屏（十组三端镜像）",
    summary: "观察会话视角实时同步展示十组客户、管家与管理三端联动状态。",
    badge: "实时大屏",
    keywords: ["V4", "实时大屏", "三端镜像", "十组", "投屏", "观察", "live-stage"],
    hrefKind: "relative",
    relativePath: "../chat/v4-live-stage.html",
    onlineOnly: true,
    probeGate: "none",
  },
  {
    id: "v5-show",
    groupId: "mirror",
    title: "V5 观察",
    summary: "受控场次开启且当前会话具备范围授权时可用，实时核对批次与分组范围。",
    badge: "受控观察",
    keywords: ["V5", "观察", "V5观察", "受控场次", "scope", "v5-show"],
    hrefKind: "v5Mirror",
    relativePath: "../chat/v5-show.html",
    onlineOnly: true,
    probeGate: "v5Scope",
  },
  {
    id: "v4-show",
    groupId: "mirror",
    title: "V4 正式路演",
    summary: "原速讲标路演衔接规则分流沙盒与三级熔断模拟时钟水印。",
    badge: "讲标路演",
    keywords: ["V4", "正式路演", "路演", "规则沙盒", "熔断", "v4-show"],
    hrefKind: "relative",
    relativePath: "../chat/v4-show.html",
    onlineOnly: true,
    probeGate: "none",
  },

  // 5. 验收与生态
  {
    id: "readiness-checks",
    groupId: "ecosystem",
    title: "17 项现场评审打勾单",
    summary: "直达验收清单与 7 项竣工门禁、5 项真机必检，离线可查。",
    keywords: ["验收单", "打勾单", "17项", "评审", "检查清单", "readiness", "checks"],
    hrefKind: "relative",
    relativePath: "../status/lifecycle.html#screen=readiness&tab=checks",
    offlineHref: `${OFFLINE_LIFECYCLE}#screen=readiness&tab=checks`,
    onlineOnly: false,
    probeGate: "none",
  },
  {
    id: "plan-submit",
    groupId: "ecosystem",
    title: "方案收集",
    summary: "外部生态与团队协作提交业务建议、话术补充或演练优化方案。",
    keywords: ["外部生态", "方案收集", "建议", "提交", "话术补充", "plan"],
    hrefKind: "plan",
    relativePath: "../plan/",
    onlineOnly: true,
    probeGate: "plan",
  },
  {
    id: "workbuddy-guide",
    groupId: "ecosystem",
    title: "需求采访指引",
    summary: "一线理赔岗位访谈提纲与口径记录方法。",
    keywords: ["需求采访", "采访指引", "访谈提纲", "口径记录", "workbuddy"],
    hrefKind: "relative",
    relativePath: "../workbuddy/",
    onlineOnly: true,
    probeGate: "none",
  },
  {
    id: "collab-portal",
    groupId: "ecosystem",
    title: "协作门户",
    summary: "外部生态协作门户统一入口，仅在线上且服务端显式启用门户时展示。",
    keywords: ["门户", "协作门户", "外部生态", "portal"],
    hrefKind: "portal",
    relativePath: "../portal/",
    onlineOnly: true,
    probeGate: "portal",
  },
]);

const CLAIMAGENT_NAV_PATH_RE = /^(\/demos\/claimagent(?:-v4-single)?)\/nav(?:\/|$)/;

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

/**
 * 解析导航运行上下文，严格区分离线文件、挂载子路径、本地跨端口与根挂载。
 */
export function resolveNavContext(locationLike = {}) {
  const protocol = typeof locationLike?.protocol === "string" ? locationLike.protocol.toLowerCase() : "";
  const pathname = typeof locationLike?.pathname === "string" ? locationLike.pathname : "";
  const offlineBundle = locationLike?.offlineBundle === true;

  if (protocol === "file:" || offlineBundle) {
    return {
      mode: "offline-file",
      basePath: "./",
      healthUrl: null,
      scopeUrl: null,
      portalUrl: null,
      planUrl: null,
      singleHealthUrl: null,
      singleBaseUrl: null,
    };
  }

  const claimagentMatch = CLAIMAGENT_NAV_PATH_RE.exec(pathname);
  if (claimagentMatch) {
    return {
      mode: "claimagent-mount",
      basePath: claimagentMatch[1],
      healthUrl: "../api/health",
      scopeUrl: "../chat/api/v3/quality?view=scope",
      portalUrl: "../portal/",
      planUrl: "../plan/",
      singleHealthUrl: "../../claimagent-v4-single/api/health",
      singleBaseUrl: "../../chat-v4-single/",
    };
  }

  const port = readPort(locationLike);
  const basePath = pathname.replace(/\/nav(?:\/.*)?$/, "") || "/";

  if (protocol === "http:" && port && port !== "80") {
    return {
      mode: "cross-port-local",
      basePath,
      healthUrl: "../api/health",
      scopeUrl: "../chat/api/v3/quality?view=scope",
      portalUrl: "../portal/",
      planUrl: "../plan/",
      singleHealthUrl: "../claimagent-v4-single/api/health",
      singleBaseUrl: "../chat-v4-single/",
    };
  }

  return {
    mode: "root-mount",
    basePath,
    healthUrl: "../api/health",
    scopeUrl: "../chat/api/v3/quality?view=scope",
    portalUrl: "../portal/",
    planUrl: "../plan/",
    singleHealthUrl: "../claimagent-v4-single/api/health",
    singleBaseUrl: "../chat-v4-single/",
  };
}

/**
 * 解析路由在当前上下文下的目标链接；离线不可用或缺失基址时返回禁用态。
 */
export function resolveRouteHref(route, context) {
  if (!route || !context) {
    return { href: null, disabled: true };
  }

  if (context.mode === "offline-file") {
    if (!route.onlineOnly && typeof route.offlineHref === "string" && route.offlineHref) {
      return { href: route.offlineHref, disabled: false };
    }
    return { href: null, disabled: true };
  }

  if (route.hrefKind === "portal") {
    return context.portalUrl
      ? { href: context.portalUrl, disabled: false }
      : { href: null, disabled: true };
  }

  if (route.hrefKind === "plan") {
    return context.planUrl
      ? { href: context.planUrl, disabled: false }
      : { href: null, disabled: true };
  }

  if (route.hrefKind === "single8791") {
    if (!context.singleBaseUrl) {
      return { href: null, disabled: true };
    }
    const rel = typeof route.relativePath === "string" ? route.relativePath.replace(/^\/+/, "") : "";
    return { href: `${context.singleBaseUrl}${rel}`, disabled: false };
  }

  if (typeof route.relativePath === "string" && route.relativePath) {
    return { href: route.relativePath, disabled: false };
  }

  return { href: null, disabled: true };
}

function isUnavailableHealth(healthKind) {
  return (
    healthKind === "app_unavailable"
    || healthKind === "gateway_unavailable"
    || healthKind === "network_error"
  );
}

/**
 * 根据运行能力与范围探测结果评估入口可用态。
 * 硬规则：
 * - 离线模式禁用全部 onlineOnly 入口；
 * - 仅显式布尔 false（portalEnabled === false / planEnabled === false）标 disabled「未启用」；
 * - scopeProbe.kind === "forbidden"（403）标 unavailable_session「当前会话不可用」（绝不误标「未启用」）；
 * - opaqueredirect / 401（session_expired）标 session_expired「登录已失效」。
 */
export function evaluateRouteAccess(route, capabilities = {}, scopeProbe = {}) {
  const caps = capabilities && typeof capabilities === "object" ? capabilities : {};
  const scope = scopeProbe && typeof scopeProbe === "object" ? scopeProbe : {};

  if (!route) {
    return { state: "disabled", label: "未启用", interactive: false };
  }

  if (caps.offline === true) {
    if (route.onlineOnly) {
      return { state: "offline", label: "需联网登录", interactive: false };
    }
    return { state: "ready", label: "离线可访问", interactive: true };
  }

  if (route.onlineOnly && caps.healthKind === "session_expired") {
    return { state: "session_expired", label: "登录已失效", interactive: false };
  }

  if (route.probeGate === "portal") {
    if (caps.portalProbeKind === "session_expired") {
      return { state: "session_expired", label: "登录已失效", interactive: false };
    }
    if (caps.portalEnabled === true) {
      return { state: "ready", label: "已启用", interactive: true };
    }
    if (caps.portalEnabled === false) {
      return { state: "disabled", label: "未启用", interactive: false };
    }
    if (caps.portalProbeKind === "unavailable" || isUnavailableHealth(caps.healthKind)) {
      return { state: "unavailable_session", label: "暂不可用", interactive: false };
    }
    return { state: "checking", label: "检测中", interactive: false };
  }

  if (route.probeGate === "plan") {
    if (caps.planProbeKind === "session_expired") {
      return { state: "session_expired", label: "登录已失效", interactive: false };
    }
    if (caps.planEnabled === true) {
      return { state: "ready", label: "已启用", interactive: true };
    }
    if (caps.planEnabled === false) {
      return { state: "disabled", label: "未启用", interactive: false };
    }
    if (caps.planProbeKind === "unavailable" || isUnavailableHealth(caps.healthKind)) {
      return { state: "unavailable_session", label: "暂不可用", interactive: false };
    }
    return { state: "checking", label: "检测中", interactive: false };
  }

  if (route.probeGate === "single8791") {
    if (caps.singleReady === true) {
      return { state: "ready", label: "8791 在线 · 推荐", interactive: true };
    }
    if (caps.singleReady === false) {
      return { state: "offline", label: "独立单案服务离线或未挂载", interactive: false };
    }
    return { state: "checking", label: "检测 8791 状态", interactive: false };
  }

  if (route.probeGate === "v5Scope") {
    if (scope.kind === "session_expired") {
      return { state: "session_expired", label: "登录已失效", interactive: false };
    }
    if (scope.kind === "forbidden") {
      return { state: "unavailable_session", label: "当前会话不可用", interactive: false };
    }
    if (scope.kind === "unavailable") {
      return { state: "unavailable_session", label: "受控范围暂不可用", interactive: false };
    }
    if (scope.kind === "ok") {
      if (Array.isArray(scope.packs)) {
        return { state: "ready", label: "可访问", interactive: true };
      }
      return { state: "unavailable_session", label: "当前会话不可用", interactive: false };
    }
    return { state: "checking", label: "检测受控范围", interactive: false };
  }

  return { state: "ready", label: "可访问", interactive: true };
}
