import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import {
  evaluateRouteAccess,
  NAV_GROUPS,
  NAV_ROUTES,
  resolveNavContext,
  resolveRouteHref,
} from "../web/core/route-registry.js";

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
