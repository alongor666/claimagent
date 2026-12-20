import { createHash } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const seats = Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(2, "0"));
const hash = value => createHash("sha256").update(value).digest("hex");

async function startDemoDirectFixture(claimEnv = "demo") {
  const dir = mkdtempSync(join(tmpdir(), "v3-demo-direct-"));
  const socketPath = process.platform === "win32" ? "\\\\.\\pipe\\v3-dd-" + crypto.randomUUID() : join(dir, "id.sock");
  const platform = createServer((req, res) => {
    const id = /^demoSeat=([ca](?:0[1-9]|10)|manager|outsider)$/.exec(req.headers.cookie || "")?.[1];
    if (!id) { res.writeHead(401).end(); return; }
    res.end(JSON.stringify({ success: true, data: { username: id, tokenType: "session", mustChangePassword: false } }));
  });
  let worker;
  const stop = async () => {
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      worker.kill();
      await once(worker, "exit");
    }
    platform.close();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    mkdirSync(join(dir, "data"));
    copyFileSync("data/seed.json", join(dir, "data/seed.json"));
    symlinkSync(resolve("web"), join(dir, "web"), "junction");
    const session = { socketPath, path: "/identity", cookie: "demoSeat" };
    const seatsFile = join(dir, "seats.json");
    const managerFile = join(dir, "manager.json");
    writeFileSync(seatsFile, JSON.stringify({
      batch: "dd-batch", session,
      seats: seats.map(packId => ({ packId, customer: "c" + packId, adjuster: "a" + packId })),
    }), { mode: 0o600 });
    writeFileSync(managerFile, JSON.stringify({
      batch: "dd-batch", session, managerHashes: [hash("manager")],
    }), { mode: 0o600 });
    platform.listen(socketPath);
    await once(platform, "listening");
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(done => probe.close(done));
    const base = "http://127.0.0.1:" + port + "/demos/chat/";
    const workerPath = fileURLToPath(new URL("../scripts/v3-fixture.mjs", import.meta.url));
    worker = fork(workerPath, ["--fixture", dir], {
      execArgv: ["--import", "tsx"],
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOST: "127.0.0.1", PORT: String(port),
        DB_PATH: join(dir, "data", "dd.db"), BASE_PATH: "/demos/claimagent",
        CLAIM_V3_CONFIG: seatsFile, CLAIM_V3_EXPERIENCE_BATCH: "dd-batch",
        CLAIM_V3_MANAGER_CONFIG: managerFile, CLAIM_V3_SCRIPT_DEMO_DIRECT: "1", CLAIM_ENV: claimEnv,
      },
    });
    for (let i = 0; i < 150 && worker.exitCode === null; i++) {
      await wait(100);
      const result = await fetch(base + "api/v3/rooms", { redirect: "error" }).catch(() => null);
      if (result?.status === 401) break;
    }
    return { base, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

let app;
beforeAll(async () => {
  app = await startDemoDirectFixture("demo");
}, 20000);
afterAll(async () => {
  await app?.stop();
});

async function callScript(base, who, body) {
  const response = await fetch(base + "api/v3/quality?view=script", {
    method: body ? "POST" : "GET",
    headers: {
      ...(who ? { cookie: "demoSeat=" + who } : {}),
      "x-claim-platform-mode": "regular",
      "x-claim-script": "1",
      "content-type": "application/json",
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

it("Demo 直发模式核验登录、范围、出站红线、直发生效、采纳、撤回与恢复，且不返回公告字段", async () => {
  expect((await callScript(app.base, "")).status).toBe(401);
  expect((await callScript(app.base, "c01")).status).toBe(403);
  expect((await callScript(app.base, "outsider")).status).toBe(403);

  const managerView = await callScript(app.base, "manager");
  expect(managerView.status).toBe(200);
  expect(managerView.data.demoDirect).toBe(true);
  expect("announcement" in managerView.data).toBe(false);
  expect(managerView.data.cases).toHaveLength(10);

  const advisorView = await callScript(app.base, "a02");
  expect(advisorView.status).toBe(200);
  expect(advisorView.data.cases.map(item => item.id)).toEqual(["02"]);

  const roomsRes = await fetch(app.base + "api/v3/rooms", { headers: { cookie: "demoSeat=a02" } });
  const { rooms: [room02] } = await roomsRes.json();
  const sessRes = await fetch(app.base + "api/v3/rooms/" + room02.roomId + "/session", {
    method: "POST", headers: { cookie: "demoSeat=a02", "content-type": "application/json" }, body: "{}",
  });
  const { token } = await sessRes.json();
  const journeyRes = await fetch(app.base + "api/journeys/" + room02.roomId, {
    headers: { cookie: "demoSeat=a02", "x-claim-token": token },
  });
  expect((await journeyRes.json()).scriptDesk).toBe("02");

  const rev0 = advisorView.data.cases[0].revision;
  const blocked = await callScript(app.base, "a02", {
    action: "propose", caseId: "02", requestId: crypto.randomUUID(), revision: rev0,
    stage: "progress", evidenceId: "demo-direct", condition: "核对进度", wording: "预估定损金额3000元，请先确认。",
  });
  expect(blocked.status).toBe(400);
  const blockedFraud = await callScript(app.base, "a02", {
    action: "propose", caseId: "02", requestId: crypto.randomUUID(), revision: rev0,
    stage: "progress", evidenceId: "demo-direct", condition: "核对进度", wording: "该案反欺诈评分较高请核查。",
  });
  expect(blockedFraud.status).toBe(400);

  const proposeReq = {
    action: "propose", caseId: "02", requestId: crypto.randomUUID(), revision: rev0,
    stage: "progress", evidenceId: "demo-direct", condition: "演练核对进度", wording: "我会核对当前办理环节并说明下一步。",
  };
  const created = await callScript(app.base, "a02", proposeReq);
  expect(created.status).toBe(200);
  const versionId = created.data.id;
  expect((await callScript(app.base, "a02", proposeReq)).data.id).toBe(versionId);

  const afterPropose = (await callScript(app.base, "a02")).data.cases[0];
  expect(afterPropose.versions[0].status).toBe("当前生效");
  expect(afterPropose.suggestion).toMatchObject({ version: versionId, wording: proposeReq.wording });

  const adopted = await callScript(app.base, "a02", {
    action: "adopt", caseId: "02", requestId: crypto.randomUUID(), revision: afterPropose.revision, version: versionId,
  });
  expect(adopted.status).toBe(200);
  expect(adopted.data.wording).toBe(proposeReq.wording);

  const withdrawn = await callScript(app.base, "manager", {
    action: "withdraw", caseId: "02", requestId: crypto.randomUUID(), revision: afterPropose.revision, version: versionId, reason: "",
  });
  expect(withdrawn.status).toBe(200);
  const afterWithdraw = (await callScript(app.base, "manager")).data.cases.find(item => item.id === "02");
  expect(afterWithdraw.versions[0].status).toBe("已撤回");
  expect(afterWithdraw.suggestion).toBeNull();

  const restored = await callScript(app.base, "manager", {
    action: "restore", caseId: "02", requestId: crypto.randomUUID(), revision: afterWithdraw.revision, version: versionId,
  });
  expect(restored.status).toBe(200);
  const afterRestore = (await callScript(app.base, "a02")).data.cases[0];
  expect(afterRestore.versions[0].status).toBe("当前生效");
  expect(afterRestore.suggestion.version).toBe(versionId);
}, 20000);

it("CLAIM_ENV=prod 时即使开启 Demo 直发开关也硬拒绝", async () => {
  vi.stubEnv("DB_PATH", ":memory:");
  vi.stubEnv("CLAIM_ENV", "prod");
  vi.stubEnv("CLAIM_V3_SCRIPT_DEMO_DIRECT", "1");
  vi.stubEnv("CLAIM_V3_SCRIPT_CONFIG", "");
  try {
    (await import("../src/store.ts")).initStore();
    (await import("../src/group/store.ts")).initGroupStore();
    const { isDemoDirectScriptMode, scriptQuality } = await import("../src/group/v3-script-route.ts");
    expect(isDemoDirectScriptMode()).toBe(false);
    let statusCode = 0;
    let payload;
    const req = {
      method: "GET", headers: {}, get: (key) => key.toLowerCase() === "x-claim-platform-mode" ? "regular" : undefined,
      is: () => false,
    };
    const res = {
      set: () => res, status: (code) => { statusCode = code; return res; }, json: (body) => { payload = body; return res; },
    };
    await scriptQuality(req, res, "dd-batch", { socketPath: "/nonexistent.sock", path: "/identity", cookie: "demoSeat" });
    expect(statusCode).toBe(403);
    expect(payload?.error).toBe("当前会话无法使用话术工作台");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("兼容生产双身份接口：普通平台账号走 /api/auth/me，演练席位回退 /api/auth/claim-demo/identity（404 不误报 503）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "v3-dd-dual-"));
  const socketPath = process.platform === "win32" ? "\\\\.\\pipe\\v3-dd-dual-" + crypto.randomUUID() : join(dir, "id.sock");
  const platform = createServer((req, res) => {
    const id = /^demoSeat=([ca](?:0[1-9]|10)|manager|outsider)$/.exec(req.headers.cookie || "")?.[1];
    if (req.url === "/api/auth/me") {
      if (!id) { res.writeHead(401).end(); return; }
      if (/^[ca](?:0[1-9]|10)$/.test(id)) { res.writeHead(403).end(); return; }
      res.end(JSON.stringify({ success: true, data: { username: id, tokenType: "session", mustChangePassword: false } }));
      return;
    }
    if (req.url === "/api/auth/claim-demo/identity" && id && /^[ca](?:0[1-9]|10)$/.test(id)) {
      res.end(JSON.stringify({ success: true, data: { username: id, tokenType: "session" } }));
      return;
    }
    res.writeHead(404).end(JSON.stringify({ success: false, error: { message: "not found", statusCode: 404 } }));
  });
  let worker;
  try {
    mkdirSync(join(dir, "data"));
    copyFileSync("data/seed.json", join(dir, "data/seed.json"));
    symlinkSync(resolve("web"), join(dir, "web"), "junction");
    const seatsFile = join(dir, "seats.json");
    const managerFile = join(dir, "manager.json");
    writeFileSync(seatsFile, JSON.stringify({
      batch: "dd-dual", session: { socketPath, path: "/api/auth/claim-demo/identity", cookie: "demoSeat" },
      seats: seats.map(packId => ({ packId, customer: "c" + packId, adjuster: "a" + packId })),
    }), { mode: 0o600 });
    writeFileSync(managerFile, JSON.stringify({
      batch: "dd-dual", session: { socketPath, path: "/api/auth/me", cookie: "demoSeat" },
      managerHashes: [hash("manager")],
    }), { mode: 0o600 });
    platform.listen(socketPath);
    await once(platform, "listening");
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(done => probe.close(done));
    const base = "http://127.0.0.1:" + port + "/demos/chat/";
    const workerPath = fileURLToPath(new URL("../scripts/v3-fixture.mjs", import.meta.url));
    worker = fork(workerPath, ["--fixture", dir], {
      execArgv: ["--import", "tsx"],
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOST: "127.0.0.1", PORT: String(port),
        DB_PATH: join(dir, "data", "dd-dual.db"), BASE_PATH: "/demos/claimagent",
        CLAIM_V3_CONFIG: seatsFile, CLAIM_V3_EXPERIENCE_BATCH: "dd-dual",
        CLAIM_V3_MANAGER_CONFIG: managerFile, CLAIM_V3_SCRIPT_DEMO_DIRECT: "1", CLAIM_ENV: "demo",
      },
    });
    for (let i = 0; i < 150 && worker.exitCode === null; i++) {
      await wait(100);
      const r = await fetch(base + "api/v3/quality?view=manager", {
        headers: { "x-claim-platform-mode": "regular" },
      }).catch(() => null);
      if (r?.status === 401) break;
    }

    expect((await callScript(base, "")).status).toBe(401);
    expect((await callScript(base, "c02")).status).toBe(403);
    expect((await callScript(base, "outsider")).status).toBe(403);

    const mgr = await callScript(base, "manager");
    expect(mgr.status).toBe(200);
    expect(mgr.data.cases).toHaveLength(10);
    const rev10 = mgr.data.cases.find(item => item.id === "10").revision;
    const mgrPost = await callScript(base, "manager", {
      action: "propose", caseId: "10", requestId: crypto.randomUUID(), revision: rev10,
      stage: "progress", evidenceId: "demo-direct", condition: "双身份测试", wording: "我会核对本案进展并说明下一步。",
    });
    expect(mgrPost.status).toBe(200);

    const adv = await callScript(base, "a02");
    expect(adv.status).toBe(200);
    expect(adv.data.cases.map(item => item.id)).toEqual(["02"]);
    const rev02 = adv.data.cases[0].revision;
    const advPost = await callScript(base, "a02", {
      action: "propose", caseId: "02", requestId: crypto.randomUUID(), revision: rev02,
      stage: "progress", evidenceId: "demo-direct", condition: "顾问席位直发", wording: "我会跟进您本案的材料核对。",
    });
    expect(advPost.status).toBe(200);
  } finally {
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      worker.kill();
      await once(worker, "exit");
    }
    platform.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
