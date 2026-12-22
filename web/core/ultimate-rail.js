// Codex 风格全站统一应用壳核心引擎（原位演进自终极版总控轨：自包含零相对 import 兼容离线单文件内联、零内联样式修改、三态响应式 + 无障碍 inert/Esc、1/2/3 级目录与权限控显）

export const THEME_STORAGE_KEY = "claimagent-theme";
export const SIDEBAR_STORAGE_KEY = "claimagent-sidebar-collapsed";
export const SESSION_CAPS_KEY = "claimagent-shell-main-caps-v1";
export const SESSION_SERVICES_KEY = "claimagent-shell-services-v1";
export const DESKTOP_BREAKPOINT = 1024;
const SESSION_CAPS_TTL_MS = 5 * 60 * 1000;
const SESSION_SERVICES_TTL_MS = 60 * 1000;

const KNOWN_VIEWS = new Set(["stage", "hub", "manager", "guide", "roadshow", "desk", "nav", "workbuddy"]);
const OFFLINE_LIFECYCLE = "./ClaimAgent-三端全生命周期与体验导览.html";
const OFFLINE_STATUS = "./ClaimAgent-项目动态.html";
const OFFLINE_NAV = "./ClaimAgent-总导航.html";

const CODEX_TOP_DEFS = Object.freeze([
  { id: "v4-roadshow", icon: "▶", label: "V4 正式路演", targetKind: "mainChat", path: "v4-show.html", onlineOnly: true, capabilityGate: "none" },
  { id: "lifecycle-guide", icon: "◎", label: "30 秒全貌与沙盘", targetKind: "mainClaimagent", path: "status/lifecycle.html", offlineHref: `${OFFLINE_LIFECYCLE}#screen=overview`, standaloneHref: "#screen=overview", onlineOnly: false, capabilityGate: "none" },
  { id: "project-status", icon: "⊞", label: "项目动态与进展", targetKind: "mainClaimagent", path: "status/", offlineHref: `${OFFLINE_STATUS}#screen=overview`, standaloneHref: null, onlineOnly: false, capabilityGate: "none" },
  { id: "manager-control", icon: "⚖", label: "质检与管理总控", targetKind: "mainChat", path: "manager-workspace.html", onlineOnly: true, capabilityGate: "manager" },
]);

const CODEX_OFFLINE_EXTRA_DEFS = Object.freeze([
  { id: "readiness-checks", icon: "✓", label: "17 项现场验收单", offlineHref: `${OFFLINE_LIFECYCLE}#screen=readiness&tab=checks`, standaloneHref: "#screen=readiness&tab=checks" },
]);

const CODEX_WORKSPACE_DEFS = Object.freeze([
  {
    id: "single-8791", instance: "single", port: "8791", label: "车损单案 · 26 步（8791）", shortLabel: "车损单案 (8791)",
    items: [{ id: "single-02", label: "02 组 · 倒车碰柱", targetKind: "singleChat", smartDefault: true, stagePath: "v4-live-stage.html?session=v4-single-live&pack=02", deskPath: "v3.html", capabilityGate: "none" }],
  },
  {
    id: "injury-8792", instance: "injury", port: "8792", label: "人伤单案 · 18 步（8792）", shortLabel: "人伤单案 (8792)",
    items: [{ id: "injury-11", label: "11 组 · 双方涉人伤", targetKind: "injuryChat", smartDefault: true, stagePath: "v4-live-stage.html?pack=11", deskPath: "v3.html", capabilityGate: "none" }],
  },
  {
    id: "main-8790", instance: "main", port: "8790", label: "十组常驻多案（8790）", shortLabel: "十组常驻多案 (8790)",
    items: [
      { id: "main-seat", label: "我的服务群", targetKind: "mainChat", path: "v3.html", capabilityGate: "seat" },
      { id: "main-stage", label: "十组同案镜像大屏", targetKind: "mainChat", path: "v4-live-stage.html", capabilityGate: "liveStage" },
      { id: "main-v5", label: "V5 同案观察复盘", targetKind: "mainChat", path: "v5-show.html", capabilityGate: "observer" },
    ],
  },
]);

const CODEX_FOOTER_DEFS = Object.freeze([
  { id: "workbuddy-guide", icon: "✎", label: "需求采访指引", targetKind: "mainClaimagent", path: "workbuddy/", onlineOnly: true },
  { id: "project-nav", icon: "▤", label: "项目总导航", targetKind: "mainClaimagent", path: "nav/", offlineHref: OFFLINE_NAV, standaloneHref: null, onlineOnly: false },
]);

