import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GroupRealtimeHub } from "../src/group/realtime";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("../src/group/v3-access-identity", async () => ({
  ...await vi.importActual<typeof import("../src/group/v3-access-identity")>("../src/group/v3-access-identity"),
  resolveIdentity: async (_: unknown, cookie?: string) => cookie?.split("=")[1] ?? null,
}));

const demo = Array.from({ length: 10 }, (_, i) => {
  const packId = String(i + 1).padStart(2, "0");
  return { packId, customer: "c" + packId, adjuster: "a" + packId };
});
const dir = mkdtempSync(join(tmpdir(), "v3-cases-"));
const path = join(dir, "seats.json");
let appStore: typeof import("../src/store");
let group: typeof import("../src/group/store");
let createGroupRouter: typeof import("../src/group/router").createGroupRouter;

beforeAll(async () => {
  vi.stubEnv("DB_PATH", ":memory:");
  appStore = await import("../src/store");
  appStore.initStore();
  group = await import("../src/group/store");
  group.initGroupStore();
  createGroupRouter = (await import("../src/group/router")).createGroupRouter;
});
afterAll(() => {
  appStore.getDb().close();
  rmSync(dir, { recursive: true });
  vi.unstubAllEnvs();
});

type Seat = typeof demo[number] & { simulate?: "adjuster" };
function app(batch: string, seats: Seat[] | undefined) {
  if (seats) {
    writeFileSync(path, JSON.stringify({ batch, seats, session: {
      socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example",
    } }));
  }
  vi.stubEnv("CLAIM_V3_CONFIG", seats ? path : undefined);
  const hub = { issueTicket: () => "test-ticket", notifyRoom() {}, disconnectRole() {}, close() {} } satisfies GroupRealtimeHub;
  return express().use(createGroupRouter(hub));
}

