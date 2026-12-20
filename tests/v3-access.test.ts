import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GroupRealtimeHub } from "../src/group/realtime";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
const identityProbe = vi.hoisted(() => ({ onResolve: undefined as undefined | (() => void) }));
vi.mock("../src/group/v3-access-identity", async () => ({
  ...await vi.importActual<typeof import("../src/group/v3-access-identity")>("../src/group/v3-access-identity"),
  resolveIdentity: async (_: unknown, cookie?: string) => {
    const hook = identityProbe.onResolve;
    identityProbe.onResolve = undefined;
    await Promise.resolve();
    hook?.();
    return cookie?.split("=")[1] || null;
  },
}));

const demo = Array.from({ length: 10 }, (_, i) => {
  const packId = String(i + 1).padStart(2, "0");
  return { packId, customer: "c" + packId, adjuster: "a" + packId };
});
const dir = mkdtempSync(join(tmpdir(), "v3-cases-"));
const path = join(dir, "seats.json");
const managerPath = join(dir, "manager.json");
const managerHash = (name: string) => createHash("sha256").update(name).digest("hex");
function enableRepairRecap(batch: string, pack: string) {
  writeFileSync(managerPath, JSON.stringify({ batch, managerHashes: [managerHash("manager")],
    mirrorAccess: { observerHashes: [managerHash("manager")], packs: [pack] },
    session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" },
  }), { mode: 0o600 });
  vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
}
function mockKnowledgeFetch(modelBase: string, respond: (init?: RequestInit) => Promise<Response>) {
  const nativeFetch = globalThis.fetch;
  return vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
    if (url === modelBase + "/chat/completions") return respond(init);
    if (typeof url === "string" && url.startsWith("http://127.0.0.1:")) return nativeFetch(url, init);
    return Promise.reject(new Error("合成验收禁止联网"));
  });
}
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

type Seat = {
  packId: string;
  customer?: string;
  adjuster?: string;
  customers?: string[];
  adjusters?: string[];
  simulate?: "customer" | "adjuster";
};
function app(batch: string, seats: Seat[] | undefined, proposalEngineEnabled = true, stopAfterIntakeConfirmation?: boolean) {
  if (seats) {
    writeFileSync(path, JSON.stringify({ batch, seats, stopAfterIntakeConfirmation, session: {
      socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example",
    } }));
  }
  vi.stubEnv("CLAIM_V3_CONFIG", seats ? path : undefined);
  const hub = { issueTicket: () => "test-ticket", notifyRoom() {}, disconnectRole() {}, close() {} } satisfies GroupRealtimeHub;
  return express().use(createGroupRouter(hub, { proposalEngineEnabled }));
}

