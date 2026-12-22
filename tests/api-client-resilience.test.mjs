import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createProbeClient } from "../web/core/api-client.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function htmlResponse(body, status = 502) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function opaqueRedirectResponse() {
  return { type: "opaqueredirect", status: 0, ok: false, headers: new Headers() };
}

describe("api-client 统一 fetch 选项与健康探测语义", () => {
  it("所有探测强制 credentials=same-origin、cache=no-store、redirect=manual", async () => {
    const calls = [];
    const client = createProbeClient({
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return jsonResponse({ ok: true, service: "claimagent", planEnabled: true, portalEnabled: false });
      },
    });

    await client.probeHealth("../api/health");
    await client.probeScope("../chat/api/v3/quality?view=scope");
    await client.probeHead("../portal/");

    assert.equal(calls.length, 3);
    assert.deepEqual(calls.map(c => c.init.method), ["GET", "GET", "HEAD"]);
    for (const call of calls) {
      assert.equal(call.init.credentials, "same-origin");
      assert.equal(call.init.cache, "no-store");
      assert.equal(call.init.redirect, "manual");
      assert.ok(call.init.signal instanceof AbortSignal);
    }
  });

  it("严格区分有效健康 JSON、错误 service、应用 JSON 503 与网关 HTML 502/503", async () => {
    let responder;
    const client = createProbeClient({ fetchImpl: async () => responder() });

    responder = () => jsonResponse({ ok: true, service: "claimagent", planEnabled: true, portalEnabled: false });
    assert.deepEqual(await client.probeHealth("/api/health"), {
      epoch: 1,
      stale: false,
      kind: "ok",
      status: 200,
      ok: true,
      service: "claimagent",
      planEnabled: true,
      portalEnabled: false,
    });

    responder = () => jsonResponse({ ok: true, service: "other-app", planEnabled: "yes" });
    assert.deepEqual(await client.probeHealth("/api/health"), {
      epoch: 2,
      stale: false,
      kind: "app_unavailable",
      status: 200,
      ok: false,
      service: "other-app",
      planEnabled: null,
      portalEnabled: null,
    });

    responder = () => jsonResponse({ ok: false, service: "claimagent", portalEnabled: false }, 503);
    assert.deepEqual(await client.probeHealth("/api/health"), {
      epoch: 3,
      stale: false,
      kind: "app_unavailable",
      status: 503,
      ok: false,
      service: "claimagent",
      planEnabled: null,
      portalEnabled: false,
    });

    responder = () => htmlResponse("<html>503 Service Unavailable</html>", 503);
    assert.deepEqual(await client.probeHealth("/api/health"), {
      epoch: 4,
      stale: false,
      kind: "gateway_unavailable",
      status: 503,
      ok: false,
      service: null,
      planEnabled: null,
      portalEnabled: null,
    });

    responder = () => htmlResponse("<html>502 Bad Gateway</html>", 502);
    assert.deepEqual(await client.probeHealth("/api/health"), {
      epoch: 5,
      stale: false,
      kind: "gateway_unavailable",
      status: 502,
      ok: false,
      service: null,
      planEnabled: null,
      portalEnabled: null,
    });
  });

  it("识别 opaqueredirect、401 登录失效与网络异常/超时", async () => {
    let responder;
    const client = createProbeClient({ fetchImpl: async () => responder(), timeoutMs: 25 });

    responder = () => opaqueRedirectResponse();
    assert.equal((await client.probeHealth("/api/health")).kind, "session_expired");
    assert.equal((await client.probeScope("/scope")).kind, "session_expired");
    assert.equal((await client.probeHead("/portal/")).kind, "session_expired");

    responder = () => new Response(null, { status: 401 });
    assert.equal((await client.probeHealth("/api/health")).kind, "session_expired");

    responder = () => new Response(null, { status: 302 });
    assert.equal((await client.probeHead("/portal/")).kind, "session_expired");

    responder = () => {
      throw new TypeError("Failed to fetch");
    };
    const netErr = await client.probeHealth("/api/health");
    assert.equal(netErr.kind, "network_error");
    assert.equal(netErr.status, 0);

    responder = () => new Promise((_, reject) => {
      setTimeout(() => reject(new Error("late")), 200);
    });
    const timeoutErr = await client.probeHealth("/api/health", { timeoutMs: 15 });
    assert.equal(timeoutErr.kind, "network_error");
    assert.equal(timeoutErr.ok, false);
  });

  it("超时控制覆盖响应头返回后的正文读取停滞（json 永不兑现仍按 timeoutMs 中止）", async () => {
    let observedSignal = null;
    const stalledClient = createProbeClient({
      fetchImpl: async (_url, init) => {
        observedSignal = init.signal;
        return {
          status: 200,
          ok: true,
          type: "basic",
          headers: new Headers({ "content-type": "application/json" }),
          json: () => new Promise(() => {}),
        };
      },
      timeoutMs: 20,
    });
    const start = Date.now();
    const healthRes = await stalledClient.probeHealth("/api/health");
    const elapsed = Date.now() - start;
    assert.equal(healthRes.kind, "network_error");
    assert.equal(healthRes.ok, false);
    assert.equal(observedSignal?.aborted, true);
    assert.equal(elapsed < 500, true, `probeHealth body stall took too long: ${elapsed}ms`);

    let scopeSignal = null;
    const stalledScopeClient = createProbeClient({
      fetchImpl: async (_url, init) => {
        scopeSignal = init.signal;
        return {
          status: 200,
          ok: true,
          type: "basic",
          headers: new Headers({ "content-type": "application/json" }),
          json: () => new Promise(() => {}),
        };
      },
      timeoutMs: 20,
    });
    const scopeRes = await stalledScopeClient.probeScope("/scope");
    assert.equal(scopeRes.kind, "unavailable");
    assert.equal(scopeSignal?.aborted, true);
  });
});