function decodePathnameSafe(pathname = "/") {
  const raw = String(pathname ?? "/");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function inferUltimateView(pathname = "", explicitView = "") {
  const cleanExplicit = String(explicitView ?? "").trim().toLowerCase();
  if (KNOWN_VIEWS.has(cleanExplicit)) return cleanExplicit;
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

export function inferShellMode(view = "hub", explicitMode = "") {
  const clean = String(explicitMode ?? "").trim().toLowerCase();
  if (clean === "expanded" || clean === "collapsed") return clean;
  return view === "stage" || view === "roadshow" || view === "desk" ? "collapsed" : "expanded";
}

export function resolveRailTargets({ pathname = "/", protocol = "https:", offlineBundle = false } = {}) {
  const isOffline = String(protocol || "").toLowerCase() === "file:" || Boolean(offlineBundle);
  if (isOffline) {
    return {
      offline: true,
      stage: null,
      hub: null,
      manager: null,
      guide: "#overview",
      showDirector: false,
    };
  }

  const p = String(pathname || "/");
  // 8791 / 8792 单案专服不启用 CLAIM_V3_MANAGER_CONFIG（ADR 0035 / ADR 0042），管理总控与导览跨服指向 8790 常驻入口
  if (/^\/demos\/chat-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../claimagent/chat/manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "../../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/status(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/(?:nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "../../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "chat/v4-live-stage.html",
      hub: "chat/",
      manager: "../claimagent/chat/manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/(?:demos\/claimagent\/)?chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "manager-workspace.html",
      guide: "../status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/(?:demos\/claimagent\/)?status(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../chat/manager-workspace.html",
      guide: "lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/(?:demos\/claimagent\/)?(?:nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../chat/manager-workspace.html",
      guide: "../status/lifecycle.html",
      showDirector: true,
    };
  }
  return {
    offline: false,
    stage: "chat/v4-live-stage.html",
    hub: "chat/",
    manager: "chat/manager-workspace.html",
    guide: "status/lifecycle.html",
    showDirector: true,
  };
}

export function resolveCapabilitiesUrl(pathname = "/") {
  const p = String(pathname || "/");
  if (/^\/demos\/(?:chat(?:-v4-(?:single|injury))?|claimagent(?:-v4-(?:single|injury))?\/chat)(?:\/|$)/.test(p)) {
    return "api/v3/quality?view=capabilities";
  }
  if (/^\/(?:demos\/claimagent(?:-v4-(?:single|injury))?\/)?(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return "../chat/api/v3/quality?view=capabilities";
  }
  if (/^\/chat(?:\/|$)/.test(p)) {
    return "api/v3/quality?view=capabilities";
  }
  return "chat/api/v3/quality?view=capabilities";
}

export function resolveCodexShellContext({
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

  if (/^\/demos\/chat-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance,
      currentChatBase: "", mainChatBase: "../claimagent/chat/", mainClaimagentBase: "../claimagent/",
      singleChatBase: isSingle ? "" : "../chat-v4-single/", injuryChatBase: isInjury ? "" : "../chat-v4-injury/",
      healthUrl: "api/health", mainHealthUrl: "../claimagent/api/health",
      singleHealthUrl: isSingle ? "api/health" : "../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "api/health" : "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance,
      currentChatBase: "", mainChatBase: "../../claimagent/chat/", mainClaimagentBase: "../../claimagent/",
      singleChatBase: isSingle ? "" : "../../chat-v4-single/", injuryChatBase: isInjury ? "" : "../../chat-v4-injury/",
      healthUrl: "api/health", mainHealthUrl: "../../claimagent/api/health",
      singleHealthUrl: isSingle ? "api/health" : "../../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "api/health" : "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance,
      currentChatBase: "../chat/", mainChatBase: "../../claimagent/chat/", mainClaimagentBase: "../../claimagent/",
      singleChatBase: isSingle ? "../chat/" : "../../chat-v4-single/", injuryChatBase: isInjury ? "../chat/" : "../../chat-v4-injury/",
      healthUrl: "../api/health", mainHealthUrl: "../../claimagent/api/health",
      singleHealthUrl: isSingle ? "../api/health" : "../../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "../api/health" : "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "../chat/api/v3/quality?view=capabilities",
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance,
      currentChatBase: "chat/", mainChatBase: "../claimagent/chat/", mainClaimagentBase: "../claimagent/",
      singleChatBase: isSingle ? "chat/" : "../chat-v4-single/", injuryChatBase: isInjury ? "chat/" : "../chat-v4-injury/",
      healthUrl: "api/health", mainHealthUrl: "../claimagent/api/health",
      singleHealthUrl: isSingle ? "api/health" : "../claimagent-v4-single/api/health",
      injuryHealthUrl: isInjury ? "api/health" : "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "chat/api/v3/quality?view=capabilities",
    };
  }
  if (/^\/demos\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance: "main",
      currentChatBase: "", mainChatBase: "", mainClaimagentBase: "../claimagent/",
      singleChatBase: "../chat-v4-single/", injuryChatBase: "../chat-v4-injury/",
      healthUrl: "api/health", mainHealthUrl: "api/health",
      singleHealthUrl: "../claimagent-v4-single/api/health", injuryHealthUrl: "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  if (/^\/demos\/claimagent\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance: "main",
      currentChatBase: "", mainChatBase: "", mainClaimagentBase: "../",
      singleChatBase: "../../chat-v4-single/", injuryChatBase: "../../chat-v4-injury/",
      healthUrl: "api/health", mainHealthUrl: "api/health",
      singleHealthUrl: "../../claimagent-v4-single/api/health", injuryHealthUrl: "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  if (/^\/demos\/claimagent\/(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance: "main",
      currentChatBase: "../chat/", mainChatBase: "../chat/", mainClaimagentBase: "../",
      singleChatBase: "../../chat-v4-single/", injuryChatBase: "../../chat-v4-injury/",
      healthUrl: "../api/health", mainHealthUrl: "../api/health",
      singleHealthUrl: "../../claimagent-v4-single/api/health", injuryHealthUrl: "../../claimagent-v4-injury/api/health",
      capabilitiesUrl: "../chat/api/v3/quality?view=capabilities",
    };
  }
  if (/^\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance: "main",
      currentChatBase: "", mainChatBase: "", mainClaimagentBase: "../",
      singleChatBase: "../chat-v4-single/", injuryChatBase: "../chat-v4-injury/",
      healthUrl: "api/health", mainHealthUrl: "api/health",
      singleHealthUrl: "../claimagent-v4-single/api/health", injuryHealthUrl: "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "api/v3/quality?view=capabilities",
    };
  }
  if (/^\/(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false, offlineSuite: false, instance: "main",
      currentChatBase: "../chat/", mainChatBase: "../chat/", mainClaimagentBase: "../",
      singleChatBase: "../chat-v4-single/", injuryChatBase: "../chat-v4-injury/",
      healthUrl: "../api/health", mainHealthUrl: "../api/health",
      singleHealthUrl: "../claimagent-v4-single/api/health", injuryHealthUrl: "../claimagent-v4-injury/api/health",
      capabilitiesUrl: "../chat/api/v3/quality?view=capabilities",
    };
  }
  const isDemosRoot = /^\/demos\/claimagent(?:\/|$)/.test(p);
  return {
    offline: false, offlineSuite: false, instance: "main",
    currentChatBase: "chat/", mainChatBase: "chat/", mainClaimagentBase: "",
    singleChatBase: isDemosRoot ? "../chat-v4-single/" : "chat-v4-single/",
    injuryChatBase: isDemosRoot ? "../chat-v4-injury/" : "chat-v4-injury/",
    healthUrl: "api/health", mainHealthUrl: "api/health",
    singleHealthUrl: isDemosRoot ? "../claimagent-v4-single/api/health" : "claimagent-v4-single/api/health",
    injuryHealthUrl: isDemosRoot ? "../claimagent-v4-injury/api/health" : "claimagent-v4-injury/api/health",
    capabilitiesUrl: "chat/api/v3/quality?view=capabilities",
  };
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

function joinTarget(targetKind, relPath, ctx) {
  const clean = String(relPath || "").replace(/^\/+/, "");
  if (targetKind === "mainChat") return ctx.mainChatBase !== null ? `${ctx.mainChatBase}${clean}` : null;
  if (targetKind === "mainClaimagent") return ctx.mainClaimagentBase !== null ? `${ctx.mainClaimagentBase}${clean}` : null;
  if (targetKind === "singleChat") return ctx.singleChatBase !== null ? `${ctx.singleChatBase}${clean}` : null;
  if (targetKind === "injuryChat") return ctx.injuryChatBase !== null ? `${ctx.injuryChatBase}${clean}` : null;
  return ctx.currentChatBase !== null ? `${ctx.currentChatBase}${clean}` : null;
}

function normalizeSvc(raw, isCurrent) {
  if (raw === true || raw === "online") return "online";
  if (raw === false || raw === "offline") return "offline";
  if (raw === "standby") return "standby";
  if (isCurrent) return "online";
  return "checking";
}

export function resolveCodexShellModel({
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
  const ctx = resolveCodexShellContext({ pathname, protocol, offlineBundle, offlineSuite });
  const p = decodePathnameSafe(pathname).toLowerCase();
  const view = inferUltimateView(p, explicitView);
  const isV5 = p.includes("v5-show");
  const isV41 = p.includes("v4.1-show");
  const isManagerBoard = /(?:^|\/)manager\.html(?:$|[?#])/.test(p);
  const isLifecyclePage = p.includes("lifecycle") || (ctx.offline && !p.includes("项目动态") && !/\/status\/?(?:index\.html)?$/.test(p));
  const isStatusPage = !isLifecyclePage && (p.includes("项目动态") || /\/status\/?(?:index\.html)?$/.test(p));
  const activeScreen = parseScreenHash(hash);

  const resolvedShellMode = inferShellMode(view, shellMode);
  const compactTopbar = resolvedShellMode === "collapsed" || view === "stage" || view === "roadshow" || view === "desk";
  const caps = capabilities && typeof capabilities === "object" ? capabilities : null;
  const svc = services && typeof services === "object" ? services : {};
  const serviceStatus = {
    main: ctx.offline ? "offline" : normalizeSvc(svc.main, ctx.instance === "main"),
    single: ctx.offline ? "offline" : normalizeSvc(svc.single, ctx.instance === "single"),
    injury: ctx.offline ? "offline" : normalizeSvc(svc.injury, ctx.instance === "injury"),
  };

  const topEntries = [];
  for (const entry of CODEX_TOP_DEFS) {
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
    const href = joinTarget(entry.targetKind, entry.path, ctx);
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
    for (const extra of CODEX_OFFLINE_EXTRA_DEFS) {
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

  const workspaces = ctx.offline ? [] : CODEX_WORKSPACE_DEFS.map(ws => {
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
      const href = isReachable ? joinTarget(item.targetKind, rawPath, ctx) : null;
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
    if (ws.instance === "main" && items.every(i => !i.visible)) {
      const fallbackPath = caps?.manager === true ? "manager.html" : "";
      const fallbackLabel = caps?.manager === true ? "实时管理看板" : "演练中心总览";
      const href = st === "online" ? joinTarget("mainChat", fallbackPath, ctx) : null;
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
    const hubHref = st === "online" ? (joinTarget(hubTargetKind, "", ctx) || "./") : null;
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
    if (ctx.instance === "single") return [{ label: "车损单案 (8791)" }, { label: "02 组 · 倒车碰柱" }];
    if (ctx.instance === "injury") return [{ label: "人伤单案 (8792)" }, { label: "11 组 · 双方涉人伤" }];
    if (isV5) return [{ label: "十组常驻多案 (8790)" }, { label: "V5 同案观察复盘" }];
    if (view === "stage") return [{ label: "十组常驻多案 (8790)" }, { label: "十组同案镜像大屏" }];
    if (view === "desk") return [{ label: "十组常驻多案 (8790)" }, { label: "我的服务群" }];
    return [{ label: "十组常驻多案 (8790)" }, { label: "演练中心总览" }];
  })();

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
      if (statusHref) segs.push({ id: "guide-status", railView: "status", label: "项目动态", href: statusHref, active: isStatusPage, visible: true });
      return segs;
    }
    if (ctx.offline) {
      return [{ id: "offline-overview", railView: "guide", label: "30 秒全貌", href: "#screen=overview", active: true, visible: true }];
    }
    if (view === "manager") {
      return [
        { id: "mgr-workspace", railView: "manager", label: "管理总控工作台", href: joinTarget("mainChat", "manager-workspace.html", ctx), active: !isManagerBoard, visible: true },
        { id: "mgr-board", railView: "manager-board", label: "实时管理看板", href: joinTarget("mainChat", "manager.html", ctx), active: isManagerBoard, visible: true },
      ];
    }
    if (view === "roadshow") {
      return [
        { id: "seg-roadshow", railView: "roadshow", label: "V4 正式路演", href: joinTarget("current", "v4-show.html", ctx), active: !isV41, visible: true },
        { id: "seg-roadshow-v41", railView: "roadshow", label: "V4.1 六分钟剧场", href: joinTarget("current", "v4.1-show.html", ctx), active: isV41, visible: true },
        { id: "seg-guide", railView: "guide", label: "30 秒全貌", href: joinTarget("mainClaimagent", "status/lifecycle.html", ctx), active: false, visible: true },
        { id: "seg-stage", railView: "stage", label: "三端大屏", href: joinTarget("current", "v4-live-stage.html", ctx), active: false, visible: caps?.liveStage === true },
      ];
    }
    if (view === "workbuddy") {
      return [
        { id: "seg-workbuddy", railView: "workbuddy", label: "需求采访指引", href: joinTarget("mainClaimagent", "workbuddy/", ctx), active: true, visible: true },
        { id: "seg-hub", railView: "hub", label: "演练中心", href: joinTarget("mainChat", "", ctx) || "./", active: false, visible: true },
        { id: "seg-nav", railView: "nav", label: "项目总导航", href: joinTarget("mainClaimagent", "nav/", ctx), active: false, visible: true },
      ];
    }
    const stageQuery = ctx.instance === "single"
      ? "v4-live-stage.html?session=v4-single-live&pack=02"
      : ctx.instance === "injury"
        ? "v4-live-stage.html?pack=11"
        : "v4-live-stage.html";
    return [
      {
        id: "session-desk", railView: "desk", label: "办案席",
        href: joinTarget("current", "v3.html", ctx),
        active: view === "desk",
        visible: caps ? caps.seat === true || view === "desk" : true,
      },
      {
        id: "session-stage", railView: "stage", label: "三端大屏",
        href: joinTarget("current", stageQuery, ctx),
        active: view === "stage" && !isV5,
        visible: caps ? caps.liveStage === true || (view === "stage" && !isV5) : (view === "stage" && !isV5),
      },
      {
        id: "session-manager", railView: "manager", label: "管理看板",
        href: joinTarget("mainChat", "manager.html", ctx),
        active: false,
        visible: caps?.manager === true,
      },
    ];
  })();

  const footerLinks = CODEX_FOOTER_DEFS.map(item => {
    if (ctx.offline) {
      if (item.onlineOnly) return null;
      const href = ctx.offlineSuite ? item.offlineHref : item.standaloneHref;
      if (!href) return null;
      return { id: item.id, icon: item.icon, label: item.label, href, active: false, visible: true, disabled: false };
    }
    const href = joinTarget(item.targetKind, item.path, ctx);
    const active = (item.id === "workbuddy-guide" && view === "workbuddy") || (item.id === "project-nav" && view === "nav");
    return { id: item.id, icon: item.icon, label: item.label, href, active, visible: Boolean(href), disabled: !href };
  }).filter(Boolean);

  const overviewHref = ctx.offline ? null : (joinTarget("current", "", ctx) || "./");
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

export function readSavedTheme(storage) {
  try {
    const val = storage?.getItem?.(THEME_STORAGE_KEY);
    return val === "dark" ? "dark" : val === "light" ? "light" : null;
  } catch {
    return null;
  }
}

export function saveTheme(theme, storage) {
  try {
    storage?.setItem?.(THEME_STORAGE_KEY, theme === "dark" ? "dark" : "light");
    return true;
  } catch {
    return false;
  }
}

export function applyThemeClasses(theme, doc = document) {
  const isDark = theme === "dark";
  doc?.documentElement?.classList?.toggle("theme-dark", isDark);
  doc?.body?.classList?.toggle("theme-dark", isDark);
  return isDark;
}

export function readSavedSidebarCollapsed(storage) {
  try {
    return storage?.getItem?.(SIDEBAR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(collapsed, storage) {
  try {
    storage?.setItem?.(SIDEBAR_STORAGE_KEY, collapsed ? "true" : "false");
    return true;
  } catch {
    return false;
  }
}

function getSafeStorage(win) {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}

function getSafeSessionStorage(win) {
  try {
    return win?.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function readSessionJson(sessionStore, key, maxAgeMs) {
  if (!sessionStore) return null;
  try {
    const raw = sessionStore.getItem?.(key);
    if (!raw || typeof raw !== "string") return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const ts = Number(parsed.ts);
    const now = Date.now();
    if (!Number.isFinite(ts) || now - ts > maxAgeMs || ts > now + 60_000) {
      sessionStore.removeItem?.(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeSessionJson(sessionStore, key, payload) {
  if (!sessionStore) return false;
  try {
    sessionStore.setItem?.(key, JSON.stringify({ ...payload, ts: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

function clearSessionCache(sessionStore) {
  if (!sessionStore) return;
  try {
    sessionStore.removeItem?.(SESSION_CAPS_KEY);
    sessionStore.removeItem?.(SESSION_SERVICES_KEY);
  } catch { /* ignore */ }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function replaceChildrenSafe(parent, nodes) {
  if (!parent) return;
  if (typeof parent.replaceChildren === "function") {
    parent.replaceChildren(...nodes);
    return;
  }
  if (Array.isArray(parent.children)) parent.children.length = 0;
  parent.textContent = "";
  parent.append?.(...nodes);
}

function setAttrOrRemove(el, name, val) {
  if (!el) return;
  if (val === null || val === undefined || val === false) {
    el.removeAttribute?.(name);
  } else {
    el.setAttribute?.(name, String(val));
  }
}

function setInertSafe(el, on) {
  if (!el) return;
  if (on) el.setAttribute?.("inert", "");
  else el.removeAttribute?.("inert");
  try { el.inert = Boolean(on); } catch { /* 兼容非标准 DOM */ }
}

function cleanDisplayText(raw, maxLen = 40) {
  if (typeof raw !== "string") return "";
  return Array.from(raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim()).slice(0, maxLen).join("");
}

export function deriveRoleLabel(capabilities, offline = false) {
  if (offline) return "离线预览";
  if (!capabilities || typeof capabilities !== "object") return "平台会话";
  if (capabilities.liveStage === true) return "超管只读观察席";
  if (capabilities.manager === true) return "管理观察席";
  if (capabilities.observer === true) return "受控观察席";
  if (capabilities.seat === true) return "一线办理席";
  return "平台访问视角";
}

function hasActiveStageSeatIdentity(doc) {
  const mirrors = doc?.querySelectorAll?.(".claim-live-mirror") ?? [];
  for (const mirror of mirrors) {
    const isActive = mirror?.dataset?.liveActive === "true"
      || mirror?.getAttribute?.("data-live-active") === "true";
    if (!isActive) continue;
    const seatEl = mirror.querySelector?.(".seat-identity");
    if (seatEl && !seatEl.hidden && cleanDisplayText(seatEl.textContent || "", 120).length > 0) {
      return true;
    }
  }
  return false;
}

function readIdentityFromSeatDom(doc) {
  const seatEl = doc?.querySelector?.(".seat-identity");
  if (!seatEl || seatEl.hidden) return null;
  const strongText = cleanDisplayText(seatEl.querySelector?.("strong")?.textContent || "", 48);
  const metaText = cleanDisplayText(seatEl.querySelector?.("span")?.textContent || "", 48);
  if (!strongText) return null;
  const name = strongText.replace(/^当前登录\s*[·・:]\s*/, "").trim();
  const role = metaText ? metaText.split(/\s*[·・]\s*/)[0].trim() : "";
  return name ? { name, role } : null;
}

function statusLabel(st) {
  if (st === "online") return "在线";
  if (st === "offline") return "离线";
  if (st === "standby") return "按需启停";
  return "检测中";
}

function shouldAutoProbePeers(win, options) {
  if (typeof options.probePeers === "boolean") return options.probePeers;
  if (win?.__CLAIMAGENT_PROBE_PEERS__ === true) return true;
  const proto = String(win?.location?.protocol || "").toLowerCase();
  const host = String(win?.location?.hostname || "").toLowerCase();
  return proto === "https:" && host !== "127.0.0.1" && host !== "localhost";
}

async function fetchJsonSafe(fetchFn, url, timeoutMs = 2500) {
  if (typeof fetchFn !== "function" || !url) return { ok: false, status: 0, data: null };
  try {
    const opts = { method: "GET", credentials: "same-origin", cache: "no-store", redirect: "manual" };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      opts.signal = AbortSignal.timeout(timeoutMs);
    }
    const res = await fetchFn(url, opts);
    if (!res || res.type === "opaqueredirect" || !res.ok) {
      return { ok: false, status: res?.status ?? 0, data: null };
    }
    const ct = (res.headers?.get?.("content-type") || "").toLowerCase();
    if (!ct.includes("application/json")) return { ok: false, status: res.status, data: null };
    return { ok: true, status: res.status, data: await res.json() };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

export function normalizeCapabilitiesCacheKey(url, locationLike) {
  try {
    if (locationLike?.href) return new URL(url, locationLike.href).href;
    const proto = locationLike?.protocol || "https:";
    const host = locationLike?.host || "claimagent.local";
    const pathname = locationLike?.pathname || "/";
    return new URL(url, `${proto}//${host}${pathname}`).href;
  } catch {
    return String(url || "");
  }
}

export function fetchSharedCapabilities(url, {
  win = globalThis.window ?? globalThis,
  fetchFn,
  timeoutMs = 3000,
  writeGlobalCapabilities = true,
} = {}) {
  const resolvedFetch = typeof fetchFn === "function" ? fetchFn : win?.fetch;
  if (typeof resolvedFetch !== "function" || !url) {
    return Promise.resolve({ ok: false, status: 0, data: null });
  }
  const key = normalizeCapabilitiesCacheKey(url, win?.location);
  const holder = win && typeof win === "object" ? win : null;
  let store = holder?.__CLAIMAGENT_CAPABILITIES_PROMISES__;
  if (holder && (!store || typeof store !== "object")) {
    store = Object.create(null);
    holder.__CLAIMAGENT_CAPABILITIES_PROMISES__ = store;
  }
  if (store && key && typeof store[key]?.then === "function") {
    return store[key];
  }
  let pending;
  const evictIfSelf = () => {
    if (store && key && store[key] === pending) {
      delete store[key];
    }
  };
  pending = Promise.resolve().then(async () => {
    try {
      const opts = { method: "GET", credentials: "same-origin", cache: "no-store", redirect: "manual" };
      if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        opts.signal = AbortSignal.timeout(timeoutMs);
      }
      const res = await resolvedFetch(url, opts);
      if (!res || res.type === "opaqueredirect" || !res.ok) {
        evictIfSelf();
        return { ok: false, status: res?.status ?? 0, data: null };
      }
      const ct = (res.headers?.get?.("content-type") || "").toLowerCase();
      if (!ct.includes("application/json")) {
        evictIfSelf();
        return { ok: false, status: res.status, data: null };
      }
      const data = await res.json();
      const caps = data?.ok === true && data?.authenticated === true &&
        data?.capabilities && typeof data.capabilities === "object"
        ? data.capabilities
        : null;
      if (!caps) {
        evictIfSelf();
        return { ok: true, status: res.status, data };
      }
      if (writeGlobalCapabilities && holder && holder.__CLAIMAGENT_CAPABILITIES_PROMISES__ === store) {
        holder.__CLAIMAGENT_CAPABILITIES__ = { ...caps };
      }
      return { ok: true, status: res.status, data };
    } catch {
      evictIfSelf();
      return { ok: false, status: 0, data: null };
    }
  });
  if (store && key) store[key] = pending;
  return pending;
}

export function mountUltimateRail(options = {}) {
  const doc = options.document ?? (typeof document !== "undefined" ? document : null);
  const win = options.window ?? (typeof window !== "undefined" ? window : null);
  if (!doc?.body || !win?.location) return null;

  const existing = doc.querySelector(".ultimate-rail");
  if (existing) return existing;

  const storage = options.storage !== undefined ? options.storage : getSafeStorage(win);
  const savedTheme = readSavedTheme(storage);
  if (savedTheme) applyThemeClasses(savedTheme, doc);
  else if (doc.documentElement.classList.contains("theme-dark")) applyThemeClasses("dark", doc);

  const pathname = win.location.pathname || "/";
  const protocol = win.location.protocol || "https:";
  const offlineBundle = doc.documentElement?.dataset?.offlineBundle === "true";
  const offlineSuite = doc.documentElement?.dataset?.offlineSuite === "true";
  const explicitView = doc.body.dataset?.ultimateView || "";
  const explicitMode = doc.body.dataset?.shellMode || "";
  const view = inferUltimateView(pathname, explicitView);
  const shellMode = inferShellMode(view, explicitMode);
  const targets = resolveRailTargets({ pathname, protocol, offlineBundle });
  const initialCtx = resolveCodexShellContext({ pathname, protocol, offlineBundle, offlineSuite });

  const narrowMq = typeof win.matchMedia === "function" ? win.matchMedia(`(max-width: ${DESKTOP_BREAKPOINT - 1}px)`) : null;
  const isDesktop = () => {
    if (narrowMq && typeof narrowMq.matches === "boolean" && narrowMq.matches) return false;
    const viewportWidth = Number(win.innerWidth);
    if (Number.isFinite(viewportWidth) && viewportWidth > 0) {
      return viewportWidth >= DESKTOP_BREAKPOINT;
    }
    return narrowMq ? !narrowMq.matches : true;
  };
  const autoPeers = !targets.offline && shouldAutoProbePeers(win, options);
  const sessionStore = initialCtx.offline
    ? null
    : (options.sessionStorage !== undefined ? options.sessionStorage : getSafeSessionStorage(win));

  const initialLocalCaps = (win.__CLAIMAGENT_CAPABILITIES__ && typeof win.__CLAIMAGENT_CAPABILITIES__ === "object")
    ? { ...win.__CLAIMAGENT_CAPABILITIES__ }
    : null;

  const state = {
    localCapabilities: initialLocalCaps,
    mainCapabilities: null,
    mainCapsFromCache: false,
    cachedViewer: "",
    capabilities: initialLocalCaps ? { ...initialLocalCaps } : null,
    authenticated: Boolean(initialLocalCaps && typeof initialLocalCaps.liveStage === "boolean"),
    services: {
      main: initialCtx.offline ? "offline" : (initialCtx.instance === "main" ? "online" : (autoPeers ? "checking" : "standby")),
      single: initialCtx.offline ? "offline" : (initialCtx.instance === "single" ? "online" : (autoPeers ? "checking" : "standby")),
      injury: initialCtx.offline ? "offline" : (initialCtx.instance === "injury" ? "online" : (autoPeers ? "checking" : "standby")),
    },
    identity: {
      name: initialCtx.offline ? "离线预览模式" : "",
      role: deriveRoleLabel(initialLocalCaps, initialCtx.offline),
    },
    regularCollapsed: shellMode === "expanded" ? readSavedSidebarCollapsed(storage) : true,
    drawerOpen: false,
    popoverOpen: false,
    lastTrigger: null,
    hash: win.location.hash || "",
  };

  const getKnownViewer = () => readIdentityFromSeatDom(doc)?.name
    || cleanDisplayText(win?.__CLAIMAGENT_AUTH_ME__?.name || state.identity.name || "", 48);

  const recomputeCapabilities = () => {
    const local = state.localCapabilities;
    const main = state.mainCapabilities;
    if (initialCtx.instance === "main") {
      // 8790 主服严格以本服权威结论为准，绝不以 sessionStorage 缓存提前放行高权入口
      state.capabilities = local ? { ...local } : null;
    } else if (!local) {
      // 8791/8792 单案专服在本服 capabilities 未验证前严禁盲信缓存（杜绝换号闪现未授权链接）
      state.capabilities = null;
    } else {
      // 8791/8792 单案专服不配 CLAIM_V3_MANAGER_CONFIG（ADR 0035 / ADR 0042）：
      // 1) 已有校验通过的 8790 能力结论时优先取其 manager/observer；
      // 2) 冷启动尚未拿到 8790 且本服已验证超管（liveStage===true && singleCaseRehearsal===true）时直接放行跨服管理与观察入口；
      // 3) 非超管严禁凭本服推断 manager/observer，杜绝向无权席闪现未授权链接。
      const provisionalSuper = !main && local.liveStage === true && local.singleCaseRehearsal === true;
      const manager = main ? Boolean(main.manager) : (local.manager === true || provisionalSuper);
      const observer = main ? Boolean(main.observer) : (local.observer === true || provisionalSuper);
      state.capabilities = {
        ...(main || {}),
        ...local,
        manager,
        observer,
        liveStage: Boolean(local.liveStage),
        seat: Boolean(local.seat),
      };
    }
    state.identity.role = deriveRoleLabel(state.capabilities, initialCtx.offline);
  };

  const persistMainCapsCache = caps => {
    if (initialCtx.offline || !sessionStore || !caps || typeof caps !== "object") return;
    writeSessionJson(sessionStore, SESSION_CAPS_KEY, {
      capabilities: {
        manager: Boolean(caps.manager),
        observer: Boolean(caps.observer),
        liveStage: Boolean(caps.liveStage),
        seat: Boolean(caps.seat),
      },
      viewer: getKnownViewer(),
    });
  };

  const invalidateSessionCache = () => {
    clearSessionCache(sessionStore);
    if (state.mainCapsFromCache) {
      state.mainCapabilities = null;
      state.mainCapsFromCache = false;
      state.cachedViewer = "";
      recomputeCapabilities();
    }
  };

  // 仅允许在 8791/8792 单案专服且本服 localCapabilities 已验证后，按 liveStage + viewer 严格核验回填 8790 缓存
  const hydrateValidatedSessionMainCaps = () => {
    if (initialCtx.offline || initialCtx.instance === "main" || !sessionStore || !state.localCapabilities) return;
    if (state.mainCapabilities && !state.mainCapsFromCache) return;
    const cachedCaps = readSessionJson(sessionStore, SESSION_CAPS_KEY, SESSION_CAPS_TTL_MS);
    if (!cachedCaps?.capabilities || typeof cachedCaps.capabilities !== "object" || typeof cachedCaps.capabilities.liveStage !== "boolean") return;
    if (typeof state.localCapabilities.liveStage !== "boolean") return;

    const knownViewer = getKnownViewer();
    const cachedViewer = cleanDisplayText(cachedCaps.viewer || "", 48);
    const viewerMismatch = Boolean(cachedViewer && knownViewer && cachedViewer !== knownViewer);
    const liveStageMismatch = cachedCaps.capabilities.liveStage !== state.localCapabilities.liveStage;
    if (viewerMismatch || liveStageMismatch) {
      invalidateSessionCache();
      return;
    }

    // 超管经本服 liveStage===true 核验可直接复用；非超管须 viewer 显式同名命中方可复用缓存，否则等待 8790 实时回包
    const verifiedSuper = state.localCapabilities.liveStage === true && cachedCaps.capabilities.liveStage === true;
    const verifiedSameViewer = Boolean(knownViewer && cachedViewer && knownViewer === cachedViewer);
    if (!verifiedSuper && !verifiedSameViewer) return;

    state.mainCapabilities = { ...cachedCaps.capabilities };
    state.mainCapsFromCache = true;
    state.cachedViewer = cachedViewer;
  };

  // 若 8791/8792 页面已预注入 __CLAIMAGENT_CAPABILITIES__，立即做严格校验回填；否则保持 fail-closed 等待本服回包
  hydrateValidatedSessionMainCaps();
  if (!initialCtx.offline && sessionStore && autoPeers && !(win.__CLAIMAGENT_SERVICES__ && typeof win.__CLAIMAGENT_SERVICES__ === "object")) {
    const cachedSvc = readSessionJson(sessionStore, SESSION_SERVICES_KEY, SESSION_SERVICES_TTL_MS);
    if (cachedSvc?.services && typeof cachedSvc.services === "object") {
      for (const key of ["main", "single", "injury"]) {
        if (key === initialCtx.instance) continue;
        const val = cachedSvc.services[key];
        if (val === "online" || val === "offline") state.services[key] = val;
      }
    }
  }
  recomputeCapabilities();

  if (win.__CLAIMAGENT_SERVICES__ && typeof win.__CLAIMAGENT_SERVICES__ === "object" && !initialCtx.offline) {
    for (const key of ["main", "single", "injury"]) {
      if (win.__CLAIMAGENT_SERVICES__[key] !== undefined) state.services[key] = win.__CLAIMAGENT_SERVICES__[key];
    }
  }

  // ===== 1. 顶栏（保留 .ultimate-rail 契约 + Codex 3 级视角切换器） =====
  const rail = makeEl(doc, "header", "ultimate-rail codex-topbar");
  rail.id = "codex-app-topbar";
  rail.setAttribute("aria-label", "全站应用顶栏");
  rail.dataset.ultimateRail = "";
  rail.dataset.codexShellEl = "topbar";
  rail.dataset.activeView = view;

  const topLeft = makeEl(doc, "div", "codex-topbar__left");
  const toggleBtn = makeEl(doc, "button", "codex-icon-btn codex-sidebar-toggle");
  toggleBtn.type = "button";
  toggleBtn.dataset.codexSidebarToggle = "";
  toggleBtn.setAttribute("aria-controls", "codex-app-sidebar");
  const toggleGlyphDesktop = makeEl(doc, "span", "codex-glyph codex-glyph--desktop", "◧");
  toggleGlyphDesktop.setAttribute("aria-hidden", "true");
  const toggleGlyphMobile = makeEl(doc, "span", "codex-glyph codex-glyph--mobile", "☰");
  toggleGlyphMobile.setAttribute("aria-hidden", "true");
  toggleBtn.append(toggleGlyphDesktop, toggleGlyphMobile);

  const breadcrumbNav = makeEl(doc, "nav", "codex-breadcrumb");
  breadcrumbNav.setAttribute("aria-label", "当前位置");
  topLeft.append(toggleBtn, breadcrumbNav);

  const topCenter = makeEl(doc, "div", "codex-topbar__center");
  const segmentNav = makeEl(doc, "nav", "ultimate-rail__nav codex-segments");
  segmentNav.setAttribute("aria-label", "当前对象视角切换");
  topCenter.append(segmentNav);

  const topRight = makeEl(doc, "div", "codex-topbar__right");
  const topIdentity = makeEl(doc, "span", "codex-topbar-identity");
  topIdentity.dataset.codexTopbarIdentity = "";
  topIdentity.hidden = true;
  const topIdentityName = makeEl(doc, "span", "codex-topbar-identity__name");
  topIdentityName.dataset.codexTopbarName = "";
  const topIdentitySep = makeEl(doc, "span", "codex-topbar-identity__sep", "·");
  topIdentitySep.setAttribute("aria-hidden", "true");
  const topIdentityRole = makeEl(doc, "span", "codex-topbar-identity__role");
  topIdentityRole.dataset.codexTopbarRole = "";
  topIdentity.append(topIdentityName, topIdentitySep, topIdentityRole);

  const themeBtn = makeEl(doc, "button", "ultimate-rail__btn codex-topbar-btn", "暗场 ◐");
  themeBtn.type = "button";
  themeBtn.dataset.railThemeToggle = "";
  themeBtn.setAttribute("title", "切换投影暗场模式");

  let directorBtn = null;
  if (targets.showDirector) {
    directorBtn = makeEl(doc, "button", "ultimate-rail__btn codex-topbar-btn", "⌘K 导演台");
    directorBtn.type = "button";
    directorBtn.dataset.railDirectorBtn = "";
    directorBtn.setAttribute("title", "打开 ⌘K 导演控制台");
  }

  topRight.append(topIdentity, themeBtn);
  if (directorBtn) topRight.append(directorBtn);
  rail.append(topLeft, topCenter, topRight);

  // ===== 2. 左侧 Codex 应用栏（244px 桌面内联 / <1024px & 专注页抽屉） =====
  const sidebar = makeEl(doc, "aside", "codex-sidebar");
  sidebar.id = "codex-app-sidebar";
  sidebar.dataset.codexShellEl = "sidebar";
  sidebar.setAttribute("aria-label", "全站应用导航");

  const sideHead = makeEl(doc, "div", "codex-sidebar__head");
  const brand = makeEl(doc, "div", "codex-brand");
  const brandMark = makeEl(doc, "span", "codex-brand__mark", "CA");
  brandMark.setAttribute("aria-hidden", "true");
  const brandText = makeEl(doc, "span", "codex-brand__text");
  brandText.append(
    makeEl(doc, "strong", "", "ClaimAgent"),
    makeEl(doc, "small", "", targets.offline ? "离线包" : "V4 演练"),
  );
  brand.append(brandMark, brandText);

  const closeBtn = makeEl(doc, "button", "codex-icon-btn codex-sidebar__close", "×");
  closeBtn.type = "button";
  closeBtn.dataset.codexSidebarClose = "";
  closeBtn.setAttribute("aria-label", "收起侧栏");
  closeBtn.setAttribute("title", "收起侧栏");
  sideHead.append(brand, closeBtn);

  const sideBody = makeEl(doc, "div", "codex-sidebar__body");
  const topNav = makeEl(doc, "nav", "codex-top-nav");
  topNav.setAttribute("aria-label", "全局入口");
  const wsSection = makeEl(doc, "section", "codex-workspaces");
  wsSection.setAttribute("aria-label", "演练工作区");
  sideBody.append(topNav, wsSection);

  // 底部固定区：轻入口 + SidebarUserPanel（登录人 + ⚙ 上弹菜单）
  const sideFoot = makeEl(doc, "div", "codex-sidebar__foot");
  const footLinks = makeEl(doc, "nav", "codex-foot-links");
  footLinks.setAttribute("aria-label", "辅助入口");

  const userPanel = makeEl(doc, "div", "codex-user-panel");
  const userInfo = makeEl(doc, "div", "codex-user-info");
  userInfo.dataset.codexUserInfo = "";
  const userAvatar = makeEl(doc, "span", "codex-user-avatar", "👤");
  userAvatar.setAttribute("aria-hidden", "true");
  const userMeta = makeEl(doc, "span", "codex-user-meta");
  const userNameEl = makeEl(doc, "strong", "codex-user-name", state.identity.name || "当前平台会话");
  userNameEl.dataset.codexUserName = "";
  const userRoleEl = makeEl(doc, "span", "codex-user-role", state.identity.role);
  userRoleEl.dataset.codexUserRole = "";
  userMeta.append(userNameEl, userRoleEl);
  userInfo.append(userAvatar, userMeta);

  const settingsBtn = makeEl(doc, "button", "codex-settings-btn", "⚙");
  settingsBtn.type = "button";
  settingsBtn.dataset.codexSettingsBtn = "";
  settingsBtn.setAttribute("aria-haspopup", "menu");
  settingsBtn.setAttribute("aria-expanded", "false");
  settingsBtn.setAttribute("aria-controls", "codex-settings-popover");
  settingsBtn.setAttribute("aria-label", "设置与三服状态");
  settingsBtn.setAttribute("title", "设置与三服状态");

  const popover = makeEl(doc, "div", "codex-popover");
  popover.id = "codex-settings-popover";
  popover.dataset.codexSettingsPopover = "";
  popover.setAttribute("role", "menu");
  popover.setAttribute("aria-label", "快捷设置与服务状态");
  popover.hidden = true;

  const popThemeBtn = makeEl(doc, "button", "codex-popover__item", "投影暗场模式");
  popThemeBtn.type = "button";
  popThemeBtn.setAttribute("role", "menuitemcheckbox");
  popThemeBtn.dataset.codexPopTheme = "";

  const popDirectorBtn = makeEl(doc, "button", "codex-popover__item", "⌘K 导演控制台");
  popDirectorBtn.type = "button";
  popDirectorBtn.setAttribute("role", "menuitem");
  popDirectorBtn.dataset.codexPopDirector = "";
  popDirectorBtn.hidden = !targets.showDirector;

  const popOverviewLink = makeEl(doc, "a", "codex-popover__item", "演练中心总览");
  popOverviewLink.setAttribute("role", "menuitem");
  popOverviewLink.dataset.codexPopOverview = "";

  const popDivider = makeEl(doc, "div", "codex-popover__sep");
  popDivider.setAttribute("role", "separator");

  const popServicesBox = makeEl(doc, "div", "codex-popover__services");
  popServicesBox.dataset.codexServiceStatus = "";
  const popServicesHead = makeEl(doc, "div", "codex-popover__services-head");
  popServicesHead.append(makeEl(doc, "span", "", "三服在线态"));
  const popRefreshBtn = makeEl(doc, "button", "codex-popover__refresh", "探测");
  popRefreshBtn.type = "button";
  popRefreshBtn.dataset.codexRefreshServices = "";
  popRefreshBtn.hidden = targets.offline;
  popServicesHead.append(popRefreshBtn);
  const popServicesList = makeEl(doc, "ul", "codex-service-list");
  popServicesBox.append(popServicesHead, popServicesList);

  popover.append(popThemeBtn, popDirectorBtn, popOverviewLink, popDivider, popServicesBox);
  userPanel.append(userInfo, settingsBtn, popover);
  sideFoot.append(footLinks, userPanel);
  sidebar.append(sideHead, sideBody, sideFoot);

  // ===== 3. 半透明遮罩 =====
  const backdrop = makeEl(doc, "div", "codex-backdrop");
  backdrop.dataset.codexShellEl = "backdrop";
  backdrop.hidden = true;

  // ===== 交互逻辑 =====
  const hasLocalDirector = () => {
    if (doc.querySelector?.("[data-director-trigger], dialog.director-console")) return true;
    const decoded = decodePathnameSafe(pathname).toLowerCase();
    return /(?:^|\/)(?:manager-workspace|v4-live-stage|v4-show|v4\.1-show)(?:\.html)?(?:$|[?#])/.test(decoded);
  };

  const triggerDirector = () => {
    closePopover(false);
    if (state.drawerOpen) closeDrawer(false);
    if (hasLocalDirector()) {
      const KeyEvent = win.KeyboardEvent ?? (typeof KeyboardEvent !== "undefined" ? KeyboardEvent : null);
      if (KeyEvent) {
        doc.dispatchEvent?.(new KeyEvent("keydown", {
          key: "k",
          metaKey: true,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }));
      }
    } else if (state.capabilities?.liveStage === true && targets.stage) {
      win.location.assign(targets.stage);
    }
  };

  const syncThemeUi = () => {
    const isDark = doc.documentElement.classList.contains("theme-dark");
    doc.body.classList.toggle("theme-dark", isDark);
    themeBtn.setAttribute("aria-pressed", String(isDark));
    popThemeBtn.setAttribute("aria-checked", String(isDark));
    popThemeBtn.textContent = isDark ? "投影暗场模式 · 已开启" : "投影暗场模式 · 关闭";
  };

  const toggleTheme = () => {
    const nextDark = !doc.documentElement.classList.contains("theme-dark");
    applyThemeClasses(nextDark ? "dark" : "light", doc);
    saveTheme(nextDark ? "dark" : "light", storage);
    syncThemeUi();
  };

  const applyBackgroundInert = trap => {
    for (const child of [...(doc.body.children ?? [])]) {
      if (!child || child === sidebar || child === backdrop) continue;
      const tag = String(child.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE") continue;
      if (trap) {
        if (!child.hasAttribute?.("inert") && !child.inert) {
          child.setAttribute?.("data-codex-inert", "true");
          setInertSafe(child, true);
        }
      } else if (child.hasAttribute?.("data-codex-inert")) {
        child.removeAttribute?.("data-codex-inert");
        setInertSafe(child, false);
      }
    }
  };

  const syncIdentityUi = () => {
    const domId = readIdentityFromSeatDom(doc);
    const liveViewer = domId?.name || state.identity.name || "";
    if (state.mainCapsFromCache && state.cachedViewer && liveViewer && liveViewer !== state.cachedViewer) {
      invalidateSessionCache();
      renderModel();
      return;
    }

    const name = domId?.name || state.identity.name || (targets.offline ? "离线预览模式" : "当前平台会话");
    let role = domId?.role || state.identity.role || deriveRoleLabel(state.capabilities, targets.offline);
    if (state.capabilities && state.capabilities.liveStage === false && role === "超管只读观察席") {
      role = deriveRoleLabel(state.capabilities, targets.offline);
    }
    userNameEl.textContent = name;
    userRoleEl.textContent = role;
    userInfo.setAttribute("title", `${name} · ${role}`);

    // P3-2：三端大屏激活态页内已呈现 .seat-identity，自动隐藏顶栏重复身份胶囊
    if (hasActiveStageSeatIdentity(doc)) {
      topIdentityName.textContent = "";
      topIdentityRole.textContent = "";
      topIdentity.hidden = true;
      setAttrOrRemove(topIdentity, "title", null);
      return;
    }

    const compactName = domId?.name || (!targets.offline ? state.identity.name : "");
    const compactRole = (compactName || state.authenticated) ? role : "";
    const hasContent = Boolean(compactName || compactRole);
    topIdentityName.textContent = compactName;
    topIdentityName.hidden = !compactName;
    topIdentitySep.hidden = !(compactName && compactRole);
    topIdentityRole.textContent = compactRole;
    topIdentityRole.hidden = !compactRole;
    topIdentity.hidden = !hasContent;
    if (hasContent) {
      topIdentity.setAttribute("title", [compactName, compactRole].filter(Boolean).join(" · "));
    } else {
      setAttrOrRemove(topIdentity, "title", null);
    }
  };

  const closePopover = (restoreFocus = false) => {
    if (!state.popoverOpen) return;
    state.popoverOpen = false;
    popover.hidden = true;
    settingsBtn.setAttribute("aria-expanded", "false");
    if (restoreFocus) settingsBtn.focus?.();
  };

  const openPopover = () => {
    state.popoverOpen = true;
    popover.hidden = false;
    settingsBtn.setAttribute("aria-expanded", "true");
    if (!targets.offline && autoPeers && (state.services.single === "standby" || state.services.injury === "standby")) {
      void probeAllServices();
    }
  };

  const syncSidebarLayout = () => {
    const desktop = isDesktop();
    const isRegularDesktop = desktop && shellMode === "expanded";
    if (isRegularDesktop && state.drawerOpen) {
      state.drawerOpen = false;
      state.lastTrigger = null;
    }

    let modeAttr = "collapsed";
    let showSidebar = false;
    let isOverlayDrawer = false;

    if (isRegularDesktop) {
      modeAttr = state.regularCollapsed ? "collapsed" : "expanded";
      showSidebar = !state.regularCollapsed;
      isOverlayDrawer = false;
    } else if (desktop && shellMode === "collapsed") {
      // 专注/投屏/单列办案页：默认 0px，页内点 [◧] 临时抽屉覆盖，绝不挤占主画布也绝不写常规折叠记忆
      modeAttr = state.drawerOpen ? "drawer" : "collapsed";
      showSidebar = state.drawerOpen;
      isOverlayDrawer = state.drawerOpen;
    } else {
      // < 1024px 手机/平板统一抽屉模式
      modeAttr = "drawer";
      showSidebar = state.drawerOpen;
      isOverlayDrawer = state.drawerOpen;
    }

    doc.body.dataset.codexSidebar = modeAttr;
    doc.body.dataset.codexShellMode = shellMode;
    doc.body.dataset.codexCompact = String(shellMode === "collapsed" || view === "stage" || view === "roadshow" || view === "desk");

    sidebar.hidden = !showSidebar;
    sidebar.dataset.drawerOpen = String(isOverlayDrawer);
    if (isOverlayDrawer) {
      sidebar.setAttribute("role", "dialog");
      sidebar.setAttribute("aria-modal", "true");
    } else {
      setAttrOrRemove(sidebar, "role", null);
      setAttrOrRemove(sidebar, "aria-modal", null);
    }
    setInertSafe(sidebar, !showSidebar);
    backdrop.hidden = !isOverlayDrawer;
    applyBackgroundInert(isOverlayDrawer);
    if (!showSidebar) closePopover(false);

    const expanded = isRegularDesktop ? !state.regularCollapsed : state.drawerOpen;
    toggleBtn.setAttribute("aria-expanded", String(expanded));
    const label = isRegularDesktop
      ? (expanded ? "收起左侧导航栏" : "展开左侧导航栏")
      : (expanded ? "关闭导航抽屉" : "打开导航抽屉");
    toggleBtn.setAttribute("aria-label", label);
    toggleBtn.setAttribute("title", label);
    closeBtn.setAttribute("aria-label", isRegularDesktop ? "收起左侧导航栏" : "关闭导航抽屉");
  };

  const openDrawer = trigger => {
    state.lastTrigger = trigger ?? toggleBtn;
    state.drawerOpen = true;
    syncSidebarLayout();
    (closeBtn || sidebar.querySelector?.("a, button"))?.focus?.();
  };

  const closeDrawer = (restoreFocus = true) => {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    closePopover(false);
    syncSidebarLayout();
    if (restoreFocus) state.lastTrigger?.focus?.();
    state.lastTrigger = null;
  };

  const renderModel = () => {
    const model = resolveCodexShellModel({
      pathname,
      search: win.location.search || "",
      hash: state.hash,
      protocol,
      offlineBundle,
      offlineSuite,
      explicitView,
      shellMode,
      capabilities: state.capabilities,
      services: state.services,
    });

    // 面包屑
    const crumbNodes = [];
    model.breadcrumbs.forEach((crumb, idx) => {
      if (idx > 0) {
        const sep = makeEl(doc, "span", "codex-breadcrumb__sep", "/");
        sep.setAttribute("aria-hidden", "true");
        crumbNodes.push(sep);
      }
      const isLast = idx === model.breadcrumbs.length - 1;
      const node = makeEl(doc, isLast ? "strong" : "span", isLast ? "codex-breadcrumb__current" : "codex-breadcrumb__parent", crumb.label);
      if (isLast) node.setAttribute("aria-current", "page");
      crumbNodes.push(node);
    });
    replaceChildrenSafe(breadcrumbNav, crumbNodes);

    // 顶栏 3 级视角分段切换器
    const segNodes = [];
    for (const seg of model.viewSegments) {
      if (!seg.href) continue;
      const link = makeEl(doc, "a", "ultimate-rail__link codex-segment", seg.label);
      link.href = seg.href;
      link.dataset.railView = seg.railView;
      link.dataset.segmentId = seg.id;
      link.hidden = !seg.visible;
      if (seg.active) {
        link.classList.add("is-active");
        link.setAttribute("aria-current", "page");
      }
      segNodes.push(link);
    }
    replaceChildrenSafe(segmentNav, segNodes);

    // 导演台按钮按能力控显：仅实挂本地导演台页面（manager-workspace/v4-live-stage/v4-show 或 DOM 触发器）或 capabilities.liveStage===true 可见
    const hideDirector = !model.showDirector
      || (!hasLocalDirector() && state.capabilities?.liveStage !== true);
    if (directorBtn) directorBtn.hidden = hideDirector;
    popDirectorBtn.hidden = hideDirector;

    // 侧栏顶部 4 项全局平铺（离线模式含 17 项验收单）
    const topNodes = [];
    for (const entry of model.topEntries) {
      const link = makeEl(doc, "a", "codex-nav-item");
      link.dataset.codexEntry = entry.id;
      link.dataset.railView = entry.railView;
      link.hidden = !entry.visible;
      if (entry.href && !entry.disabled) {
        link.href = entry.href;
      } else {
        link.setAttribute("aria-disabled", "true");
        link.setAttribute("tabindex", "-1");
      }
      if (entry.active) {
        link.classList.add("is-active");
        link.setAttribute("aria-current", "page");
      }
      const iconEl = makeEl(doc, "span", "codex-nav-item__icon", entry.icon);
      iconEl.setAttribute("aria-hidden", "true");
      const labelEl = makeEl(doc, "span", "codex-nav-item__label", entry.label);
      link.append(iconEl, labelEl);
      topNodes.push(link);
    }
    replaceChildrenSafe(topNav, topNodes);

    // 侧栏中部「演练工作区」
    if (model.workspaces.length === 0) {
      wsSection.hidden = true;
      replaceChildrenSafe(wsSection, []);
    } else {
      wsSection.hidden = false;
      const wsNodes = [makeEl(doc, "h2", "codex-section-title", "演练工作区")];
      for (const ws of model.workspaces) {
        const card = makeEl(doc, "div", `codex-ws${ws.current ? " is-current" : ""}`);
        card.dataset.codexWorkspace = ws.id;
        const head = makeEl(doc, ws.hubHref ? "a" : "div", "codex-ws__head");
        head.dataset.codexWsHub = ws.id;
        if (ws.hubHref) {
          head.href = ws.hubHref;
          head.setAttribute("title", `进入 ${ws.shortLabel} 演练中心总览`);
          if (ws.hubActive) {
            head.classList.add("is-active");
            head.setAttribute("aria-current", "page");
          }
        }
        const dot = makeEl(doc, "span", `codex-dot is-${ws.status}`);
        dot.setAttribute("aria-hidden", "true");
        const title = makeEl(doc, "span", "codex-ws__title", ws.label);
        const stateTag = makeEl(doc, "span", `codex-ws__state is-${ws.status}`, statusLabel(ws.status));
        head.append(dot, title, stateTag);
        card.append(head);

        const list = makeEl(doc, "div", "codex-ws__items");
        for (const item of ws.items) {
          const link = makeEl(doc, "a", "codex-ws__item");
          link.dataset.codexWsItem = item.id;
          link.dataset.railView = item.railView;
          link.hidden = !item.visible;
          if (item.href && !item.disabled) {
            link.href = item.href;
          } else {
            link.setAttribute("aria-disabled", "true");
            link.setAttribute("tabindex", "-1");
          }
          if (item.active) {
            link.classList.add("is-active");
            link.setAttribute("aria-current", "page");
          }
          const lbl = makeEl(doc, "span", "codex-ws__item-label", item.label);
          link.append(lbl);
          if (item.hint) {
            link.append(makeEl(doc, "span", "codex-ws__hint", item.hint));
          }
          list.append(link);
        }
        card.append(list);
        wsNodes.push(card);
      }
      replaceChildrenSafe(wsSection, wsNodes);
    }

    // 底部轻入口
    const footNodes = [];
    for (const fl of model.footerLinks) {
      const link = makeEl(doc, "a", "codex-foot-link");
      link.dataset.codexFootLink = fl.id;
      link.href = fl.href;
      if (fl.active) {
        link.classList.add("is-active");
        link.setAttribute("aria-current", "page");
      }
      const ic = makeEl(doc, "span", "codex-foot-link__icon", fl.icon);
      ic.setAttribute("aria-hidden", "true");
      link.append(ic, makeEl(doc, "span", "", fl.label));
      footNodes.push(link);
    }
    footLinks.hidden = footNodes.length === 0;
    replaceChildrenSafe(footLinks, footNodes);

    // ⚙ 上弹菜单：演练中心总览 + 三服在线态
    if (model.overviewHref) {
      popOverviewLink.href = model.overviewHref;
      popOverviewLink.hidden = false;
    } else {
      setAttrOrRemove(popOverviewLink, "href", null);
      popOverviewLink.hidden = true;
    }

    const svcNodes = model.serviceList.map(svcItem => {
      const li = makeEl(doc, "li", "codex-service-row");
      const dot = makeEl(doc, "span", `codex-dot is-${svcItem.status}`);
      dot.setAttribute("aria-hidden", "true");
      const label = makeEl(doc, "span", "codex-service-row__label", `${svcItem.port} ${svcItem.label}`);
      const badge = makeEl(doc, "span", `codex-service-row__state is-${svcItem.status}`, statusLabel(svcItem.status));
      li.append(dot, label, badge);
      return li;
    });
    replaceChildrenSafe(popServicesList, svcNodes);
    syncIdentityUi();
  };

  // ===== 异步只读探测（复用全局 capabilities 与 /api/health，离线 0 请求） =====
  const fetchFn = options.fetch !== undefined ? options.fetch : win.fetch;

  const probeHealthInstance = async (key, url) => {
    if (!url) return false;
    const res = await fetchJsonSafe(fetchFn, url, 2500);
    const healthy = res.ok && res.data?.ok === true && (!res.data.service || res.data.service === "claimagent");
    state.services[key] = healthy ? "online" : "offline";
    if (win) {
      win.__CLAIMAGENT_SERVICES__ = { ...(win.__CLAIMAGENT_SERVICES__ || {}), [key]: state.services[key] };
    }
    if (!initialCtx.offline && sessionStore) {
      writeSessionJson(sessionStore, SESSION_SERVICES_KEY, { services: { ...state.services } });
    }
    return healthy;
  };

  const probeAllServices = async () => {
    if (initialCtx.offline || typeof fetchFn !== "function") return;
    popRefreshBtn.disabled = true;
    try {
      await Promise.all([
        probeHealthInstance("main", initialCtx.mainHealthUrl),
        probeHealthInstance("single", initialCtx.singleHealthUrl),
        probeHealthInstance("injury", initialCtx.injuryHealthUrl),
      ]);
      renderModel();
    } finally {
      popRefreshBtn.disabled = false;
    }
  };

  const syncAuthMeIfNeeded = async () => {
    if (initialCtx.offline || typeof fetchFn !== "function") return;
    if (doc.querySelector?.(".seat-identity")) {
      syncIdentityUi();
      return;
    }
    const allowFetchAuth = options.fetchAuth === true
      || (String(protocol).toLowerCase() === "https:" && state.authenticated);
    if (!allowFetchAuth) return;
    const cachedAuth = win?.__CLAIMAGENT_AUTH_ME__;
    if (cachedAuth && typeof cachedAuth === "object" && cachedAuth.name) {
      state.identity.name = cachedAuth.name;
      syncIdentityUi();
      return;
    }
    const res = await fetchJsonSafe(fetchFn, "/api/auth/me", 3000);
    if (res.status === 401 || res.status === 403) {
      invalidateSessionCache();
      renderModel();
      return;
    }
    const data = res.ok && res.data?.success === true ? res.data.data : null;
    if (data?.tokenType === "session" && data.mustChangePassword === false) {
      const displayName = cleanDisplayText(data.displayName, 48);
      if (displayName) {
        state.identity.name = displayName;
        if (win) win.__CLAIMAGENT_AUTH_ME__ = { name: displayName };
        if (state.mainCapsFromCache && state.cachedViewer && displayName !== state.cachedViewer) {
          invalidateSessionCache();
          renderModel();
          return;
        }
        if (state.mainCapabilities && !state.mainCapsFromCache) {
          persistMainCapsCache(state.mainCapabilities);
        }
        syncIdentityUi();
      }
    }
  };

  const syncCapabilitiesAndHealth = async () => {
    if (initialCtx.offline || typeof fetchFn !== "function") return;

    const tasks = [];
    // 1. 优先复用共享全局 __CLAIMAGENT_CAPABILITIES__，否则接入共享全局 __CLAIMAGENT_CAPABILITIES_PROMISES__，并与 8790 能力分轨合并（互不覆盖）
    const preloadedCaps = win?.__CLAIMAGENT_CAPABILITIES__;
    if (preloadedCaps && typeof preloadedCaps === "object" && typeof preloadedCaps.liveStage === "boolean") {
      state.localCapabilities = { ...preloadedCaps };
      if (initialCtx.instance === "main") {
        state.mainCapabilities = { ...preloadedCaps };
        state.mainCapsFromCache = false;
        persistMainCapsCache(preloadedCaps);
      } else {
        hydrateValidatedSessionMainCaps();
      }
      state.authenticated = true;
      recomputeCapabilities();
      renderModel();
    } else if (initialCtx.capabilitiesUrl) {
      tasks.push(fetchSharedCapabilities(initialCtx.capabilitiesUrl, { win, fetchFn, timeoutMs: 3000 }).then(res => {
        if (res.status === 401 || (res.ok && res.data?.authenticated === false)) {
          state.authenticated = false;
          invalidateSessionCache();
          renderModel();
          return;
        }
        const caps = res.ok && res.data?.ok === true && res.data?.authenticated === true && res.data?.capabilities
          ? res.data.capabilities
          : null;
        if (!caps || typeof caps !== "object") return;
        state.localCapabilities = { ...caps };
        if (initialCtx.instance === "main") {
          state.mainCapabilities = { ...caps };
          state.mainCapsFromCache = false;
          persistMainCapsCache(caps);
        } else {
          hydrateValidatedSessionMainCaps();
        }
        state.authenticated = true;
        recomputeCapabilities();
        renderModel();
      }));
    }

    // 2. 探测当前实例健康；生产 https 额外并行探测另外两服及 8790 跨服管理权限
    if (initialCtx.healthUrl) {
      tasks.push(probeHealthInstance(initialCtx.instance, initialCtx.healthUrl));
    }
    if (autoPeers) {
      for (const [key, url] of [
        ["main", initialCtx.mainHealthUrl],
        ["single", initialCtx.singleHealthUrl],
        ["injury", initialCtx.injuryHealthUrl],
      ]) {
        if (key === initialCtx.instance) continue;
        tasks.push(probeHealthInstance(key, url));
      }
      if (initialCtx.instance !== "main" && initialCtx.mainChatBase) {
        tasks.push(fetchSharedCapabilities(`${initialCtx.mainChatBase}api/v3/quality?view=capabilities`, {
          win,
          fetchFn,
          timeoutMs: 3000,
          writeGlobalCapabilities: false,
        }).then(res => {
          if (res.status === 401 || (res.ok && res.data?.authenticated === false)) {
            invalidateSessionCache();
            return;
          }
          const mainCaps = res.ok && res.data?.ok === true && res.data?.authenticated === true ? res.data.capabilities : null;
          if (!mainCaps || typeof mainCaps !== "object") return;
          state.mainCapabilities = { ...mainCaps };
          state.mainCapsFromCache = false;
          state.authenticated = true;
          persistMainCapsCache(mainCaps);
          recomputeCapabilities();
          renderModel();
        }));
      }
    }

    await Promise.all(tasks);
    recomputeCapabilities();
    renderModel();
    await syncAuthMeIfNeeded();
  };

  // ===== 事件绑定 =====
  toggleBtn.addEventListener("click", () => {
    const desktop = isDesktop();
    if (desktop && shellMode === "expanded") {
      state.regularCollapsed = !state.regularCollapsed;
      saveSidebarCollapsed(state.regularCollapsed, storage);
      syncSidebarLayout();
    } else if (state.drawerOpen) {
      closeDrawer(true);
    } else {
      openDrawer(toggleBtn);
    }
  });

  closeBtn.addEventListener("click", () => {
    const desktop = isDesktop();
    if (desktop && shellMode === "expanded") {
      state.regularCollapsed = true;
      saveSidebarCollapsed(true, storage);
      syncSidebarLayout();
      toggleBtn.focus?.();
    } else {
      closeDrawer(true);
    }
  });

  backdrop.addEventListener("click", () => closeDrawer(true));
  themeBtn.addEventListener("click", toggleTheme);
  popThemeBtn.addEventListener("click", toggleTheme);
  if (directorBtn) directorBtn.addEventListener("click", triggerDirector);
  popDirectorBtn.addEventListener("click", triggerDirector);
  popRefreshBtn.addEventListener("click", () => { void probeAllServices(); });

  settingsBtn.addEventListener("click", ev => {
    ev?.stopPropagation?.();
    if (state.popoverOpen) closePopover(false);
    else openPopover();
  });

  sidebar.addEventListener("click", ev => {
    const link = ev?.target?.closest?.("a[href]");
    if (link && state.drawerOpen) closeDrawer(false);
  });

  doc.addEventListener?.("click", ev => {
    if (state.popoverOpen && !userPanel.contains?.(ev?.target)) {
      closePopover(false);
    }
  });

  doc.addEventListener?.("keydown", ev => {
    if (ev?.key !== "Escape") return;
    if (state.popoverOpen) {
      ev.preventDefault?.();
      closePopover(true);
      return;
    }
    if (state.drawerOpen) {
      ev.preventDefault?.();
      closeDrawer(true);
    }
  });

  const onBreakpoint = () => syncSidebarLayout();
  if (narrowMq) {
    if (typeof narrowMq.addEventListener === "function") narrowMq.addEventListener("change", onBreakpoint);
    else if (typeof narrowMq.addListener === "function") narrowMq.addListener(onBreakpoint);
  }
  win.addEventListener?.("resize", onBreakpoint);
  win.visualViewport?.addEventListener?.("resize", onBreakpoint);
  const ResizeObs = win.ResizeObserver ?? (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
  if (ResizeObs && doc.documentElement) {
    try {
      let lastDesktop = isDesktop();
      const ro = new ResizeObs(() => {
        const nextDesktop = isDesktop();
        if (nextDesktop !== lastDesktop) {
          lastDesktop = nextDesktop;
          syncSidebarLayout();
        }
      });
      ro.observe(doc.documentElement);
    } catch { /* 兼容非标准 DOM */ }
  }
  win.addEventListener?.("hashchange", () => {
    state.hash = win.location.hash || "";
    renderModel();
  });

  // 双向同步暗场类、.seat-identity 身份节点与三端大屏激活态（P3-2）
  const Observer = win.MutationObserver ?? (typeof MutationObserver !== "undefined" ? MutationObserver : null);
  if (Observer) {
    let syncingTheme = false;
    const themeMo = new Observer(() => {
      if (syncingTheme) return;
      syncingTheme = true;
      const isDark = doc.documentElement.classList.contains("theme-dark");
      if (doc.body.classList.contains("theme-dark") !== isDark) {
        doc.body.classList.toggle("theme-dark", isDark);
      }
      if (themeBtn.getAttribute("aria-pressed") !== String(isDark)) {
        syncThemeUi();
        saveTheme(isDark ? "dark" : "light", storage);
      }
      syncingTheme = false;
    });
    themeMo.observe(doc.documentElement, { attributes: true, attributeFilter: ["class"] });

    let seatObserved = false;
    let mirrorObserved = false;
    const attachSeatObserver = node => {
      if (!node || seatObserved) return;
      seatObserved = true;
      const idMo = new Observer(() => syncIdentityUi());
      idMo.observe(node, { childList: true, subtree: true, characterData: true, attributes: true });
      syncIdentityUi();
    };
    const attachMirrorObserver = node => {
      if (!node || mirrorObserved) return;
      mirrorObserved = true;
      const mirrorMo = new Observer(() => syncIdentityUi());
      mirrorMo.observe(node, { attributes: true, attributeFilter: ["data-live-active"] });
      syncIdentityUi();
    };
    const initialSeat = doc.querySelector?.(".seat-identity");
    const initialMirror = doc.querySelector?.(".claim-live-mirror");
    if (initialSeat) attachSeatObserver(initialSeat);
    if (initialMirror) attachMirrorObserver(initialMirror);
    if (!seatObserved || !mirrorObserved) {
      const bodyMo = new Observer(() => {
        if (!seatObserved) {
          const lateSeat = doc.querySelector?.(".seat-identity");
          if (lateSeat) attachSeatObserver(lateSeat);
        }
        if (!mirrorObserved) {
          const lateMirror = doc.querySelector?.(".claim-live-mirror");
          if (lateMirror) attachMirrorObserver(lateMirror);
        }
        if (seatObserved && mirrorObserved) bodyMo.disconnect?.();
      });
      bodyMo.observe(doc.body, { childList: true, subtree: true });
    }
  }

  // ===== 挂载 DOM 与 CSS 契约 =====
  syncThemeUi();
  doc.body.classList.add("has-ultimate-rail", "has-codex-shell");
  doc.body.prepend(rail, sidebar, backdrop);
  renderModel();
  syncSidebarLayout();

  if (!targets.offline) {
    void syncCapabilitiesAndHealth();
  }
  return rail;
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => mountUltimateRail(), { once: true });
  } else {
    mountUltimateRail();
  }
}