type Options = { token?: string; body?: object; status?: number };
type Call = (who: string, route: string, options?: Options) => Promise<any>;
async function verify(batch: string, seats: Seat[] | undefined, work: (call: Call) => Promise<void>) {
  const server = app(batch, seats).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/";
  const call: Call = async (who, route, { token = "", body, status = 200 } = {}) => {
    const response = await fetch(base + route, {
      method: body ? "POST" : "GET",
      headers: { "X-Claim-Token": token, cookie: "example=" + who, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status, route).toBe(status);
    if (response.headers.get("content-type") === "image/png") return Buffer.from(await response.arrayBuffer());
    return response.json();
  };
  try { await work(call); } finally { server.close(); }
}

describe("V3 合成席位和旧群隔离", () => {
  it("只向本机平台核验指定会话，未改初始密码、非登录票据和无效响应一律拒绝", async () => {
    const { resolveIdentity, validPlatformSession } = await vi.importActual<typeof import("../src/group/v3-access-identity")>(
      "../src/group/v3-access-identity",
    );
    const seen: string[] = [];
    const socketPath = process.platform === "win32"
      ? "\\\\.\\pipe\\v3-" + crypto.randomUUID() : join(dir, "identity.sock");
    const session = { socketPath, path: "/identity", cookie: "example" };
    expect(validPlatformSession(session)).toBe(true);
    expect(validPlatformSession({ ...session, cookie: undefined })).toBe(false);
    expect(validPlatformSession({ ...session, socketPath: "relative" })).toBe(false);
    const platform = createServer((request, response) => {
      const cookie = request.headers.cookie;
      seen.push(cookie ?? "");
      if (cookie === "example=expired") return void response.writeHead(401).end();
      if (cookie === "example=broken") return void response.end("...");
      response.end(JSON.stringify({ success: true, data: {
        username: "synthetic", tokenType: cookie === "example=grant" ? "grant" : "session",
        mustChangePassword: cookie === "example=first",
      } }));
    }).listen(socketPath);
    await once(platform, "listening");
    try {
      expect(await resolveIdentity(session, "other=demo")).toBeNull();
      expect(await resolveIdentity(session, "other=ignored; example=valid; tail=test")).toBe("synthetic");
      expect(seen).toEqual(["example=valid"]);
      for (const kind of ["first", "grant", "expired"]) {
        expect(await resolveIdentity(session, "example=" + kind)).toBeNull();
      }
      await expect(resolveIdentity(session, "example=broken")).rejects.toThrow("无效");
    } finally {
      platform.close();
      await once(platform, "close");
    }
  });

  it("校验配置，不允许双角色身份或重复席位", () => {
    expect(() => app("bad", [])).toThrow();
    expect(() => app("bad", [...demo.slice(0, 9), demo[0]])).toThrow();
    expect(() => app("bad", demo.map(row => ({ ...row, customer: row.adjuster })))).toThrow();
  });

  it("十组独立，平台身份与角色双重校验，旧路径不泄漏或增发凭据", async () => {
    await verify("parallel", demo, async call => {
      await call("", "v3/rooms", { status: 401 });
      await call("unused", "v3/rooms", { status: 403 });
      await call("c01", "v3/quality", { status: 403 });
      const ids = new Set();
      for (const { customer, adjuster, packId } of demo) {
        const { rooms } = await call(customer, "v3/rooms");
        expect(rooms).toHaveLength(1);
        expect(rooms[0]).toMatchObject({ role: "customer", packId });
        const { roomId } = rooms[0];
        ids.add(roomId);
        expect((await call(adjuster, "v3/rooms")).rooms).toMatchObject([{ roomId, role: "adjuster" }]);
      }
      expect(ids.size).toBe(10);
      expect((await call("a01", "rooms")).rooms).toHaveLength(0);
      const { roomId } = (await call("c01", "v3/rooms")).rooms[0];
      const session = "v3/rooms/" + roomId + "/session";
      await call("c02", session, { body: {}, status: 403 });
      const account = await call("c01", session, { body: { role: "adjuster" } });
      expect(account.role).toBe("customer");
      expect(account).not.toHaveProperty("joinCode");
      const { token } = account;
      const journey = "journeys/" + roomId;
      await call("", journey, { token, status: 401 });
      await call("a01", journey, { token, status: 403 });
      await call("c02", "ws-ticket", { token, body: {}, status: 403 });
      await call("c02", "rooms/" + roomId + "/media/placeholder", { token, status: 403 });
      await call("c01", "rooms/" + roomId + "/tokens/rotate", { token, body: {}, status: 409 });
      const { joinCode } = group.listRoomTokens(roomId).find(t => !t.revokedAt)!;
      await call("c01", "join", { body: { joinCode }, status: 401 });
      const report = appStore.getDb().prepare("SELECT report_id FROM group_journeys WHERE room_id=?").get(roomId);
      await call("a01", "journeys", { body: { requestId: report?.report_id }, status: 403 });
      await call("a01", "journeys", { body: { packId: "01" }, status: 403 });
      await call("c01", journey, { token });
      const { token: staff } = await call("a01", session, { body: {} });
      const act = (who: string, token: string, action: string) => call(who, journey + "/actions", {
        token, body: { action, requestId: crypto.randomUUID() },
      });
      await act("c01", token, "contacted");
      await act("a01", staff, "groupCreated");
      await act("c01", token, "joined");
      await call("a01", journey, { token: staff });
      await call("c01", journey + "/talk", { token, body: { text: "请问我的案件进度", requestId: crypto.randomUUID() } });
      const quality = await call("a01", "v3/quality");
      expect(quality.cases).toMatchObject([{ roomId, packId: "01" }]);
      expect(Object.keys(quality.cases[0]).sort()).toEqual([
        "roomId", "packId", "title", "events", "escalations", "standIn", "feedback", "ratings", "answerStats", "promises",
      ].sort());
      expect(quality.cases[0]).not.toHaveProperty("messages");
      for (const event of quality.cases[0].events) {
        expect(Object.keys(event).every(key => ["key", "at", "simulatedBy"].includes(key))).toBe(true);
      }
      const unread = (await call("a01", "v3/rooms")).rooms[0].unread;
      // 顾问只看到客户问题与进度回答，知识和规则两张卡在专门的视图中。
      expect(unread).toBe(2);
      expect(quality.asOf).toEqual(expect.any(Number));
      expect((await call("a01", journey + "?peek=1", { token: staff })).roomId).toBe(roomId);
      expect((await call("a01", "v3/rooms")).rooms[0].unread).toBe(unread);
      await call("a01", journey, { token: staff });
      expect((await call("a01", "v3/rooms")).rooms[0].unread).toBe(0);
      const staffAction = (body: object) => call("a01", journey + "/actions", {
        token: staff, body: { ...body, requestId: crypto.randomUUID() },
      });
      await staffAction({ action: "firstReply", note: "我来核对查勘安排。" });
      const promised = await staffAction({ action: "promise", seconds: 60 });
      const { dueAt } = promised.promises[0];
      const clock = vi.spyOn(Date, "now").mockReturnValue(dueAt - 1);
      try {
        expect((await call("a01", "v3/rooms")).rooms[0].urgent).toBe(false);
        clock.mockReturnValue(dueAt);
        expect((await call("a01", "v3/rooms")).rooms[0].urgent).toBe(true);
        expect((await call("c01", "v3/rooms")).rooms[0].urgent).toBe(false);
        await staffAction({ action: "fulfillPromise", message: "我正在核对查勘安排。", dueAt });
        expect((await call("a01", "v3/rooms")).rooms[0].urgent).toBe(false);
      } finally {
        clock.mockRestore();
      }
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
      const image = group.saveMedia({ roomId, uploaderRole: "customer", buffer: png });
      group.appendMessage({ roomId, senderRole: "customer", senderName: "合成客户", mediaIds: [image.id] });
      const media = "rooms/" + roomId + "/media/" + image.id;
      expect(await call("c01", media, { token })).toEqual(png);
      expect(await call("a01", media, { token: staff })).toEqual(png);
      await call("a02", media, { token: staff, status: 403 });
      await call("c02", journey + "/talk", { token, body: { text: "越权不应成功" }, status: 403 });
      await call("a01", "rooms/" + roomId + "/snapshot", { token: staff, status: 409 });
      await call("a01", "rooms/" + roomId + "/messages", { token: staff, body: {}, status: 409 });
      await call("a01", "rooms/" + roomId + "/tokens/revoke", { token: staff, body: {}, status: 409 });
      const legacy = await call("a01", "journeys", { status: 201, body: {
        scenario: "quick", requestId: crypto.randomUUID(), safe: true, injury: false, drivable: true, rescue: false,
      } });
      const legacyToken = legacy.adjuster.token;
      await call("a01", journey, { token: legacyToken, status: 403 });
      await call("a01", media, { token: legacyToken, status: 403 });
      expect((await call("a01", "rooms")).rooms.map((r: { id: string }) => r.id)).toEqual([legacy.roomId]);
      await call("a01", "journeys/" + legacy.roomId, { token: legacyToken });
      await call("a01", "join", { body: { joinCode: legacy.customer.joinCode } });
    });
  });

  it("重启保留成员、真人登录停止代演，转派撤销原顾问，配置未启用时关闭新群访问", async () => {
    let old = "";
    let roomId = "";
    const simulated: Seat[] = demo.map(row => ({ ...row, simulate: "adjuster" }));
    await verify("shared", simulated, async call => {
      roomId = (await call("a02", "v3/rooms")).rooms[0].roomId;
      expect((await call("a02", "v3/quality")).cases[0].standIn).toBe("adjuster");
      old = (await call("a02", "v3/rooms/" + roomId + "/session", { body: {} })).token;
      expect((await call("a02", "v3/quality")).cases[0].standIn).toBeNull();
    });
    await verify("shared", simulated, async call => {
      expect((await call("a02", "journeys/" + roomId, { token: old })).standIn).toBeNull();
    });
    const shared = demo.map(row => ({ ...row, adjuster: "a01" }));
    await verify("shared", shared, async call => {
      const { rooms } = await call("a01", "v3/rooms");
      expect(rooms).toHaveLength(10);
      expect(rooms[1].roomId).toBe(roomId);
      await call("a02", "v3/rooms", { status: 403 });
      await call("a01", "journeys/" + roomId, { token: old, status: 401 });
      old = (await call("a01", "v3/rooms/" + roomId + "/session", { body: {} })).token;
    });
    await verify("shared", undefined, async call => {
      await call("a01", "v3/rooms", { status: 503 });
      await call("a01", "journeys/" + roomId, { token: old, status: 401 });
    });
    expect(() => app("shared", shared.map(row => ({ ...row, customer: "other" + row.customer })))).toThrow("更换客户");
  });

  it("移除席位、恢复席位和切换批次，旧凭据不可复用，历史不能被列出或接管", async () => {
    let room = "";
    let token = "";
    await verify("batchA", demo, async call => {
      room = (await call("a01", "v3/rooms")).rooms[0].roomId;
      token = (await call("a01", "v3/rooms/" + room + "/session", { body: {} })).token;
    });
    await verify("batchA", demo.slice(1), async call => {
      await call("c01", "v3/rooms", { status: 403 });
      await call("a01", "v3/rooms/" + room + "/session", { body: {}, status: 403 });
      await call("a01", "session", { token, status: 401 });
      expect((await call("c02", "v3/rooms")).rooms).toHaveLength(1);
    });
    await verify("batchA", demo, async call => {
      await call("a01", "journeys/" + room, { token, status: 401 });
      token = (await call("a01", "v3/rooms/" + room + "/session", { body: {} })).token;
    });
    await verify("batchB", demo, async call => {
      expect((await call("a01", "v3/rooms")).rooms[0].roomId).not.toBe(room);
      await call("a01", "v3/rooms/" + room + "/session", { body: {}, status: 403 });
      await call("a01", "ws-ticket", { token, body: {}, status: 401 });
      expect((await call("a01", "rooms")).rooms.map((r: { id: string }) => r.id)).not.toContain(room);
    });
  });
});
