import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import express from "express";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupRealtimeHub } from "../src/group/realtime";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("../src/group/v3-access-identity", async () => ({
  ...(await vi.importActual<typeof import("../src/group/v3-access-identity")>("../src/group/v3-access-identity")),
  resolveIdentity: async (_: unknown, cookie?: string) => cookie?.split("=")[1] || null,
  resolveProjectIdentity: async (_: unknown, cookie?: string) => {
    const id = cookie?.split("=")[1];
    return id ? { subject: id, username: id } : null;
  },
}));

const dir = mkdtempSync(join(tmpdir(), "v3-pack-reopen-"));
const seatsPath = join(dir, "seats.json");
const managerPath = join(dir, "manager.json");
const stagePath = join(dir, "stage.json");
const sha = (name: string) => createHash("sha256").update(name).digest("hex");
const sock = join(dir, "mock.sock");

const batchConfig = {
  batch: "reopen-batch-01",
  session: { socketPath: sock, path: "/session", cookie: "demo" },
  seats: [
    { packId: "01", customers: ["c01", "c01b"], adjusters: ["a01", "a01b"] },
    { packId: "02", customers: ["c02", "c02b"], adjusters: ["a02", "a02b"] },
  ],
};

function writeConfigs(batch = batchConfig.batch, extra?: { singleCase?: boolean }) {
  const cfg = extra?.singleCase
    ? {
        batch,
        singleCaseRehearsal: true,
        stopAfterIntakeConfirmation: false,
        session: { socketPath: sock, path: "/session", cookie: "demo" },
        seats: [{ packId: "02", customer: "c02", adjuster: "a02" }],
      }
    : { ...batchConfig, batch };
  writeFileSync(seatsPath, JSON.stringify(cfg), { mode: 0o600 });
  writeFileSync(managerPath, JSON.stringify({
    batch,
    managerHashes: [sha("manager")],
    session: { socketPath: sock, path: "/session", cookie: "demo" },
  }), { mode: 0o600 });
  writeFileSync(stagePath, JSON.stringify({
    ownerSubjectHash: sha(JSON.stringify("owner")),
    session: { socketPath: sock, path: "/session", cookie: "demo" },
  }), { mode: 0o600 });
}

const trackedServers = new Set<Server>();
const closingServers = new Map<Server, Promise<void>>();
const trackedDbs = new Set<DatabaseSync>();
const closedDbs = new WeakSet<DatabaseSync>();

function trackDb<T extends DatabaseSync>(db: T): T {
  trackedDbs.add(db);
  return db;
}

function closeDbSafely(db: DatabaseSync): void {
  const isOpen = (db as { isOpen?: boolean }).isOpen;
  if (!closedDbs.has(db) && isOpen !== false) {
    closedDbs.add(db);
    db.close();
  }
  trackedDbs.delete(db);
}

function closeServerSafely(server: Server): Promise<void> {
  const inflight = closingServers.get(server);
  if (inflight) return inflight;
  const task = new Promise<void>((resolve, reject) => {
    if (!server.listening) {
      trackedServers.delete(server);
      resolve();
      return;
    }
    server.closeAllConnections?.();
    if (!server.listening) {
      trackedServers.delete(server);
      resolve();
      return;
    }
    server.close((err) => {
      trackedServers.delete(server);
      if (err && (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
        reject(err);
        return;
      }
      resolve();
    });
  }).finally(() => {
    closingServers.delete(server);
  });
  closingServers.set(server, task);
  return task;
}

async function cleanupTrackedResources(): Promise<void> {
  for (const server of [...trackedServers]) {
    await closeServerSafely(server);
  }
  for (const db of [...trackedDbs]) {
    closeDbSafely(db);
  }
}

async function bootServer(dbPath: string, notified: string[] = []) {
  vi.resetModules();
  vi.stubEnv("DB_PATH", dbPath);
  vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);
  vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
  vi.stubEnv("CLAIM_V4_LIVE_STAGE_CONFIG", stagePath);
  vi.stubEnv("CLAIM_ENV", "demo");
  vi.stubEnv("HOST", "127.0.0.1");

  const { initStore, getDb } = await import("../src/store");
  const { initGroupStore } = await import("../src/group/store");
  const { openCoreStores } = await import("../src/core/ports");
  const { createGroupRouter } = await import("../src/group/router");

  initStore();
  const db = trackDb(getDb());
  initGroupStore();
  openCoreStores(db);

  const realtime = { notifyRoom: (roomId: string) => notified.push(roomId) } as unknown as GroupRealtimeHub;
  const app = express();
  app.use(createGroupRouter(realtime));
  const server = createServer(app);
  trackedServers.add(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    db,
    close: async () => {
      try {
        await closeServerSafely(server);
      } finally {
        closeDbSafely(db);
      }
    },
  };
}