type Options = { token?: string; body?: object; status?: number; managerMode?: string; improvementAction?: boolean };
type Call = (who: string, route: string, options?: Options) => Promise<any>;
async function verify(batch: string, seats: Seat[] | undefined, work: (call: Call) => Promise<void>, proposalEngineEnabled = true,
  stopAfterIntakeConfirmation?: boolean) {
  const server = app(batch, seats, proposalEngineEnabled, stopAfterIntakeConfirmation).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/";
  const call: Call = async (who, route, { token = "", body, status = 200, managerMode, improvementAction } = {}) => {
    const response = await fetch(base + route, {
      method: body ? "POST" : "GET",
      headers: { "X-Claim-Token": token, cookie: "example=" + who, "Content-Type": "application/json",
        ...(managerMode ? { "X-Claim-Platform-Mode": managerMode } : {}),
        ...(improvementAction ? { "X-Claim-Improvement": "1" } : {}) },
      body: JSON.stringify(body),
    });
    expect(response.status, route).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    if (response.headers.get("content-type") === "image/png") return Buffer.from(await response.arrayBuffer());
    return response.headers.get("content-type")?.includes("application/json") ? response.json() : response.text();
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
        ...(cookie === "example=unspecified" ? {} : { mustChangePassword: cookie === "example=first" }),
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
      expect(await resolveIdentity(session, "example=unspecified", true)).toBeNull();
      expect(await resolveIdentity(session, "example=valid", true)).toBe("synthetic");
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

  it.each([false, true])("同案入口只允许当前顾问审改并发送提案（转派 %s）", async transfer => {
    const batch = transfer ? "proposal-transfer" : "proposal-actions";
    const editedBody = "我正在核对本案查勘安排，有进展会及时同步。";
    let pending!: { roomId: string; staff: string; proposalId: string };
    await verify(batch, demo, async call => {
      const { roomId } = (await call("a01", "v3/rooms")).rooms[0];
      const session = `v3/rooms/${roomId}/session`;
      const { token: staff } = await call("a01", session, { body: {} });
      const { token: client } = await call("c01", session, { body: {} });
      const endpoint = `journeys/${roomId}`;
      const act = (who: string, token: string, action: string) => call(who, endpoint + "/actions", {
        token, body: { action, requestId: crypto.randomUUID() },
      });
      await act("c01", client, "contacted");
      await act("a01", staff, "groupCreated");
      await act("c01", client, "joined");
      await call("c01", endpoint + "/talk", {
        token: client, body: { text: "请问我的案件进度", requestId: crypto.randomUUID() },
      });
      const snapshot = await call("a01", endpoint, { token: staff });
      const { id: proposalId } = snapshot.proposals.find((proposal: { status: string }) => proposal.status === "pending");
      expect((await call("c01", endpoint, { token: client })).proposals).toBeUndefined();
      const body = {
        action: "resolveProposal", proposalId,
        resolution: { action: "edit_send", editedBody },
      };
      await call("", endpoint + "/proposals/" + proposalId + "/resolve", { token: staff, body: body.resolution, status: 401 });
      await call("", endpoint + "/actions", { token: staff, body, status: 401 });
      await call("a02", endpoint + "/actions", { token: staff, body, status: 403 });
      await call("c01", endpoint + "/actions", { token: client, body, status: 403 });
      await call("a01", endpoint + "/actions", {
        token: staff, body: { ...body, resolution: { action: "confirm_callback" } }, status: 400,
      });
      if (transfer) {
        pending = { roomId, staff, proposalId };
        return;
      }
      const result = await call("a01", endpoint + "/actions", { token: staff, body });
      expect(result).toMatchObject({ ok: true, snapshot: { roomId, role: "adjuster" }, sentMessageId: expect.any(String) });
      expect(result.proposal).toMatchObject({ id: proposalId, status: "edited_and_sent" });
    });
    if (!transfer) return;
    const reassigned = demo.map(row => row.packId === "01" ? { ...row, adjuster: "a11" } : row);
    await verify(batch, reassigned, async call => {
      const { roomId, staff, proposalId } = pending;
      const endpoint = `journeys/${roomId}`;
      const resolution = { action: "edit_send", editedBody };
      const body = { action: "resolveProposal", proposalId, resolution };
      await call("a01", endpoint, { token: staff, status: 401 });
      await call("a01", endpoint + "/actions", { token: staff, body, status: 401 });
      await call("a01", endpoint + "/proposals/" + proposalId + "/resolve", { token: staff, body: resolution, status: 401 });
      const session = `v3/rooms/${roomId}/session`;
      const { token } = await call("a11", session, { body: {} });
      const { token: client } = await call("c01", session, { body: {} });
      const deliveries = async () => (await call("c01", endpoint, { token: client })).messages
        .filter((message: { body: string }) => message.body === editedBody);
      expect(await deliveries()).toHaveLength(0);
      expect((await call("a11", endpoint, { token })).proposals).toContainEqual(
        expect.objectContaining({ id: proposalId, status: "pending" }),
      );
      const sent = await call("a11", endpoint + "/actions", { token, body });
      expect(sent.proposal).toMatchObject({ id: proposalId, status: "edited_and_sent" });
      expect(await deliveries()).toHaveLength(1);
    });
  });

  it("暂停提案后保留聊天、接管和消息留痕，既有提案不再发给客户", async () => {
    let endpoint = "";
    let roomId = "";
    let client = "";
    let staff = "";
    let proposalId = "";
    const batch = "proposal-pause";
    await verify(batch, demo, async call => {
      roomId = (await call("a01", "v3/rooms")).rooms[0].roomId;
      endpoint = `journeys/${roomId}`;
      const session = `v3/rooms/${roomId}/session`;
      ({ token: staff } = await call("a01", session, { body: {} }));
      ({ token: client } = await call("c01", session, { body: {} }));
      for (const [who, token, action] of [["c01", client, "contacted"], ["a01", staff, "groupCreated"], ["c01", client, "joined"]]) {
        await call(who, endpoint + "/actions", { token, body: { action, requestId: crypto.randomUUID() } });
      }
      await call("c01", endpoint + "/talk", {
        token: client, body: { text: "请问我的案件进度？", requestId: crypto.randomUUID() },
      });
      const snapshot = await call("a01", endpoint, { token: staff });
      proposalId = snapshot.proposals[0].id;
    });

    await verify(batch, demo, async call => {
      const reply = await call("a01", endpoint + "/actions", {
        token: staff, status: 409, body: { action: "resolveProposal", proposalId, resolution: { action: "approve" } },
      });
      expect(reply.code).toBe("PROPOSAL_ENGINE_PAUSED");
      const request = { text: "请帮我转人工", requestId: crypto.randomUUID() };
      for (let attempt = 0; attempt < 2; attempt++) {
        await call("c01", endpoint + "/talk", { token: client, body: request });
      }
      await call("a01", endpoint + "/actions", { token: staff, body: { action: "humanClaim", requestId: crypto.randomUUID() } });
      const manualReply = "您好，我已接手，马上核对查勘安排。";
      await call("a01", endpoint + "/actions", { token: staff, body: {
        action: "humanReply", note: manualReply, requestId: crypto.randomUUID(),
      } });
      const customerView = await call("c01", endpoint, { token: client });
      expect(customerView.messages).toContainEqual(expect.objectContaining({ body: manualReply }));
      const advisorView = await call("a01", endpoint, { token: staff });
      expect(advisorView.proposals).toEqual([expect.objectContaining({ id: proposalId, status: "pending" })]);
      const events = appStore.getDb().prepare("SELECT event_id FROM domain_events WHERE room_id = ? AND type = 'customer.message'").all(roomId);
      expect(events).toHaveLength(2);
    }, false);
  });

  it("合成演练中明确无人伤可继续对话，疑似伤情只发出一次人工接手并暂停对客自动回复", async () => {
    await verify("injury-clarification", demo, async call => {
      const { roomId } = (await call("a01", "v3/rooms")).rooms[0];
      const session = `v3/rooms/${roomId}/session`;
      const { token: staff } = await call("a01", session, { body: {} });
      const { token: client } = await call("c01", session, { body: {} });
      const endpoint = `journeys/${roomId}`;
      const act = (who: string, token: string, action: string, fields = {}) => call(who, endpoint + "/actions", {
        token, body: { action, requestId: crypto.randomUUID(), ...fields },
      });
      const talk = (text: string, requestId = crypto.randomUUID()) => call("c01", endpoint + "/talk", {
        token: client, body: { text, requestId },
      });
      await act("c01", client, "contacted");
      await act("a01", staff, "groupCreated");
      await act("c01", client, "joined");

      const hypothetical = await talk("如果真有人受伤再联系医院，现在车里车外都没伤。");
      expect(hypothetical.handover).toBe(false);
      const conditionalHyp = await talk("如果撞到人怎么办，请问现在进度怎么样？");
      expect(conditionalHyp.handover).toBe(false);
      const negatedTakeover = await talk("我不是要投诉，也不用转人工，只想查一下还要补什么资料？");
      expect(negatedTakeover.handover).toBe(false);
      const cleared = await talk("司机和乘客都没有受伤了，现在只想查询进度。");
      expect(cleared.handover).toBe(false);
      const clearedStaff = await call("a01", endpoint, { token: staff });
      expect(clearedStaff.proposals).not.toContainEqual(expect.objectContaining({ hitlLevel: "L3_TAKEOVER" }));
      const requestId = crypto.randomUUID();
      const text = "司机说没受伤，另一位乘客说头晕，不确定是不是受伤。";
      const waiting = await talk(text, requestId);
      expect(waiting.handover).toBe(true);
      expect(waiting.assigned).toBeNull();
      const retried = await talk(text, requestId);
      expect(retried.messages.filter((message: { card?: { type: string } }) => message.card?.type === "handover_notice"))
        .toHaveLength(1);
      const replies = (snapshot: typeof waiting) => snapshot.messages.filter((message: { senderRole: string }) =>
        message.senderRole === "agent");
      const afterQuestion = await talk("我的案件进度怎么样？");
      expect(replies(afterQuestion)).toEqual(replies(waiting));
      expect(afterQuestion.reportLine).toBe(cleared.reportLine);
      const internal = await call("a01", endpoint, { token: staff });
      expect(JSON.stringify(internal.messages)).toContain("请顾问按涉及人员核实现场情况");
      expect(JSON.stringify(afterQuestion.messages)).not.toContain("请顾问按涉及人员核实现场情况");

      await act("a01", staff, "humanClaim");
      const note = "我先核对查勘安排，再逐一核实现场情况。";
      await act("a01", staff, "humanReply", { note });
      expect((await call("c01", endpoint, { token: client })).messages).toContainEqual(expect.objectContaining({ body: note }));
    });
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

describe("实时管理视图", () => {
  const route = "v3/quality?view=manager";
  const normal = { managerMode: "regular" };
  const codename = "reviewer";
  const access = (batch: string, names: string[]) => writeFileSync(managerPath, JSON.stringify({
    batch, managerHashes: names.map(managerHash),
    session: { socketPath: join(dir, "platform.sock"), path: "/session", cookie: "example" },
  }), { mode: 0o600 });

  it("仅签收的十群允许指定经理整改，本案顾问可回填，撤权和跨批阻断写入", async () => {
    const batch = "improvement-pilot";
    const policyPath = join(dir, "improvement.json");
    const configurer = "configurer";
    const auditor = "auditor";
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    vi.stubEnv("CLAIM_V3_IMPROVEMENT_CONFIG", policyPath);
    access(batch, [codename, "viewer", configurer]);
    const approved = {
      batch, managerHash: managerHash(codename), configuredByHash: managerHash(configurer),
      reviewerHash: managerHash(auditor), expiresAt: Date.now() + 90 * 60_000,
    };
    const publish = (config = approved, sign = true) => {
      const source = JSON.stringify(config);
      writeFileSync(policyPath, source, { mode: 0o600 });
      if (sign) writeFileSync(policyPath + ".review.json", JSON.stringify({
        reviewedByHash: config.reviewerHash, approvalRef: "fixture-review",
        reviewedAt: Date.now(), policyDigest: managerHash(source),
      }), { mode: 0o600 });
    };
    publish();
    try {
      let proofId: string;
      await verify(batch, demo, async call => {
        const manager = () => call(codename, route, normal);
        const dossier = (who: string) => call(who, route, normal);
        expect((await manager()).improvements).toMatchObject({ canWrite: true, cases: Array(10).fill(expect.any(Object)) });
        expect((await dossier("viewer")).improvements.canWrite).toBe(false);
        const { rooms: [room] } = await call("c01", "v3/rooms");
        const { rooms: [other] } = await call("a02", "v3/rooms");
        const tokenFor = async (who: string, roomId: string) =>
          (await call(who, "v3/rooms/" + roomId + "/session", { body: {} })).token;
        const customer = await tokenFor("c01", room.roomId);
        const advisor = await tokenFor("a01", room.roomId);
        const another = await tokenFor("a02", other.roomId);
        const journey = "journeys/" + room.roomId;
        const act = (who: string, token: string, action: string, data = {}) => call(who, journey + "/actions", {
          token, body: { action, requestId: crypto.randomUUID(), ...data },
        });
        await act("c01", customer, "contacted");
        await act("a01", advisor, "groupCreated");
        await act("c01", customer, "joined");
        await act("a01", advisor, "firstReply", { note: "正在核查查勘进度，会告知下一步。" });
        const send = async (seconds: number) => {
          const snapshot = await act("a01", advisor, "promise", { seconds });
          const dueAt = snapshot.promises.find((row: { sentAt?: number }) => row.sentAt === undefined).dueAt;
          await act("a01", advisor, "fulfillPromise", { dueAt, message: "已核对查勘进度，下一步联系定损人员。" });
        };
        await send(60);
        const [{ evidence: [before] }] = (await manager()).improvements.cases;
        proofId = before.id;
        const register = (category: string, baselineId = before.id) => ({
          action: "register", requestId: crypto.randomUUID(), caseId: "01", category, evidenceId: before.id, baselineId, minutes: 10,
        });
        const change = (who: string, body: object, status = 200) =>
          call(who, route, { ...normal, improvementAction: true, body, status });
        const service = register("service");
        await call(codename, route, { ...normal, body: service, status: 403 });
        for (const actor of [configurer, auditor, "viewer", "c01", "a01"]) await change(actor, service, 403);
        await change(codename, { ...service, caseId: "02" }, 404);
        const pair = await Promise.all([change(codename, service), change(codename, service)]);
        expect(pair[0].id).toBe(pair[1].id);
        await change(codename, { ...service, minutes: 30 }, 409);
        const authority = await change(codename, register("authority"));
        const policy = await change(codename, register("policy"));
        expect((await manager()).improvements.cases[0].records).toHaveLength(3);
        const id = pair[0].id;
        await change(codename, { action: "review", caseId: "01", id, requestId: crypto.randomUUID() }, 409);
        const report = (id: string, evidenceId: string | null) => ({
          action: "reportImprovement", id, requestId: crypto.randomUUID(), evidenceId,
        });
        await call("a02", "journeys/" + other.roomId + "/actions", { token: another, body: report(id, null), status: 404 });
        await call("c01", journey + "/actions", { token: customer, body: report(id, null), status: 403 });
        expect(await call("c01", journey, { token: customer })).not.toHaveProperty("improvements");
        await call("a01", journey + "/actions", { token: advisor, body: report(id, before.id), status: 404 });
        await send(120);
        const second = (await call("a01", journey, { token: advisor })).improvements.evidence.at(-1);
        await act("a01", advisor, "reportImprovement", { id: authority.id, evidenceId: second.id });
        const review = (id: string) => change(codename, { action: "review", caseId: "01", id, requestId: crypto.randomUUID() });
        await review(authority.id);
        await act("a01", advisor, "reportImprovement", { id: policy.id, evidenceId: null });
        await review(policy.id);
        await send(60);
        const third = (await call("a01", journey, { token: advisor })).improvements.evidence.at(-1);
        await act("a01", advisor, "reportImprovement", { id, evidenceId: third.id });
        await review(id);
        const { records } = (await manager()).improvements.cases[0];
        expect(records.map(({ assessment }: { assessment: { outcome: string } }) => assessment.outcome))
          .toEqual(["已达标", "待取证", "待取证"]);
        expect(records[0].assessment).toMatchObject({
          deadlineMet: true,
          baseline: { numerator: 1, denominator: 1, evidenceId: before.id },
          followup: { numerator: 1, denominator: 1, evidenceId: third.id },
        });
        await act("a01", advisor, "reportImprovement", { id: authority.id, evidenceId: third.id });
        await review(authority.id);
        expect((await manager()).improvements.cases[0].records[1].assessment.outcome).toBe("跟进已核对，处置待核查");
        expect(JSON.stringify(records)).not.toContain(approved.managerHash);
        const late = await change(codename, register("service"));
        const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
        try {
          await send(60);
          const recent = (await call("a01", journey, { token: advisor })).improvements.evidence.at(-1);
          await act("a01", advisor, "reportImprovement", { id: late.id, evidenceId: recent.id });
          await review(late.id);
          expect((await manager()).improvements.cases[0].records.at(-1).assessment).toMatchObject({
            outcome: "未达标", deadlineMet: false, followup: { numerator: 1, denominator: 1 },
          });
          publish({ ...approved, expiresAt: approved.expiresAt + 1 }, false);
          expect(await manager()).not.toHaveProperty("improvements");
          await change(codename, register("service"), 403);
          publish({ ...approved, reviewerHash: approved.configuredByHash });
          await change(codename, register("service"), 403);
          publish({ ...approved, expiresAt: Date.now() - 1 });
          await change(codename, register("service"), 403);
          publish();
          access(batch, ["viewer"]);
          await change(codename, register("service"), 403);
        } finally {
          clock.mockRestore();
        }
      });
      const next = "improvement-pilot-next";
      vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", next);
      access(next, [codename]);
      await verify(next, demo, async call => {
        expect(await call(codename, route, normal)).not.toHaveProperty("improvements");
        publish({ ...approved, batch: next });
        expect((await call(codename, route, normal)).improvements.cases[0].records).toEqual([]);
        await call(codename, route, { ...normal, improvementAction: true, status: 404,
          body: { action: "register", category: "service", caseId: "01", minutes: 10,
            evidenceId: proofId, baselineId: null, requestId: crypto.randomUUID() } });
      });
    } finally {
      vi.stubEnv("CLAIM_V3_IMPROVEMENT_CONFIG", undefined);
    }
  });

  it("仅在获准十群中核对脱敏需求和同案客户逐条回执，撤权及关闭后恢复原投影", async () => {
    const batch = "experience-evidence";
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    access(batch, [codename]);
    const { applyJourneyAction } = await import("../src/group/journey");
    await verify(batch, demo, async call => {
      const { rooms: [room] } = await call("c01", "v3/rooms");
      const { rooms: [other] } = await call("c02", "v3/rooms");
      const { token: customer } = await call("c01", `v3/rooms/${room.roomId}/session`, { body: {} });
      const { token: otherCustomer } = await call("c02", `v3/rooms/${other.roomId}/session`, { body: {} });
      const { token: adjuster } = await call("a01", `v3/rooms/${room.roomId}/session`, { body: {} });
      const journey = `journeys/${room.roomId}`;
      const act = (role: "customer" | "adjuster", action: string, payload: object = {}) =>
        applyJourneyAction(room.roomId, role, { action, requestId: crypto.randomUUID(), ...payload });
      act("customer", "contacted");
      act("adjuster", "groupCreated");
      act("customer", "joined");
      act("adjuster", "firstReply", { note: "我负责核实查勘安排，再在群里回复下一步。" });
      const publicOnly = "进度怎么样，还缺哪些资料？合成私聊校验句";
      const body = { requestId: crypto.randomUUID(), text: publicOnly };
      await call("c01", journey + "/talk", { token: customer, body });
      const store = appStore.getDb();
      const firstObservation = store.prepare(`SELECT event_id, payload_json FROM domain_events
        WHERE room_id = ? AND type = 'v3-experience.observation'`).get(room.roomId) as { event_id: string; payload_json: string };
      expect(JSON.parse(firstObservation.payload_json)).toEqual({ labels: ["progress", "materials"], ruleVersion: 7 });
      store.prepare("UPDATE domain_events SET payload_json = json_remove(payload_json, '$.ruleVersion') WHERE event_id = ?")
        .run(firstObservation.event_id);
      await call("c01", journey + "/talk", { token: customer, body });
      await call("c01", journey + "/talk", { token: customer, body: { requestId: crypto.randomUUID(), text: "还缺哪些资料？" } });
      const payment = "我卡里怎么还没收到这笔钱？";
      await call("c01", journey + "/talk", { token: customer, body: { requestId: crypto.randomUUID(), text: payment } });
      act("adjuster", "promise", { seconds: 60 });
      const state = await call("c01", journey, { token: customer });
      act("adjuster", "fulfillPromise", { dueAt: state.promises[0].dueAt, message: "已核对查勘进度，下一步联系定损人员。" });
      const next = await call("c01", journey + "?peek=1", { token: customer });
      const [{ messageId }] = next.experienceTargets;
      const report = () => call(codename, route, normal);
      const initial = await report();
      expect(initial.experience.cases).toHaveLength(10);
      expect(initial.experience.totals).toMatchObject({ observationCoverage: { numerator: 1, denominator: 10 },
        feedbackRead: { numerator: 0, denominator: 1 } });
      expect(initial.experience.cases[0].needs).toContainEqual(expect.objectContaining({ label: "补传材料", followUps: 1 }));
      expect(initial.experience.cases[0].needs).toContainEqual(expect.objectContaining({ label: "赔款与账单", followUps: 0 }));
      expect(JSON.stringify(initial.experience)).not.toContain(publicOnly);
      expect(JSON.stringify(initial.experience)).not.toContain(payment);
      expect(JSON.stringify(initial.experience)).not.toContain(messageId);
      expect(JSON.stringify(initial.experience)).not.toContain(room.roomId);
      const display = journey + "/actions";
      const displayBody = { action: "confirmExperienceDisplay", messageId };
      await call("a01", display, { token: adjuster, body: displayBody, status: 403 });
      await call("c02", display, { token: otherCustomer, body: displayBody, status: 403 });
      await call("c02", `journeys/${other.roomId}/actions`, { token: otherCustomer, body: displayBody, status: 404 });
      await call("c01", display, { token: customer, body: { action: displayBody.action }, status: 400 });
      expect(await call("c01", display, { token: customer, body: displayBody })).toEqual({ ok: true });
      const received = await report();
      await call("c01", display, { token: customer, body: displayBody });
      const afterRetry = await report();
      expect(received.experience.totals.feedbackRead).toEqual({ numerator: 1, denominator: 1 });
      expect(afterRetry.experience).toEqual(received.experience);
      const subjects = [
        "发票在哪里上传？", "赔款什么时候到账？", "好的，谢谢", "可不可以给我发补件清单？",
        "请转人工", "能不能今天来勘查？", "昨天答应给我回电话，这会儿还没人回我。",
      ];
      for (const [offset, text] of subjects.entries()) {
        const group = demo[offset + 1];
        const { rooms: [seat] } = await call(group.customer, "v3/rooms");
        const { token } = await call(group.customer, `v3/rooms/${seat.roomId}/session`, { body: {} });
        for (const [role, action] of [["customer", "contacted"], ["adjuster", "groupCreated"], ["customer", "joined"]] as const) {
          applyJourneyAction(seat.roomId, role, { action, requestId: crypto.randomUUID() });
        }
        await call(group.customer, `journeys/${seat.roomId}/talk`, { token, body: { requestId: crypto.randomUUID(), text } });
      }
      const tenCases = (await report()).experience;
      expect(tenCases.cases.map((row: { observed: number }) => row.observed)).toEqual([3, 1, 1, 1, 1, 1, 1, 1, 0, 0]);
      expect(tenCases.totals.observationCoverage).toEqual({ numerator: 8, denominator: 10 });
      expect(tenCases.totals.needs).toEqual(expect.arrayContaining([
        { label: "补传材料", numerator: 3, denominator: 8 },
        { label: "查勘与定损", numerator: 1, denominator: 8 },
        { label: "联系与跟进", numerator: 1, denominator: 8 },
      ]));
      access(batch, []);
      await call(codename, route, { ...normal, status: 403 });
      access(batch, [codename]);
      vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", "other-cohort");
      expect(await report()).not.toHaveProperty("experience");
      await call("c01", display, { token: customer, body: displayBody, status: 404 });
      expect((await call("a01", "v3/quality")).cases).toHaveLength(1);
    });
  });

  it("HTTP 逐条办结与重开：凭同案 v5-intake-1 或核验回执办结，凭原办结+新证据重开并严格拦截越权与泄露", async () => {
    const batch = "experience-material-http";
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    access(batch, [codename]);
    const { scanV3Services } = await import("../src/group/journey");
    await verify(batch, [demo[1], demo[2]], async call => {
      const { rooms: [room02] } = await call("c02", "v3/rooms");
      const { rooms: [room03] } = await call("c03", "v3/rooms");
      const { token: cus02 } = await call("c02", `v3/rooms/${room02.roomId}/session`, { body: {} });
      const { token: adj02 } = await call("a02", `v3/rooms/${room02.roomId}/session`, { body: {} });
      const { token: cus03 } = await call("c03", `v3/rooms/${room03.roomId}/session`, { body: {} });
      const { token: adj03 } = await call("a03", `v3/rooms/${room03.roomId}/session`, { body: {} });
      const act = (who: string, roomId: string, token: string, action: string, payload: object = {}, status = 200) =>
        call(who, `journeys/${roomId}/actions`, { token, status, body: { action, requestId: crypto.randomUUID(), ...payload } });

      for (const [who, roomId, token, staff, adjToken] of [
        ["c02", room02.roomId, cus02, "a02", adj02],
        ["c03", room03.roomId, cus03, "a03", adj03],
      ] as const) {
        await act(who, roomId, token, "contacted");
        await act(staff, roomId, adjToken, "groupCreated");
        await act(who, roomId, token, "joined");
        await act(staff, roomId, adjToken, "firstReply", { note: "我来核对本案查勘和材料清单。" });
      }

      const secretQuestion = "还要补传哪些资料？HTTP白名单校验句";
      await call("c02", `journeys/${room02.roomId}/talk`, { token: cus02, body: { requestId: crypto.randomUUID(), text: secretQuestion } });
      await call("c02", `journeys/${room02.roomId}/talk`, { token: cus02, body: { requestId: crypto.randomUUID(), text: "可不可以给我发补件清单？" } });
      await call("c03", `journeys/${room03.roomId}/talk`, { token: cus03, body: { requestId: crypto.randomUUID(), text: "理赔进度到哪一步？" } });
      await vi.waitFor(() => expect(group.listRoomQuestionResolutions(room02.roomId)).toHaveLength(2));
      if (group.getRoom(room02.roomId)?.agentMode === "human_takeover") {
        await act("a02", room02.roomId, adj02, "humanClaim");
        await act("a02", room02.roomId, adj02, "humanReply", { note: "我来核对本案材料清单和后续进度。" });
      }

      // 完成 02 组 v5-intake-1 收单核验（时钟单调递增，避免 photoConfirmed 时间晚于证件核验）
      let mockTime = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => mockTime);
      try {
        mockTime += 100;
        await act("c02", room02.roomId, cus02, "self");
        await act("c02", room02.roomId, cus02, "photo");
        await act("c02", room02.roomId, cus02, "rephoto");
        mockTime += 5000;
        scanV3Services(() => {}, batch);
        mockTime += 100;
        const driver = (await act("c02", room02.roomId, cus02, "submitIntakeDocs", { documentKind: "driver_license" }))
          .intakeMaterials.documents.driver_license;
        const vehicle = (await act("c02", room02.roomId, cus02, "submitIntakeDocs", { documentKind: "vehicle_license" }))
          .intakeMaterials.documents.vehicle_license;
        await act("a02", room02.roomId, adj02, "verifyIntakeDocs", { documentKind: "driver_license", documentId: driver.id });
        await act("a02", room02.roomId, adj02, "verifyIntakeDocs", { documentKind: "vehicle_license", documentId: vehicle.id });

        const adjView02 = await call("a02", `journeys/${room02.roomId}`, { token: adj02 });
        const cusView02 = await call("c02", `journeys/${room02.roomId}`, { token: cus02 });
        expect(cusView02.experienceMaterials).toBeUndefined();
        expect(adjView02.experienceMaterials.demands).toHaveLength(1);
        const openedBy02 = adjView02.experienceMaterials.demands[0].openedBy;
        const intakeCred = adjView02.experienceMaterials.credentials.find((c: { kind: string }) => c.kind === "v5-intake-1");
        expect(intakeCred).toBeDefined();

        // 客户与跨室顾问均不得办理；缺凭证或跨室均拒收
        await act("c02", room02.roomId, cus02, "resolveMaterialDemand", {
          openedBy: openedBy02, credentialKind: intakeCred.kind, credentialId: intakeCred.id,
        }, 403);
        await act("a03", room02.roomId, adj03, "resolveMaterialDemand", {
          openedBy: openedBy02, credentialKind: intakeCred.kind, credentialId: intakeCred.id,
        }, 403);
        await act("a02", room02.roomId, adj02, "resolveMaterialDemand", {
          openedBy: openedBy02, credentialKind: "v5-intake-1", credentialId: "0".repeat(64),
        }, 404);

        // 用同案 v5-intake-1 凭证办结并做幂等重试
        mockTime += 100;
        const resolved = await act("a02", room02.roomId, adj02, "resolveMaterialDemand", {
          openedBy: openedBy02, credentialKind: intakeCred.kind, credentialId: intakeCred.id,
        });
        expect(resolved).toMatchObject({ ok: true, idempotent: false, openedBy: openedBy02 });
        expect(await act("a02", room02.roomId, adj02, "resolveMaterialDemand", {
          openedBy: openedBy02, credentialKind: intakeCred.kind, credentialId: intakeCred.id,
        })).toMatchObject({ ok: true, idempotent: true, resolvedId: resolved.resolvedId });

        // 03 组仅是 progress 诉求，用 03 组核验动作凭证关联 progress 必须拒绝
        const check03 = await act("a03", room03.roomId, adj03, "verifyMaterials", { materialsCount: 1 });
        const report1 = await call(codename, route, normal);
        const progressOpened03 = report1.experience.cases.find((c: { id: string }) => c.id === "03")
          .needs.find((n: { label: string }) => n.label === "案件进度").episodes[0].openedBy;
        await act("a03", room03.roomId, adj03, "resolveMaterialDemand", {
          openedBy: progressOpened03, credentialKind: "adjuster_material_check", credentialId: check03.credentialId,
        }, 400);

        // P1-c: 已被同案 v5-intake-1 消费过的 panorama / closeup 媒体 ID 不可包装为重开新证据
        const intakeEvidenceIds = group.getRoom(room02.roomId) ? (await import("../src/group/journey")).getJourney(room02.roomId)!.intakeMaterials!.confirmation!.evidence : [];
        for (const consumedMediaId of intakeEvidenceIds.slice(0, 2)) {
          await act("a02", room02.roomId, adj02, "recordMaterialReopenReceipt", {
            sourceKind: "customer_media", sourceId: consumedMediaId,
          }, 404);
        }

        // 客户上传新媒体并登记补件回执 -> 凭原办结 + 新证据重开 02 组 materials
        mockTime += 100;
        const media = group.saveVerifiedSyntheticMedia({ roomId: room02.roomId, uploaderRole: "customer",
          source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear" });
        group.appendMessage({ roomId: room02.roomId, senderRole: "customer", senderName: "示例客户",
          body: "合成补件照片", mediaIds: [media.id], senderStandIn: "real", createdAt: mockTime });
        const reopenReceipt = await act("a02", room02.roomId, adj02, "recordMaterialReopenReceipt", {
          sourceKind: "customer_media", sourceId: media.id,
        });
        expect(reopenReceipt).toMatchObject({ ok: true, evidenceKind: "supplement_receipt" });
        const reopened = await act("a02", room02.roomId, adj02, "reopenMaterialDemand", {
          openedBy: openedBy02, resolvedId: resolved.resolvedId,
          evidenceKind: reopenReceipt.evidenceKind, evidenceId: reopenReceipt.evidenceId,
        });
        expect(reopened).toMatchObject({ ok: true, idempotent: false, reopens: 1 });

        const report2 = await call(codename, route, normal);
        const matTotal = report2.experience.totals.demandCounts.find((d: { key: string }) => d.key === "materials");
        expect(matTotal).toMatchObject({ demands: 1, open: 1, resolved: 0, followUps: 1, reopens: 1 });
        const serialized = JSON.stringify(report2.experience);
        expect(serialized).not.toContain(secretQuestion);
        expect(serialized).not.toContain(room02.roomId);
        expect(serialized).not.toContain(room03.roomId);
        expect(serialized).not.toContain(driver.id);
        expect(serialized).not.toContain(vehicle.id);
        expect(serialized).not.toContain("MED-");
        expect(serialized).not.toContain("DOC-");
      } finally {
        vi.restoreAllMocks();
      }
    }, true, true);
  });

  it("单独授予普通会话本批只读权限，拒绝所有席位、替代模式、旧批及非精确查询", async () => {
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
    access("cohort-before", [codename]);
    await verify("cohort-before", demo, async call => {
      expect((await call(codename, route, normal)).cases).toHaveLength(10);
    });
    await verify("cohort-now", demo, async call => {
      await call(codename, route, { ...normal, status: 403 });
      access("cohort-now", [codename, ...demo.flatMap(seat => [seat.customer, seat.adjuster])]);
      const first = await call(codename, route, normal);
      expect(first.cases.map((row: { id: string }) => row.id)).toEqual(demo.map(row => row.packId));
      expect(first.cases.every((row: { events: unknown[] }) => row.events.length > 0)).toBe(true);
      expect(first).not.toHaveProperty("batch");
      expect(JSON.stringify(first)).not.toMatch(/cohort-|RM-|answerStats|roomId/);
      expect(first.totals).toMatchObject({ response: { passed: 0, eligible: 0 }, ratings: 0 });

      await call("", route, { ...normal, status: 401 });
      for (const who of ["other", ...demo.flatMap(seat => [seat.customer, seat.adjuster])]) {
        const denial = await call(who, route, { ...normal, status: 403 });
        expect(Object.keys(denial)).toEqual(["error"]);
      }
      for (const managerMode of [undefined, "experience", "regular, regular"]) {
        await call(codename, route, { managerMode, status: 403 });
      }
      for (const query of ["view=manager&view=manager", "view=other", "view=manager&batch=cohort-before", "room=09"]) {
        await call(codename, "v3/quality?" + query, { ...normal, status: 400 });
      }
      const adjuster = await call("a01", "v3/quality");
      expect(adjuster.cases).toHaveLength(1);
      expect(adjuster.cases[0]).toHaveProperty("roomId");
      access("cohort-now", []);
      await call(codename, route, { ...normal, status: 403 });
      expect((await call("a01", "v3/quality")).cases).toHaveLength(1);
      writeFileSync(managerPath, "{", { mode: 0o600 });
      await call(codename, route, { ...normal, status: 403 });
    });
  });

  it("响应随客户求助、升级、顾问办理和承诺兑现更新，使用原事件顺序及服务端时钟", async () => {
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
    const batch = "live-evidence";
    access(batch, [codename]);
    const { applyJourneyAction, scanV3Services, journeyQualitySnapshot } = await import("../src/group/journey");
    await verify(batch, demo, async call => {
      const { rooms: [room] } = await call("c01", "v3/rooms");
      const id: string = room.roomId;
      const base = Date.now() + 100;
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(base);
        const act = (role: "customer" | "adjuster", action: string, fields: object = {}) =>
          applyJourneyAction(id, role, { action, requestId: crypto.randomUUID(), ...fields });
        const read = async () => {
          const report = await call(codename, route, normal);
          return { report, evidence: report.cases[0] };
        };
        act("customer", "contacted");
        act("adjuster", "groupCreated");
        act("customer", "joined");
        act("customer", "human");
        let { report, evidence } = await read();
        expect(evidence).toMatchObject({ requestedAt: base, claimedAt: null, firstReplyAt: null });
        expect(report.totals.response).toEqual({ passed: 0, eligible: 0 });
        vi.setSystemTime(base + 30000);
        scanV3Services(() => {}, batch);
        ({ report, evidence } = await read());
        expect(evidence.escalation).toEqual([{ seconds: 30, dueAt: base + 30000, sentAt: base + 30000, onTime: true }]);
        // 巡检已在截止毫秒写入升级，随后顾问在同一毫秒接手。
        act("adjuster", "humanClaim");
        ({ evidence } = await read());
        expect(evidence).toMatchObject({ claimedAt: base + 30000, firstReplyAt: null });
        vi.setSystemTime(base + 32000);
        act("adjuster", "humanReply", { note: "我负责核实查勘安排，再在群里回复下一步。" });
        act("adjuster", "promise", { seconds: 60 });
        ({ report, evidence } = await read());
        expect(report.totals.response).toEqual({ passed: 1, eligible: 1 });
        expect(report.totals.promise).toEqual({ passed: 0, eligible: 0 });
        expect(evidence.firstReplyAt).toBe(base + 32000);
        expect(evidence.workOrders.find((order: { title: string }) => order.title === "人工认领")).toMatchObject({
          owner: "专属理赔顾问", completedAt: base + 30000,
        });
        const dueAt = journeyQualitySnapshot(id).promises![0].dueAt;
        vi.setSystemTime(dueAt + 1000);
        scanV3Services(() => {}, batch);
        act("adjuster", "fulfillPromise", { dueAt, message: "我已核对查勘进度，下一步联系定损人员。" });
        ({ report, evidence } = await read());
        expect(report.totals.promise).toEqual({ passed: 0, eligible: 1 });
        expect(evidence.promises).toEqual([{ dueAt, sentAt: dueAt + 1000, eligible: true, onTime: false }]);
        expect(report.needs.find((need: { label: string }) => need.label === "人工接管").groups)
          .toContainEqual({ id: "01", resolved: true, simulated: false });
        expect(JSON.stringify(report)).not.toContain("我已核对查勘进度");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});


describe("V5 合成业务裁定、收单和提案回执", () => {
  async function enter(call: Call, pack: string) {
    const client = "c" + pack;
    const staff = "a" + pack;
    const { roomId } = (await call(staff, "v3/rooms")).rooms[0];
    const { token: customerToken } = await call(client, `v3/rooms/${roomId}/session`, { body: {} });
    const { token: adjusterToken } = await call(staff, `v3/rooms/${roomId}/session`, { body: {} });
    const endpoint = `journeys/${roomId}`;
    const act = (who: "customer" | "adjuster", action: string, params: object = {}, status = 200) =>
      call(who === "customer" ? client : staff, endpoint + "/actions", {
        token: who === "customer" ? customerToken : adjusterToken, status,
        body: { action, requestId: crypto.randomUUID(), ...params },
      });
    await act("customer", "contacted");
    await act("adjuster", "groupCreated");
    await act("customer", "joined");
    return { act, roomId, endpoint, customerToken, adjusterToken, client, staff };
  }

  it("合成客户代演的查勘选择保留代演来源", async () => {
    const batch = "synthetic-v5-customer-action-source";
    await verify(batch, [{ ...demo[1], simulate: "customer" }], async call => {
      const { rooms: [{ roomId }] } = await call("a02", "v3/rooms");
      const { token } = await call("a02", `v3/rooms/${roomId}/session`, { body: {} });
      const endpoint = `journeys/${roomId}`;
      const { scanV3Services } = await import("../src/group/journey");
      const act = (action: string, note?: string) => call("a02", endpoint + "/actions", {
        token, body: { action, requestId: crypto.randomUUID(), note },
      });
      let now = Date.now();
      const time = vi.spyOn(Date, "now").mockImplementation(() => now);
      const tick = () => {
        now += 5_000;
        scanV3Services(() => {}, batch);
      };
      try {
        tick();
        await act("groupCreated");
        tick();
        await act("firstReply", "我来核对本案查勘安排。");
        tick();
        const snapshot = await call("a02", endpoint, { token });
        expect(snapshot.messages).toContainEqual(expect.objectContaining({
          senderRole: "customer", body: "【客户代演】我确认选择线上自助查勘。", senderStandIn: "customer_stand_in",
        }));
      } finally {
        time.mockRestore();
      }
    }, true, true);
  });

  it("02 组按号确认独立全景和补拍近照，再核验两项合成证件，只签收一次且巡检仍停驻", async () => {
    await verify("synthetic-v5-intake", [demo[1]], async call => {
      const { act, roomId, endpoint, staff, adjusterToken } = await enter(call, "02");
      const { getJourney, scanV3Services } = await import("../src/group/journey");
      await act("adjuster", "firstReply", { note: "我来核对本案查勘安排。" });
      const choice = await act("customer", "self");
      expect(choice.messages).toContainEqual(expect.objectContaining({
        senderRole: "customer", body: "我确认选择线上自助查勘。", senderStandIn: "real",
      }));
      const first = await act("customer", "photo");
      const { panorama, closeup: glare } = first.intakeMaterials;
      expect(glare.clear).toBe(false);
      expect(panorama.mediaId).not.toBe(glare.mediaId);
      expect(group.verifyStoredMediaSyntheticIntegrity(roomId, panorama.mediaId)?.verification.assetKind).toBe("panorama");
      await act("adjuster", "photoConfirmed", {}, 403);
      const rephoto = await act("customer", "rephoto");
      expect(rephoto.intakeMaterials.panorama.mediaId).toBe(panorama.mediaId);
      expect(rephoto.intakeMaterials.closeup).toMatchObject({ clear: true });
      expect(rephoto.intakeMaterials.closeup.mediaId).not.toBe(glare.mediaId);
      const now = Date.now;
      vi.spyOn(Date, "now").mockImplementation(() => now() + 5000);
      try { scanV3Services(() => {}, "synthetic-v5-intake"); } finally { vi.restoreAllMocks(); }
      expect(getJourney(roomId)?.events.some(event => event.key === "photoConfirmed")).toBe(true);
      const snapshot = await call(staff, endpoint, { token: adjusterToken });
      expect(snapshot.messages).toContainEqual(expect.objectContaining({
        senderRole: "system", body: "现场全景和受损近照已核实，请提交两项合成证件。", senderStandIn: "backend_sim",
      }));
      expect(snapshot.repairPreparation).toMatchObject({ status: "pending_manual_verify", candidates: [] });
      expect(snapshot.v5Profile.map((field: { layer: number }) => field.layer)).toEqual([1, 1, 1, 2, 3, 4]);

      const driver = (await act("customer", "submitIntakeDocs", { documentKind: "driver_license" }))
        .intakeMaterials.documents.driver_license;
      const vehicle = (await act("customer", "submitIntakeDocs", { documentKind: "vehicle_license" }))
        .intakeMaterials.documents.vehicle_license;
      await act("adjuster", "verifyIntakeDocs", { documentKind: "driver_license", documentId: vehicle.id }, 409);
      await act("adjuster", "verifyIntakeDocs", { documentKind: "driver_license", documentId: driver.id });
      expect(getJourney(roomId)?.events.some(event => event.key === "intakeConfirmed")).toBe(false);
      const requestId = crypto.randomUUID();
      for (let retry = 0; retry < 2; retry++) {
        await act("adjuster", "verifyIntakeDocs", { documentKind: "vehicle_license", documentId: vehicle.id, requestId });
      }
      const completed = getJourney(roomId)!;
      expect(completed.events.filter(event => event.key === "intakeConfirmed")).toHaveLength(1);
      expect(completed.intakeMaterials?.confirmation?.evidence).toEqual([panorama.mediaId,
        rephoto.intakeMaterials.closeup.mediaId, driver.id, vehicle.id]);
      vi.spyOn(Date, "now").mockImplementation(() => now() + 180_000);
      try { for (let i = 0; i < 4; i++) scanV3Services(() => {}, "synthetic-v5-intake"); } finally { vi.restoreAllMocks(); }
      expect(getJourney(roomId)?.events.map(event => event.key)).not.toEqual(expect.arrayContaining(["plan"]));
      expect(getJourney(roomId)?.events.some(event => ["plan", "assessment", "approved", "bill"].includes(event.key))).toBe(false);
    }, true, true);
  });

  it("顾问抽查合成画像时可核对缺证状态和同案客户选择的来源", async () => {
    await verify("synthetic-v5-profile-review", [demo[1]], async call => {
      const { act, endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "02");
      const { getJourney } = await import("../src/group/journey");
      await act("adjuster", "firstReply", { note: "我来核对本案查勘安排。" });
      const readPreference = async () => (await call(staff, endpoint, { token: adjusterToken }))
        .v5Profile.find((item: { label: string }) => item.label === "本案查勘偏好");
      expect(await readPreference()).toMatchObject({
        layer: 2, value: "未提供", source: "本案客户办理记录", status: "unprovided",
      });
      await act("adjuster", "requestOnsite", {}, 403);
      expect(await readPreference()).toMatchObject({ value: "未提供", status: "unprovided" });
      await act("customer", "requestOnsite");
      const proof = getJourney(roomId)?.events.find(event => event.key === "requestOnsite");
      expect(proof).toMatchObject({ role: "customer", at: expect.any(Number) });
      expect(proof?.simulatedBy).toBeUndefined();
      expect(await readPreference()).toMatchObject({
        value: "已选择现场查勘", source: "本案客户办理记录", observedAt: proof!.at, status: "verified",
      });
      expect(await call(client, endpoint, { token: customerToken })).not.toHaveProperty("v5Profile");
    }, true, true);
  });

  it("真实客户问句唯一裁定，交接后只回填本次顾问接管提案，并返回实际发送编号", async () => {
    await verify("synthetic-v5-questions", [demo[2]], async call => {
      const { act, endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "03");
      const { getJourney } = await import("../src/group/journey");
      expect(group.getRoom(roomId)).toMatchObject({ title: "两车追尾（小额纯车损）", facts: { estimatedAmount: 3200,
        consentSelfService: false } });
      expect(getJourney(roomId)).toMatchObject({ scenario: "quick", report: { collision: "multiple" }, selfServiceEligible: true });
      const talk = (text: string, requestId = crypto.randomUUID()) => call(client, endpoint + "/talk", {
        token: customerToken, body: { text, requestId },
      });
      const id = crypto.randomUUID();
      await talk("尾灯被撞了，照片怎么拍？", id);
      await talk("尾灯被撞了，照片怎么拍？", id);
      const records = () => group.listRoomQuestionResolutions(roomId);
      await vi.waitFor(() => expect(records()).toMatchObject([{ resolutionType: "knowledge_auto",
        knowledgeSource: "synthetic", citationRef: "SYN-PHOTO:1", replyMessageId: expect.any(String) }]));
      const publicView = await call(client, endpoint, { token: customerToken });
      expect(publicView.v5Profile).toBeUndefined();
      expect(publicView.repairPreparation).toBeUndefined();
      await talk("4S 店喷漆能按原厂件全额报销吗？");
      await vi.waitFor(() => expect(records().at(-1)).toMatchObject({ resolutionType: "knowledge_gap_handoff",
        handoffMessageId: expect.any(String), handoffEventAt: expect.any(Number) }));
      const q1 = records().at(-1)!;
      await act("adjuster", "humanClaim");
      expect(getJourney(roomId)?.events.some(event => event.key === "humanReply")).toBe(false);
      await talk("维修安排进行到哪一步？");
      await vi.waitFor(() => expect(records().at(-1)?.resolutionType).toBe("takeover_assist"));
      const q2 = records().at(-1)!;
      const out = await call(staff, endpoint + `/proposals/${q2.proposalId}/resolve`, { token: adjusterToken,
        body: { action: "edit_send", editedBody: "我已接手本案，接下来会核对维修安排并在群里回复。" } });
      expect(out).toMatchObject({ sentMessageId: expect.any(String) });
      expect(records().find(question => question.customerMessageId === q1.customerMessageId)?.humanReplyMessageId).toBeNull();
      expect(records().find(question => question.customerMessageId === q2.customerMessageId)?.humanReplyMessageId).toBe(out.sentMessageId);
      expect(getJourney(roomId)?.events.find(event => event.key === "humanReply")?.at).toBeGreaterThanOrEqual(q1.handoffEventAt!);
      const receipt = await call(staff, endpoint + `/proposals?proposalId=${q2.proposalId}`, { token: adjusterToken });
      expect(receipt).toMatchObject({ proposal: { id: q2.proposalId }, sentMessageId: out.sentMessageId });

      await talk("接下来怎么核对材料？");
      await vi.waitFor(() => expect(records().at(-1)?.resolutionType).toBe("takeover_assist"));
      const q3 = records().at(-1)!;
      const prefill = await call(staff, endpoint + "/actions", { token: adjusterToken, body: {
        action: "resolveProposal", proposalId: q3.proposalId,
        resolution: { action: "prefill", editedBody: "我会核对本案材料清单，再向您反馈需要补交的资料。" },
      } });
      expect(prefill.proposal.status).toBe("awaiting_callback");
      const callback = { action: "confirm_callback", externalMessageId: crypto.randomUUID() };
      const finish = () => call(staff, endpoint + `/proposals/${q3.proposalId}/resolve`, {
        token: adjusterToken, body: callback,
      });
      const synced = await finish();
      expect((await finish()).sentMessageId).toBe(synced.sentMessageId);
      expect(records().at(-1)?.humanReplyMessageId).toBe(synced.sentMessageId);
      expect(await call(staff, endpoint + `/proposals?proposalId=${q3.proposalId}`, { token: adjusterToken }))
        .toMatchObject({ proposal: { id: q3.proposalId }, sentMessageId: synced.sentMessageId });

    }, true, true);
  });

  it("V5 中疑似伤情触发接管并暂停后续自动知识与事实答复，明确否定与假设伤情不误入 explicit_handover", async () => {
    await verify("synthetic-v5-injury-handover", [demo[2], demo[1]], async call => {
      const { act, endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "03");
      const talk = (text: string, requestId = crypto.randomUUID()) => call(client, endpoint + "/talk", {
        token: customerToken, body: { text, requestId },
      });
      const records = () => group.listRoomQuestionResolutions(roomId);

      await talk("尾灯被撞了，照片怎么拍？");
      await vi.waitFor(() => expect(records()).toMatchObject([{ resolutionType: "knowledge_auto" }]));
      expect(group.getRoom(roomId)?.agentMode).toBe("active");

      await talk("司机说没受伤，另一位乘客说头晕，不确定是不是受伤。");
      await vi.waitFor(() => expect(records().at(-1)).toMatchObject({
        resolutionType: "explicit_handover",
        handoffMessageId: expect.any(String),
        proposalId: expect.any(String),
      }));
      const handoverRecord = records().at(-1)!;
      expect(group.getRoom(roomId)?.agentMode).toBe("human_takeover");

      const staffView = await call(staff, endpoint, { token: adjusterToken });
      expect(staffView.proposals).toContainEqual(expect.objectContaining({
        id: handoverRecord.proposalId,
        category: "handover",
        hitlLevel: "L3_TAKEOVER",
      }));

      const afterHandover = await call(client, endpoint, { token: customerToken });
      const agentCountAtHandover = afterHandover.messages.filter((m: { senderRole: string }) => m.senderRole === "agent").length;
      expect(afterHandover.messages.filter((m: { card?: { type: string } }) => m.card?.type === "handover_notice")).toHaveLength(1);

      await talk("尾灯被撞了，照片怎么拍？");
      await vi.waitFor(() => expect(records().at(-1)?.resolutionType).toBe("takeover_assist"));
      const afterFollowup = await call(client, endpoint, { token: customerToken });
      expect(afterFollowup.messages.filter((m: { senderRole: string }) => m.senderRole === "agent")).toHaveLength(agentCountAtHandover);
      expect(afterFollowup).not.toHaveProperty("v5Profile");
      const risk = staffView.v5Profile.find((item: { label: string }) => item.label === "责任核查");
      expect(risk).toMatchObject({ layer: 4, source: "授权理赔岗位复核", status: "pending_verify" });
      expect(risk.value).toContain("不构成反欺诈认定");

      const second = await enter(call, "02");
      const proposalId = records().at(-1)?.proposalId;
      expect(proposalId).toEqual(expect.any(String));
      await call(client, endpoint + `/proposals/${proposalId}/resolve`, {
        token: customerToken, body: { action: "approve" }, status: 403,
      });
      await call(second.staff, second.endpoint + `/proposals/${proposalId}/resolve`, {
        token: second.adjusterToken, body: { action: "approve" }, status: 404,
      });
      await act("adjuster", "humanClaim");
      await act("adjuster", "humanReply", { note: "我已接手本案，先核对现场情况，再向您反馈。" });
      const { getJourney } = await import("../src/group/journey");
      expect(getJourney(roomId)?.events.filter(event => event.key === "humanClaim" || event.key === "humanReply"))
        .toMatchObject([{ key: "humanClaim", role: "adjuster" }, { key: "humanReply", role: "adjuster" }]);
      const reviewed = await call(staff, endpoint, { token: adjusterToken });
      expect(reviewed.v5Profile.find((item: { label: string }) => item.label === "责任核查")).toEqual(risk);
      await call(second.client, second.endpoint + "/talk", {
        token: second.customerToken,
        body: { text: "不用转人工，尾灯被撞了，照片怎么拍？", requestId: crypto.randomUUID() },
      });
      await vi.waitFor(() =>
        expect(group.listRoomQuestionResolutions(second.roomId).at(-1)?.resolutionType).toBe("knowledge_gap_handoff"),
      );
      const staffSecond = await call(second.staff, second.endpoint, { token: second.adjusterToken });
      expect(staffSecond.proposals.at(-1)).toMatchObject({ category: "takeover_assist" });
      expect(staffSecond.proposals.some((p: { category: string }) => p.category === "handover")).toBe(false);
    }, true, true);
  });

  it("V5 中假设伤情不误入 explicit_handover", async () => {
    await verify("synthetic-v5-hypothetical-injury", [demo[2]], async call => {
      const { endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "03");
      await call(client, endpoint + "/talk", {
        token: customerToken,
        body: { text: "如果撞到人怎么办", requestId: crypto.randomUUID() },
      });
      await vi.waitFor(() =>
        expect(group.listRoomQuestionResolutions(roomId).at(-1)?.resolutionType).toBe("knowledge_gap_handoff"),
      );
      const staffView = await call(staff, endpoint, { token: adjusterToken });
      expect(staffView.proposals.at(-1)).toMatchObject({ category: "takeover_assist" });
      expect(staffView.proposals.some((p: { category: string }) => p.category === "handover")).toBe(false);
    }, true, true);
  });

  it.each([
    { scenario: "exact", reason: "model_verified_handbook" },
    { scenario: "mismatch", reason: "model_mismatch" },
    { scenario: "unavailable", reason: "model_fallback" },
  ])("V5 配置模型 $scenario 时按获准短句发送或转接同案顾问", async ({ scenario, reason }) => {
    const root = mkdtempSync(join(dir, "knowledge-model-"));
    mkdirSync(join(root, "data"));
    writeFileSync(join(root, "data", "knowledge.synthetic.json"),
      readFileSync(new URL("../data/knowledge.synthetic.json", import.meta.url)));
    const key = join(root, "synthetic.key");
    writeFileSync(key, "synthetic-key");
    const modelBase = "https://synthetic.invalid/v1";
    const env = { CLAIM_KNOWLEDGE_BASE: modelBase, CLAIM_KNOWLEDGE_MODEL: "synthetic", CLAIM_KNOWLEDGE_KEY_FILE: key };
    const prior = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
    Object.assign(process.env, env);
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    const approved = "请先确保安全，再拍现场全景和受损部位的清晰近照。".normalize("NFKC");
    const unapproved = "我保证全额理赔。";
    const model = vi.fn(async (_input: unknown) => {
      if (scenario === "unavailable") return new Response(null, { status: 503 });
      const answer = scenario === "exact" ? approved : unapproved;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ answer }) } }] });
    });
    const fetch = mockKnowledgeFetch(modelBase, init => {
      const request = JSON.parse(String(init?.body));
      return model(JSON.parse(request.messages[1].content));
    });
    try {
      await verify(`synthetic-v5-model-${scenario}`, [demo[1]], async call => {
        const { act, endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "02");
        await call(client, endpoint + "/talk", { token: customerToken, body: {
          text: "尾灯被撞了，照片怎么拍？", requestId: crypto.randomUUID(),
        } });
        const records = () => group.listRoomQuestionResolutions(roomId);
        const directlyAnswered = scenario === "exact";
        await vi.waitFor(() => expect(records()).toMatchObject([{
          resolutionType: directlyAnswered ? "knowledge_auto" : "knowledge_gap_handoff",
          reason, knowledgeSource: "synthetic", knowledgeVersion: "v5-synthetic-1",
        }]));
        expect(model).toHaveBeenCalledTimes(1);
        expect(model.mock.calls[0][0]).toEqual({
          topic: "现场拍照规范", terms: expect.any(Array), candidate: approved,
          summary: "示例/合成：安全确认后拍摄现场全景和受损部位近照，避开反光。",
        });
        const [receipt] = records();
        const customerView = () => call(client, endpoint, { token: customerToken });
        const customer = await customerView();
        expect(JSON.stringify(customer.messages)).not.toMatch(/SYN-PHOTO|我保证全额理赔|安全确认后拍摄现场全景/);
        if (directlyAnswered) {
          expect(receipt).toMatchObject({ citationTopic: "现场拍照规范", citationRef: "SYN-PHOTO:1",
            citationLayer: "handbook", replyMessageId: expect.any(String), handoffMessageId: null, proposalId: null });
          expect(customer.messages).toContainEqual(expect.objectContaining({ id: receipt.replyMessageId,
            replyToId: receipt.customerMessageId, body: approved }));
          return;
        }
        expect(receipt).toMatchObject({ replyMessageId: null, handoffMessageId: expect.any(String),
          handoffEventAt: expect.any(Number), proposalId: expect.any(String) });
        expect(customer.messages).toContainEqual(expect.objectContaining({ id: receipt.handoffMessageId,
          replyToId: receipt.customerMessageId, body: expect.stringContaining("已请专属理赔管家") }));
        expect(JSON.stringify(customer.messages)).not.toContain(approved);
        const proposals = await call(staff, endpoint + "/proposals", { token: adjusterToken });
        expect(proposals.activeProposal).toMatchObject({ id: receipt.proposalId, category: "takeover_assist" });
        await act("adjuster", "humanClaim");
        const humanReply = "我已接手本案，会核对现场照片要求并在群里向您反馈。";
        const sent = await call(staff, endpoint + `/proposals/${receipt.proposalId}/resolve`, { token: adjusterToken,
          body: { action: "edit_send", editedBody: humanReply } });
        expect(sent).toMatchObject({ sentMessageId: expect.any(String) });
        expect(records()).toMatchObject([{ customerMessageId: receipt.customerMessageId, humanReplyMessageId: sent.sentMessageId }]);
        expect(await call(staff, endpoint + `/proposals?proposalId=${receipt.proposalId}`, { token: adjusterToken }))
          .toMatchObject({ proposal: { id: receipt.proposalId }, sentMessageId: sent.sentMessageId });
        expect((await customerView()).messages).toContainEqual(expect.objectContaining({
          id: sent.sentMessageId, roomId, senderRole: "adjuster", body: humanReply,
        }));
      }, true, true);
    } finally {
      fetch.mockRestore();
      cwd.mockRestore();
      for (const [name, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it.each(["conflicting", "replaced", "revoked"] as const)("V5 知识依据 %s 时岗位保留参考、客户收到转接回执", async scenario => {
    const root = mkdtempSync(join(dir, "knowledge-"));
    mkdirSync(join(root, "data"));
    const file = join(root, "data", "knowledge.local.json");
    const key = join(root, "synthetic.key");
    const title = "现场拍照规范";
    const version = "synthetic-evidence-1";
    const original = { kind: "handbook", ref: "SYN-ORIGINAL", summary: "模拟车辆先拍整体，供岗位看原始次序。", approvedReply: "请先拍车辆全景。" };
    const changed = { ...original, approvedReply: "请先拍受损部位。" };
    const conflicting = { ...changed, ref: "SYN-CONFLICT", summary: "模拟车辆先拍受损局部，供岗位核对。" };
    const writeLibrary = (refs: typeof original[]) => writeFileSync(file, JSON.stringify({ version, topics: [{ title, terms: ["照片怎么拍"], refs }] }));
    writeLibrary(scenario === "conflicting" ? [original, conflicting] : [original]);
    writeFileSync(key, "synthetic-key");
    const modelBase = "https://synthetic.invalid/v1";
    const env = { CLAIM_KNOWLEDGE_AUTO_TOPICS: title, CLAIM_KNOWLEDGE_BASE: modelBase,
      CLAIM_KNOWLEDGE_MODEL: "synthetic", CLAIM_KNOWLEDGE_KEY_FILE: key };
    const prior = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
    Object.assign(process.env, env);
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    let releaseModel: (() => void) | undefined;
    const delayed = new Promise<Response>(resolve => {
      const content = JSON.stringify({ answer: original.approvedReply });
      releaseModel = () => resolve(Response.json({ choices: [{ message: { content } }] }));
    });
    const model = vi.fn(() => {
      if (scenario === "conflicting") releaseModel?.();
      return delayed;
    });
    const fetch = mockKnowledgeFetch(modelBase, () => model());
    try {
      await verify(`synthetic-v5-knowledge-${scenario}`, [demo[2]], async call => {
        const { endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "03");
        await call(client, endpoint + "/talk", { token: customerToken, body: {
          text: "照片怎么拍？", requestId: crypto.randomUUID(),
        } });
        if (scenario !== "conflicting") {
          await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(1));
          if (scenario === "replaced") writeLibrary([changed]);
          else delete process.env.CLAIM_KNOWLEDGE_AUTO_TOPICS;
          releaseModel?.();
        }
        await vi.waitFor(() => expect(group.listRoomQuestionResolutions(roomId)).toMatchObject([{
          resolutionType: "knowledge_gap_handoff", reason: "policy_restricted", knowledgeVersion: version,
          replyMessageId: null, handoffMessageId: expect.any(String), handoffEventAt: expect.any(Number), proposalId: expect.any(String),
        }]));
        const [receipt] = group.listRoomQuestionResolutions(roomId);
        const customer = await call(client, endpoint, { token: customerToken });
        expect(customer.messages).toContainEqual(expect.objectContaining({ id: receipt.handoffMessageId,
          replyToId: receipt.customerMessageId, body: expect.stringContaining("已请专属理赔管家") }));
        expect(JSON.stringify(customer.messages)).not.toMatch(/SYN-ORIGINAL|供岗位|请先拍车辆全景|请先拍受损部位/);
        const adjuster = await call(staff, endpoint, { token: adjusterToken });
        expect(JSON.stringify(adjuster.messages)).toContain(original.summary);
        if (scenario === "conflicting") {
          expect(model).not.toHaveBeenCalled();
          expect(JSON.stringify(adjuster.messages)).toContain(conflicting.summary);
        }
      }, true, true);
    } finally {
      releaseModel?.();
      fetch.mockRestore();
      cwd.mockRestore();
      for (const [name, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it("独立 01 组核准前仅备料，核准五分钟才定时推修，正式发送并单列模拟动作回执", async () => {
    const batch = "synthetic-v5-referral";
    await verify(batch, [demo[0]], async call => {
      const { act, endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "01");
      const { getJourney, repairPreparationRuleId, scanV3Services } = await import("../src/group/journey");
      const { isActiveJourneyTrigger, reconcileProactiveTriggers } = await import("../src/group/proactive-bridge");
      const { drainDueProactiveTriggers } = await import("../src/core/proactive-worker");
      const { createDemoCoreClaimPort } = await import("../src/adapters/demo/demo-ports");
      const db = appStore.getDb();
      const talk = (who: string, token: string, text: string, status = 200) => call(who, endpoint + "/talk", {
        token, status, body: { text, requestId: crypto.randomUUID() },
      });
      await act("adjuster", "firstReply", { note: "我来核对本案查勘安排。" });
      await act("customer", "self");
      await act("customer", "photo");
      const time = Date.now;
      let mockTime = time();
      vi.spyOn(Date, "now").mockImplementation(() => mockTime);
      const recap = async () => (await call("manager", "v3/quality?view=recap", { managerMode: "regular" })).repair;
      try {
        enableRepairRecap(batch, "01");
        const scan = () => { mockTime += 13_000; scanV3Services(() => {}, batch); };
        scan();
        const survey = getJourney(roomId)?.events.find(event => event.key === "photoConfirmed");
        expect(survey?.requestId).toBeDefined();
        const preparation = db.prepare(`SELECT id, effect, detail_json FROM group_audit_logs
          WHERE room_id=? AND rule_id=?`).get(roomId, repairPreparationRuleId)!;
        expect(preparation.effect).toBe("ready");
        expect(JSON.parse(String(preparation.detail_json))).toEqual({
          surveyRequestId: survey?.requestId, catalogVersion: "synthetic-shops-1", shopIds: ["SHOP-SYN-01"],
        });
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 1, confirmed: 0 });
        const prepared = await call(staff, endpoint, { token: adjusterToken });
        expect(prepared.repairPreparation).toMatchObject({ status: "ready", candidates: [{ shopId: "SHOP-SYN-01" }] });
        const beforeApproval = await call(client, endpoint, { token: customerToken });
        expect(beforeApproval.repairPreparation).toBeUndefined();
        expect(JSON.stringify(beforeApproval)).not.toMatch(/SHOP-SYN-01|V5_REPAIR_PREPARATION/);
        await talk(staff, adjusterToken, "推荐您到示例甲号认证钣喷中心维修。", 422);
        await talk(client, customerToken, "可以推荐合作修理厂吗？");
        await vi.waitFor(() => expect(group.listRoomQuestionResolutions(roomId).at(-1)?.resolutionType).toBe("repair_inquiry"));
        const before = await call(staff, endpoint + "/proposals", { token: adjusterToken });
        expect(before.activeProposal).toMatchObject({ category: "repair_guidance" });
        expect(before.activeProposal.suggestedBody).not.toContain("示例甲号");
        await call(staff, endpoint + `/proposals/${before.activeProposal.id}/resolve`, {
          token: adjusterToken, body: { action: "reject" },
        });
        for (let i = 0; i < 3; i++) scan();
        const approved = getJourney(roomId)?.events.find(event => event.key === "approved");
        expect(approved).toBeDefined();
        const approvedAt = approved!.at;
        const tick = (wallNow: number) => {
          mockTime = wallNow;
          const { activeTriggerIds } = reconcileProactiveTriggers(db, { wallNow, workOrderNow: wallNow });
          return drainDueProactiveTriggers(db, { wallNow, clockType: "wall", activeTriggerIds,
            validateTrigger: isActiveJourneyTrigger, corePort: createDemoCoreClaimPort(),
            getLatestCustomerMessageId: group.getLatestCustomerMessageId });
        };
        tick(approvedAt + 299_999);
        expect((await call(staff, endpoint + "/proposals", { token: adjusterToken })).activeProposal).toBeNull();
        tick(approvedAt + 300_000);
        const formal = (await call(staff, endpoint + "/proposals", { token: adjusterToken })).activeProposal;
        expect(formal).toMatchObject({ category: "repair_referral" });
        expect(formal.suggestedBody).toContain("示例甲号");
        expect(formal.suggestedBody).toContain("自主选择");
        expect(await recap()).toMatchObject({ confirmed: 0, executedCount: 0, skippedCount: 0 });
        await talk(staff, adjusterToken, "建议您去示例甲号认证钣喷中心，您也可以自主选择，不影响赔付。", 422);
        const result = await call(staff, endpoint + `/proposals/${formal.id}/resolve`, {
          token: adjusterToken, body: { action: "approve" },
        });
        expect(result).toMatchObject({ sentMessageId: expect.any(String),
          executedBundledActions: ["schedule_repair_referral: 已登记合成网点跟进"], skippedBundledActions: [] });
        const customer = await call(client, endpoint, { token: customerToken });
        expect(customer.messages.find((message: { id: string }) => message.id === result.sentMessageId)?.body).toBe(formal.suggestedBody);
        expect(await recap()).toMatchObject({ confirmed: 1, executedCount: 1, skippedCount: 0 });
        expect(getJourney(roomId)?.events.some(event => event.key === "humanReply")).toBe(false);

        scan();
        await act("customer", "quickConfirm");
        for (let i = 0; i < 4; i++) scan();
        await act("adjuster", "closed");
        expect(getJourney(roomId)?.events.some(event => event.key === "closed")).toBe(true);
        const closedView = await call("manager", "v3/quality?view=mirror&pack=01", { managerMode: "regular" });
        expect(closedView.staffPane.repairPrep).toBeNull();
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 1, confirmed: 1, executedCount: 1 });

        // 查勘当时已证实无候选时，后续提案不能倒填查勘时的备料状态。
        db.prepare(`UPDATE group_audit_logs SET effect='pending_manual_verify',
          detail_json=json_set(detail_json, '$.shopIds', json('[]')) WHERE id=?`).run(preparation.id);
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 0, confirmed: 1 });
        db.prepare("UPDATE group_audit_logs SET effect=?, detail_json=? WHERE id=?")
          .run(preparation.effect, preparation.detail_json, preparation.id);

        // 模拟升级前的结案，使用当时的合成提案，缺少两类历史记录时不能用当前目录反推。
        const { actions_json: originalActions, case_id: proposalCaseId } =
          db.prepare("SELECT actions_json, case_id FROM agent_proposals WHERE proposal_id=?").get(formal.id)!;
        db.prepare("UPDATE group_audit_logs SET rule_id='historical-fixture' WHERE id=?").run(preparation.id);
        expect(await recap()).toMatchObject({ prepared: 1 });
        db.prepare("UPDATE agent_proposals SET case_id='OTHER-SYNTHETIC-CASE' WHERE proposal_id=?").run(formal.id);
        expect(await recap()).toMatchObject({ prepared: 0 });
        db.prepare("UPDATE agent_proposals SET case_id=?, actions_json='[]' WHERE proposal_id=?").run(proposalCaseId, formal.id);
        expect(createDemoCoreClaimPort().listPartnerRepairShops(roomId)).toMatchObject([{ shopId: "SHOP-SYN-01" }]);
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 0, confirmed: 0 });
        db.prepare("UPDATE group_audit_logs SET rule_id=? WHERE id=?").run(repairPreparationRuleId, preparation.id);
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 1, confirmed: 0 });
        db.prepare("UPDATE agent_proposals SET actions_json=? WHERE proposal_id=?").run(originalActions, formal.id);

        // 独立的审计编号或网点选择证据缺失时，都不能把历史状态算成正式推修。
        const audit = db.prepare("SELECT rowid, detail_json FROM group_audit_logs WHERE room_id=? AND rule_id=?")
          .get(roomId, "PROPOSAL_APPROVED")!;
        db.prepare("UPDATE group_audit_logs SET detail_json=json_set(detail_json,'$.sentMessageId',?) WHERE rowid=?")
          .run("MSG-" + crypto.randomUUID(), audit.rowid);
        expect(await recap()).toMatchObject({ confirmed: 0 });
        db.prepare("UPDATE group_audit_logs SET detail_json=? WHERE rowid=?").run(audit.detail_json, audit.rowid);
        db.prepare("UPDATE agent_proposals SET actions_json='[]' WHERE proposal_id=?").run(formal.id);
        expect(await recap()).toMatchObject({ confirmed: 0, executedCount: 1 });
      } finally {
        vi.restoreAllMocks();
        vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", undefined);
      }
    }, true, false);
  });

  it("V5 旧案无备料证据时在途和结案复盘均为零，在途仍展示当前候选", async () => {
    const batch = "synthetic-v5-legacy-preparation";
    await verify(batch, [demo[0]], async call => {
      const { act, endpoint, staff, adjusterToken, roomId } = await enter(call, "01");
      const { repairPreparationRuleId, scanV3Services } = await import("../src/group/journey");
      await act("adjuster", "firstReply", { note: "我来核对本案查勘安排。" });
      await act("customer", "self");
      await act("customer", "photo");
      let now = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => now);
      try {
        enableRepairRecap(batch, "01");
        const scan = () => { now += 13_000; scanV3Services(() => {}, batch); };
        const mode = { managerMode: "regular" };
        const recap = async () => (await call("manager", "v3/quality?view=recap", mode)).repair;
        const mirror = async () => (await call("manager", "v3/quality?view=mirror&pack=01", mode)).staffPane;
        scan();
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 1 });
        const moved = appStore.getDb().prepare(`UPDATE group_audit_logs SET rule_id='historical-fixture'
          WHERE room_id=? AND rule_id=?`).run(roomId, repairPreparationRuleId) as { changes: number | bigint };
        expect(Number(moved.changes)).toBe(1);
        expect((await call(staff, endpoint + "/proposals", { token: adjusterToken })).activeProposal).toBeNull();
        expect((await call(staff, endpoint, { token: adjusterToken })).repairPreparation)
          .toMatchObject({ status: "ready", candidates: [{ shopId: "SHOP-SYN-01" }] });
        expect((await mirror()).repairPrep).toEqual({ status: "ready", candidateCount: 1 });
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 0, confirmed: 0 });

        for (let i = 0; i < 4; i++) scan();
        await act("customer", "quickConfirm");
        for (let i = 0; i < 4; i++) scan();
        await act("adjuster", "closed");
        expect((await mirror()).repairPrep).toBeNull();
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 0, confirmed: 0 });
      } finally {
        vi.restoreAllMocks();
        vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", undefined);
      }
    }, true, false);
  });

  it("V5 无适配网点时只发待核实说明，历史空推修保留跳过证据", async () => {
    const batch = "synthetic-v5-no-shop";
    await verify(batch, [demo[3]], async call => {
      const { act, endpoint, client, staff, customerToken, adjusterToken, roomId } = await enter(call, "04");
      const { getJourney, repairPreparationRuleId, scanV3Services } = await import("../src/group/journey");
      const { createDemoCoreClaimPort } = await import("../src/adapters/demo/demo-ports");
      const { isActiveJourneyTrigger, reconcileProactiveTriggers } = await import("../src/group/proactive-bridge");
      const { drainDueProactiveTriggers } = await import("../src/core/proactive-worker");
      const db = appStore.getDb();
      await act("adjuster", "firstReply", { note: "我来核对本案查勘安排。" });
      await act("customer", "self");
      await act("customer", "photo");
      let now = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => now);
      try {
        enableRepairRecap(batch, "04");
        for (let i = 0; i < 6; i++) {
          now += 13_000;
          scanV3Services(() => {}, batch);
        }
        const approvedAt = getJourney(roomId)?.events.find(event => event.key === "approved")?.at;
        expect(approvedAt).toBeDefined();
        expect(createDemoCoreClaimPort().listPartnerRepairShops(roomId)).toEqual([]);
        const preparation = db.prepare(`SELECT effect, detail_json FROM group_audit_logs
          WHERE room_id=? AND rule_id=?`).get(roomId, repairPreparationRuleId)!;
        expect(preparation.effect).toBe("pending_manual_verify");
        expect(JSON.parse(String(preparation.detail_json))).toMatchObject({ catalogVersion: "synthetic-shops-1", shopIds: [] });
        await call(client, endpoint + "/talk", { token: customerToken,
          body: { text: "可以推荐合作修理厂吗？", requestId: crypto.randomUUID() } });
        await vi.waitFor(() => expect(group.listRoomQuestionResolutions(roomId).at(-1)?.resolutionType).toBe("repair_inquiry"));
        const { activeProposal } = await call(staff, endpoint + "/proposals", { token: adjusterToken });
        expect(activeProposal).toMatchObject({ category: "repair_guidance", bundledActions: [] });
        const recap = async () => (await call("manager", "v3/quality?view=recap", { managerMode: "regular" })).repair;
        const beforeMessages = (await call(client, endpoint, { token: customerToken })).messages;
        const beforeRepair = await recap();
        const blocked = await call(staff, endpoint + "/proposals/" + activeProposal.id + "/resolve",
          { token: adjusterToken, status: 422, body: { action: "edit_send",
            editedBody: "建议您前往示例甲号认证钣喷中心。您可以自主选择维修机构，不影响正常理赔赔付。" } });
        expect(blocked.code).toBe("OB_REPAIR_REFERRAL_REQUIRES_APPROVAL");
        expect((await call(client, endpoint, { token: customerToken })).messages).toEqual(beforeMessages);
        expect(await recap()).toEqual(beforeRepair);
        const consent = await call(staff, endpoint + "/proposals/" + activeProposal.id + "/resolve",
          { token: adjusterToken, body: { action: "approve" } });
        expect(consent).toMatchObject({ sentMessageId: expect.any(String), executedBundledActions: [], skippedBundledActions: [] });
        const customer = await call(client, endpoint, { token: customerToken });
        expect(customer.messages.find((message: { id: string }) => message.id === consent.sentMessageId)?.body).toContain("核实是否有适配");
        expect(await recap()).toMatchObject({ surveyed: 1, prepared: 0, confirmed: 0, executedCount: 0, skippedCount: 0 });

        // 恢复旧版本实际会留下的空动作和跳过回执，复盘不得替历史虚构正式推修。
        db.prepare(`UPDATE agent_proposals SET evidence_json=json_set(evidence_json, '$.meta.category', 'repair_referral'),
          actions_json=? WHERE proposal_id=?`).run(JSON.stringify([{
          type: "schedule_repair_referral", params: { shopIds: [] }, label: "登记合作厂推荐跟进记录",
        }]), activeProposal.id);
        db.prepare(`UPDATE group_audit_logs SET detail_json=json_set(detail_json, '$.skippedBundledActions', json(?))
          WHERE room_id=? AND rule_id='PROPOSAL_APPROVED'`).run(JSON.stringify(["schedule_repair_referral: 无适配网点"]), roomId);
        expect(await recap()).toMatchObject({ confirmed: 0, executedCount: 0, skippedCount: 1 });

        now = approvedAt! + 300_000;
        const { activeTriggerIds } = reconcileProactiveTriggers(db, { wallNow: now, workOrderNow: now });
        const generated = drainDueProactiveTriggers(db, { wallNow: now, clockType: "wall", activeTriggerIds,
          validateTrigger: isActiveJourneyTrigger, corePort: createDemoCoreClaimPort(),
          getLatestCustomerMessageId: group.getLatestCustomerMessageId });
        expect(generated.find(item => item.trigger.kind === "repair_referral")?.proposal)
          .toMatchObject({ category: "repair_guidance", bundledActions: [] });
      } finally {
        vi.restoreAllMocks();
        vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", undefined);
      }
    }, true, false);
  });

  it("恢复同批待决记录前重核锚点，换批终结旧记录且不补发", async () => {
    const { talkInJourney, recoverV5Questions } = await import("../src/group/journey");
    let previous = "";
    await verify("synthetic-v5-recovery", [demo[0]], async call => {
      const { act, roomId } = await enter(call, "01");
      previous = roomId;
      talkInJourney(roomId, "customer", { text: "照片怎么拍？", requestId: crypto.randomUUID() });
      await recoverV5Questions(() => {}, Date.now() + 16_000);
      expect(group.listRoomQuestionResolutions(roomId).at(-1)?.resolutionType).toBe("knowledge_auto");
      talkInJourney(roomId, "customer", { text: "照片怎么拍？", requestId: crypto.randomUUID() });
      await act("adjuster", "firstReply", { note: "我来核对查勘安排。" });
      await recoverV5Questions(() => {}, Date.now() + 16_000);
      expect(group.listRoomQuestionResolutions(roomId).at(-1)).toMatchObject({ resolutionType: "expired", reason: "recovered_stale" });
      talkInJourney(roomId, "customer", { text: "照片怎么拍？", requestId: crypto.randomUUID() });
    }, true, false);
    await verify("synthetic-v5-next", [demo[0]], async () => {
      await recoverV5Questions(() => {}, Date.now() + 16_000);
      expect(group.listRoomQuestionResolutions(previous).at(-1)).toMatchObject({ resolutionType: "expired",
        reason: "batch_deactivated", replyMessageId: null });
    }, true, false);
  });
});

