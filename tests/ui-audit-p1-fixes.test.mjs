import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const read = (relPath) => readFileSync(relPath, "utf-8");

function makeJsonResponse(status, body = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null) },
    json: async () => body,
  };
}

function createFakeNode(tag, attrs = {}) {
  const classes = new Set(attrs.className ? attrs.className.split(/\s+/).filter(Boolean) : []);
  const attributes = new Map();
  const node = {
    tagName: tag.toUpperCase(),
    hidden: Boolean(attrs.hidden),
    textContent: attrs.textContent ?? "",
    href: attrs.href ?? "",
    dataset: { ...(attrs.dataset ?? {}) },
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    },
    getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : (name === "href" && node.href ? node.href : null)),
    setAttribute: (name, value) => {
      attributes.set(name, String(value));
      if (name === "href") node.href = String(value);
    },
    removeAttribute: (name) => {
      attributes.delete(name);
      if (name === "href") node.href = "";
    },
    querySelector: () => null,
  };
  return node;
}

function runHomeScenario({ href = "https://demo.invalid/demos/claimagent/chat/", routes = {} } = {}) {
  const source = read("web/chat/home.js");
  const urlObj = new URL(href);
  const statusPill = createFakeNode("div");
  const banner = createFakeNode("section", { hidden: true });
  const bannerTitle = createFakeNode("strong");
  const bannerDesc = createFakeNode("span");
  const bannerCta = createFakeNode("a", { href: "v3.html" });
  const seatCard = createFakeNode("article");
  const managerCard = createFakeNode("article");
  const mirrorCard = createFakeNode("article");
  const simCard = createFakeNode("a", { attributes: { "aria-disabled": "true" } });
  const simLabel = createFakeNode("b", { textContent: "正在检查短片…" });
  simCard.querySelector = (sel) => (sel === "b" ? simLabel : null);
  const planLink = createFakeNode("a", { href: "../plan/", dataset: { claimagentPath: "plan/", planLink: "" } });
  const v5Link = createFakeNode("a", { hidden: true, href: "v5-show.html", dataset: { v5Link: "" } });

  const bySelector = {
    "#simulation": simCard,
    "#hub-status": statusPill,
    "#role-banner": banner,
    "#role-banner-title": bannerTitle,
    "#role-banner-desc": bannerDesc,
    "#role-banner-cta": bannerCta,
    '[data-role-card="seat"]': seatCard,
    '[data-role-card="manager"]': managerCard,
    '[data-role-card="mirror"]': mirrorCard,
  };
  const fetched = [];
  const sandbox = {
    URL,
    URLSearchParams,
    Promise,
    location: {
      href: urlObj.href,
      pathname: urlObj.pathname,
      search: urlObj.search,
      hash: urlObj.hash,
      replace: () => {},
    },
    document: {
      querySelector: (sel) => bySelector[sel] ?? null,
      querySelectorAll: (sel) => {
        if (sel === "a[data-plan-link]") return [planLink];
        if (sel === "a[data-claimagent-path]") return [planLink];
        if (sel === "[data-v5-link]") return [v5Link];
        return [];
      },
    },
    fetch: async (reqUrl, init = {}) => {
      const key = String(reqUrl);
      const method = init.method || "GET";
      fetched.push({ url: key, method });
      const entry = routes[key];
      if (!entry) return makeJsonResponse(404, {});
      return typeof entry === "function" ? entry(key, init) : makeJsonResponse(entry.status, entry.body ?? {});
    },
  };

  vm.runInNewContext(source, sandbox);
  return new Promise((resolve) => setTimeout(() => resolve({
    fetched,
    statusPill,
    banner,
    bannerCta,
    seatCard,
    managerCard,
    mirrorCard,
    simCard,
    simLabel,
    planLink,
    v5Link,
  }), 25));
}

