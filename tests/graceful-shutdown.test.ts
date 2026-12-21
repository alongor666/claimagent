import { fork, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { rm } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlanRouter } from "../src/plan";
import planFields from "../src/plan-fields.json";
import {
  attachGracefulShutdown, beginDrain, createDrainGuardMiddleware,
  DEFAULT_SQLITE_BUSY_TIMEOUT_MS, isDraining, registerShutdownCleanup,
  resetDrainForTest, resolveSqliteBusyTimeoutMs,
} from "../src/shutdown";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const tmpDirs: string[] = [];
const mkTmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); tmpDirs.push(d); return d; };
const makeSocketPath = (dir: string, name: string) =>
  process.platform === "win32"
    ? `\\\\.\\pipe\\claimagent-drain-${name}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
    : path.join(dir, `${name}.sock`);
const baseChildEnv = (overrides: Record<string, string>) => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.CLAIM_PLAN_CONFIG;
  delete env.CLAIM_PLAN_DB;
  delete env.CLAIM_V3_CONFIG;
  return { ...env, PORT: "0", CLAIM_ENV: "demo", ...overrides };
};
const waitForListeningPort = (proc: ChildProcess, timeoutMs = 15_000) =>
  new Promise<number>((resolve, reject) => {
    let out = "";
    let err = "";
    const cleanup = () => {
      clearTimeout(timer);
      proc.stdout?.off("data", onData);
      proc.stderr?.off("data", onErr);
      proc.off("exit", onExit);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`等待服务监听超时\nstdout: ${out}\nstderr: ${err}`));
    }, timeoutMs);
    const onData = (chunk: Buffer) => {
      out += chunk.toString("utf8");
      const match = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (match) { cleanup(); resolve(Number(match[1])); }
    };
    const onErr = (chunk: Buffer) => { err += chunk.toString("utf8"); };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup();
      reject(new Error(`子进程提前退出 code=${code} signal=${signal}\nstdout: ${out}\nstderr: ${err}`));
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onErr);
    proc.on("exit", onExit);
  });
const closeServer = async (srv: http.Server | undefined) => {
  if (!srv) return;
  srv.closeAllConnections?.();
  if (srv.listening) await new Promise((r) => srv.close(r));
};
const waitExitWithTimeout = async (proc: ChildProcess, timeoutMs = 8000): Promise<[number | null, NodeJS.Signals | null]> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      once(proc, "exit") as Promise<[number | null, NodeJS.Signals | null]>,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`等待子进程退出超时 (${timeoutMs}ms)`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};
const stopChild = async (proc: ChildProcess | undefined) => {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  proc.kill("SIGKILL");
  await waitExitWithTimeout(proc, 5000).catch(() => {});
};
const removeDirsWithDeadline = async (dirs: string[], budgetMs: number) => {
  const deadline = Date.now() + budgetMs;
  const errors: unknown[] = [];
  for (const dir of dirs) {
    let lastErr: unknown;
    let removed = false;
    while (true) {
      try {
        await rm(dir, { recursive: true, force: true, maxRetries: 0 });
        removed = true;
        break;
      } catch (err) {
        lastErr = err;
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await new Promise((r) => setTimeout(r, Math.min(100, remaining)));
      }
    }
    if (!removed && lastErr !== undefined) errors.push(lastErr);
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, "清理临时目录失败");
};

afterEach(async () => {
  resetDrainForTest();
  for (const k of ["CLAIM_SQLITE_BUSY_TIMEOUT_MS", "CLAIM_V3_CONFIG", "CLAIM_V3_SCRIPT_CONFIG", "CLAIM_V3_SCRIPT_DEMO_DIRECT", "CLAIM_V3_EXPERIENCE_BATCH"]) delete process.env[k];
  const pending = tmpDirs.splice(0).reverse();
  await removeDirsWithDeadline(pending, 6000);
}, 20_000);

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
    const server = http.createServer(app);
    const prevExit = process.exitCode;
    let detach: (() => void) | undefined;
    try {
      server.listen(0, "127.0.0.1"); await once(server, "listening");
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, order: string[] = [];
      registerShutdownCleanup(() => order.push("removed"))(); registerShutdownCleanup(() => order.push("cleanup"));
      const prev = new Set(process.listeners("SIGTERM"));
      // Vitest 默认 forks 池使 worker 的 process.connected=true，进程内单测须跳过断开 IPC
      detach = attachGracefulShutdown({
        server,
        closeDbs: () => order.push(`closeDb:${server.listening}`),
        deadlineMs: 500,
        disconnectIpc: false,
        exitOnSafetyTimeout: false,
      });
      expect((await fetch(`${url}/api/health`)).status).toBe(200); beginDrain();
      const post = await fetch(`${url}/api/ping`, { method: "POST" });
      expect(post.status).toBe(503); expect(post.headers.get("connection")).toBe("close");
      expect(post.headers.get("cache-control")).toBe("no-store");
      expect(await post.json()).toEqual({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
      const health = await fetch(`${url}/api/health`);
      expect(health.status).toBe(503); expect(await health.json()).toMatchObject({ ok: false, draining: true });
      process.listeners("SIGTERM").find((fn) => !prev.has(fn))!("SIGTERM"); await once(server, "close");
      expect(order).toEqual(["cleanup", "closeDb:false"]);
    } finally {
      detach?.();
      await closeServer(server);
      process.exitCode = prevExit;
    }
  });

  it("P1: 客户端提前断开且进入停机后，已受理方案提交仍等待上游回执落盘再关库", async () => {
    const dir = mkTmp("claim-plan-inflight-");
    const dbPath = path.join(dir, "plan.db");
    const fieldIds = Object.fromEntries(planFields.map((f, i) => [f.key, `fSyn${i}`]));
    const example = Object.fromEntries(planFields.filter((f) => f.required).map((f) => [f.key, "【合成】方案内容"]));
    const config = {
      tableUrl: "https://doc.weixin.qq.com/smartsheet/example",
      webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/wedoc/smartsheet/webhook?key=example",
      fieldIds,
      nameOptions: ["示例管家", "自拟名字"],
      session: { socketPath: makeSocketPath(dir, "plan"), path: "/session", cookie: "sid" },
    };

    const prevExit = process.exitCode;
    let planDb: DatabaseSync | undefined;
    let verifyDb: DatabaseSync | undefined;
    let server: http.Server | undefined;
    let verifyServer: http.Server | undefined;
    let detach: (() => void) | undefined;
    let releaseUpstream!: (response: Response) => void;
    let markStarted!: () => void;
    const upstreamStarted = new Promise<void>((resolve) => { markStarted = resolve; });
    const send = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => {
      releaseUpstream = resolve;
      markStarted();
    }));

    try {
      planDb = new DatabaseSync(dbPath);
      const app = express();
      app.use("/demos/example/plan", createPlanRouter({
        db: planDb,
        config,
        identity: async () => "syn-plan-user",
        send,
      }));
      server = http.createServer(app);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as AddressInfo).port;

      const events: string[] = [];
      const prev = new Set(process.listeners("SIGTERM"));
      detach = attachGracefulShutdown({
        server,
        closeDbs: () => {
          events.push("closeDb");
          planDb?.close();
          planDb = undefined;
        },
        deadlineMs: 3000,
        disconnectIpc: false,
        exitOnSafetyTimeout: false,
      });

      const requestId = randomUUID();
      const body = JSON.stringify({ ...example, requestId });
      const req = http.request({
        host: "127.0.0.1",
        port,
        path: "/demos/example/plan/api/submit",
        method: "POST",
        headers: { cookie: "sid=syn", "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      });
      req.on("error", () => {});
      req.end(body);
      await upstreamStarted;

      // 客户端在收到上游确认前断开连接，并触发停机信号
      req.destroy();
      process.listeners("SIGTERM").find((fn) => !prev.has(fn))!("SIGTERM");
      await once(server, "close");
      await new Promise((r) => setTimeout(r, 80));
      expect(events).toEqual([]);

      releaseUpstream(Response.json({ errcode: 0, add_records: [{ record_id: "rec-syn-1" }] }));
      await expect.poll(() => events, { timeout: 2000 }).toEqual(["closeDb"]);

      resetDrainForTest();
      verifyDb = new DatabaseSync(dbPath);
      const row = verifyDb.prepare("SELECT record_id FROM plan_submissions WHERE id = ?").get(requestId.toLowerCase()) as { record_id: string | null } | undefined;
      expect(row?.record_id).toBe("rec-syn-1");

      const verifyApp = express();
      verifyApp.use("/demos/example/plan", createPlanRouter({
        db: verifyDb,
        config,
        identity: async () => "syn-plan-user",
        send,
      }));
      verifyServer = http.createServer(verifyApp);
      verifyServer.listen(0, "127.0.0.1");
      await once(verifyServer, "listening");
      const retry = await fetch(`http://127.0.0.1:${(verifyServer.address() as AddressInfo).port}/demos/example/plan/api/submit`, {
        method: "POST",
        headers: { cookie: "sid=syn", "content-type": "application/json" },
        body,
      });
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ status: "written", receipt: requestId.toLowerCase() });
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      detach?.();
      await closeServer(verifyServer);
      await closeServer(server);
      try { verifyDb?.close(); } catch {}
      try { planDb?.close(); } catch {}
      process.exitCode = prevExit;
    }
  }, 15_000);

  it("P1 迟到确认 A: deadlineMs < confirmAt < safetyTimeoutMs 时 DB 未提前关闭且直接落库 exitCode=0", async () => {
    const dir = mkTmp("claim-plan-late-a-");
    const dbPath = path.join(dir, "plan.db");
    const receiptSpoolPath = `${dbPath}.receipts.ndjson`;
    const fieldIds = Object.fromEntries(planFields.map((f, i) => [f.key, `fSyn${i}`]));
    const example = Object.fromEntries(planFields.filter((f) => f.required).map((f) => [f.key, "【合成】方案内容"]));
    const config = {
      tableUrl: "https://doc.weixin.qq.com/smartsheet/example",
      webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/wedoc/smartsheet/webhook?key=example",
      fieldIds,
      nameOptions: ["示例管家", "自拟名字"],
      session: { socketPath: makeSocketPath(dir, "plan-a"), path: "/session", cookie: "sid" },
    };

    const prevExit = process.exitCode;
    let planDb: DatabaseSync | undefined;
    let verifyDb: DatabaseSync | undefined;
    let server: http.Server | undefined;
    let detach: (() => void) | undefined;
    let releaseUpstream!: (response: Response) => void;
    let markStarted!: () => void;
    const upstreamStarted = new Promise<void>((resolve) => { markStarted = resolve; });
    const send = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => {
      releaseUpstream = resolve;
      markStarted();
    }));

    try {
      process.exitCode = undefined;
      planDb = new DatabaseSync(dbPath);
      const app = express();
      app.use("/demos/example/plan", createPlanRouter({
        db: planDb,
        config,
        identity: async () => "syn-plan-user",
        send,
        receiptSpoolPath,
      }));
      server = http.createServer(app);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as AddressInfo).port;

      const events: string[] = [];
      const prev = new Set(process.listeners("SIGTERM"));
      detach = attachGracefulShutdown({
        server,
        closeDbs: () => {
          events.push("closeDb");
          planDb?.close();
          planDb = undefined;
        },
        deadlineMs: 80,
        safetyTimeoutMs: 400,
        disconnectIpc: false,
        exitOnSafetyTimeout: false,
      });

      const requestId = randomUUID();
      const body = JSON.stringify({ ...example, requestId });
      const req = http.request({
        host: "127.0.0.1",
        port,
        path: "/demos/example/plan/api/submit",
        method: "POST",
        headers: { cookie: "sid=syn", "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      });
      req.on("error", () => {});
      req.end(body);
      await upstreamStarted;

      req.destroy();
      const tSig = Date.now();
      process.listeners("SIGTERM").find((fn) => !prev.has(fn))!("SIGTERM");
      await once(server, "close");

      // 超过 deadlineMs (80ms) 但未到 safetyTimeoutMs (400ms)，DB 仍应打开
      await new Promise((r) => setTimeout(r, Math.max(0, 120 - (Date.now() - tSig))));
      expect(events).toEqual([]);

      await new Promise((r) => setTimeout(r, Math.max(0, 180 - (Date.now() - tSig))));
      releaseUpstream(Response.json({ errcode: 0, add_records: [{ record_id: "rec-mid-1" }] }));
      await expect.poll(() => events, { timeout: 2000 }).toEqual(["closeDb"]);
      expect(process.exitCode).toBe(0);
      expect(fs.existsSync(receiptSpoolPath)).toBe(false);

      verifyDb = new DatabaseSync(dbPath);
      const row = verifyDb.prepare("SELECT record_id FROM plan_submissions WHERE id = ?").get(requestId.toLowerCase()) as { record_id: string | null } | undefined;
      expect(row?.record_id).toBe("rec-mid-1");
    } finally {
      detach?.();
      await closeServer(server);
      try { verifyDb?.close(); } catch {}
      try { planDb?.close(); } catch {}
      process.exitCode = prevExit;
    }
  }, 15_000);

  it("P1 迟到确认 B: 超 safetyTimeoutMs 关库后置 exitCode=1，迟到回执落盘 spool 并于重启重放清除", async () => {
    const dir = mkTmp("claim-plan-late-b-");
    const dbPath = path.join(dir, "plan.db");
    const receiptSpoolPath = `${dbPath}.receipts.ndjson`;
    const fieldIds = Object.fromEntries(planFields.map((f, i) => [f.key, `fSyn${i}`]));
    const example = Object.fromEntries(planFields.filter((f) => f.required).map((f) => [f.key, "【合成】方案内容"]));
    const config = {
      tableUrl: "https://doc.weixin.qq.com/smartsheet/example",
      webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/wedoc/smartsheet/webhook?key=example",
      fieldIds,
      nameOptions: ["示例管家", "自拟名字"],
      session: { socketPath: makeSocketPath(dir, "plan-b"), path: "/session", cookie: "sid" },
    };

    const prevExit = process.exitCode;
    let planDb: DatabaseSync | undefined;
    let verifyDb: DatabaseSync | undefined;
    let server: http.Server | undefined;
    let verifyServer: http.Server | undefined;
    let detach: (() => void) | undefined;
    let releaseUpstream!: (response: Response) => void;
    let markStarted!: () => void;
    const upstreamStarted = new Promise<void>((resolve) => { markStarted = resolve; });
    const send = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => {
      releaseUpstream = resolve;
      markStarted();
    }));

    try {
      process.exitCode = undefined;
      planDb = new DatabaseSync(dbPath);
      const app = express();
      app.use("/demos/example/plan", createPlanRouter({
        db: planDb,
        config,
        identity: async () => "syn-plan-user",
        send,
        receiptSpoolPath,
      }));
      server = http.createServer(app);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as AddressInfo).port;

      const events: string[] = [];
      const prev = new Set(process.listeners("SIGTERM"));
      detach = attachGracefulShutdown({
        server,
        closeDbs: () => {
          events.push("closeDb");
          planDb?.close();
          planDb = undefined;
        },
        deadlineMs: 40,
        safetyTimeoutMs: 120,
        disconnectIpc: false,
        exitOnSafetyTimeout: false,
      });

      const requestId = randomUUID();
      const body = JSON.stringify({ ...example, requestId });
      const req = http.request({
        host: "127.0.0.1",
        port,
        path: "/demos/example/plan/api/submit",
        method: "POST",
        headers: { cookie: "sid=syn", "content-type": "application/json", "content-length": Buffer.byteLength(body) },
      });
      req.on("error", () => {});
      req.end(body);
      await upstreamStarted;

      req.destroy();
      const tSig = Date.now();
      process.listeners("SIGTERM").find((fn) => !prev.has(fn))!("SIGTERM");
      await expect.poll(() => events, { timeout: 2000 }).toEqual(["closeDb"]);
      expect(process.exitCode).toBe(1);

      await new Promise((r) => setTimeout(r, Math.max(0, 200 - (Date.now() - tSig))));
      releaseUpstream(Response.json({ errcode: 0, add_records: [{ record_id: "rec-late-spool-1" }] }));
      await expect.poll(() => fs.existsSync(receiptSpoolPath), { timeout: 2000 }).toBe(true);
      expect(fs.readFileSync(receiptSpoolPath, "utf8")).toContain("rec-late-spool-1");

      resetDrainForTest();
      verifyDb = new DatabaseSync(dbPath);
      const verifyApp = express();
      verifyApp.use("/demos/example/plan", createPlanRouter({
        db: verifyDb,
        config,
        identity: async () => "syn-plan-user",
        send,
        receiptSpoolPath,
      }));
      expect(fs.existsSync(receiptSpoolPath)).toBe(false);
      const row = verifyDb.prepare("SELECT record_id FROM plan_submissions WHERE id = ?").get(requestId.toLowerCase()) as { record_id: string | null } | undefined;
      expect(row?.record_id).toBe("rec-late-spool-1");

      verifyServer = http.createServer(verifyApp);
      verifyServer.listen(0, "127.0.0.1");
      await once(verifyServer, "listening");
      const retry = await fetch(`http://127.0.0.1:${(verifyServer.address() as AddressInfo).port}/demos/example/plan/api/submit`, {
        method: "POST",
        headers: { cookie: "sid=syn", "content-type": "application/json" },
        body,
      });
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ status: "written", receipt: requestId.toLowerCase() });
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      detach?.();
      await closeServer(verifyServer);
      await closeServer(server);
      try { verifyDb?.close(); } catch {}
      try { planDb?.close(); } catch {}
      process.exitCode = prevExit;
    }
  }, 15_000);

  it("POST /api/submit 鉴权异步期间进入排空时在占位前返回 503 SERVICE_DRAINING 且零写入零外发", async () => {
    const db = new DatabaseSync(":memory:");
    const fieldIds = Object.fromEntries(planFields.map((f, i) => [f.key, `fSyn${i}`]));
    const example = Object.fromEntries(planFields.filter((f) => f.required).map((f) => [f.key, "【合成】方案内容"]));
    const config = {
      tableUrl: "https://doc.weixin.qq.com/smartsheet/example",
      webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/wedoc/smartsheet/webhook?key=example",
      fieldIds,
      nameOptions: ["示例管家", "自拟名字"],
      session: { socketPath: "/tmp/example.sock", path: "/session", cookie: "sid" },
    };
    const send = vi.fn<typeof fetch>();
    let markAuthStarted!: () => void;
    let releaseAuth!: (account: string | null) => void;
    const authStarted = new Promise<void>((resolve) => { markAuthStarted = resolve; });
    let server: http.Server | undefined;
    try {
      const app = express();
      app.use("/demos/example/plan", createPlanRouter({
        db,
        config,
        identity: () => new Promise<string | null>((resolve) => {
          releaseAuth = resolve;
          markAuthStarted();
        }),
        send,
      }));
      server = http.createServer(app);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as AddressInfo).port;
      const pending = fetch(`http://127.0.0.1:${port}/demos/example/plan/api/submit`, {
        method: "POST",
        headers: { cookie: "sid=syn", "content-type": "application/json" },
        body: JSON.stringify({ ...example, requestId: randomUUID() }),
      });
      await authStarted;
      beginDrain();
      releaseAuth("syn-plan-user");
      const res = await pending;
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
      expect(Number((db.prepare("SELECT COUNT(*) AS c FROM plan_submissions").get() as { c: number }).c)).toBe(0);
      expect(send).not.toHaveBeenCalled();
    } finally {
      await closeServer(server);
      db.close();
    }
  });

  it("排空期 GET /api/journeys/:roomId 不写 group_v3_seen，advisorScriptDesk 返 undefined，scriptQuality 返 503", async () => {
    const dir = mkTmp("claim-drain-read-");
    const dbPath = path.join(dir, "t.db");
    const sock = makeSocketPath(dir, "a");
    const cfg = path.join(dir, "v3.json");
    const scfg = path.join(dir, "sc.json");
    const prevDb = process.env.DB_PATH, prevEnv = process.env.CLAIM_ENV;
    let authSrv: http.Server | undefined;
    let srv: http.Server | undefined;
    let lockDb: DatabaseSync | undefined;
    let storeMod: typeof import("../src/store") | undefined;

    try {
      authSrv = http.createServer((_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ success: true, data: { tokenType: "session", mustChangePassword: false, username: "syn-adj" } }));
      });
      authSrv.listen(sock); await once(authSrv, "listening");
      const session = { socketPath: sock, path: "/api/auth/me", cookie: "sid" }, now = Date.now(), batch = "syn-b1", seat = sha("syn-adj");
      fs.writeFileSync(cfg, JSON.stringify({ batch, session, seats: [{ packId: "01", customer: "syn-cust", adjuster: "syn-adj", simulate: "customer" }] }), { mode: 0o600 });
      const writePolicy = (generation: number, disabled = false) => {
        const raw = JSON.stringify({
          batch, generation, ...(disabled ? { disabled: true } : {}),
          notBefore: now - 60_000, expiresAt: now + 600_000, session,
          configuredBy: sha("c"), reviewer: sha("r"),
          roles: { business: sha("b"), compliance: sha("co"), publisher: sha("p") },
          cases: [{ id: "01", organization: sha("o"), proposer: sha("pr"), seat }],
        });
        fs.writeFileSync(scfg, raw, { mode: 0o600 });
        fs.writeFileSync(`${scfg}.review.json`, JSON.stringify({ approvalRef: `REF-SYN-000${generation}`, reviewedBy: sha("r"), reviewedAt: now - 1000, policyDigest: sha(raw) }), { mode: 0o600 });
      };
      writePolicy(1);
      Object.assign(process.env, { DB_PATH: dbPath, CLAIM_ENV: "demo", CLAIM_SQLITE_BUSY_TIMEOUT_MS: "500", CLAIM_V3_CONFIG: cfg, CLAIM_V3_SCRIPT_CONFIG: scfg, CLAIM_V3_EXPERIENCE_BATCH: batch });
      vi.resetModules();
      storeMod = await import("../src/store");
      const grpStore = await import("../src/group/store"), shMod = await import("../src/shutdown");
      const { openCoreStores } = await import("../src/core/ports");
      const { createGroupRouter } = await import("../src/group/router"), { advisorScriptDesk } = await import("../src/group/v3-script-route");
      storeMod.initStore(); grpStore.initGroupStore(); openCoreStores(storeMod.getDb());
      expect(Number((storeMod.getDb().prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout)).toBe(500);
      const app = express(); app.use(createGroupRouter({ issueTicket: () => "", notifyRoom: () => {}, disconnectRole: () => {}, close: () => {} }));
      srv = http.createServer(app); srv.listen(0, "127.0.0.1"); await once(srv, "listening");
      const origin = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      lockDb = new DatabaseSync(dbPath);

      const { room_id: roomId } = storeMod.getDb().prepare("SELECT room_id FROM group_v3_rooms WHERE batch=? AND pack_id='01'").get(batch) as { room_id: string };
      const st = JSON.parse((storeMod.getDb().prepare("SELECT state_json FROM group_journeys WHERE room_id=?").get(roomId) as { state_json: string }).state_json);
      st.events.push({ key: "joined", role: "customer", at: now });
      storeMod.getDb().prepare("UPDATE group_journeys SET state_json=? WHERE room_id=?").run(JSON.stringify(st), roomId);
      const headers = { authorization: `Bearer ${grpStore.issueRoleToken(roomId, "adjuster", "合成顾问").token}`, cookie: "sid=syn" };

      // 模拟历史上曾生效并随后撤权，磁盘残留旧策略文件
      expect(advisorScriptDesk(roomId, seat, batch)).toBe("01");
      writePolicy(2, true);
      expect(advisorScriptDesk(roomId, seat, batch)).toBeUndefined();
      const eventsAfterRevoke = Number((storeMod.getDb().prepare("SELECT COUNT(*) AS c FROM domain_events").get() as { c: number }).c);
      expect(eventsAfterRevoke).toBeGreaterThan(0);
      writePolicy(1, false);

      shMod.beginDrain();
      lockDb.exec("BEGIN IMMEDIATE;");
      const r1 = await fetch(`${origin}/api/journeys/${roomId}`, { headers });
      expect(r1.status).toBe(200);
      const snap = await r1.json();
      expect(snap.joined).toBe(true);
      expect(snap.scriptDesk).toBeUndefined();
      expect(Number((storeMod.getDb().prepare("SELECT COUNT(*) AS c FROM group_v3_seen").get() as { c: number }).c)).toBe(0);
      expect(advisorScriptDesk(roomId, seat, batch)).toBeUndefined();
      expect(Number((storeMod.getDb().prepare("SELECT COUNT(*) AS c FROM domain_events").get() as { c: number }).c)).toBe(eventsAfterRevoke);

      const scriptGet = await fetch(`${origin}/api/v3/quality?view=script`, {
        headers: { cookie: "sid=syn", "x-claim-platform-mode": "regular" },
      });
      expect(scriptGet.status).toBe(503);
      expect(await scriptGet.json()).toEqual({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
      const scriptHead = await fetch(`${origin}/api/v3/quality?view=script`, {
        method: "HEAD",
        headers: { cookie: "sid=syn", "x-claim-platform-mode": "regular" },
      });
      expect(scriptHead.status).toBe(503);

      shMod.resetDrainForTest();
      lockDb.exec("ROLLBACK;");
      expect((await fetch(`${origin}/api/journeys/${roomId}`, { headers })).status).toBe(200);
      expect(Number((storeMod.getDb().prepare("SELECT COUNT(*) AS c FROM group_v3_seen").get() as { c: number }).c)).toBe(1);
    } finally {
      try { lockDb?.exec("ROLLBACK;"); } catch {}
      try { lockDb?.close(); } catch {}
      await closeServer(srv);
      await closeServer(authSrv);
      storeMod?.closeStore();
      storeMod?.closeStore();
      if (prevDb === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = prevDb;
      if (prevEnv === undefined) delete process.env.CLAIM_ENV; else process.env.CLAIM_ENV = prevEnv;
    }
  }, 15_000);

  it.skipIf(process.platform === "win32")("真实子进程 server.ts 在外部写锁竞争下收到 SIGTERM 于 4500ms 内 exitCode=0 退出且库完整", async () => {
    const dir = mkTmp("claim-sigterm-lock-");
    const dbPath = path.join(dir, "srv.db");
    let proc: ChildProcess | undefined;
    let lockDb: DatabaseSync | undefined;
    let checkDb: DatabaseSync | undefined;
    try {
      proc = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
        env: baseChildEnv({ DB_PATH: dbPath, CLAIM_SQLITE_BUSY_TIMEOUT_MS: "2000" }),
        stdio: "pipe",
      });
      const port = await waitForListeningPort(proc);
      await expect.poll(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/health`)).status; } catch { return 0; } }, { timeout: 10_000 }).toBe(200);
      lockDb = new DatabaseSync(dbPath);
      lockDb.exec("BEGIN IMMEDIATE;");
      const pendingWrite = fetch(`http://127.0.0.1:${port}/demos/chat/api/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenarioKey: "C-DAY-001" }),
      }).catch(() => null);
      await new Promise((r) => setTimeout(r, 80));
      const t0 = Date.now();
      proc.kill("SIGTERM");
      const [code] = await waitExitWithTimeout(proc, 8000);
      const elapsed = Date.now() - t0;
      await pendingWrite;
      console.info(`[graceful-shutdown] SIGTERM under BEGIN IMMEDIATE exitCode=${code} elapsedMs=${elapsed}`);
      expect(code).toBe(0);
      expect(elapsed).toBeLessThan(4500);
      lockDb.exec("ROLLBACK;");
      lockDb.close();
      lockDb = undefined;
      checkDb = new DatabaseSync(dbPath);
      expect((checkDb.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check).toBe("ok");
    } finally {
      await stopChild(proc);
      try { lockDb?.exec("ROLLBACK;"); } catch {}
      try { lockDb?.close(); } catch {}
      try { checkDb?.close(); } catch {}
    }
  }, 20_000);

  it.skipIf(process.platform === "win32")("fork IPC 子进程（注册 disconnect 监听）收到 SIGTERM 于 2000ms 内 exitCode=0 干净退出", async () => {
    const dir = mkTmp("claim-sigterm-ipc-");
    const dbPath = path.join(dir, "srv.db");
    const preload = `data:text/javascript,${encodeURIComponent('process.on("disconnect", () => process.exit());')}`;
    let proc: ChildProcess | undefined;
    try {
      proc = fork(path.resolve("src/server.ts"), [], {
        execArgv: ["--import", "tsx", "--import", preload],
        env: baseChildEnv({ DB_PATH: dbPath }),
        silent: true,
      });
      const port = await waitForListeningPort(proc);
      await expect.poll(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/health`)).status; } catch { return 0; } }, { timeout: 10_000 }).toBe(200);
      expect(proc.connected).toBe(true);
      const t0 = Date.now();
      proc.kill("SIGTERM");
      const [code, signal] = await waitExitWithTimeout(proc, 8000);
      const elapsed = Date.now() - t0;
      console.info(`[graceful-shutdown] fork IPC SIGTERM exitCode=${code} signal=${signal} elapsedMs=${elapsed}`);
      expect(code).toBe(0);
      expect(signal).toBeNull();
      expect(elapsed).toBeLessThan(2000);
    } finally {
      await stopChild(proc);
    }
  }, 15_000);

  it.skipIf(process.platform === "win32")("P2-3: 活跃句柄残留时 safetyTimer 不被 finish 取消，到期仍收尾退出", async () => {
    const script = [
      'import http from "node:http";',
      'import { attachGracefulShutdown } from "./src/shutdown.ts";',
      'const server = http.createServer((_req, res) => res.end("ok"));',
      'const keeper = setInterval(() => {}, 1000);',
      'void keeper;',
      'attachGracefulShutdown({ server, closeDbs: () => {}, deadlineMs: 300, safetyTimeoutMs: 600, disconnectIpc: false });',
      'server.listen(0, "127.0.0.1", () => console.log("READY"));',
    ].join("\n");
    let proc: ChildProcess | undefined;
    try {
      proc = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
        env: baseChildEnv({}),
        stdio: "pipe",
      });
      await new Promise<void>((resolve, reject) => {
        let out = "";
        let err = "";
        const timer = setTimeout(() => { cleanup(); reject(new Error(`等待子进程就绪超时\nstdout:${out}\nstderr:${err}`)); }, 10_000);
        const onData = (chunk: Buffer) => { out += chunk.toString("utf8"); if (out.includes("READY")) { cleanup(); resolve(); } };
        const onErr = (chunk: Buffer) => { err += chunk.toString("utf8"); };
        const onExit = (code: number | null, signal: NodeJS.Signals | null) => { cleanup(); reject(new Error(`子进程提前退出 code=${code} signal=${signal}\nstderr:${err}`)); };
        const cleanup = () => { clearTimeout(timer); proc?.stdout?.off("data", onData); proc?.stderr?.off("data", onErr); proc?.off("exit", onExit); };
        proc?.stdout?.on("data", onData);
        proc?.stderr?.on("data", onErr);
        proc?.on("exit", onExit);
      });
      const t0 = Date.now();
      proc.kill("SIGTERM");
      const [code, signal] = await waitExitWithTimeout(proc, 8000);
      const elapsed = Date.now() - t0;
      console.info(`[graceful-shutdown] safetyTimer exitCode=${code} signal=${signal} elapsedMs=${elapsed}`);
      expect(code).toBe(0);
      expect(signal).toBeNull();
      expect(elapsed).toBeGreaterThanOrEqual(500);
      expect(elapsed).toBeLessThan(2500);
    } finally {
      await stopChild(proc);
    }
  }, 15_000);
});