describe("V5 只读观察与逐条评价", () => {
  it("局限在活动授权交集，异步撤权立即生效，观察零写入，评价版本与证据一致", async () => {
    const batch = "synthetic-v5-observation";
    const mode = { managerMode: "regular" };
    const access = (packs?: string[], observer = "observer") => writeFileSync(managerPath, JSON.stringify({
      batch, managerHashes: ["observer", "manager", "c02"].map(managerHash),
      session: { socketPath: join(dir, "platform.sock"), path: "/session", cookie: "example" },
      ...(packs && { mirrorAccess: { observerHashes: [managerHash(observer)], packs } }),
    }), { mode: 0o600 });
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
    access(["02"]);
    await verify(batch, demo.slice(0, 2), async call => {
      const mirror = "v3/quality?view=mirror&pack=02";
      const recap = "v3/quality?view=recap";
      const db = appStore.getDb();
      const row = db.prepare("SELECT room_id FROM group_v3_rooms WHERE batch=? AND pack_id='02'").get(batch);
      const roomId = String(row?.room_id);
      const endpoint = "journeys/" + roomId;
      const session = "v3/rooms/" + roomId + "/session";
      const { token } = await call("c02", session, { body: {} });
      const { token: staff } = await call("a02", session, { body: {} });
      const action = (who: string, token: string, action: string) => call(who, endpoint + "/actions", {
        token, body: { action, requestId: crypto.randomUUID() },
      });
      await action("c02", token, "contacted");
      await action("a02", staff, "groupCreated");
      await action("c02", token, "joined");
      await call("", mirror, { ...mode, status: 401 });
      await call("manager", mirror, { ...mode, status: 403 });
      await call("observer", mirror, { status: 403 });
      await call("observer", mirror.replace("02", "01"), { ...mode, status: 403 });
      await call("observer", mirror + "&pack=02", { ...mode, status: 400 });
      await call("observer", recap + "&extra=02", { ...mode, status: 400 });
      await call("observer", mirror, { ...mode, body: {}, status: 405 });
      identityProbe.onResolve = () => access(["01"]);
      await call("observer", mirror, { ...mode, status: 403 });
      access(["02"], "c02");
      await call("c02", mirror, { ...mode, status: 403 });
      access(["02"]);

      const append = (body: string, senderRole: "agent" | "adjuster" = "agent") => group.appendMessage({
        roomId, senderRole, senderName: "合成参与者", body, senderStandIn: "real",
      }).message.id;
      const ai = append("示例答复甲");
      const advisor = append("示例答复乙", "adjuster");
      const marker = "合成岗位限定正文";
      const internal = group.appendMessage({ roomId, senderRole: "agent", senderName: "岗位助手",
        visibility: "internal", kind: "card", card: {
          type: "internal_alert", title: "岗位知识参考", rows: [{ label: "手册 · 示例 · SYN-01", value: marker }],
        } }).message.id;
      const historical = append(marker);
      const old = append("到期的示例正文");
      db.prepare("UPDATE group_messages SET created_at=? WHERE id=?").run(Date.now() - 31 * 86400_000, old);

      const request = { messageId: ai, requestId: crypto.randomUUID(), sentiment: "up", comment: "示例评价" };
      const feedback = endpoint + "/feedback";
      const first = await call("c02", feedback, { token, body: request });
      expect(first.feedback).toMatchObject({ version: 1, actorStandIn: "real", messageStandIn: "real" });
      const revised = { ...request, requestId: crypto.randomUUID(), sentiment: "down", expectedVersion: 1 };
      const second = await call("c02", feedback, { token, body: revised });
      expect(second.feedback.version).toBe(2);
      expect(await call("c02", feedback, { token, body: request })).toMatchObject({
        idempotentReplay: true, feedback: { version: 1, sentiment: "up" },
      });
      expect((await call("c02", feedback, { token, body: { ...request, sentiment: "down" }, status: 409 })).code)
        .toBe("IDEMPOTENCY_CONFLICT");
      expect((await call("c02", feedback, { token, body: { ...revised, requestId: crypto.randomUUID() }, status: 409 })).code)
        .toBe("FEEDBACK_VERSION_CONFLICT");
      await call("c01", feedback, { token, body: request, status: 403 });
      await call("a02", feedback, { token: staff, body: request, status: 403 });
      await call("c02", feedback, { token, body: { ...request, messageId: internal }, status: 403 });
      await call("c02", feedback, { token, body: { messageId: advisor, requestId: crypto.randomUUID(), comment: "独立示例评价" } });

      const media = group.saveVerifiedSyntheticMedia({ roomId, uploaderRole: "customer", source: "server_generated_sample",
        sampleId: "panorama", assetKind: "panorama" });
      group.appendMessage({ roomId, senderRole: "customer", senderName: "示例客户", mediaIds: [media.id], kind: "image" });
      const mediaRoute = "v3/mirror/media/" + media.id + "?pack=02";
      const bytes = await call("observer", mediaRoute, mode);
      const ordinary = group.saveMedia({ roomId, uploaderRole: "customer", buffer: bytes });
      group.appendMessage({ roomId, senderRole: "customer", senderName: "示例客户", mediaIds: [ordinary.id], kind: "image" });
      await call("observer", "v3/mirror/media/" + ordinary.id + "?pack=02", { ...mode, status: 404 });
      const changes = db.prepare("SELECT total_changes() AS changes").get()?.changes;
      const projection = await call("observer", mirror, mode);
      expect(Object.keys(projection.customerPane).sort()).toEqual(["displayName", "messages", "progress", "timer"]);
      expect(projection.customerPane.messages).toContainEqual(expect.objectContaining({
        id: historical, body: null, redactedReason: "content_blocked",
      }));
      expect(projection.customerPane.messages).toContainEqual(expect.objectContaining({
        id: old, body: null, redactedReason: "retention_expired",
      }));
      expect(JSON.stringify(projection)).not.toContain(marker);
      expect(JSON.stringify(projection)).not.toContain(ordinary.id);
      expect(JSON.stringify(projection)).not.toContain(internal);
      const summary = await call("observer", recap, mode);
      const independent = db.prepare(`SELECT COUNT(m.id) AS eligible, COUNT(f.id) AS rated,
        SUM(f.sentiment='up') AS up, SUM(f.sentiment='down') AS down, SUM(length(f.comment)>0) AS comments
        FROM group_messages m LEFT JOIN group_message_feedback f ON m.room_id=f.room_id AND m.id=f.message_id
        WHERE m.room_id=? AND m.visibility='all' AND m.recalled_at IS NULL AND m.sender_role IN ('agent','adjuster')`).get(roomId)!;
      expect(summary).toMatchObject({ packs: ["02"],
        feedbackCoverage: { numerator: independent.rated, denominator: independent.eligible },
        feedbackCounts: { up: independent.up, down: independent.down, comments: independent.comments },
        knowledgeDirect: { numerator: 0, denominator: 0, rate: null },
        knowledgeGaps: { count: 0, denominator: 0 }, claimTime: { count: 0, totalMs: 0, avgMs: null },
        replyTime: { count: 0, totalMs: 0, avgMs: null }, longestWait: { count: 0, maxMs: null },
        proposals: { total: 0 }, repair: { surveyed: 0, prepared: 0, confirmed: 0, executedCount: 0, skippedCount: 0, denominator: 1 },
      });
      expect(db.prepare("SELECT total_changes() AS changes").get()?.changes).toBe(changes);
      db.prepare("UPDATE group_media SET data=? WHERE id=?").run(Buffer.concat([bytes, Buffer.from([0])]), media.id);
      await call("observer", mediaRoute, { ...mode, status: 404 });
      access();
      await call("observer", mediaRoute, { ...mode, status: 403 });

      const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
      const { execFileSync } = await import("node:child_process");
      const extracted = join(dir, "v5-retention-copy.db");
      db.prepare("UPDATE group_v3_rooms SET active=0 WHERE room_id=?").run(roomId);
      db.prepare("VACUUM INTO ?").run(extracted);
      const cleanup = (...args: string[]) => JSON.parse(execFileSync(process.execPath,
        ["scripts/cleanup-v5-retention.mjs", extracted, ...args], { encoding: "utf8" }));
      expect(cleanup()).toMatchObject({ applied: false, counts: { feedbackComments: 2, feedbackReceipts: 3 } });
      expect(cleanup("--apply")).toMatchObject({ applied: true, counts: { feedbackComments: 2, feedbackReceipts: 3 } });
      expect(cleanup()).toMatchObject({ counts: { publicMessages: 0, questionExcerpts: 0, feedbackComments: 0, feedbackReceipts: 0 } });
      const cleaned = new DatabaseSync(extracted);
      try {
        expect(cleaned.prepare("SELECT comment, version FROM group_message_feedback WHERE message_id=?").get(ai))
          .toMatchObject({ comment: "（原话已清理）", version: 2 });
      } finally {
        cleaned.close();
      }
      await call("c02", feedback, { token, body: request, status: 403 });
    }, true, true);
  }, 15000);
});