describe("api-client scope 非合并、HEAD 分类与单调 epoch 过期标记", () => {
  it("probeScope 强制 coalesce=false，严格区分 200 packs、403 forbidden 与非数组响应", async () => {
    let fetchCount = 0;
    const client = createProbeClient({
      fetchImpl: async url => {
        fetchCount += 1;
        if (url.includes("forbidden")) return jsonResponse({ error: "forbidden" }, 403);
        if (url.includes("bad-shape")) return jsonResponse({ packs: null }, 200);
        return jsonResponse({ packs: [`pack-${fetchCount}`] }, 200);
      },
    });

    const [a, b] = await Promise.all([
      client.probeScope("/scope?v=1", { coalesce: true }),
      client.probeScope("/scope?v=1", { coalesce: true }),
    ]);
    assert.equal(fetchCount, 2);
    assert.deepEqual(a.packs, ["pack-1"]);
    assert.deepEqual(b.packs, ["pack-2"]);
    assert.equal(a.kind, "ok");
    assert.equal(a.stale, true);
    assert.equal(b.stale, false);

    assert.deepEqual(await client.probeScope("/scope?forbidden=1"), {
      epoch: 3,
      stale: false,
      kind: "forbidden",
      status: 403,
      packs: [],
    });

    assert.deepEqual(await client.probeScope("/scope?bad-shape=1"), {
      epoch: 4,
      stale: false,
      kind: "unavailable",
      status: 200,
      packs: [],
    });
  });

  it("probeHead 精确区分 200 ok、404 not_found、401/重定向 session_expired 与其他 unavailable", async () => {
    let status = 200;
    const client = createProbeClient({
      fetchImpl: async () => new Response(null, { status }),
    });

    status = 200;
    assert.deepEqual(await client.probeHead("/portal/"), { epoch: 1, stale: false, kind: "ok", status: 200 });
    status = 404;
    assert.deepEqual(await client.probeHead("/portal/"), { epoch: 2, stale: false, kind: "not_found", status: 404 });
    status = 503;
    assert.deepEqual(await client.probeHead("/portal/"), { epoch: 3, stale: false, kind: "unavailable", status: 503 });
    status = 204;
    assert.deepEqual(await client.probeHead("/portal/"), { epoch: 4, stale: false, kind: "unavailable", status: 204 });
  });

  it("支持显式 opts.epoch 共享轮次，并在更高轮次启动后将慢响应标记 stale=true", async () => {
    const resolvers = [];
    const client = createProbeClient({
      fetchImpl: url => new Promise(resolve => {
        resolvers.push({ url, resolve });
      }),
    });

    const round1 = client.nextEpoch();
    const p1Health = client.probeHealth("/api/health", { epoch: round1 });
    const p1Scope = client.probeScope("/scope", { epoch: round1 });

    const round2 = client.nextEpoch();
    const p2Health = client.probeHealth("/api/health", { epoch: round2 });

    resolvers[2].resolve(jsonResponse({ ok: true, service: "claimagent" }));
    resolvers[0].resolve(jsonResponse({ ok: true, service: "claimagent" }));
    resolvers[1].resolve(jsonResponse({ packs: ["01"] }));

    const [r2Health, r1Health, r1Scope] = await Promise.all([p2Health, p1Health, p1Scope]);
    assert.equal(r2Health.epoch, round2);
    assert.equal(r2Health.stale, false);
    assert.equal(r1Health.epoch, round1);
    assert.equal(r1Health.stale, true);
    assert.equal(r1Scope.epoch, round1);
    assert.equal(r1Scope.stale, true);
  });

  it("probeHealth 透传 mirrorEnabled，probeCapabilities 精确区分 200 能力 / 401 重定向 / 400 降级 / 403 / 503", async () => {
    let responder;
    const client = createProbeClient({ fetchImpl: async () => responder() });

    responder = () => jsonResponse({ ok: true, service: "claimagent", planEnabled: false, portalEnabled: false, mirrorEnabled: false });
    assert.deepEqual(await client.probeHealth("/api/health"), {
      epoch: 1,
      stale: false,
      kind: "ok",
      status: 200,
      ok: true,
      service: "claimagent",
      planEnabled: false,
      portalEnabled: false,
      mirrorEnabled: false,
    });

    responder = () => jsonResponse({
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
    });
    assert.deepEqual(await client.probeCapabilities("/api/v3/quality?view=capabilities"), {
      epoch: 2,
      stale: false,
      kind: "ok",
      status: 200,
      capabilities: {
        manager: true,
        observer: true,
        liveStage: true,
        seat: false,
        singleCaseRehearsal: false,
        singleCasePackId: null,
      },
    });

    responder = () => jsonResponse({ error: "无效的质量视图参数" }, 400);
    assert.equal((await client.probeCapabilities("/api/v3/quality?view=capabilities")).kind, "unsupported");

    responder = () => jsonResponse({ packs: ["02"] }, 200);
    assert.equal((await client.probeCapabilities("/api/v3/quality?view=capabilities")).kind, "unsupported");

    responder = () => jsonResponse({ error: "forbidden" }, 403);
    assert.equal((await client.probeCapabilities("/api/v3/quality?view=capabilities")).kind, "forbidden");

    responder = () => new Response(null, { status: 401 });
    assert.equal((await client.probeCapabilities("/api/v3/quality?view=capabilities")).kind, "session_expired");

    responder = () => opaqueRedirectResponse();
    assert.equal((await client.probeCapabilities("/api/v3/quality?view=capabilities")).kind, "session_expired");

    responder = () => htmlResponse("<html>503</html>", 503);
    assert.equal((await client.probeCapabilities("/api/v3/quality?view=capabilities")).kind, "unavailable");
  });
});
