import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import vm from "node:vm";

function loadDeskHarness({ initialRooms, fetchImpl, globalFetch, href = "https://example.test/demos/chat-v4-single/v3.html" }) {
  const elements = new Map();
  const makeEl = (tag, id = "") => {
    const el = {
      tagName: tag.toUpperCase(),
      id,
      hidden: false,
      disabled: false,
      checked: false,
      value: "",
      textContent: "",
      className: "",
      dataset: {},
      style: {},
      children: [],
      listeners: new Map(),
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      addEventListener(type, fn) { this.listeners.set(type, fn); },
      setAttribute() {},
      dispatchEvent() {},
    };
    if (id) elements.set(id, el);
    return el;
  };
  for (const id of [
    "rooms", "single-case-precheck", "connection", "connection-actions",
    "find", "filter", "filters", "quality", "identity", "guide", "sync",
  ]) {
    makeEl("div", id);
  }
  elements.get("filter").value = "all";

  const timers = [];
  const timeouts = {
    setTimeout: (fn, delay) => {
      const entry = { fn, delay, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimeout: (entry) => { if (entry) entry.cleared = true; },
  };
  const body = { dataset: {} };
  const closeSpy = vi.fn();
  const openSpy = vi.fn(async () => {});
  const replaceState = vi.fn();
  const api = vi.fn(fetchImpl);
  const src = readFileSync(new URL("../web/chat/v3-desk.js", import.meta.url), "utf8")
    .replace(/^import\s+[\s\S]*?;$/gm, "")
    .replace(/^export\s+\{\s*feedbackForm\s*\}\s+from\s+"\.\/v3-quality\.js";$/m, "")
    .replace(/^export\s+/gm, "");

  const context = vm.createContext({
    console,
    URL,
    Date,
    Event: class { constructor(type) { this.type = type; } },
    AbortSignal: { timeout: () => undefined },
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000001" },
    location: { href, pathname: new URL(href).pathname, reload: vi.fn() },
    ...(globalFetch ? { fetch: globalFetch } : {}),
    history: { replaceState },
    document: {
      body,
      hidden: false,
      getElementById: (id) => elements.get(id) ?? null,
    },
    window: { addEventListener: vi.fn() },
    setTimeout: timeouts.setTimeout,
    clearTimeout: timeouts.clearTimeout,
    createApiClient: () => api,
    el: (tag, className = "", text = "") => {
      const node = makeEl(tag);
      node.className = className;
      node.textContent = String(text ?? "");
      return node;
    },
    generateSyntheticClaimPhoto: async () => "",
    stages: ["报案", "查勘"],
    deriveUrgencyBand: () => "normal",
    renderNbaInboxItem: (r, { onSelect }) => {
      const node = makeEl("button");
      node.textContent = r.roomId;
      node.onclick = () => onSelect(r);
      return node;
    },
    sortByNbaPriority: (rows) => rows,
    qualityView: () => makeEl("div"),
    deriveSingleCaseStepView: () => null,
    initialRooms,
  });

  vm.runInContext(src, context);
  context.startDesk({ open: openSpy, close: closeSpy, openSheet: vi.fn(), renderLedger: vi.fn() });

  const flush = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  return { elements, body, closeSpy, openSpy, replaceState, timers, api, flush };
}

describe("v3-desk.js 活跃群聊容错与单案轮询降频", () => {
  const sampleRoom = { roomId: "RM-00000001", caseId: "SIM-1", title: "测试案", packId: "02", role: "customer", joined: true, stage: 2 };

  test("活跃群聊遇瞬态 503/429 不清场踢出、保持轮询，恢复 200 后清除提示", async () => {
    let phase = "ok";
    const h = loadDeskHarness({
      initialRooms: [sampleRoom],
      fetchImpl: async (path) => {
        if (path === "api/v3/rooms") {
          if (phase === "503") throw Object.assign(new Error("busy"), { status: 503 });
          if (phase === "429") throw Object.assign(new Error("rate limited"), { status: 429 });
          return { rooms: [sampleRoom], singleCase: { role: "customer", awaitingReport: false } };
        }
        if (path.endsWith("/session")) return { role: "customer", roomId: sampleRoom.roomId };
        throw new Error(`unexpected ${path}`);
      },
    });
    await h.flush();
    expect(h.openSpy).toHaveBeenCalledTimes(1);
    expect(h.body.dataset.active).toBe("");
    // 单案活跃态轮询降为 15000ms
    expect(h.timers.at(-1)?.delay).toBe(15000);

    phase = "503";
    await h.timers.at(-1).fn();
    await h.flush();
    expect(h.closeSpy).not.toHaveBeenCalled();
    expect(h.body.dataset.active).toBe("");
    expect(h.elements.get("connection").textContent).toBe("平台会话核验繁忙，保持当前会话并自动重试…");
    expect(h.timers.at(-1)?.cleared).toBe(false);

    phase = "429";
    await h.timers.at(-1).fn();
    await h.flush();
    expect(h.closeSpy).not.toHaveBeenCalled();
    expect(h.body.dataset.active).toBe("");
    expect(h.elements.get("connection").textContent).toBe("平台会话核验繁忙，保持当前会话并自动重试…");

    phase = "ok";
    await h.timers.at(-1).fn();
    await h.flush();
    expect(h.elements.get("connection").textContent).toBe("");
    expect(h.elements.get("connection").dataset.offline).toBeUndefined();
  });

  test("活跃群聊遇 401/403 仍立即停止轮询并清场", async () => {
    for (const status of [401, 403]) {
      let rejectAuth = false;
      const h = loadDeskHarness({
        initialRooms: [sampleRoom],
        fetchImpl: async (path) => {
          if (path === "api/v3/rooms") {
            if (rejectAuth) throw Object.assign(new Error("denied"), { status });
            return { rooms: [sampleRoom], singleCase: { role: "customer", awaitingReport: false } };
          }
          if (path.endsWith("/session")) return { role: "customer", roomId: sampleRoom.roomId };
          throw new Error(`unexpected ${path}`);
        },
      });
      await h.flush();
      const pendingTimer = h.timers.at(-1);
      rejectAuth = true;
      await pendingTimer.fn();
      await h.flush();
      expect(h.closeSpy).toHaveBeenCalledTimes(1);
      expect(h.body.dataset.active).toBeUndefined();
      // 认证失败后不再续排新的轮询定时器
      expect(h.timers.at(-1)).toBe(pendingTimer);
      expect(pendingTimer.cleared).toBe(true);
    }
  });

  test("非活跃态遇 503/404 仍清场并保留原提示，待报案态保持 1500ms 轮询", async () => {
    let mode = "awaiting";
    const h = loadDeskHarness({
      initialRooms: [],
      fetchImpl: async () => {
        if (mode === "awaiting") return { rooms: [], singleCase: { role: "customer", awaitingReport: true } };
        throw Object.assign(new Error("unavailable"), { status: 503 });
      },
    });
    await h.flush();
    expect(h.timers.at(-1)?.delay).toBe(1500);

    // 未进入活跃房间时遇 503 仍走清场逻辑
    mode = "503";
    await h.timers.at(-1).fn();
    await h.flush();
    expect(h.closeSpy).toHaveBeenCalled();
    expect(h.elements.get("connection").textContent).toBe("暂时无法核对报案，请刷新。");

    // 无 waitingReportRole 时 503 保留原「本环境尚未启用体验席位」提示
    const h2 = loadDeskHarness({
      initialRooms: [],
      fetchImpl: async () => { throw Object.assign(new Error("unavailable"), { status: 503 }); },
    });
    await h2.flush();
    expect(h2.closeSpy).toHaveBeenCalled();
    expect(h2.elements.get("connection").textContent).toContain("本环境尚未启用体验席位");
  });

  test("单案服无席位超管与普通用户通过 capabilities 跳过 403 并渲染正确跨服/投屏动作链接", async () => {
    const makeJsonRes = (status, body) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (k) => (k.toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null) },
      json: async () => body,
    });

    // 1. 8792 超管（managerEnabled=false, liveStage=true, seat=false）：跳过 api/v3/rooms 403，引导「打开单案三端镜像」
    const hAdmin = loadDeskHarness({
      href: "https://example.test/demos/chat-v4-injury/v3.html",
      initialRooms: [],
      globalFetch: async (url) => {
        if (url === "api/health") {
          return makeJsonRes(200, { ok: true, managerEnabled: false, singleCaseRehearsal: true, singleCasePackId: "11" });
        }
        if (url === "api/v3/quality?view=capabilities") {
          return makeJsonRes(200, {
            ok: true,
            authenticated: true,
            capabilities: { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true, singleCasePackId: "11" },
          });
        }
        return makeJsonRes(404, {});
      },
      fetchImpl: async (path) => {
        throw new Error(`should skip ${path}`);
      },
    });
    await hAdmin.flush();
    expect(hAdmin.api).not.toHaveBeenCalled();
    expect(hAdmin.elements.get("connection").dataset.emptyState).toBe("403");
    const adminActions = hAdmin.elements.get("connection-actions").children;
    expect(adminActions.map((n) => [n.textContent, n.href])).toEqual([
      ["返回演练中心", "./"],
      ["打开单案三端镜像", "v4-live-stage.html?pack=11"],
    ]);

    // 2. 8791 无席位且无投屏权限用户（managerEnabled=false, liveStage=false, seat=false）：跳过 403，指向 8790 管理工作台
    const hOutsider = loadDeskHarness({
      href: "https://example.test/demos/chat-v4-single/v3.html",
      initialRooms: [],
      globalFetch: async (url) => {
        if (url === "api/health") {
          return makeJsonRes(200, { ok: true, managerEnabled: false, singleCaseRehearsal: true, singleCasePackId: "02" });
        }
        if (url === "api/v3/quality?view=capabilities") {
          return makeJsonRes(200, {
            ok: true,
            authenticated: true,
            capabilities: { manager: false, observer: false, liveStage: false, seat: false, singleCaseRehearsal: true, singleCasePackId: "02" },
          });
        }
        return makeJsonRes(404, {});
      },
      fetchImpl: async (path) => {
        throw new Error(`should skip ${path}`);
      },
    });
    await hOutsider.flush();
    expect(hOutsider.api).not.toHaveBeenCalled();
    const outsiderActions = hOutsider.elements.get("connection-actions").children;
    expect(outsiderActions.map((n) => [n.textContent, n.href])).toEqual([
      ["返回演练中心", "./"],
      ["打开管理工作台", "../chat/manager-workspace.html"],
    ]);
  });
});