describe("V3 多席位成员模型与权限隔离", () => {
  it("校验多席位数组合法性、角色全局不相交、旧格式兼容与重启幂等", async () => {
    // 非法数组、重复成员、首元素不一致、客户顾问跨包重叠均拒绝
    expect(() => app("multi-bad", [{ packId: "01", customers: [], adjusters: ["a01"] }])).toThrow("演练席位配置无效");
    expect(() => app("multi-bad", [{ packId: "01", customers: ["c01", "c01"], adjusters: ["a01"] }])).toThrow("演练席位配置无效");
    expect(() => app("multi-bad", [{ packId: "01", customer: "c01", customers: ["c02", "c01"], adjuster: "a01", adjusters: ["a01"] }])).toThrow("演练席位配置无效");
    expect(() => app("multi-bad", [
      { packId: "01", customer: "c01", customers: ["c01", "c02"], adjuster: "a01", adjusters: ["a01"] },
      { packId: "02", customer: "c02", customers: ["c02"], adjuster: "a02", adjusters: ["a02", "c01"] },
    ])).toThrow("演练席位配置无效");

    // 单案实操仍限制单客户单顾问
    writeFileSync(path, JSON.stringify({
      batch: "single-multi-bad",
      singleCaseRehearsal: true,
      stopAfterIntakeConfirmation: false,
      seats: [{ packId: "02", customer: "c02", customers: ["c02", "c01"], adjuster: "a02", adjusters: ["a02"] }],
      session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" },
    }));
    vi.stubEnv("CLAIM_V3_CONFIG", path);
    const hub = { issueTicket: () => "test-ticket", notifyRoom() {}, disconnectRole() {}, close() {} } satisfies GroupRealtimeHub;
    expect(() => createGroupRouter(hub)).toThrow("演练席位配置无效");

    // 先以旧单值格式建房，再升级为多席位数组并连续重启，验证既有房间与消息不丢且成员表幂等
    const batch = "multi-upgrade-" + crypto.randomUUID().slice(0, 8);
    let room01 = "";
    let msgCountBefore = 0;
    await verify(batch, demo.slice(0, 2), async call => {
      room01 = (await call("c01", "v3/rooms")).rooms[0].roomId;
      const { token: cToken } = await call("c01", `v3/rooms/${room01}/session`, { body: {} });
      const { token: aToken } = await call("a01", `v3/rooms/${room01}/session`, { body: {} });
      await call("c01", `journeys/${room01}/actions`, { token: cToken, body: { action: "contacted", requestId: crypto.randomUUID() } });
      await call("a01", `journeys/${room01}/actions`, { token: aToken, body: { action: "groupCreated", requestId: crypto.randomUUID() } });
      await call("c01", `journeys/${room01}/actions`, { token: cToken, body: { action: "joined", requestId: crypto.randomUUID() } });
      msgCountBefore = Number((appStore.getDb().prepare("SELECT COUNT(*) AS n FROM group_messages WHERE room_id=?").get(room01) as { n: number }).n);
    });

    const multiSeats: Seat[] = [
      { packId: "01", customer: "c01", adjuster: "a01", customers: ["c01", "c02"], adjusters: ["a01", "a02"] },
      { packId: "02", customer: "c02", adjuster: "a02", customers: ["c02", "c01"], adjusters: ["a02", "a01"] },
    ];
    for (let round = 0; round < 2; round++) {
      await verify(batch, multiSeats, async call => {
        const c2Rooms = (await call("c02", "v3/rooms")).rooms;
        expect(c2Rooms.map((r: { packId: string; role: string }) => [r.packId, r.role])).toEqual([["01", "customer"], ["02", "customer"]]);
        expect(c2Rooms[0].roomId).toBe(room01);
        const a2Rooms = (await call("a02", "v3/rooms")).rooms;
        expect(a2Rooms.map((r: { packId: string; role: string }) => [r.packId, r.role])).toEqual([["01", "adjuster"], ["02", "adjuster"]]);
        const msgCountAfter = Number((appStore.getDb().prepare("SELECT COUNT(*) AS n FROM group_messages WHERE room_id=?").get(room01) as { n: number }).n);
        expect(msgCountAfter).toBe(msgCountBefore);
      });
    }
  });

  it("非主席位独立记读位、越权 403、移除席位即时生效且经理排除覆盖非主席位成员", async () => {
    const batch = "multi-read-" + crypto.randomUUID().slice(0, 8);
    const seats: Seat[] = [
      { packId: "01", customer: "c01", adjuster: "a01", customers: ["c01", "c02"], adjusters: ["a01", "a02"] },
      { packId: "02", customer: "c02", adjuster: "a02", customers: ["c02", "c01"], adjusters: ["a02", "a01"] },
    ];
    writeFileSync(managerPath, JSON.stringify({
      batch,
      managerHashes: [managerHash("lead-mgr"), managerHash("c02"), managerHash("a02")],
      session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" },
    }), { mode: 0o600 });
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);

    let room01 = "";
    let c02Token = "";
    await verify(batch, seats, async call => {
      room01 = (await call("c02", "v3/rooms")).rooms.find((r: { packId: string }) => r.packId === "01").roomId;
      const { token: c2 } = await call("c02", `v3/rooms/${room01}/session`, { body: {} });
      const { token: a2 } = await call("a02", `v3/rooms/${room01}/session`, { body: {} });
      c02Token = c2;
      await call("c02", `journeys/${room01}/actions`, { token: c2, body: { action: "contacted", requestId: crypto.randomUUID() } });
      await call("a02", `journeys/${room01}/actions`, { token: a2, body: { action: "groupCreated", requestId: crypto.randomUUID() } });
      await call("c02", `journeys/${room01}/actions`, { token: c2, body: { action: "joined", requestId: crypto.randomUUID() } });
      await call("a02", `journeys/${room01}/actions`, {
        token: a2,
        body: { action: "firstReply", note: "我先核实您的查勘与处理安排。", requestId: crypto.randomUUID() },
      });

      // 非主席位 c02 读取后自身未读归零，但同房主席位 c01 仍有未读（按真实 actor 独立记账）
      await call("c02", `journeys/${room01}`, { token: c2 });
      const c02Overview = (await call("c02", "v3/rooms")).rooms.find((r: { packId: string }) => r.packId === "01");
      const c01Overview = (await call("c01", "v3/rooms")).rooms.find((r: { packId: string }) => r.packId === "01");
      expect(c02Overview.unread).toBe(0);
      expect(c01Overview.unread).toBeGreaterThan(0);

      // 越权与经理参与人排除：客户拿顾问 token 被拒；非主席位参与人 c02/a02 禁止查看经理视图，纯经理可查看
      await call("c02", `journeys/${room01}`, { token: a2, status: 403 });
      await call("outsider", "v3/rooms", { status: 403 });
      await call("c02", "v3/quality?view=manager", { managerMode: "regular", status: 403 });
      await call("a02", "v3/quality?view=manager", { managerMode: "regular", status: 403 });
      expect((await call("lead-mgr", "v3/quality?view=manager", { managerMode: "regular" })).cases).toHaveLength(2);
    });

    // 从 01 包移除 c02 后重启：c02 立即失去 01 包旧 token 权限，但仍可访问 02 包
    await verify(batch, [
      { packId: "01", customer: "c01", adjuster: "a01", customers: ["c01"], adjusters: ["a01"] },
      { packId: "02", customer: "c02", adjuster: "a02", customers: ["c02"], adjusters: ["a02"] },
    ], async call => {
      await call("c02", `journeys/${room01}`, { token: c02Token, status: 403 });
      expect((await call("c02", "v3/rooms")).rooms.map((r: { packId: string }) => r.packId)).toEqual(["02"]);
    });
  });

  it("非主席位顾问可查看并回填经理登记的本案整改，经理复验通过且未分配顾问被拦截", async () => {
    const batch = "multi-improv-" + crypto.randomUUID().slice(0, 8);
    const policyPath = join(dir, "multi-improv.json");
    const manager = "improv-mgr";
    const configurer = "improv-cfg";
    const auditor = "improv-aud";
    writeFileSync(managerPath, JSON.stringify({
      batch,
      managerHashes: [managerHash(manager)],
      session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" },
    }), { mode: 0o600 });
    const policy = {
      batch,
      managerHash: managerHash(manager),
      configuredByHash: managerHash(configurer),
      reviewerHash: managerHash(auditor),
      expiresAt: Date.now() + 90 * 60_000,
    };
    const rawPolicy = JSON.stringify(policy);
    writeFileSync(policyPath, rawPolicy, { mode: 0o600 });
    writeFileSync(policyPath + ".review.json", JSON.stringify({
      reviewedByHash: policy.reviewerHash,
      approvalRef: "multi-seat-review",
      reviewedAt: Date.now() - 1000,
      policyDigest: createHash("sha256").update(rawPolicy).digest("hex"),
    }), { mode: 0o600 });
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    vi.stubEnv("CLAIM_V3_IMPROVEMENT_CONFIG", policyPath);

    const seats: Seat[] = [
      { packId: "01", customer: "c01", adjuster: "a01", customers: ["c01", "c02"], adjusters: ["a01", "a02"] },
      { packId: "02", customer: "c03", adjuster: "a03", customers: ["c03"], adjusters: ["a03"] },
    ];
    try {
      await verify(batch, seats, async call => {
        const room01 = (await call("a02", "v3/rooms")).rooms[0].roomId;
        const room02 = (await call("a03", "v3/rooms")).rooms[0].roomId;
        const { token: c1 } = await call("c01", `v3/rooms/${room01}/session`, { body: {} });
        const { token: a2 } = await call("a02", `v3/rooms/${room01}/session`, { body: {} });
        const { token: a3 } = await call("a03", `v3/rooms/${room02}/session`, { body: {} });
        const journey = `journeys/${room01}`;
        const act = (who: string, token: string, action: string, data = {}) => call(who, `${journey}/actions`, {
          token, body: { action, requestId: crypto.randomUUID(), ...data },
        });
        await act("c01", c1, "contacted");
        await act("a02", a2, "groupCreated");
        await act("c01", c1, "joined");
        await act("a02", a2, "firstReply", { note: "已介入核查本案查勘安排。" });
        const sendPromise = async (seconds: number) => {
          const snap = await act("a02", a2, "promise", { seconds });
          const dueAt = snap.promises.find((p: { sentAt?: number }) => p.sentAt === undefined).dueAt;
          await act("a02", a2, "fulfillPromise", { dueAt, message: "已核实进度并告知下一步安排。" });
        };
        await sendPromise(60);

        const route = "v3/quality?view=manager";
        const [{ evidence: [baseline] }] = (await call(manager, route, { managerMode: "regular" })).improvements.cases;
        const registered = await call(manager, route, {
          managerMode: "regular",
          improvementAction: true,
          body: {
            action: "register",
            requestId: crypto.randomUUID(),
            caseId: "01",
            category: "service",
            evidenceId: baseline.id,
            baselineId: baseline.id,
            minutes: 10,
          },
        });

        // 非主席位顾问 a02 应能看到经理登记的整改项并提交回填，未分配到 01 包的 a03 回填被拒
        const advisorView = await call("a02", journey, { token: a2 });
        expect(advisorView.improvements.records.map((r: { id: string }) => r.id)).toContain(registered.id);
        await call("a03", `journeys/${room02}/actions`, {
          token: a3,
          status: 404,
          body: { action: "reportImprovement", id: registered.id, requestId: crypto.randomUUID(), evidenceId: null },
        });
        await sendPromise(60);
        const followup = (await call("a02", journey, { token: a2 })).improvements.evidence.at(-1);
        await act("a02", a2, "reportImprovement", { id: registered.id, evidenceId: followup.id });

        // 经理复验应成功且达标
        await call(manager, route, {
          managerMode: "regular",
          improvementAction: true,
          body: { action: "review", caseId: "01", id: registered.id, requestId: crypto.randomUUID() },
        });
        const reviewed = (await call(manager, route, { managerMode: "regular" })).improvements.cases[0].records[0];
        expect(reviewed.state).toBe("reviewed");
        expect(reviewed.assessment.outcome).toBe("已达标");
      });
    } finally {
      vi.stubEnv("CLAIM_V3_IMPROVEMENT_CONFIG", undefined);
      vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", undefined);
    }
  });

  it("V5 多席位下非主席位客户可逐条评价、非主席位顾问可接管并发送人工交接协同提案", async () => {
    const batch = "multi-v5-" + crypto.randomUUID().slice(0, 8);
    const seats: Seat[] = [
      { packId: "02", customer: "c02", adjuster: "a02", customers: ["c02", "c01"], adjusters: ["a02", "a01"] },
    ];
    await verify(batch, seats, async call => {
      const roomId = (await call("c01", "v3/rooms")).rooms[0].roomId;
      const { token: c1 } = await call("c01", `v3/rooms/${roomId}/session`, { body: {} });
      const { token: a1 } = await call("a01", `v3/rooms/${roomId}/session`, { body: {} });
      const endpoint = `journeys/${roomId}`;
      const act = (who: string, token: string, action: string, data = {}) => call(who, `${endpoint}/actions`, {
        token, body: { action, requestId: crypto.randomUUID(), ...data },
      });
      await act("c01", c1, "contacted");
      await act("a01", a1, "groupCreated");
      await act("c01", c1, "joined");

      // 非主席位客户 c01 可逐条评价，顾问 a01 不可评价
      const aiMsg = group.appendMessage({ roomId, senderRole: "agent", senderName: "安安", body: "已收到您的合成咨询，正在核实。" }).message;
      const fb = await call("c01", `${endpoint}/feedback`, {
        token: c1,
        body: { messageId: aiMsg.id, requestId: crypto.randomUUID(), sentiment: "up", comment: "非主席位示例评价" },
      });
      expect(fb.feedback.version).toBe(1);
      await call("a01", `${endpoint}/feedback`, {
        token: a1,
        status: 403,
        body: { messageId: aiMsg.id, requestId: crypto.randomUUID(), sentiment: "up" },
      });

      // 触发客户人工交接，构造 V5 交接提案，非主席位顾问 a01 接手后应可通过 authorizedAssist 审批发送
      const customerMsg = group.appendMessage({ roomId, senderRole: "customer", senderName: "示例客户", body: "我需要理赔管家人工确认进度。" }).message;
      await act("c01", c1, "human");
      const { getJourney, currentV5Adjuster } = await import("../src/group/journey");
      const { openCoreStores } = await import("../src/core/ports");
      const { generateProposal } = await import("../src/core/proposal-engine");
      const { createDemoCoreClaimPort } = await import("../src/adapters/demo/demo-ports");
      const humanAt = getJourney(roomId)!.events.find(e => e.key === "human")!.at;
      const room = group.getRoom(roomId)!;
      openCoreStores(appStore.getDb());
      const proposal = generateProposal(appStore.getDb(), {
        caseId: room.caseId,
        roomId,
        triggerEventId: `ev_${crypto.randomUUID()}`,
        latestCustomerMessageId: customerMsg.id,
        customerText: customerMsg.body,
        corePort: createDemoCoreClaimPort(),
        agentMode: room.agentMode,
        overrideCategory: "handover",
        supersedePending: false,
        v5: { handoffEventAt: humanAt, handoffOperator: currentV5Adjuster(roomId) },
      });

      await act("a01", a1, "humanClaim");
      const resolved = await act("a01", a1, "resolveProposal", {
        proposalId: proposal.id,
        resolution: { action: "edit_send", editedBody: "我已接手核实本案材料进度，下一步为您跟进处理并及时同步结果。" },
      });
      expect(resolved.ok).toBe(true);
      expect(resolved.sentMessageId).toBeTruthy();
    }, true, true);
  });

  it("多席位下四类材料核验动作覆盖次席顾问、主席位轮换、移除撤权与跨房越权拒绝", async () => {
    const batch = "multi-mat-" + crypto.randomUUID().slice(0, 8);
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    let room04 = "";
    let room05 = "";
    let openedBy = "";
    let resolvedId = "";
    let removedSecToken = "";
    let oldPrimaryToken = "";
    const mediaAfterResolve = () => {
      const m = group.saveVerifiedSyntheticMedia({
        roomId: room04, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
      });
      group.appendMessage({
        roomId: room04, senderRole: "customer", senderName: "示例客户", body: "合成补件照",
        mediaIds: [m.id], senderStandIn: "real", createdAt: Date.now(),
      });
      return m;
    };
    const countDomainEvents = () => Number((appStore.getDb()
      .prepare("SELECT COUNT(*) AS n FROM domain_events WHERE room_id=?").get(room04) as { n: number }).n);
    try {
      // 1) 旧单席格式建房并触发材料诉求
      await verify(batch, [{ packId: "04", customer: "c04", adjuster: "a04" }, { packId: "05", customer: "c05", adjuster: "a05" }], async call => {
        room04 = (await call("c04", "v3/rooms")).rooms[0].roomId;
        room05 = (await call("c05", "v3/rooms")).rooms[0].roomId;
        const { token: c4 } = await call("c04", `v3/rooms/${room04}/session`, { body: {} });
        const { token: a4 } = await call("a04", `v3/rooms/${room04}/session`, { body: {} });
        oldPrimaryToken = a4;
        await call("c04", `journeys/${room04}/actions`, { token: c4, body: { action: "contacted", requestId: crypto.randomUUID() } });
        await call("a04", `journeys/${room04}/actions`, { token: a4, body: { action: "groupCreated", requestId: crypto.randomUUID() } });
        await call("c04", `journeys/${room04}/actions`, { token: c4, body: { action: "joined", requestId: crypto.randomUUID() } });
        await call("c04", `journeys/${room04}/talk`, { token: c4, body: { text: "还要补传哪些资料？", requestId: crypto.randomUUID() } });
        const snap = await call("a04", `journeys/${room04}`, { token: a4 });
        openedBy = snap.experienceMaterials.demands[0].openedBy;
      });

      // 2) 升级多席位：次席 a06 执行全部四类动作 + 客户/跨房/代演拒绝
      await verify(batch, [
        { packId: "04", customer: "c04", adjuster: "a04", customers: ["c04"], adjusters: ["a04", "a06"] },
        { packId: "05", customer: "c05", adjuster: "a05" },
      ], async call => {
        const { token: c4 } = await call("c04", `v3/rooms/${room04}/session`, { body: {} });
        const { token: a6 } = await call("a06", `v3/rooms/${room04}/session`, { body: {} });
        const { token: a5 } = await call("a05", `v3/rooms/${room05}/session`, { body: {} });
        removedSecToken = a6;
        const postMat = (who: string, room: string, token: string, body: Record<string, unknown>, status = 200) =>
          call(who, `journeys/${room}/actions`, { token, body: { requestId: crypto.randomUUID(), ...body }, status });

        // 客户席位、跨房顾问 a05 均被 403 拒绝且零新增事件
        const beforeReject = countDomainEvents();
        await postMat("c04", room04, c4, { action: "verifyMaterials", materialsCount: 1 }, 403);
        await postMat("a05", room04, a5, { action: "verifyMaterials", materialsCount: 1 }, 403);
        expect(countDomainEvents()).toBe(beforeReject);

        // 次席 a06 执行 verifyMaterials -> resolveMaterialDemand -> recordMaterialReopenReceipt -> reopenMaterialDemand
        const check = await postMat("a06", room04, a6, { action: "verifyMaterials", materialsCount: 2 });
        expect(check).toMatchObject({ ok: true, credentialKind: "adjuster_material_check" });
        const resolved = await postMat("a06", room04, a6, {
          action: "resolveMaterialDemand", openedBy, credentialKind: check.credentialKind, credentialId: check.credentialId,
        });
        expect(resolved).toMatchObject({ ok: true, idempotent: false, openedBy });
        resolvedId = resolved.resolvedId;

        const m = mediaAfterResolve();
        const receipt = await postMat("a06", room04, a6, {
          action: "recordMaterialReopenReceipt", sourceKind: "customer_media", sourceId: m.id,
        });
        expect(receipt).toMatchObject({ ok: true, evidenceKind: "supplement_receipt" });
        const reopened = await postMat("a06", room04, a6, {
          action: "reopenMaterialDemand", openedBy, resolvedId,
          evidenceKind: receipt.evidenceKind, evidenceId: receipt.evidenceId,
        });
        expect(reopened).toMatchObject({ ok: true, idempotent: false, reopens: 1 });
      });

      // 3) 主席位轮换为 a07（移除原主席 a04 与原次席 a06，保留新次席 a08）：原 token 与有效 cookie 失权后四动作均 403 零写入
      await verify(batch, [
        { packId: "04", customer: "c04", adjuster: "a07", customers: ["c04"], adjusters: ["a07", "a08"] },
        { packId: "05", customer: "c05", adjuster: "a05" },
      ], async call => {
        const { token: a7 } = await call("a07", `v3/rooms/${room04}/session`, { body: {} });
        const { token: a8 } = await call("a08", `v3/rooms/${room04}/session`, { body: {} });
        const { token: a5 } = await call("a05", `v3/rooms/${room05}/session`, { body: {} });
        const beforeEvents = countDomainEvents();
        const mProbe = mediaAfterResolve();
        for (const payload of [
          { action: "verifyMaterials", materialsCount: 1 },
          { action: "recordMaterialReopenReceipt", sourceKind: "customer_media", sourceId: mProbe.id },
          { action: "resolveMaterialDemand", openedBy, credentialKind: "adjuster_material_check", credentialId: "0".repeat(64) },
          { action: "reopenMaterialDemand", openedBy, resolvedId, evidenceKind: "supplement_receipt", evidenceId: "0".repeat(64) },
        ]) {
          // 移除次席/原主席旧 token 已被吊销（401），持有效平台 cookie 但失权请求会话（403），他案顾问 token 跨房越权（403）
          await call("a06", `journeys/${room04}/actions`, { token: removedSecToken, body: { requestId: crypto.randomUUID(), ...payload }, status: 401 });
          await call("a04", `journeys/${room04}/actions`, { token: oldPrimaryToken, body: { requestId: crypto.randomUUID(), ...payload }, status: 401 });
          await call("a06", `v3/rooms/${room04}/session`, { body: {}, status: 403 });
          await call("a05", `journeys/${room04}/actions`, { token: a5, body: { requestId: crypto.randomUUID(), ...payload }, status: 403 });
        }
        // 模拟持有效平台 cookie 且未吊销的会话失去成员资格（直接移除 member 行但保留 token）：四动作全部 403 零写入
        const { token: a8BeforeDrop } = await call("a08", `v3/rooms/${room04}/session`, { body: {} });
        const a8Hash = createHash("sha256").update("a08").digest("hex");
        appStore.getDb().prepare("DELETE FROM group_v3_room_members WHERE room_id=? AND role='adjuster' AND actor=?").run(room04, a8Hash);
        for (const payload of [
          { action: "verifyMaterials", materialsCount: 1 },
          { action: "recordMaterialReopenReceipt", sourceKind: "customer_media", sourceId: mProbe.id },
          { action: "resolveMaterialDemand", openedBy, credentialKind: "adjuster_material_check", credentialId: "0".repeat(64) },
          { action: "reopenMaterialDemand", openedBy, resolvedId, evidenceKind: "supplement_receipt", evidenceId: "0".repeat(64) },
        ]) {
          await call("a08", `journeys/${room04}/actions`, { token: a8BeforeDrop, body: { requestId: crypto.randomUUID(), ...payload }, status: 403 });
        }
        // 恢复 a08 成员行后继续验证新主席 a07 与新次席 a08 协作办结
        appStore.getDb().prepare("INSERT OR IGNORE INTO group_v3_room_members (room_id, role, actor) VALUES (?, 'adjuster', ?)").run(room04, a8Hash);
        expect(countDomainEvents()).toBe(beforeEvents);

        // 新主席 a07 与新次席 a08 可正常协作办结
        const cNew = await call("a07", `journeys/${room04}/actions`, { token: a7, body: { action: "verifyMaterials", materialsCount: 1, requestId: crypto.randomUUID() } });
        const rNew = await call("a08", `journeys/${room04}/actions`, { token: a8, body: {
          action: "resolveMaterialDemand", openedBy, credentialKind: cNew.credentialKind, credentialId: cNew.credentialId, requestId: crypto.randomUUID(),
        } });
        expect(rNew).toMatchObject({ ok: true, idempotent: false });

        // 顾问代演状态拒绝
        const { setStandIn } = await import("../src/group/journey");
        setStandIn(room04, "adjuster");
        const beforeStandIn = countDomainEvents();
        await call("a07", `journeys/${room04}/actions`, { token: a7, body: { action: "verifyMaterials", materialsCount: 1, requestId: crypto.randomUUID() }, status: 403 });
        expect(countDomainEvents()).toBe(beforeStandIn);
      });
    } finally {
      vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", undefined);
    }
  });
});