describe("ADR 0040 · 常驻十组按组归档旧案并同组新开一轮", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("CLAIM_V3_PACK_REOPEN_ENABLED", "1");
    writeConfigs();
  });

  afterEach(async () => {
    await cleanupTrackedResources();
  }, 30_000);

  afterAll(async () => {
    await cleanupTrackedResources();
    vi.unstubAllEnvs();
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 30_000);

  it("老库含表级 UNIQUE(batch, pack_id) 可幂等无损迁移为部分唯一索引", async () => {
    const dbPath = join(dir, `legacy-${randomUUID()}.db`);
    const sqlite = process.getBuiltinModule("node:sqlite") as { DatabaseSync: new (p: string) => DatabaseSync };
    const legacy = trackDb(new sqlite.DatabaseSync(dbPath));
    try {
      legacy.exec("PRAGMA foreign_keys = ON;");
      legacy.exec(`
        CREATE TABLE group_rooms (
          id TEXT PRIMARY KEY, case_id TEXT NOT NULL, title TEXT NOT NULL, scenario_key TEXT NOT NULL,
          track TEXT NOT NULL, stage TEXT NOT NULL, agent_mode TEXT NOT NULL, ai_mode TEXT NOT NULL,
          adjuster_name TEXT NOT NULL, customer_name TEXT NOT NULL, expected_eta TEXT NOT NULL,
          customer_wants_onsite INTEGER NOT NULL, consent_self_service INTEGER NOT NULL,
          assessment_approved INTEGER NOT NULL, formal_amount REAL, payout_sent INTEGER NOT NULL DEFAULT 0,
          loss_assessor_id TEXT NOT NULL, acceptor_id TEXT NOT NULL, acceptance_verified INTEGER NOT NULL DEFAULT 0,
          fuse_hours REAL NOT NULL DEFAULT 0, fuse_level TEXT NOT NULL DEFAULT 'none',
          prevented_loss REAL NOT NULL DEFAULT 0, finance_items_json TEXT NOT NULL,
          facts_json TEXT NOT NULL, decision_json TEXT NOT NULL, steps_json TEXT NOT NULL,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        );
        CREATE TABLE group_journeys (
          room_id TEXT PRIMARY KEY, report_id TEXT NOT NULL UNIQUE, state_json TEXT NOT NULL,
          FOREIGN KEY (room_id) REFERENCES group_rooms(id)
        );
        CREATE TABLE group_v3_rooms (
          room_id TEXT PRIMARY KEY REFERENCES group_journeys(room_id),
          batch TEXT NOT NULL, pack_id TEXT NOT NULL, customer TEXT NOT NULL, adjuster TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1, UNIQUE (batch, pack_id)
        );
        CREATE TABLE group_v3_room_members (
          room_id TEXT NOT NULL REFERENCES group_v3_rooms(room_id),
          role TEXT NOT NULL, actor TEXT NOT NULL, PRIMARY KEY (room_id, role, actor)
        );
        CREATE TABLE group_v3_seen (
          room_id TEXT NOT NULL REFERENCES group_v3_rooms(room_id),
          actor TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (room_id, actor)
        );
        INSERT INTO group_rooms VALUES (
          'RM-LEGACY02', 'SIM-LEGACY02', '旧 02 群', 'rephoto', 'self', 'intake', 'active', 'offline',
          '顾问', '客户', 'eta', 0, 0, 0, NULL, 0, 'l1', 'a1', 0, 0, 'none', 0,
          '[]', '{}', '{}', '[]', 1, 1
        );
        INSERT INTO group_journeys VALUES ('RM-LEGACY02', '00000000-0000-4000-8000-000000000001', '{}');
        INSERT INTO group_v3_rooms VALUES ('RM-LEGACY02', 'legacy-batch', '02', '${sha("c02")}', '${sha("a02")}', 1);
        INSERT INTO group_v3_room_members VALUES ('RM-LEGACY02', 'customer', '${sha("c02")}');
      `);
    } finally {
      closeDbSafely(legacy);
    }

    vi.resetModules();
    vi.stubEnv("DB_PATH", dbPath);
    const { initStore, getDb } = await import("../src/store");
    const { initGroupStore } = await import("../src/group/store");
    initStore();
    const db = trackDb(getDb());
    try {
      initGroupStore();
      // 再次执行验证幂等
      initGroupStore();

      const def = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='group_v3_rooms'").get() as { sql: string };
      expect(def.sql).not.toMatch(/UNIQUE\s*\(\s*batch\s*,\s*pack_id\s*\)/i);
      const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_group_v3_rooms_active_batch_pack'").get() as { sql: string };
      expect(idx.sql).toContain("WHERE active = 1");
      expect(db.prepare("SELECT room_id FROM group_v3_rooms WHERE room_id='RM-LEGACY02'").get()).toBeTruthy();
      expect(db.prepare("SELECT actor FROM group_v3_room_members WHERE room_id='RM-LEGACY02'").get()).toBeTruthy();
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      closeDbSafely(db);
    }
  }, 30_000);

  it("归档重开 02 组保留历史与 01 组、继承多席位、吊销旧令牌、重启不复活旧房、大屏与看板对齐", async () => {
    const dbPath = join(dir, `flow-${randomUUID()}.db`);
    const notified: string[] = [];
    const srv = await bootServer(dbPath, notified);
    try {
      const db = srv.db;
      const beforeRooms = db.prepare("SELECT room_id, pack_id, active FROM group_v3_rooms ORDER BY pack_id").all() as Array<{ room_id: string; pack_id: string; active: number }>;
      expect(beforeRooms).toHaveLength(2);
      const room01 = beforeRooms.find(r => r.pack_id === "01")!.room_id;
      const oldRoom02 = beforeRooms.find(r => r.pack_id === "02")!.room_id;

      // 让旧 02 房真实走完入群并发起转人工，确保经理看板重开前后可区分新旧房
      const { getJourney, applyJourneyHttpAction } = await import("../src/group/journey");
      expect(getJourney(oldRoom02)).toBeTruthy();
      await applyJourneyHttpAction(oldRoom02, "customer", { action: "contacted", requestId: randomUUID() });
      await applyJourneyHttpAction(oldRoom02, "adjuster", { action: "groupCreated", requestId: randomUUID() });
      await applyJourneyHttpAction(oldRoom02, "customer", { action: "joined", requestId: randomUUID() });
      await applyJourneyHttpAction(oldRoom02, "customer", { action: "human", requestId: randomUUID() });

      // 给旧 02 房签发会话令牌、写入历史消息与 pending 问答
      const { issueRoleToken, authenticateToken, appendMessage, createPendingQuestionResolution } = await import("../src/group/store");
      const { openDomainEvents } = await import("../src/core/domain-events");
      const oldToken = issueRoleToken(oldRoom02, "customer", "客户");
      const oldCaseId = String((db.prepare("SELECT case_id FROM group_rooms WHERE id=?").get(oldRoom02) as { case_id: string }).case_id);
      const oldMsg = appendMessage({
        roomId: oldRoom02,
        senderRole: "customer",
        senderName: "客户",
        senderStandIn: "real",
        visibility: "all",
        kind: "text",
        body: "旧轮次消息证据",
      });
      const oldEventId = "evt-" + randomUUID();
      openDomainEvents(db).append({
        eventId: oldEventId,
        caseId: oldCaseId,
        roomId: oldRoom02,
        type: "customer.message",
        source: "test",
        payloadJson: JSON.stringify({ messageId: oldMsg.message.id }),
        idempotencyKey: oldEventId,
        occurredAt: Date.now(),
        traceId: oldEventId,
      });
      createPendingQuestionResolution({
        roomId: oldRoom02,
        customerMessageId: oldMsg.message.id,
        domainEventId: oldEventId,
        questionExcerpt: "旧轮次提问",
        actorStandIn: "real",
      });

      // 经理看板可见 packReopenEnabled: true
      const mgrBefore = await fetch(`${srv.baseUrl}/api/v3/quality?view=manager`, {
        headers: { cookie: "demo=manager", "x-claim-platform-mode": "regular" },
      });
      expect(mgrBefore.status).toBe(200);
      const mgrBeforeJson = await mgrBefore.json() as { packReopenEnabled?: boolean; cases: Array<{ id: string; requestedAt: number | null }> };
      expect(mgrBeforeJson.packReopenEnabled).toBe(true);
      expect(mgrBeforeJson.cases.map(c => c.id)).toEqual(["01", "02"]);
      expect(mgrBeforeJson.cases.find(c => c.id === "02")!.requestedAt).not.toBeNull();

      // 执行按组重开
      const reqId = randomUUID();
      const reopenRes = await fetch(`${srv.baseUrl}/api/v3/quality?view=manager`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "demo=manager",
          "x-claim-platform-mode": "regular",
          "x-claim-reopen-pack": "1",
          "sec-fetch-site": "same-origin",
        },
        body: JSON.stringify({
          action: "reopen_pack",
          packId: "02",
          confirmPackId: "02",
          requestId: reqId,
          reason: "彩排复演首拍",
        }),
      });
      expect(reopenRes.status).toBe(201);
      const reopened = await reopenRes.json() as { roomId: string; previousRoomId: string; reused: boolean; caseId: string };
      expect(reopened.reused).toBe(false);
      expect(reopened.previousRoomId).toBe(oldRoom02);
      expect(reopened.roomId).not.toBe(oldRoom02);
      expect(notified).toContain(oldRoom02);

      // 幂等重放
      const replayRes = await fetch(`${srv.baseUrl}/api/v3/quality?view=manager`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "demo=manager",
          "x-claim-platform-mode": "regular",
          "x-claim-reopen-pack": "1",
        },
        body: JSON.stringify({ action: "reopen_pack", packId: "02", confirmPackId: "02", requestId: reqId }),
      });
      expect(replayRes.status).toBe(200);
      expect((await replayRes.json() as { roomId: string; reused: boolean })).toMatchObject({
        roomId: reopened.roomId,
        reused: true,
      });

      // 同 requestId 异 packId 返回 409
      const conflictRes = await fetch(`${srv.baseUrl}/api/v3/quality?view=manager`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "demo=manager",
          "x-claim-platform-mode": "regular",
          "x-claim-reopen-pack": "1",
        },
        body: JSON.stringify({ action: "reopen_pack", packId: "01", confirmPackId: "01", requestId: reqId }),
      });
      expect(conflictRes.status).toBe(409);

      // 旧房归档、令牌吊销、pending 问答过期、旧消息保留、01 组不变
      expect(db.prepare("SELECT active FROM group_v3_rooms WHERE room_id=?").get(oldRoom02)).toEqual({ active: 0 });
      expect(db.prepare("SELECT active FROM group_v3_rooms WHERE room_id=?").get(reopened.roomId)).toEqual({ active: 1 });
      expect(db.prepare("SELECT active FROM group_v3_rooms WHERE room_id=?").get(room01)).toEqual({ active: 1 });
      expect(db.prepare("SELECT COUNT(*) AS c FROM group_tokens WHERE room_id=? AND revoked_at IS NULL").get(oldRoom02)).toEqual({ c: 0 });
      expect(authenticateToken(oldToken.token)).toBeNull();
      expect(db.prepare("SELECT resolution_type, reason FROM group_question_resolutions WHERE room_id=?").get(oldRoom02)).toEqual({
        resolution_type: "expired",
        reason: "pack_reopened",
      });
      expect(db.prepare("SELECT body FROM group_messages WHERE id=?").get(oldMsg.message.id)).toEqual({ body: "旧轮次消息证据" });

      // 多席位成员完整继承
      const members = db.prepare("SELECT role, actor FROM group_v3_room_members WHERE room_id=? ORDER BY role, actor")
        .all(reopened.roomId) as Array<{ role: string; actor: string }>;
      expect(members).toHaveLength(4);
      expect(members.map(m => m.actor).sort()).toEqual([sha("c02"), sha("c02b"), sha("a02"), sha("a02b")].sort());

      // 大屏 sessions 去重且 snapshot 指向新房
      const sessionsRes = await fetch(`${srv.baseUrl}/api/v4/live-stage/sessions`, {
        headers: { cookie: "demo=owner", "x-claim-platform-mode": "regular" },
      });
      expect(sessionsRes.status).toBe(200);
      const sessionsJson = await sessionsRes.json() as { sessions: Array<{ id: string; cases: Array<{ pack: string }> }> };
      const current = sessionsJson.sessions.find(s => s.id === batchConfig.batch)!;
      expect(current.cases.map(c => c.pack)).toEqual(["01", "02"]);

      const snapRes = await fetch(`${srv.baseUrl}/api/v4/live-stage/snapshot?session=${batchConfig.batch}&pack=02`, {
        headers: { cookie: "demo=owner", "x-claim-platform-mode": "regular" },
      });
      expect(snapRes.status).toBe(200);
      const snapJson = await snapRes.json() as { active: boolean; mirror: { caseId: string } };
      expect(snapJson.active).toBe(true);
      expect(snapJson.mirror.caseId).toBe(reopened.caseId);

      // 经理看板仅聚合新 02 房与原 01 房（ADR 0014 不回传内部 caseId，通过旧房待办/事件隔离核验已切换至新房）
      const mgrAfter = await fetch(`${srv.baseUrl}/api/v3/quality?view=manager`, {
        headers: { cookie: "demo=manager", "x-claim-platform-mode": "regular" },
      });
      expect(mgrAfter.status).toBe(200);
      const mgrAfterJson = await mgrAfter.json() as { cases: Array<{ id: string; requestedAt: number | null; events: Array<{ key: string }> }> };
      expect(mgrAfterJson.cases.map(c => c.id)).toEqual(["01", "02"]);
      const fresh02 = mgrAfterJson.cases.find(c => c.id === "02")!;
      expect(fresh02.requestedAt).toBeNull();
      expect(fresh02.events.some(e => e.key === "photo")).toBe(false);

      await srv.close();

      // 模拟重启：新 02 房保持活跃，旧 02 房不得复活
      const restarted = await bootServer(dbPath);
      try {
        expect(restarted.db.prepare("SELECT active FROM group_v3_rooms WHERE room_id=?").get(oldRoom02)).toEqual({ active: 0 });
        expect(restarted.db.prepare("SELECT active FROM group_v3_rooms WHERE room_id=?").get(reopened.roomId)).toEqual({ active: 1 });
        expect(restarted.db.prepare("SELECT active FROM group_v3_rooms WHERE room_id=?").get(room01)).toEqual({ active: 1 });
      } finally {
        await restarted.close();
      }
    } finally {
      await srv.close();
    }
  }, 30_000);

  it("覆盖全部安全边界：prod/开关关闭/匿名/演练席位/体验态/缺头/未确认群号/单案模式", async () => {
    const dbPath = join(dir, `guards-${randomUUID()}.db`);
    const srv = await bootServer(dbPath);
    try {
      const post = (headers: Record<string, string>, body: Record<string, unknown>) =>
        fetch(`${srv.baseUrl}/api/v3/quality?view=manager`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        });
      const baseBody = { action: "reopen_pack", packId: "02", confirmPackId: "02", requestId: randomUUID() };
      const mgrHeaders = { cookie: "demo=manager", "x-claim-platform-mode": "regular", "x-claim-reopen-pack": "1" };

      expect((await post({ "x-claim-platform-mode": "regular", "x-claim-reopen-pack": "1" }, baseBody)).status).toBe(401);
      expect((await post({ cookie: "demo=c02", "x-claim-platform-mode": "regular", "x-claim-reopen-pack": "1" }, baseBody)).status).toBe(403);
      expect((await post({ cookie: "demo=a02", "x-claim-platform-mode": "regular", "x-claim-reopen-pack": "1" }, baseBody)).status).toBe(403);
      expect((await post({ cookie: "demo=manager", "x-claim-platform-mode": "experience", "x-claim-reopen-pack": "1" }, baseBody)).status).toBe(403);
      expect((await post({ cookie: "demo=manager", "x-claim-platform-mode": "regular" }, baseBody)).status).toBe(403);
      expect((await post(mgrHeaders, { ...baseBody, confirmPackId: "01" })).status).toBe(400);

      // 开关关闭 → 403 且 GET 不返回 packReopenEnabled
      vi.stubEnv("CLAIM_V3_PACK_REOPEN_ENABLED", "0");
      expect((await post(mgrHeaders, baseBody)).status).toBe(403);
      const disabledGet = await (await fetch(`${srv.baseUrl}/api/v3/quality?view=manager`, {
        headers: { cookie: "demo=manager", "x-claim-platform-mode": "regular" },
      })).json() as Record<string, unknown>;
      expect(disabledGet.packReopenEnabled).toBeUndefined();

      // prod 硬拒绝
      vi.stubEnv("CLAIM_V3_PACK_REOPEN_ENABLED", "1");
      vi.stubEnv("CLAIM_ENV", "prod");
      expect((await post(mgrHeaders, baseBody)).status).toBe(403);
    } finally {
      await srv.close();
    }

    // 单案模式硬拒绝
    const singleBatch = "single-guard-" + randomUUID().slice(0, 8);
    writeConfigs(singleBatch, { singleCase: true });
    const singleSrv = await bootServer(join(dir, `single-${randomUUID()}.db`));
    try {
      const res = await fetch(`${singleSrv.baseUrl}/api/v3/quality?view=manager`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "demo=manager",
          "x-claim-platform-mode": "regular",
          "x-claim-reopen-pack": "1",
        },
        body: JSON.stringify({ action: "reopen_pack", packId: "02", confirmPackId: "02", requestId: randomUUID() }),
      });
      expect(res.status).toBe(403);
    } finally {
      await singleSrv.close();
    }
  }, 30_000);
});