function relativeLuminance(hex) {
  const clean = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const s = parseInt(clean.slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("2026-12-21 UI 与控制台缺陷修复回归", () => {
  it("manager.css：浅色与暗色下表单控件脱离 :where() 零优先级覆盖且对比度 ≥ 4.5:1", () => {
    const css = read("web/chat/manager.css");
    expect(css).not.toContain(":where(button, blockquote, #improvement-panel select");
    expect(css).toMatch(/\.manager-workspace :is\(#improvement-panel select, \.script-field :is\(input, select\)\)\s*\{[^}]*background:\s*var\(--ca-bg-surface,\s*#FFFFFF\);[^}]*color:\s*var\(--ca-ink-primary,\s*#1D1D1F\);[^}]*border:\s*1px solid var\(--ca-line-strong,\s*rgba\(0,\s*0,\s*0,\s*0\.16\)\);/s);
    expect(css).toMatch(/:is\(\.theme-dark \.manager-workspace, \.manager-workspace\.theme-dark\) :is\(#improvement-panel select, \.script-field :is\(input, select\)\)\s*\{[^}]*background:\s*var\(--ca-bg-chip,\s*#262B36\);[^}]*color:\s*var\(--ca-ink-primary,\s*#F5F5F7\);/s);
    expect(contrastRatio("#FFFFFF", "#1D1D1F")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#262B36", "#F5F5F7")).toBeGreaterThanOrEqual(4.5);
  });

  it("lifecycle.html：1152px 逻辑宽度前置触发顶栏双行换行且不隐藏任何导航项", () => {
    const html = read("web/status/lifecycle.html");
    const idx1260 = html.indexOf("@media (max-width: 1260px)");
    const idx1120 = html.indexOf("@media (max-width: 1120px)");
    expect(idx1260).toBeGreaterThan(-1);
    expect(idx1260).toBeLessThan(idx1120);
    const block = html.slice(idx1260, idx1120);
    expect(block).toMatch(/\.screen-nav\s*\{\s*order:\s*3;\s*width:\s*100%;\s*\}/);
    expect(html).not.toContain(".nav-link:not(.nav-home) { display: none; }");
  });

  it("server.ts 与 demo/http.ts：/api/health 返回只读 planEnabled / portalEnabled 与实例级能力字段", () => {
    const serverTs = read("src/server.ts");
    const httpTs = read("src/adapters/demo/http.ts");
    expect(serverTs).toContain("const planEnabled = plan !== null;");
    expect(serverTs).toContain('path.join(process.cwd(), "web", "portal", "index.html")');
    expect(serverTs).toContain("planEnabled,");
    expect(serverTs).toContain("portalEnabled: portalEnabled(),");
    expect(serverTs).toContain("readInstanceHealthCapabilities()");
    expect(httpTs).toContain("capabilities?: HealthCapabilities");
    expect(httpTs).toContain("planEnabled: capabilities.planEnabled");
    expect(httpTs).toContain("portalEnabled: capabilities.portalEnabled()");
    for (const field of [
      "singleCaseRehearsal",
      "singleCasePackId",
      "managerEnabled",
      "mirrorEnabled",
      "liveStageEnabled",
      "seriesMediaAvailable",
      "v4AudioAvailable",
    ]) {
      expect(httpTs).toContain(field);
      expect(serverTs).toContain(field);
    }
    // GET /api/v3/rooms 对无席位用户仍保留 403 契约
    const accessTs = read("src/group/v3-access.ts");
    expect(accessTs).toContain('return void res.status(403).json({ error: "尚未分配演练席位" });');
  });

  it("portal-link.js：基于 import.meta.url 读取 api/health 布尔能力字段，缺失时降级 HEAD", async () => {
    const source = read("web/portal-link.js");
    expect(source).toContain('new URL("api/health", import.meta.url)');
    expect(source).toContain('typeof data?.portalEnabled === "boolean"');
    expect(source).toContain('typeof data?.planEnabled === "boolean"');

    // 通过替换 import.meta.url 在 vm 内分别测试命中能力字段与降级 HEAD
    const runnable = source.replaceAll("import.meta.url", '"https://demo.invalid/demos/claimagent/portal-link.js"');
    const run = async (healthResponse) => {
      const portalLink = createFakeNode("a", { href: "https://demo.invalid/demos/claimagent/portal/", hidden: true });
      const planLink = createFakeNode("a", { href: "https://demo.invalid/demos/claimagent/plan/", hidden: false });
      const calls = [];
      vm.runInNewContext(runnable, {
        URL,
        location: { protocol: "https:" },
        document: {
          querySelectorAll: (sel) => (sel === "[data-portal]" ? [portalLink] : sel === "[data-plan-link]" ? [planLink] : []),
        },
        fetch: async (url, init = {}) => {
          calls.push({ url: String(url), method: init.method || "GET" });
          if (String(url).endsWith("/api/health")) return healthResponse;
          return { status: 200, ok: true, headers: { get: () => null } };
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { calls, portalLink, planLink };
    };

    const withCaps = await run(makeJsonResponse(200, { ok: true, planEnabled: false, portalEnabled: true }));
    expect(withCaps.calls).toEqual([{ url: "https://demo.invalid/demos/claimagent/api/health", method: "GET" }]);
    expect(withCaps.portalLink.hidden).toBe(false);
    expect(withCaps.planLink.hidden).toBe(true);

    const legacy = await run(makeJsonResponse(200, { ok: true }));
    expect(legacy.calls.filter((c) => c.method === "HEAD").map((c) => c.url)).toEqual([
      "https://demo.invalid/demos/claimagent/portal/",
      "https://demo.invalid/demos/claimagent/plan/",
    ]);
  });

  it("home.js：超管/观察/管理/客户/匿名五类角色及 planEnabled 行为正确且超管零 403/503", async () => {
    // 1. 现代后端 view=capabilities + seriesMediaAvailable=false：超管、单案超管、办理席、未分配全角色零 403/404 盲探
    const modernSuperAdmin = await runHomeScenario({
      routes: {
        "api/health": {
          status: 200,
          body: {
            ok: true,
            planEnabled: false,
            portalEnabled: false,
            singleCaseRehearsal: false,
            singleCasePackId: null,
            managerEnabled: true,
            mirrorEnabled: true,
            liveStageEnabled: true,
            seriesMediaAvailable: false,
            v4AudioAvailable: false,
          },
        },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=capabilities": {
          status: 200,
          body: {
            ok: true,
            authenticated: true,
            capabilities: {
              manager: true,
              observer: true,
              liveStage: true,
              seat: false,
              singleCaseRehearsal: false,
              singleCasePackId: null,
            },
          },
        },
      },
    });
    expect(modernSuperAdmin.fetched.map((x) => x.url)).not.toContain("api/v3/quality?view=scope");
    expect(modernSuperAdmin.fetched.map((x) => x.url)).not.toContain("api/v3/quality?view=manager");
    expect(modernSuperAdmin.fetched.map((x) => x.url)).not.toContain("api/v3/rooms");
    expect(modernSuperAdmin.fetched.some((x) => x.method === "HEAD")).toBe(false);
    expect(modernSuperAdmin.simLabel.textContent).toBe("本环境未安装短片");
    expect(modernSuperAdmin.planLink.hidden).toBe(true);
    expect(modernSuperAdmin.v5Link.hidden).toBe(false);
    expect(modernSuperAdmin.statusPill.textContent).toContain("管理/观察席");
    expect(modernSuperAdmin.bannerCta.href).toBe("manager-workspace.html");

    const singleCaseAdmin = await runHomeScenario({
      href: "https://demo.invalid/demos/claimagent-v4-single/chat/",
      routes: {
        "api/health": {
          status: 200,
          body: {
            ok: true,
            planEnabled: false,
            portalEnabled: false,
            singleCaseRehearsal: true,
            singleCasePackId: "02",
            managerEnabled: false,
            mirrorEnabled: false,
            liveStageEnabled: true,
            seriesMediaAvailable: false,
            v4AudioAvailable: false,
          },
        },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=capabilities": {
          status: 200,
          body: {
            ok: true,
            authenticated: true,
            capabilities: {
              manager: false,
              observer: false,
              liveStage: true,
              seat: false,
              singleCaseRehearsal: true,
              singleCasePackId: "02",
            },
          },
        },
      },
    });
    expect(singleCaseAdmin.fetched.map((x) => x.url)).not.toContain("api/v3/quality?view=scope");
    expect(singleCaseAdmin.fetched.map((x) => x.url)).not.toContain("api/v3/quality?view=manager");
    expect(singleCaseAdmin.fetched.map((x) => x.url)).not.toContain("api/v3/rooms");
    expect(singleCaseAdmin.fetched.some((x) => x.method === "HEAD")).toBe(false);
    expect(singleCaseAdmin.v5Link.hidden).toBe(true);
    expect(singleCaseAdmin.statusPill.textContent).toContain("单案观察/投屏席");
    expect(singleCaseAdmin.bannerCta.href).toBe("v4-live-stage.html?pack=02");
    expect(singleCaseAdmin.mirrorCard.classList.contains("is-recommended")).toBe(true);

    // 2. 旧版后端降级兼容：超管（scope=200, manager=200, planEnabled=false）：跳过 rooms 与 HEAD plan/
    const superAdmin = await runHomeScenario({
      routes: {
        "api/health": { status: 200, body: { ok: true, planEnabled: false, portalEnabled: false, seriesMediaAvailable: false } },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=scope": { status: 200, body: { packs: ["02"] } },
        "api/v3/quality?view=manager": { status: 200, body: { cases: [] } },
        "api/v3/rooms": { status: 403 },
      },
    });
    expect(superAdmin.fetched.map((x) => x.url)).not.toContain("api/v3/rooms");
    expect(superAdmin.fetched.some((x) => x.method === "HEAD")).toBe(false);
    expect(superAdmin.planLink.hidden).toBe(true);
    expect(superAdmin.statusPill.textContent).toContain("管理/观察席");
    expect(superAdmin.bannerCta.href).toBe("manager-workspace.html");
    expect(superAdmin.managerCard.classList.contains("is-recommended")).toBe(true);
    expect(superAdmin.mirrorCard.classList.contains("is-recommended")).toBe(true);

    // 2. 纯管理席（scope=403, manager=200）：跳过 rooms
    const managerOnly = await runHomeScenario({
      routes: {
        "api/health": { status: 200, body: { ok: true, planEnabled: true } },
        "api/v3/quality?view=scope": { status: 403 },
        "api/v3/quality?view=manager": { status: 200, body: { cases: [] } },
        "api/v3/rooms": { status: 403 },
      },
    });
    expect(managerOnly.fetched.map((x) => x.url)).not.toContain("api/v3/rooms");
    expect(managerOnly.planLink.hidden).toBe(false);
    expect(managerOnly.statusPill.textContent).toContain("管理席");

    // 3. 客户/管家（scope=403, manager=403, rooms=200）：正常探测 rooms 并识别为办理席
    const seat = await runHomeScenario({
      routes: {
        "api/health": { status: 200, body: { ok: true, planEnabled: false } },
        "api/v3/quality?view=scope": { status: 403 },
        "api/v3/quality?view=manager": { status: 403 },
        "api/v3/rooms": { status: 200, body: { rooms: [{ roomId: "syn-room-01", role: "customer" }] } },
      },
    });
    expect(seat.fetched.map((x) => x.url)).toContain("api/v3/rooms");
    expect(seat.statusPill.textContent).toContain("办理席");
    expect(seat.bannerCta.href).toBe("v3.html");
    expect(seat.seatCard.classList.contains("is-recommended")).toBe(true);

    // 4. 匿名/未分配（全部 401/403）：保持横幅隐藏
    const anon = await runHomeScenario({
      routes: {
        "api/health": { status: 200, body: { ok: true, planEnabled: false } },
        "api/v3/quality?view=scope": { status: 401 },
        "api/v3/quality?view=manager": { status: 401 },
        "api/v3/rooms": { status: 401 },
      },
    });
    expect(anon.banner.hidden).toBe(true);
    expect(anon.statusPill.classList.contains("is-ready")).toBe(false);

    // 5. 旧 health 缺 planEnabled 字段：降级执行 HEAD 探测
    const legacy = await runHomeScenario({
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=scope": { status: 200, body: { packs: [] } },
        "api/v3/quality?view=manager": { status: 200, body: { cases: [] } },
        "../plan/": { status: 200, body: {} },
      },
    });
    expect(legacy.fetched.some((x) => x.method === "HEAD" && x.url === "../plan/")).toBe(true);
    expect(legacy.planLink.hidden).toBe(false);
  });
});
