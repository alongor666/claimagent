import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { chromium } from "playwright";

// 只连接本次启动的服务，使用合成数据和独立内存数据库。
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
probe.close();
await once(probe, "close");

const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  env: { ...process.env, PORT: String(port), BASE_PATH: "", DB_PATH: ":memory:", BUSINESS_TIMEZONE: "Asia/Shanghai" },
  stdio: ["ignore", "pipe", "inherit"],
  timeout: 60_000,
});

let browser;
try {
  // 必须等子进程成功监听，端口争用或启动失败不能误测其他服务。
  const [line] = await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(([code]) => { throw new Error(`服务提前退出（${code}）`); }),
  ]);
  const origin = `http://127.0.0.1:${port}/`;
  assert.ok(line.toString().includes(origin), "服务启动地址与预期不一致");

  // 1. 验证根路径 302 跳转至 /nav/，以及旧版 V0 根骨架已下线返回 404。
  const rootRes = await fetch(origin, { redirect: "manual" });
  assert.equal(rootRes.status, 302, `GET / 应返回 302，实得 ${rootRes.status}`);
  assert.equal(rootRes.headers.get("location"), "/nav/", "GET / 重定向目标应为 /nav/");
  assert.equal(rootRes.headers.get("cache-control"), "private, no-store", "根跳转应禁用共享缓存");
  for (const retired of ["index.html", "app.js"]) {
    const res = await fetch(origin + retired);
    assert.equal(res.status, 404, `已下线文件 /${retired} 应返回 404，实得 ${res.status}`);
  }
  console.log("根路径 302 -> /nav/ 且 /index.html、/app.js 返回 404");

  // 2. 验证自动落地 /nav/，可见总导航标题与健康探测在线状态，零 pageerror。
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  await page.goto(origin, { waitUntil: "domcontentloaded" });
  assert.equal(new URL(page.url()).pathname, "/nav/", `访问根路径应落地 /nav/，实得 ${page.url()}`);
  await page.locator("h1", { hasText: "先看整体，再拆局部，最后亲手体验" }).waitFor({ state: "visible" });
  assert.equal(await page.title(), "ClaimAgent · 项目总导航");
  await page.locator("#nav-health-chips", { hasText: "主服务 8790 · 在线" }).waitFor({ state: "visible" });
  console.log("/nav/ 正常落地，总导航标题与主服务在线状态均可见");

  // 3. 在真实浏览器页面上下文内验证规则引擎 HTTP 契约。
  const apiContract = await page.evaluate(async () => {
    const postJson = async (url, body) => {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: await res.json() };
    };
    const getJson = async (url) => {
      const res = await fetch(url);
      return { status: res.status, json: await res.json() };
    };

    const baseFacts = {
      id: "SYN-SMOKE-001",
      reportedAt: "2026-01-12T10:00:00+08:00",
      estimatedAmount: 3200,
      hasInjury: false,
      customerWantsOnsite: false,
      consentSelfService: true,
      riskFlags: [],
    };

    return {
      routes: {
        selfService: await postJson("/api/route", { ...baseFacts, id: "SYN-SELF" }),
        needConsent: await postJson("/api/route", { ...baseFacts, id: "SYN-CONSENT", consentSelfService: false }),
        forcedOnsite: await postJson("/api/route", { ...baseFacts, id: "SYN-ONSITE", hasInjury: true }),
        majorCase: await postJson("/api/route", { ...baseFacts, id: "SYN-MAJOR", estimatedAmount: 18000 }),
        empty: await postJson("/api/route", {}),
        invalid: await postJson("/api/route", { ...baseFacts, id: "", estimatedAmount: -1 }),
      },
      fuse: {
        h0: await getJson("/api/fuse/0"),
        h12: await getJson("/api/fuse/12"),
        h24: await getJson("/api/fuse/24"),
        h30: await getJson("/api/fuse/30"),
      },
      guardrails: {
        assessmentDeny: await postJson("/api/guardrails/assessment", { approved: false }),
        assessmentAllow: await postJson("/api/guardrails/assessment", { approved: true }),
        photoGallery: await postJson("/api/guardrails/photo", { source: "gallery" }),
        acceptanceSame: await postJson("/api/guardrails/acceptance", {
          lossAssessorId: "SYN-U1",
          acceptorId: " SYN-U1 ",
          amount: 1000,
        }),
        acceptanceDiff: await postJson("/api/guardrails/acceptance", {
          lossAssessorId: "SYN-U1",
          acceptorId: "SYN-U2",
          amount: 1000,
        }),
      },
    };
  });

  assert.equal(apiContract.routes.selfService.status, 200);
  assert.equal(apiContract.routes.selfService.json.decision.ruleId, "D9_SELF_SERVICE");
  assert.equal(apiContract.routes.selfService.json.decision.effect, "allow");
  assert.equal(apiContract.routes.needConsent.status, 200);
  assert.equal(apiContract.routes.needConsent.json.decision.ruleId, "D9_NEED_CONSENT");
  assert.equal(apiContract.routes.needConsent.json.decision.effect, "require_human");
  assert.equal(apiContract.routes.forcedOnsite.status, 200);
  assert.equal(apiContract.routes.forcedOnsite.json.decision.ruleId, "D9_FORCED_ONSITE");
  assert.equal(apiContract.routes.forcedOnsite.json.decision.effect, "allow");
  assert.equal(apiContract.routes.majorCase.status, 200);
  assert.equal(apiContract.routes.majorCase.json.decision.ruleId, "R5_MAJOR_CASE");
  assert.equal(apiContract.routes.majorCase.json.decision.effect, "allow");
  assert.equal(apiContract.routes.empty.status, 400);
  assert.equal(apiContract.routes.invalid.status, 400);

  assert.deepEqual(apiContract.fuse.h0.json, { hours: 0, level: "none" });
  assert.deepEqual(apiContract.fuse.h12.json, { hours: 12, level: "L1" });
  assert.deepEqual(apiContract.fuse.h24.json, { hours: 24, level: "L2" });
  assert.deepEqual(apiContract.fuse.h30.json, { hours: 30, level: "L3" });

  assert.equal(apiContract.guardrails.assessmentDeny.json.ruleId, "R4_ASSESSMENT_LOCK");
  assert.equal(apiContract.guardrails.assessmentDeny.json.effect, "deny");
  assert.equal(apiContract.guardrails.assessmentAllow.json.ruleId, "R4_ASSESSMENT_LOCK");
  assert.equal(apiContract.guardrails.assessmentAllow.json.effect, "allow");
  assert.equal(apiContract.guardrails.photoGallery.json.ruleId, "R8_IMAGE_SOURCE");
  assert.equal(apiContract.guardrails.photoGallery.json.effect, "deny");
  // frozen src/rules/engine.ts 返回 R3_ACCEPTANCE_SEPARATION。
  assert.equal(apiContract.guardrails.acceptanceSame.json.ruleId, "R3_ACCEPTANCE_SEPARATION");
  assert.equal(apiContract.guardrails.acceptanceSame.json.effect, "deny");
  assert.equal(apiContract.guardrails.acceptanceDiff.json.ruleId, "R3_ACCEPTANCE_SEPARATION");
  assert.equal(apiContract.guardrails.acceptanceDiff.json.effect, "allow");

  assert.deepEqual(errors, []);
  console.log(`规则引擎 HTTP 契约与 /nav/ 冒烟全部通过。Chromium ${browser.version()}，1440×960`);
} finally {
  server.kill();
  await browser?.close();
}
