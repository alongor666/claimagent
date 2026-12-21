import { fork, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachGracefulShutdown, beginDrain, createDrainGuardMiddleware,
  DEFAULT_SQLITE_BUSY_TIMEOUT_MS, isDraining, registerShutdownCleanup,
  resetDrainForTest, resolveSqliteBusyTimeoutMs,
} from "../src/shutdown";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const tmpDirs: string[] = [];
const mkTmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); tmpDirs.push(d); return d; };
const freePort = async () => {
  const s = http.createServer(); s.listen(0, "127.0.0.1"); await once(s, "listening");
  const { port } = s.address() as AddressInfo; await new Promise((r) => s.close(r)); return port;
};
afterEach(() => {
  resetDrainForTest();
  for (const k of ["CLAIM_SQLITE_BUSY_TIMEOUT_MS", "CLAIM_V3_CONFIG", "CLAIM_V3_SCRIPT_CONFIG", "CLAIM_V3_SCRIPT_DEMO_DIRECT", "CLAIM_V3_EXPERIENCE_BATCH"]) delete process.env[k];
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe("优雅停机与 SQLite 锁超时治理 (#392)", () => {
  it("resolveSqliteBusyTimeoutMs 默认 2000 且仅接受 500..4000 整数覆盖", () => {
    expect(resolveSqliteBusyTimeoutMs()).toBe(DEFAULT_SQLITE_BUSY_TIMEOUT_MS);
    for (const [raw, want] of [["500", 500], ["1500", 1500], ["4000", 4000], ["499", 2000], ["4001", 2000], ["1200.5", 2000], ["abc", 2000], ["", 2000]] as const) {
      process.env.CLAIM_SQLITE_BUSY_TIMEOUT_MS = raw;
      expect(resolveSqliteBusyTimeoutMs()).toBe(want);
    }
  });

  it("排空期写请求返 503 SERVICE_DRAINING，health 返 503 draining:true，钩子可注销并按序关闭", async () => {
    const app = express(); app.use(createDrainGuardMiddleware());
    app.get("/api/health", (_req, res) => { const d = isDraining(); res.status(d ? 503 : 200).json({ ok: !d, ...(d ? { draining: true } : {}) }); });
    app.post("/api/ping", (_req, res) => res.json({ ok: true }));
    const server = http.createServer(app); server.listen(0, "127.0.0.1"); await once(server, "listening");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, order: string[] = [];
    registerShutdownCleanup(() => order.push("removed"))(); registerShutdownCleanup(() => order.push("cleanup"));
    const prev = new Set(process.listeners("SIGTERM"));
    // Vitest 默认 forks 池使 worker 的 process.connected=true，进程内单测须跳过断开 IPC
    const detach = attachGracefulShutdown({ server, closeDbs: () => order.push(`closeDb:${server.listening}`), deadlineMs: 500, disconnectIpc: false });
    try {
      expect((await fetch(`${url}/api/health`)).status).toBe(200); beginDrain();
      const post = await fetch(`${url}/api/ping`, { method: "POST" });
      expect(post.status).toBe(503); expect(post.headers.get("connection")).toBe("close");
      expect(await post.json()).toEqual({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
      const health = await fetch(`${url}/api/health`);
      expect(health.status).toBe(503); expect(await health.json()).toMatchObject({ ok: false, draining: true });
      process.listeners("SIGTERM").find((fn) => !prev.has(fn))!("SIGTERM"); await once(server, "close");
      expect(order).toEqual(["cleanup", "closeDb:false"]);
    } finally { detach(); }
  });

  it("排空期 GET /api/journeys/:roomId 不写 group_v3_seen，advisorScriptDesk 零写事务直查", async () => {
    const dir = mkTmp("claim-drain-read-"), dbPath = path.join(dir, "t.db"), sock = path.join(dir, "a.sock"), cfg = path.join(dir, "v3.json"), scfg = path.join(dir, "sc.json");
    const authSrv = http.createServer((_req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ success: true, data: { tokenType: "session", mustChangePassword: false, username: "syn-adj" } })); });
    authSrv.listen(sock); await once(authSrv, "listening");
    const session = { socketPath: sock, path: "/api/auth/me", cookie: "sid" }, now = Date.now(), batch = "syn-b1", seat = sha("syn-adj");
    fs.writeFileSync(cfg, JSON.stringify({ batch, session, seats: [{ packId: "01", customer: "syn-cust", adjuster: "syn-adj", simulate: "customer" }] }), { mode: 0o600 });
    const raw = JSON.stringify({ batch, generation: 1, notBefore: now - 60_000, expiresAt: now + 600_000, session, configuredBy: sha("c"), reviewer: sha("r"), roles: { business: sha("b"), compliance: sha("co"), publisher: sha("p") }, cases: [{ id: "01", organization: sha("o"), proposer: sha("pr"), seat }] });
    fs.writeFileSync(scfg, raw, { mode: 0o600 });
    fs.writeFileSync(`${scfg}.review.json`, JSON.stringify({ approvalRef: "REF-SYN-0001", reviewedBy: sha("r"), reviewedAt: now - 1000, policyDigest: sha(raw) }), { mode: 0o600 });
    const prevDb = process.env.DB_PATH, prevEnv = process.env.CLAIM_ENV;
    Object.assign(process.env, { DB_PATH: dbPath, CLAIM_ENV: "demo", CLAIM_SQLITE_BUSY_TIMEOUT_MS: "500", CLAIM_V3_CONFIG: cfg, CLAIM_V3_SCRIPT_CONFIG: scfg, CLAIM_V3_EXPERIENCE_BATCH: batch });
    vi.resetModules();
    const storeMod = await import("../src/store"), grpStore = await import("../src/group/store"), shMod = await import("../src/shutdown");
    const { createGroupRouter } = await import("../src/group/router"), { advisorScriptDesk } = await import("../src/group/v3-script-route");
    storeMod.initStore(); grpStore.initGroupStore();
    expect(Number((storeMod.getDb().prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout)).toBe(500);
    const app = express(); app.use(createGroupRouter({ issueTicket: () => "", notifyRoom: () => {}, disconnectRole: () => {}, close: () => {} }));
    const srv = http.createServer(app); srv.listen(0, "127.0.0.1"); await once(srv, "listening");
    const origin = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, lockDb = new DatabaseSync(dbPath);
    try {
      const { room_id: roomId } = storeMod.getDb().prepare("SELECT room_id FROM group_v3_rooms WHERE batch=? AND pack_id='01'").get(batch) as { room_id: string };
      const st = JSON.parse((storeMod.getDb().prepare("SELECT state_json FROM group_journeys WHERE room_id=?").get(roomId) as { state_json: string }).state_json); st.events.push({ key: "joined", role: "customer", at: now });
      storeMod.getDb().prepare("UPDATE group_journeys SET state_json=? WHERE room_id=?").run(JSON.stringify(st), roomId);
      const headers = { authorization: `Bearer ${grpStore.issueRoleToken(roomId, "adjuster", "合成顾问").token}`, cookie: "sid=syn" };
      shMod.beginDrain();
      const r1 = await fetch(`${origin}/api/journeys/${roomId}`, { headers }); expect(r1.status).toBe(200); expect((await r1.json()).joined).toBe(true);
      expect(Number((storeMod.getDb().prepare("SELECT COUNT(*) AS c FROM group_v3_seen").get() as { c: number }).c)).toBe(0);
      lockDb.exec("BEGIN IMMEDIATE;");
      expect(advisorScriptDesk(roomId, seat, batch)).toBe("01");
      expect(Number((storeMod.getDb().prepare("SELECT COUNT(*) AS c FROM domain_events").get() as { c: number }).c)).toBe(0);
      shMod.resetDrainForTest();
      expect(advisorScriptDesk(roomId, seat, batch)).toBeUndefined();
      lockDb.exec("ROLLBACK;");
      expect((await fetch(`${origin}/api/journeys/${roomId}`, { headers })).status).toBe(200);
      expect(Number((storeMod.getDb().prepare("SELECT COUNT(*) AS c FROM group_v3_seen").get() as { c: number }).c)).toBe(1);
    } finally {
      try { lockDb.exec("ROLLBACK;"); } catch {} lockDb.close();
      srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)); await new Promise((r) => authSrv.close(r));
      storeMod.closeStore(); storeMod.closeStore();
      if (prevDb === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = prevDb;
      if (prevEnv === undefined) delete process.env.CLAIM_ENV; else process.env.CLAIM_ENV = prevEnv;
    }
  }, 15_000);
  it("真实子进程 server.ts 在外部写锁竞争下收到 SIGTERM 于 4500ms 内 exitCode=0 退出且库完整", async () => {
    const dir = mkTmp("claim-sigterm-lock-"), dbPath = path.join(dir, "srv.db"), port = await freePort();
    const proc = spawn(path.resolve("node_modules/.bin/tsx"), ["src/server.ts"], { env: { ...process.env, PORT: String(port), DB_PATH: dbPath, CLAIM_ENV: "demo", CLAIM_SQLITE_BUSY_TIMEOUT_MS: "2000" }, stdio: "pipe" });
    await expect.poll(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/health`)).status; } catch { return 0; } }, { timeout: 10_000 }).toBe(200);
    const lockDb = new DatabaseSync(dbPath); lockDb.exec("BEGIN IMMEDIATE;");
    const t0 = Date.now(); proc.kill("SIGTERM");
    const [code] = await once(proc, "exit") as [number | null]; const elapsed = Date.now() - t0;
    lockDb.exec("ROLLBACK;"); lockDb.close();
    console.info(`[graceful-shutdown] SIGTERM under BEGIN IMMEDIATE exitCode=${code} elapsedMs=${elapsed}`);
    expect(code).toBe(0); expect(elapsed).toBeLessThan(4500);
    const checkDb = new DatabaseSync(dbPath);
    try { expect((checkDb.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check).toBe("ok"); } finally { checkDb.close(); }
  }, 20_000);

  it("fork IPC 子进程（注册 disconnect 监听）收到 SIGTERM 于 2000ms 内 exitCode=0 干净退出", async () => {
    const dir = mkTmp("claim-sigterm-ipc-"), dbPath = path.join(dir, "srv.db"), port = await freePort();
    const preload = `data:text/javascript,${encodeURIComponent('process.on("disconnect", () => process.exit());')}`;
    const proc = fork(path.resolve("src/server.ts"), [], {
      execArgv: ["--import", "tsx", "--import", preload],
      env: { ...process.env, PORT: String(port), DB_PATH: dbPath, CLAIM_ENV: "demo" },
      silent: true,
    });
    try {
      await expect.poll(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/health`)).status; } catch { return 0; } }, { timeout: 10_000 }).toBe(200);
      expect(proc.connected).toBe(true);
      const t0 = Date.now();
      proc.kill("SIGTERM");
      const [code, signal] = await once(proc, "exit") as [number | null, NodeJS.Signals | null];
      const elapsed = Date.now() - t0;
      console.info(`[graceful-shutdown] fork IPC SIGTERM exitCode=${code} signal=${signal} elapsedMs=${elapsed}`);
      expect(code).toBe(0);
      expect(signal).toBeNull();
      expect(elapsed).toBeLessThan(2000);
    } finally {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
    }
  }, 15_000);
});
