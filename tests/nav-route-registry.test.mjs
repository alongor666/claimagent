import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import {
  CODEX_FOOTER_LINKS,
  CODEX_OFFLINE_EXTRA,
  CODEX_TOP_ENTRIES,
  CODEX_WORKSPACES,
  deriveCodexRoleLabel,
  evaluateRouteAccess,
  NAV_GROUPS,
  NAV_ROUTES,
  resolveNavContext,
  resolveRouteHref,
  resolveShellContext,
  resolveShellModel,
} from "../web/core/route-registry.js";
import { deriveRoleLabel, resolveCodexShellModel } from "../web/core/ultimate-rail.js";

const rootDir = path.resolve(import.meta.dirname, "..");

function byId(id) {
  const route = NAV_ROUTES.find(item => item.id === id);
  assert.ok(route, `missing route: ${id}`);
  return route;
}

describe("route-registry 冻结契约与结构完整性", () => {
  it("分组与路由数组深度冻结，且全部路由字段与枚举合法", () => {
    const validGroups = new Set(["overview", "workbench", "management", "mirror", "ecosystem"]);
    const validHrefKinds = new Set(["relative", "single8791", "injury8792", "portal", "plan", "v5Mirror"]);
    const validGates = new Set(["none", "single8791", "injury8792", "portal", "plan", "v5Scope"]);

    assert.equal(Object.isFrozen(NAV_GROUPS), true);
    assert.equal(Object.isFrozen(NAV_ROUTES), true);
    assert.deepEqual(
      NAV_GROUPS.map(g => g.id),
      ["overview", "workbench", "management", "mirror", "ecosystem"],
    );
    assert.deepEqual(NAV_GROUPS.map(g => g.order), [1, 2, 3, 4, 5]);

    const seenIds = new Set();
    for (const route of NAV_ROUTES) {
      assert.equal(Object.isFrozen(route), true);
      assert.equal(Object.isFrozen(route.keywords), true);
      assert.equal(seenIds.has(route.id), false, `duplicate route id: ${route.id}`);
      seenIds.add(route.id);
      assert.equal(validGroups.has(route.groupId), true, `invalid groupId: ${route.groupId}`);
      assert.equal(validHrefKinds.has(route.hrefKind), true, `invalid hrefKind: ${route.hrefKind}`);
      assert.equal(validGates.has(route.probeGate), true, `invalid probeGate: ${route.probeGate}`);
      assert.equal(typeof route.title, "string");
      assert.equal(route.title.length > 0, true);
      assert.equal(typeof route.summary, "string");
      assert.equal(route.summary.length > 0, true);
      assert.equal(typeof route.onlineOnly, "boolean");
      assert.equal(typeof route.relativePath, "string");
      assert.equal(route.keywords.length > 0, true);
      if (route.badge !== undefined) {
        assert.equal(typeof route.badge, "string");
      }
      if (!route.onlineOnly) {
        assert.equal(typeof route.offlineHref, "string");
        assert.match(route.offlineHref, /#screen=/);
      }
    }
  });

  it("完整覆盖现有 web/nav/index.html 全部核心入口并保留 offline #screen hash", () => {
    const navHtml = fs.readFileSync(path.join(rootDir, "web/nav/index.html"), "utf8");
    const hrefMatches = [...navHtml.matchAll(/<a\b[^>]*?(?<!-)\bhref="([^"]+)"/g)].map(m => m[1]);
    const singlePaths = [...navHtml.matchAll(/data-single-path="([^"]*)"/g)].map(m => m[1]);
    const injuryPaths = [...navHtml.matchAll(/data-injury-path="([^"]*)"/g)].map(m => m[1]);
    const offlineHrefs = [...navHtml.matchAll(/data-offline-href="([^"]+)"/g)].map(m => m[1]);

    const registryRelPaths = new Set(NAV_ROUTES.map(r => r.relativePath));
    const registryOfflineHrefs = new Set(NAV_ROUTES.map(r => r.offlineHref).filter(Boolean));

    for (const href of hrefMatches) {
      if (href.startsWith("#")) continue;
      assert.equal(registryRelPaths.has(href), true, `missing relativePath for existing href: ${href}`);
    }
    for (const singlePath of singlePaths) {
      assert.equal(registryRelPaths.has(singlePath), true, `missing single8791 route: ${singlePath}`);
    }
    assert.equal(injuryPaths.length, 2, "web/nav/index.html 应纳管 2 个 8792 人伤专服入口");
    for (const injuryPath of injuryPaths) {
      assert.equal(registryRelPaths.has(injuryPath), true, `missing injury8792 route: ${injuryPath}`);
    }
    for (const offlineHref of offlineHrefs) {
      assert.equal(registryOfflineHrefs.has(offlineHref), true, `missing offlineHref: ${offlineHref}`);
      assert.match(offlineHref, /#screen=/);
    }
    assert.equal(registryRelPaths.has("../chat/v5-show.html"), true);
  });
});

describe("resolveNavContext 四种运行上下文", () => {
  it("file: 协议与 offlineBundle 均解析为 offline-file 且跳过全部探测 URL", () => {
    for (const input of [
      { protocol: "file:", pathname: "/x/claimagent-nav.html" },
      { protocol: "https:", pathname: "/demos/claimagent/nav/", offlineBundle: true },
    ]) {
      const ctx = resolveNavContext(input);
      assert.equal(ctx.mode, "offline-file");
      assert.equal(ctx.healthUrl, null);
      assert.equal(ctx.capabilitiesUrl, null);
      assert.equal(ctx.scopeUrl, null);
      assert.equal(ctx.portalUrl, null);
      assert.equal(ctx.planUrl, null);
      assert.equal(ctx.singleHealthUrl, null);
      assert.equal(ctx.singleBaseUrl, null);
      assert.equal(ctx.injuryHealthUrl, null);
      assert.equal(ctx.injuryBaseUrl, null);
    }
  });

  it("/demos/claimagent/nav/ 与单案专服 /nav/ 精准对齐双层相对路径", () => {
    for (const pathname of ["/demos/claimagent/nav/", "/demos/claimagent/nav", "/demos/claimagent-v4-single/nav/", "/demos/claimagent-v4-injury/nav/"]) {
      const ctx = resolveNavContext({ protocol: "https:", pathname });
      assert.equal(ctx.mode, "claimagent-mount");
      assert.equal(ctx.healthUrl, "../api/health");
      assert.equal(ctx.capabilitiesUrl, "../chat/api/v3/quality?view=capabilities");
      assert.equal(ctx.scopeUrl, "../chat/api/v3/quality?view=scope");
      assert.equal(ctx.portalUrl, "../portal/");
      assert.equal(ctx.planUrl, "../plan/");
      assert.equal(ctx.singleHealthUrl, "../../claimagent-v4-single/api/health");
      assert.equal(ctx.singleBaseUrl, "../../chat-v4-single/");
      assert.equal(ctx.injuryHealthUrl, "../../claimagent-v4-injury/api/health");
      assert.equal(ctx.injuryBaseUrl, "../../chat-v4-injury/");
    }
  });

  it("本地 http 8790 端口解析为 cross-port-local（支持 port 或 origin 提取）", () => {
    const direct = resolveNavContext({ protocol: "http:", pathname: "/nav/", port: "8790" });
    assert.equal(direct.mode, "cross-port-local");
    assert.equal(direct.capabilitiesUrl, "../chat/api/v3/quality?view=capabilities");
    assert.equal(direct.singleHealthUrl, "../claimagent-v4-single/api/health");
    assert.equal(direct.singleBaseUrl, "../chat-v4-single/");
    assert.equal(direct.injuryHealthUrl, "../claimagent-v4-injury/api/health");
    assert.equal(direct.injuryBaseUrl, "../chat-v4-injury/");

    const fromOrigin = resolveNavContext({ protocol: "http:", pathname: "/nav/", origin: "http://127.0.0.1:8790" });
    assert.equal(fromOrigin.mode, "cross-port-local");
    assert.equal(fromOrigin.singleBaseUrl, "../chat-v4-single/");
    assert.equal(fromOrigin.injuryBaseUrl, "../chat-v4-injury/");
  });

  it("https 根挂载解析为 root-mount", () => {
    const ctx = resolveNavContext({ protocol: "https:", pathname: "/nav/" });
    assert.equal(ctx.mode, "root-mount");
    assert.equal(ctx.healthUrl, "../api/health");
    assert.equal(ctx.capabilitiesUrl, "../chat/api/v3/quality?view=capabilities");
    assert.equal(ctx.scopeUrl, "../chat/api/v3/quality?view=scope");
    assert.equal(ctx.portalUrl, "../portal/");
    assert.equal(ctx.planUrl, "../plan/");
    assert.equal(ctx.singleHealthUrl, "../claimagent-v4-single/api/health");
    assert.equal(ctx.singleBaseUrl, "../chat-v4-single/");
    assert.equal(ctx.injuryHealthUrl, "../claimagent-v4-injury/api/health");
    assert.equal(ctx.injuryBaseUrl, "../chat-v4-injury/");
  });
});

describe("resolveRouteHref 链接解析", () => {
  it("离线模式保留本地三件套与 #screen hash，并禁用 onlineOnly 路由", () => {
    const offlineCtx = resolveNavContext({ protocol: "file:", pathname: "/x/claimagent-nav.html" });
    assert.deepEqual(resolveRouteHref(byId("lifecycle-overview"), offlineCtx), {
      href: "./ClaimAgent-三端全生命周期与体验导览.html#screen=overview",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("readiness-checks"), offlineCtx), {
      href: "./ClaimAgent-三端全生命周期与体验导览.html#screen=readiness&tab=checks",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("collab-portal"), offlineCtx), { href: null, disabled: true });
    assert.deepEqual(resolveRouteHref(byId("single-v3"), offlineCtx), { href: null, disabled: true });
    assert.deepEqual(resolveRouteHref(byId("injury-v3"), offlineCtx), { href: null, disabled: true });
    assert.deepEqual(resolveRouteHref(byId("injury-live-stage"), offlineCtx), { href: null, disabled: true });
    assert.deepEqual(resolveRouteHref(byId("plan-submit"), offlineCtx), { href: null, disabled: true });
  });

  it("线上挂载正确拼接 8791、8792 人伤、门户、方案与 V5 镜像路径", () => {
    const claimagentCtx = resolveNavContext({ protocol: "https:", pathname: "/demos/claimagent/nav/" });
    assert.deepEqual(resolveRouteHref(byId("single-v3"), claimagentCtx), {
      href: "../../chat-v4-single/",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("single-live-stage"), claimagentCtx), {
      href: "../../chat-v4-single/v4-live-stage.html?pack=02",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("injury-v3"), claimagentCtx), {
      href: "../../chat-v4-injury/v3.html",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("injury-live-stage"), claimagentCtx), {
      href: "../../chat-v4-injury/v4-live-stage.html?pack=11",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("collab-portal"), claimagentCtx), { href: "../portal/", disabled: false });
    assert.deepEqual(resolveRouteHref(byId("plan-submit"), claimagentCtx), { href: "../plan/", disabled: false });
    assert.deepEqual(resolveRouteHref(byId("v5-show"), claimagentCtx), { href: "../chat/v5-show.html", disabled: false });

    const rootCtx = resolveNavContext({ protocol: "https:", pathname: "/nav/" });
    assert.deepEqual(resolveRouteHref(byId("single-v3"), rootCtx), {
      href: "../chat-v4-single/",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("injury-v3"), rootCtx), {
      href: "../chat-v4-injury/v3.html",
      disabled: false,
    });
    assert.deepEqual(resolveRouteHref(byId("injury-live-stage"), rootCtx), {
      href: "../chat-v4-injury/v4-live-stage.html?pack=11",
      disabled: false,
    });
  });
});

describe("evaluateRouteAccess 硬规则与状态区分", () => {
  it("offline 禁用全部 onlineOnly 入口并保持本地导览可用", () => {
    assert.deepEqual(evaluateRouteAccess(byId("collab-portal"), { offline: true }, {}), {
      state: "offline",
      label: "需联网登录",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("chat-v3"), { offline: true }, {}), {
      state: "offline",
      label: "需联网登录",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("lifecycle-overview"), { offline: true }, {}), {
      state: "ready",
      label: "离线可访问",
      interactive: true,
    });
  });

  it("仅显式布尔 false 将门户或方案标为 disabled「未启用」，null/undefined 不误标", () => {
    assert.deepEqual(evaluateRouteAccess(byId("collab-portal"), { portalEnabled: false }, {}), {
      state: "disabled",
      label: "未启用",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("plan-submit"), { planEnabled: false }, {}), {
      state: "disabled",
      label: "未启用",
      interactive: false,
    });

    for (const missing of [null, undefined]) {
      const portalRes = evaluateRouteAccess(byId("collab-portal"), { portalEnabled: missing }, {});
      assert.equal(portalRes.state, "checking");
      assert.notEqual(portalRes.label, "未启用");

      const planRes = evaluateRouteAccess(byId("plan-submit"), { planEnabled: missing }, {});
      assert.equal(planRes.state, "checking");
      assert.notEqual(planRes.label, "未启用");
    }

    assert.deepEqual(evaluateRouteAccess(byId("collab-portal"), { portalEnabled: true }, {}), {
      state: "ready",
      label: "已启用",
      interactive: true,
    });
    assert.deepEqual(evaluateRouteAccess(byId("plan-submit"), { planEnabled: null, healthKind: "gateway_unavailable" }, {}), {
      state: "unavailable_session",
      label: "暂不可用",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("plan-submit"), { planEnabled: null, planProbeKind: "unavailable" }, {}), {
      state: "unavailable_session",
      label: "暂不可用",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("plan-submit"), { planEnabled: null, planProbeKind: "session_expired" }, {}), {
      state: "session_expired",
      label: "登录已失效",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("collab-portal"), { portalEnabled: null, portalProbeKind: "session_expired" }, {}), {
      state: "session_expired",
      label: "登录已失效",
      interactive: false,
    });
  });

  it("V5 scope 403 标为 unavailable_session「当前会话不可用」，绝不误标「未启用」", () => {
    const forbidden = evaluateRouteAccess(byId("v5-show"), {}, { kind: "forbidden", packs: [] });
    assert.deepEqual(forbidden, {
      state: "unavailable_session",
      label: "当前会话不可用",
      interactive: false,
    });
    assert.notEqual(forbidden.state, "disabled");
    assert.notEqual(forbidden.label, "未启用");

    assert.deepEqual(evaluateRouteAccess(byId("v5-show"), {}, { kind: "ok", packs: ["02"] }), {
      state: "ready",
      label: "可访问",
      interactive: true,
    });
    assert.deepEqual(evaluateRouteAccess(byId("v5-show"), {}, { kind: "ok", observer: true, packs: null }), {
      state: "ready",
      label: "可访问",
      interactive: true,
    });
    assert.deepEqual(evaluateRouteAccess(byId("v5-show"), {}, { kind: "ok", packs: null }), {
      state: "unavailable_session",
      label: "当前会话不可用",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("v5-show"), {}, { kind: "unavailable" }), {
      state: "unavailable_session",
      label: "受控范围暂不可用",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("v5-show"), {}, { kind: "idle" }), {
      state: "checking",
      label: "检测受控范围",
      interactive: false,
    });
  });

  it("session_expired 统一标「登录已失效」且 8791 离线提示准确", () => {
    assert.deepEqual(evaluateRouteAccess(byId("v5-show"), {}, { kind: "session_expired" }), {
      state: "session_expired",
      label: "登录已失效",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("manager-workspace"), { healthKind: "session_expired" }, {}), {
      state: "session_expired",
      label: "登录已失效",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("single-v3"), { singleReady: false }, {}), {
      state: "offline",
      label: "独立单案服务离线或未挂载",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("single-v3"), { singleReady: true }, {}), {
      state: "ready",
      label: "8791 在线 · 推荐",
      interactive: true,
    });
    assert.deepEqual(evaluateRouteAccess(byId("injury-v3"), { injuryReady: false }, {}), {
      state: "offline",
      label: "人伤专服离线或未挂载",
      interactive: false,
    });
    assert.deepEqual(evaluateRouteAccess(byId("injury-v3"), { injuryReady: true }, {}), {
      state: "ready",
      label: "8792 在线 · 推荐",
      interactive: true,
    });
    assert.deepEqual(evaluateRouteAccess(byId("injury-live-stage"), { injuryReady: null }, {}), {
      state: "checking",
      label: "检测 8792 状态",
      interactive: false,
    });
  });
});

describe("Codex 应用壳单一事实源与跨模块漂移守卫", () => {
  it("顶部 4 项全局平铺、3 个演练工作区与底部轻入口深度冻结且结构完整", () => {
    assert.equal(Object.isFrozen(CODEX_TOP_ENTRIES), true);
    assert.equal(Object.isFrozen(CODEX_OFFLINE_EXTRA), true);
    assert.equal(Object.isFrozen(CODEX_WORKSPACES), true);
    assert.equal(Object.isFrozen(CODEX_FOOTER_LINKS), true);

    assert.deepEqual(
      CODEX_TOP_ENTRIES.map(e => `${e.icon} ${e.label}`),
      ["▶ V4 正式路演", "◎ 30 秒全貌与沙盘", "⊞ 项目动态与进展", "⚖ 质检与管理总控"],
    );
    assert.deepEqual(
      CODEX_WORKSPACES.map(w => w.id),
      ["single-8791", "injury-8792", "main-8790"],
    );
    assert.deepEqual(
      CODEX_FOOTER_LINKS.map(f => f.label),
      ["需求采访指引", "项目总导航"],
    );
  });

  it("按角色智能默认落点、8791/8792 管理总控跨服指回 8790 与三级顶栏视角切换准确", () => {
    // 1. 8791 超管（liveStage + manager）：02 组进大屏，管理总控跨服指回 8790
    const singleAdmin = resolveShellModel({
      pathname: "/demos/chat-v4-single/v4-live-stage.html",
      protocol: "https:",
      capabilities: { manager: true, observer: true, liveStage: true, seat: false },
      services: { main: "online", single: "online", injury: "online" },
    });
    assert.equal(singleAdmin.instance, "single");
    assert.equal(singleAdmin.shellMode, "collapsed");
    assert.equal(singleAdmin.compactTopbar, true);
    assert.deepEqual(singleAdmin.breadcrumbs.map(b => b.label), ["车损单案 (8791)", "02 组 · 倒车碰柱"]);
    const mgrEntry = singleAdmin.topEntries.find(e => e.id === "manager-control");
    assert.equal(mgrEntry.visible, true);
    assert.equal(mgrEntry.href, "../claimagent/chat/manager-workspace.html");

    const ws8791 = singleAdmin.workspaces.find(w => w.id === "single-8791");
    assert.equal(ws8791.items[0].href, "v4-live-stage.html?session=v4-single-live&pack=02");
    const ws8792 = singleAdmin.workspaces.find(w => w.id === "injury-8792");
    assert.equal(ws8792.items[0].href, "../chat-v4-injury/v4-live-stage.html?pack=11");

    // 2. 普通办理席（seat=true，无 manager/liveStage/observer）：隐藏管理总控，02/11 组落 v3.html，8790 只显我的服务群
    const seatModel = resolveShellModel({
      pathname: "/demos/chat/index.html",
      protocol: "https:",
      capabilities: { manager: false, observer: false, liveStage: false, seat: true },
      services: { main: "online", single: "online", injury: "offline" },
    });
    assert.equal(seatModel.shellMode, "expanded");
    assert.equal(seatModel.compactTopbar, false);
    assert.equal(seatModel.topEntries.find(e => e.id === "manager-control").visible, false);
    assert.equal(seatModel.workspaces.find(w => w.id === "single-8791").items[0].href, "../chat-v4-single/v3.html");
    assert.equal(seatModel.workspaces.find(w => w.id === "injury-8792").items[0].disabled, true);
    assert.equal(seatModel.workspaces.find(w => w.id === "injury-8792").items[0].href, null);
    const mainItems = seatModel.workspaces.find(w => w.id === "main-8790").items;
    assert.equal(mainItems.find(i => i.id === "main-seat").visible, true);
    assert.equal(mainItems.find(i => i.id === "main-stage").visible, false);
    assert.equal(mainItems.find(i => i.id === "main-v5").visible, false);
    assert.deepEqual(
      seatModel.viewSegments.filter(s => s.visible).map(s => s.label),
      ["办案席"],
    );

    // 3. 管理页与导览页三级顶栏分段
    const mgrPage = resolveShellModel({
      pathname: "/demos/chat/manager-workspace.html",
      protocol: "https:",
      capabilities: { manager: true, observer: false, liveStage: false, seat: false },
    });
    assert.deepEqual(mgrPage.viewSegments.map(s => s.label), ["管理总控工作台", "实时管理看板"]);
    assert.equal(mgrPage.viewSegments[0].active, true);

    const guidePage = resolveShellModel({
      pathname: "/demos/claimagent/status/lifecycle.html",
      hash: "#screen=parts",
      protocol: "https:",
    });
    assert.deepEqual(guidePage.viewSegments.map(s => s.label), ["30 秒全貌", "6 环节边界", "6 步沙盘", "项目动态"]);
    assert.equal(guidePage.viewSegments[1].active, true);
    assert.equal(resolveShellContext({ pathname: "/demos/claimagent/status/lifecycle.html" }).capabilitiesUrl, "../chat/api/v3/quality?view=capabilities");

    // 4. P1-2：5 档能力层级角色定性精确且 route-registry 与 ultimate-rail 100% 一致
    const roleCases = [
      [{ liveStage: true, manager: true, observer: true, seat: true }, false, "超管只读观察席"],
      [{ liveStage: true, manager: false, observer: false, seat: false }, false, "超管只读观察席"],
      [{ liveStage: false, manager: true, observer: true, seat: true }, false, "管理观察席"],
      [{ liveStage: false, manager: true, observer: false, seat: false }, false, "管理观察席"],
      [{ liveStage: false, manager: false, observer: true, seat: false }, false, "受控观察席"],
      [{ liveStage: false, manager: false, observer: false, seat: true }, false, "一线办理席"],
      [{ liveStage: false, manager: false, observer: false, seat: false }, false, "平台访问视角"],
      [null, false, "平台会话"],
      [{ liveStage: true }, true, "离线预览"],
    ];
    for (const [caps, offline, expected] of roleCases) {
      assert.equal(deriveCodexRoleLabel(caps, offline), expected);
      assert.equal(deriveRoleLabel(caps, offline), expected);
    }

    // 5. P2-4：三服 Hub 工作区标题链接与当前实例高亮（离线/待机工作区不产死链）
    const mainHub = resolveShellModel({
      pathname: "/demos/chat/index.html",
      protocol: "https:",
      services: { main: "online", single: "online", injury: "offline" },
    });
    assert.equal(mainHub.workspaces.find(w => w.id === "main-8790").hubHref, "./");
    assert.equal(mainHub.workspaces.find(w => w.id === "main-8790").hubActive, true);
    assert.equal(mainHub.workspaces.find(w => w.id === "single-8791").hubHref, "../chat-v4-single/");
    assert.equal(mainHub.workspaces.find(w => w.id === "single-8791").hubActive, false);
    assert.equal(mainHub.workspaces.find(w => w.id === "injury-8792").hubHref, null);
    assert.equal(mainHub.workspaces.find(w => w.id === "injury-8792").hubActive, false);

    const singleHub = resolveShellModel({
      pathname: "/demos/chat-v4-single/index.html",
      protocol: "https:",
      services: { main: "online", single: "online", injury: "online" },
    });
    assert.equal(singleHub.workspaces.find(w => w.id === "single-8791").hubHref, "./");
    assert.equal(singleHub.workspaces.find(w => w.id === "single-8791").hubActive, true);
    assert.equal(singleHub.workspaces.find(w => w.id === "main-8790").hubHref, "../claimagent/chat/");
    assert.equal(singleHub.workspaces.find(w => w.id === "main-8790").hubActive, false);

    const injuryHub = resolveShellModel({
      pathname: "/demos/chat-v4-injury/index.html",
      protocol: "https:",
      services: { main: "online", single: "online", injury: "online" },
    });
    assert.equal(injuryHub.workspaces.find(w => w.id === "injury-8792").hubHref, "./");
    assert.equal(injuryHub.workspaces.find(w => w.id === "injury-8792").hubActive, true);
    assert.equal(injuryHub.workspaces.find(w => w.id === "single-8791").hubHref, "../chat-v4-single/");
  });

  it("离线单文件零相对死链、离线三件套保留跨文件链接，且 route-registry 与 ultimate-rail 模型 100% 一致", () => {
    const scenarios = [
      { pathname: "/demos/chat/index.html", protocol: "https:", capabilities: { manager: true, observer: true, liveStage: true, seat: false }, services: { main: "online", single: "online", injury: "offline" } },
      { pathname: "/demos/chat-v4-single/index.html", protocol: "https:", capabilities: { manager: true, observer: true, liveStage: true, seat: false }, services: { main: "online", single: "online", injury: "online" } },
      { pathname: "/demos/chat-v4-injury/index.html", protocol: "https:", capabilities: { manager: false, observer: false, liveStage: false, seat: true }, services: { main: "online", single: "online", injury: "online" } },
      { pathname: "/demos/chat-v4-single/v4-live-stage.html", protocol: "https:", capabilities: { manager: false, observer: false, liveStage: true, seat: false }, services: { main: "online", single: "online", injury: "online" } },
      { pathname: "/demos/chat-v4-injury/v3.html", protocol: "https:", capabilities: { manager: false, observer: false, liveStage: false, seat: true }, services: { main: "standby", single: "standby", injury: "online" } },
      { pathname: "/demos/claimagent/status/lifecycle.html", hash: "#screen=experience", protocol: "https:", capabilities: { manager: true, observer: false, liveStage: false, seat: false } },
      { pathname: "/offline/standalone-lifecycle.html", protocol: "file:", offlineBundle: true, offlineSuite: false },
      { pathname: "/offline/ClaimAgent-三端全生命周期与体验导览.html", protocol: "file:", offlineBundle: true, offlineSuite: true },
      { pathname: "/offline/ClaimAgent-%E9%A1%B9%E7%9B%AE%E5%8A%A8%E6%80%81.html", protocol: "file:", offlineBundle: true, offlineSuite: true },
      { pathname: "/offline/%E0%A4%A/status/", protocol: "file:", offlineBundle: true, offlineSuite: true },
    ];

    for (const input of scenarios) {
      assert.deepEqual(resolveCodexShellModel(input), resolveShellModel(input));
    }

    // 离线单文件所有可见链接必须为 # 锚点（0 相对死链）
    const standalone = resolveShellModel(scenarios[6]);
    assert.equal(standalone.workspaces.length, 0);
    for (const entry of [...standalone.topEntries, ...standalone.viewSegments, ...standalone.footerLinks]) {
      if (entry.visible && entry.href) {
        assert.match(entry.href, /^#/, `standalone 不得出现相对文件链接: ${entry.href}`);
      }
    }

    // 离线三件套包含项目动态与 17 项验收单以及总导航
    const suite = resolveShellModel(scenarios[7]);
    assert.deepEqual(
      suite.topEntries.filter(e => e.visible).map(e => e.label),
      ["30 秒全貌与沙盘", "项目动态与进展", "17 项现场验收单"],
    );
    assert.equal(suite.footerLinks.some(f => f.href === "./ClaimAgent-总导航.html"), true);

    // P1-1 回归锁：file:// 百分号编码的 ClaimAgent-%E9%A1%B9%E7%9B%AE%E5%8A%A8%E6%80%81.html 精准识别为项目动态页
    const encodedStatus = resolveShellModel(scenarios[8]);
    assert.equal(encodedStatus.view, "guide");
    assert.deepEqual(encodedStatus.breadcrumbs.map(b => b.label), ["项目动态与进展"]);
    assert.equal(encodedStatus.topEntries.find(e => e.id === "project-status").active, true);
    assert.equal(encodedStatus.topEntries.find(e => e.id === "lifecycle-guide").active, false);
    assert.equal(
      encodedStatus.topEntries.find(e => e.id === "readiness-checks").href,
      "./ClaimAgent-三端全生命周期与体验导览.html#screen=readiness&tab=checks",
    );
    assert.deepEqual(
      encodedStatus.viewSegments.map(s => [s.label, s.href, s.active]),
      [
        ["30 秒全貌", "./ClaimAgent-三端全生命周期与体验导览.html#screen=overview", false],
        ["6 环节边界", "./ClaimAgent-三端全生命周期与体验导览.html#screen=parts", false],
        ["6 步沙盘", "./ClaimAgent-三端全生命周期与体验导览.html#screen=experience", false],
        ["项目动态", "#screen=overview", true],
      ],
    );
  });
});
