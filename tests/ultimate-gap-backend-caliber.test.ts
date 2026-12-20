import crypto, { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GroupRealtimeHub } from "../src/group/realtime";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

vi.mock("../src/group/v3-access-identity", async () => ({
  ...(await vi.importActual<typeof import("../src/group/v3-access-identity")>(
    "../src/group/v3-access-identity",
  )),
  resolveIdentity: async (_: unknown, cookie?: string) => cookie?.split("=")[1] || null,
}));

const dir = mkdtempSync(join(tmpdir(), "gap-backend-caliber-"));
const seatsPath = join(dir, "seats.json");
const managerPath = join(dir, "manager.json");
const hashOf = (name: string) => createHash("sha256").update(name).digest("hex");

let appStore: typeof import("../src/store");
let group: typeof import("../src/group/store");
let createGroupRouter: typeof import("../src/group/router").createGroupRouter;
let journeyMod: typeof import("../src/group/journey");
let experienceMod: typeof import("../src/group/v3-experience-evidence");
let v3Packs: typeof import("../src/group/v3-packs").v3Packs;

beforeAll(async () => {
  vi.stubEnv("DB_PATH", ":memory:");
  appStore = await import("../src/store");
  appStore.initStore();
  group = await import("../src/group/store");
  group.initGroupStore();
  createGroupRouter = (await import("../src/group/router")).createGroupRouter;
  journeyMod = await import("../src/group/journey");
  experienceMod = await import("../src/group/v3-experience-evidence");
  v3Packs = (await import("../src/group/v3-packs")).v3Packs;
});

afterAll(() => {
  appStore.getDb().close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const noopHub: GroupRealtimeHub = {
  issueTicket: () => "synthetic-ticket",
  notifyRoom() {},
  disconnectRole() {},
  close() {},
};

function startTestServer(batch: string, seats: Array<{ packId: string; customer: string; adjuster: string }>, v5 = false) {
  writeFileSync(
    seatsPath,
    JSON.stringify({
      batch,
      seats,
      ...(v5 ? { stopAfterIntakeConfirmation: true } : {}),
      session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" },
    }),
  );
  vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);
  const app = express().use(createGroupRouter(noopHub, { proposalEngineEnabled: true }));
  const server = app.listen(0, "127.0.0.1");
  return server;
}

describe("工作包 W2：后端 9 类需求口径、观察路由代理头契约、顾问质检透出与提案 requestId 幂等（示例/合成）", () => {
  it("1. 统一 9 类需求（6 服务 + 3 风险）完整留痕、统计输出与脱敏兼容", () => {
    const batch = `synthetic-9needs-${crypto.randomUUID().slice(0, 8)}`;
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    experienceMod.initV3Experience(batch);

    const launchRoom = (packId: "01" | "02") => {
      const pack = v3Packs[packId];
      const { roomId } = journeyMod.startJourney({
        packId,
        requestId: crypto.randomUUID(),
        collision: pack.collision,
        safe: true,
        injury: false,
        drivable: true,
        rescue: false,
      });
      appStore
        .getDb()
        .prepare("INSERT INTO group_v3_rooms(room_id,batch,pack_id,customer,adjuster) VALUES (?,?,?,?,?)")
        .run(roomId, batch, packId, `syn-cus-${packId}`, `syn-adj-${packId}`);
      for (const [role, action] of [
        ["customer", "contacted"],
        ["adjuster", "groupCreated"],
        ["customer", "joined"],
      ] as const) {
        journeyMod.applyJourneyAction(roomId, role, { action, requestId: crypto.randomUUID() });
      }
      return roomId;
    };

    const room01 = launchRoom("01");
    const room02 = launchRoom("02");

    const secretComplaint = "我要向银保监12378正式投诉，合成原文不可外泄";
    const secretInjury = "后排乘客受伤流血正在住院，合成伤情原文";
    const secretHandoff = "请立刻转人工专员来对接，合成转人工原文";

    journeyMod.talkInJourney(room01, "customer", {
      text: "进度到哪一步了？还要补传哪些资料？",
      requestId: crypto.randomUUID(),
    });
    journeyMod.talkInJourney(room01, "customer", {
      text: secretComplaint,
      requestId: crypto.randomUUID(),
    });
    journeyMod.talkInJourney(room01, "customer", {
      text: "我要继续向12378投诉处理太慢",
      requestId: crypto.randomUUID(),
    });
    journeyMod.talkInJourney(room02, "customer", {
      text: secretInjury,
      requestId: crypto.randomUUID(),
    });
    journeyMod.talkInJourney(room02, "customer", {
      text: secretHandoff,
      requestId: crypto.randomUUID(),
    });

    const report = experienceMod.managerExperience(
      batch,
      [
        { room_id: room01, pack_id: "01" },
        { room_id: room02, pack_id: "02" },
      ],
      Date.now(),
    )!;

    // 全部 9 类需求（保留原有 6 类在前 + 补齐 3 类风险在后）
    expect(report.totals.demandCounts.map(item => item.key)).toEqual([
      "progress",
      "materials",
      "payment",
      "inspection",
      "repair",
      "follow_up",
      "complaint",
      "injury",
      "handoff",
    ]);
    expect(report.totals.needs.map(item => item.label)).toEqual([
      "案件进度",
      "补传材料",
      "赔款与账单",
      "查勘与定损",
      "维修安排",
      "联系与跟进",
      "投诉",
      "人伤",
      "转人工",
    ]);

    expect(report.totals.demandCounts.find(item => item.key === "complaint")).toMatchObject({
      label: "投诉",
      cases: { numerator: 1, denominator: 2 },
      demands: 1,
      open: 1,
      resolved: 0,
      followUps: 1,
    });
    expect(report.totals.demandCounts.find(item => item.key === "injury")).toMatchObject({
      label: "人伤",
      cases: { numerator: 1, denominator: 2 },
      demands: 1,
      open: 1,
    });
    expect(report.totals.demandCounts.find(item => item.key === "handoff")).toMatchObject({
      label: "转人工",
      cases: { numerator: 1, denominator: 2 },
      demands: 1,
      open: 1,
    });

    // 脱敏边界：原始客户文本不得泄漏
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("合成原文不可外泄");
    expect(serialized).not.toContain("合成伤情原文");
    expect(serialized).not.toContain("合成转人工原文");

    // 办结口径不放宽：风险类诉求不得通过材料办结接口强行办结
    const complaintOpenedBy = report.cases[0].needs.find(n => n.label === "投诉")!.episodes[0].openedBy;
    const check = experienceMod.recordExperienceMaterialCheck(room01, crypto.randomUUID(), 1);
    expect(check.ok).toBe(true);
    if (!check.ok) throw new Error("unexpected");
    expect(
      experienceMod.resolveExperienceMaterialDemand(room01, {
        openedBy: complaintOpenedBy,
        credentialKind: "adjuster_material_check",
        credentialId: check.credentialId,
      }),
    ).toMatchObject({ ok: false, status: 400 });
  });

  it("2. v5-observation-route 代理头安全契约回归（锁定 observationQuality 需 regular，mirrorMediaRoute 豁免未设但拒 experience）", async () => {
    const batch = `synthetic-obs-hdr-${crypto.randomUUID().slice(0, 8)}`;
    writeFileSync(
      managerPath,
      JSON.stringify({
        batch,
        managerHashes: ["obs-w2", "mgr-w2"].map(hashOf),
        mirrorAccess: { observerHashes: [hashOf("obs-w2")], packs: ["02"] },
        session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" },
      }),
      { mode: 0o600 },
    );
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);

    const server = startTestServer(batch, [{ packId: "02", customer: "c02-obs", adjuster: "a02-obs" }], true);
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`;
    try {
      const db = appStore.getDb();
      const row = db
        .prepare("SELECT room_id FROM group_v3_rooms WHERE batch = ? AND pack_id = '02'")
        .get(batch) as { room_id: string };
      const roomId = row.room_id;
      const media = group.saveVerifiedSyntheticMedia({
        roomId,
        uploaderRole: "customer",
        source: "server_generated_sample",
        sampleId: "panorama",
        assetKind: "panorama",
      });
      group.appendMessage({
        roomId,
        senderRole: "customer",
        senderName: "合成客户",
        mediaIds: [media.id],
        kind: "image",
      });

      const req = (path: string, who?: string, mode?: string) =>
        fetch(base + path, {
          headers: {
            ...(who ? { cookie: `example=${who}` } : {}),
            ...(mode !== undefined ? { "x-claim-platform-mode": mode } : {}),
          },
        });

      // observationQuality (view=scope/mirror/recap)：必须携带 regular 代理头（与 tests/v3-access.test.ts:1577 锁定契约一致）
      expect((await req("v3/quality?view=scope", undefined, "regular")).status).toBe(401);
      expect((await req("v3/quality?view=scope", "obs-w2")).status).toBe(403);
      expect((await req("v3/quality?view=scope", "obs-w2", "experience")).status).toBe(403);
      expect((await req("v3/quality?view=scope", "mgr-w2", "regular")).status).toBe(403);
      expect((await req("v3/quality?view=scope", "c02-obs", "regular")).status).toBe(403);
      const okScope = await req("v3/quality?view=scope", "obs-w2", "regular");
      expect(okScope.status).toBe(200);
      expect(await okScope.json()).toMatchObject({ batch, packs: ["02"] });

      // mirrorMediaRoute (dedicatedMirrorResource = true)：允许未设代理头，但仍拒绝 experience 与越权角色
      expect((await req(`v3/mirror/media/${media.id}?pack=02`, "obs-w2")).status).toBe(200);
      expect((await req(`v3/mirror/media/${media.id}?pack=02`, "obs-w2", "experience")).status).toBe(403);
      expect((await req(`v3/mirror/media/${media.id}?pack=02`, "c02-obs")).status).toBe(403);
      expect((await req(`v3/mirror/media/${media.id}?pack=02`, undefined)).status).toBe(401);
    } finally {
      server.close();
    }
  });

  it("3. 顾问无参 GET /api/v3/quality 增量透出只读 qualityReview 与 proposalStats 且零写入、零内部泄露", async () => {
    const batch = `synthetic-adj-qc-${crypto.randomUUID().slice(0, 8)}`;
    const server = startTestServer(batch, [
      { packId: "01", customer: "c01-qc", adjuster: "a01-qc" },
      { packId: "02", customer: "c02-qc", adjuster: "a02-qc" },
    ]);
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`;
    try {
      const api = async (who: string, path: string, init: RequestInit = {}) => {
        const res = await fetch(base + path, {
          ...init,
          headers: {
            ...(who ? { cookie: `example=${who}` } : {}),
            ...(init.body ? { "content-type": "application/json" } : {}),
            ...init.headers,
          },
        });
        return { status: res.status, json: await res.json() };
      };

      // 未登录 401，客户 403
      expect((await api("", "v3/quality")).status).toBe(401);
      expect((await api("c01-qc", "v3/quality")).status).toBe(403);

      const { json: roomsJson } = await api("a01-qc", "v3/rooms");
      const room01 = roomsJson.rooms[0].roomId as string;
      const { json: cusSess } = await api("c01-qc", `v3/rooms/${room01}/session`, { method: "POST", body: "{}" });
      const { json: adjSess } = await api("a01-qc", `v3/rooms/${room01}/session`, { method: "POST", body: "{}" });

      for (const [who, token, action] of [
        ["c01-qc", cusSess.token, "contacted"],
        ["a01-qc", adjSess.token, "groupCreated"],
        ["c01-qc", cusSess.token, "joined"],
      ] as const) {
        await api(who, `journeys/${room01}/actions`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify({ action, requestId: crypto.randomUUID() }),
        });
      }

      // 写入一条内部机密消息（绝不得进入 qualityReview）与一条触发指令性用语警告的对客消息
      const internalSecret = "SYN-INTERNAL-ONLY-MARKER-9981";
      group.appendMessage({
        roomId: room01,
        senderRole: "agent",
        senderName: "岗位助手",
        visibility: "internal",
        kind: "card",
        card: {
          type: "internal_alert",
          title: "岗位知识参考",
          rows: [{ label: "内部规则", value: internalSecret }],
        },
      });
      group.appendMessage({
        roomId: room01,
        senderRole: "adjuster",
        senderName: "合成顾问",
        visibility: "all",
        body: "你必须今天把全部单据交齐，否则不受理。",
      });
      // 模拟历史公共消息包含内部受限标记，验证脱敏兜底
      group.appendMessage({
        roomId: room01,
        senderRole: "adjuster",
        senderName: "合成顾问",
        visibility: "all",
        body: `您好，参考说明 ${internalSecret}`,
      });

      // 客户发问触发一条提案并一键采纳
      await api("c01-qc", `journeys/${room01}/talk`, {
        method: "POST",
        headers: { authorization: `Bearer ${cusSess.token}` },
        body: JSON.stringify({ text: "我的案件进度到哪一步了？", requestId: crypto.randomUUID() }),
      });
      const { json: propList } = await api("a01-qc", `journeys/${room01}/proposals`, {
        headers: { authorization: `Bearer ${adjSess.token}` },
      });
      expect(propList.activeProposal).toBeTruthy();
      const resolveRes = await api("a01-qc", `journeys/${room01}/proposals/${propList.activeProposal.id}/resolve`, {
        method: "POST",
        headers: { authorization: `Bearer ${adjSess.token}` },
        body: JSON.stringify({ action: "approve", requestId: crypto.randomUUID() }),
      });
      expect(resolveRes.status).toBe(200);

      // 零写入校验：调用 GET /api/v3/quality 前后 total_changes() 不变
      const db = appStore.getDb();
      const changesBefore = db.prepare("SELECT total_changes() AS n").get()?.n;
      const qualityRes = await api("a01-qc", "v3/quality");
      const changesAfter = db.prepare("SELECT total_changes() AS n").get()?.n;
      expect(qualityRes.status).toBe(200);
      expect(changesAfter).toBe(changesBefore);

      // 既有结构向后兼容 + 增量透出 qualityReview 与 proposalStats
      expect(qualityRes.json.asOf).toEqual(expect.any(Number));
      expect(qualityRes.json.cases).toHaveLength(1);
      expect(qualityRes.json.cases[0]).toMatchObject({ roomId: room01, packId: "01" });
      expect(qualityRes.json.proposalStats).toMatchObject({
        total: 1,
        approved: 1,
        pending: 0,
        adoptionRate: 1,
      });
      expect(qualityRes.json.qualityReview).toMatchObject({
        checkedMessages: expect.any(Number),
        highRiskCount: 0,
        warnCount: 2,
      });
      expect(qualityRes.json.qualityReview.findings.map((f: { checkId: string }) => f.checkId)).toEqual([
        "greeting",
        "directive_tone",
        "repair_choice_notice",
        "prohibited_promise",
      ]);
      expect(JSON.stringify(qualityRes.json)).not.toContain(internalSecret);

      // 另一名顾问 a02-qc 仅看到自己 02 组的零提案统计，不串案
      const otherQuality = await api("a02-qc", "v3/quality");
      expect(otherQuality.status).toBe(200);
      expect(otherQuality.json.proposalStats.total).toBe(0);
    } finally {
      server.close();
    }
  });

  it("4. resolveProposal 透传 requestId：同键幂等返回 200，异键重复返回 409 INVALID_STATE，客户调用返回 403", async () => {
    const app = express().use("/demos/chat", createGroupRouter(noopHub, { proposalEngineEnabled: true }));
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/demos/chat`;

    try {
      const startRes = await fetch(`${base}/api/journeys`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scenario: "quick",
          requestId: crypto.randomUUID(),
          safe: true,
          injury: false,
          drivable: true,
          rescue: false,
          collision: "single",
        }),
      });
      expect(startRes.status).toBe(201);
      const { roomId, customer, adjuster } = (await startRes.json()) as {
        roomId: string;
        customer: { token: string };
        adjuster: { token: string };
      };

      for (const [token, action] of [
        [customer.token, "contacted"],
        [adjuster.token, "groupCreated"],
        [customer.token, "joined"],
      ] as const) {
        const res = await fetch(`${base}/api/journeys/${roomId}/actions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ action, requestId: crypto.randomUUID() }),
        });
        expect(res.status).toBe(200);
      }

      const sendCustomerTalk = async (text: string) => {
        const res = await fetch(`${base}/api/journeys/${roomId}/talk`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${customer.token}` },
          body: JSON.stringify({ text, requestId: crypto.randomUUID() }),
        });
        expect(res.status).toBe(200);
        const listRes = await fetch(`${base}/api/journeys/${roomId}/proposals`, {
          headers: { authorization: `Bearer ${adjuster.token}` },
        });
        const listJson = (await listRes.json()) as { activeProposal: { id: string } };
        return listJson.activeProposal.id;
      };

      const resolve = (proposalId: string, token: string, body: Record<string, unknown>) =>
        fetch(`${base}/api/journeys/${roomId}/proposals/${proposalId}/resolve`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        });

      // 场景 A：approve 同 requestId 幂等重放（即使客户随后发了新消息）、异 requestId 返 409、客户调用返 403
      const propA = await sendCustomerTalk("请问理赔进度到哪一步了？");
      expect((await resolve(propA, customer.token, { action: "approve", requestId: crypto.randomUUID() })).status).toBe(403);
      expect((await resolve(propA, adjuster.token, { action: "approve", requestId: "   " })).status).toBe(400);
      expect((await resolve(propA, adjuster.token, { action: "approve", requestId: 12345 })).status).toBe(400);

      const reqApprove = crypto.randomUUID();
      const firstApprove = await resolve(propA, adjuster.token, { action: "approve", requestId: reqApprove });
      expect(firstApprove.status).toBe(200);
      const firstApproveJson = (await firstApprove.json()) as { sentMessageId: string; proposal: { status: string } };
      expect(firstApproveJson.proposal.status).toBe("approved");

      // 客户发新消息模拟网络超时期间状态已推进
      const propB = await sendCustomerTalk("还需要补拍哪些照片？");

      const msgCountBeforeReplay = Number(
        (appStore.getDb().prepare("SELECT COUNT(*) AS n FROM group_messages WHERE room_id = ?").get(roomId) as { n: number }).n,
      );

      // 同 (proposalId, approve, requestId) 重放仍返回 200 及原 sentMessageId，且不重复发消息
      const replayApprove = await resolve(propA, adjuster.token, { action: "approve", requestId: reqApprove });
      expect(replayApprove.status).toBe(200);
      const replayApproveJson = (await replayApprove.json()) as { idempotent: boolean; sentMessageId: string };
      expect(replayApproveJson.idempotent).toBe(true);
      expect(replayApproveJson.sentMessageId).toBe(firstApproveJson.sentMessageId);

      // 确认 propA 的重放没有额外写任何消息
      const msgCountAfterReplay = Number(
        (appStore.getDb().prepare("SELECT COUNT(*) AS n FROM group_messages WHERE room_id = ?").get(roomId) as { n: number }).n,
      );
      expect(msgCountAfterReplay).toBe(msgCountBeforeReplay);

      // 异 requestId 或换用不同 action 重复操作已结案提案返回 409 INVALID_STATE
      const diffReqApprove = await resolve(propA, adjuster.token, { action: "approve", requestId: crypto.randomUUID() });
      expect(diffReqApprove.status).toBe(409);
      expect((await diffReqApprove.json()).code).toBe("INVALID_STATE");

      const diffActionSameReq = await resolve(propA, adjuster.token, { action: "reject", requestId: reqApprove });
      expect(diffActionSameReq.status).toBe(409);
      expect((await diffActionSameReq.json()).code).toBe("INVALID_STATE");

      // 场景 B：edit_send 同 requestId + 同正文幂等返 200；同 requestId 篡改正文返 409；异 requestId 返 409
      const reqEdit = crypto.randomUUID();
      const editedBody = "您好，请先拍车辆全景照，再补拍受损部位清晰近照。";
      const firstEdit = await resolve(propB, adjuster.token, { action: "edit_send", editedBody, requestId: reqEdit });
      expect(firstEdit.status).toBe(200);
      const firstEditJson = (await firstEdit.json()) as { sentMessageId: string; proposal: { status: string } };
      expect(firstEditJson.proposal.status).toBe("edited_and_sent");

      const replayEdit = await resolve(propB, adjuster.token, { action: "edit_send", editedBody, requestId: reqEdit });
      expect(replayEdit.status).toBe(200);
      expect((await replayEdit.json())).toMatchObject({ idempotent: true, sentMessageId: firstEditJson.sentMessageId });

      const mutatedEdit = await resolve(propB, adjuster.token, {
        action: "edit_send",
        editedBody: "您好，改成了另一段不同的话术。",
        requestId: reqEdit,
      });
      expect(mutatedEdit.status).toBe(409);
      expect((await mutatedEdit.json()).code).toBe("INVALID_STATE");

      // 场景 C：reject 经 /actions resolveProposal 通道透传 requestId 幂等返 200，异 requestId 返 409
      const propC = await sendCustomerTalk("账单金额什么时候出？");
      const reqReject = crypto.randomUUID();
      const firstReject = await fetch(`${base}/api/journeys/${roomId}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${adjuster.token}` },
        body: JSON.stringify({
          action: "resolveProposal",
          proposalId: propC,
          resolution: { action: "reject", rejectReason: "policy_mismatch", requestId: reqReject },
        }),
      });
      expect(firstReject.status).toBe(200);

      const replayReject = await fetch(`${base}/api/journeys/${roomId}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${adjuster.token}` },
        body: JSON.stringify({
          action: "resolveProposal",
          proposalId: propC,
          resolution: { action: "reject", rejectReason: "policy_mismatch", requestId: reqReject },
        }),
      });
      expect(replayReject.status).toBe(200);
      expect((await replayReject.json()).idempotent).toBe(true);

      const diffReqReject = await resolve(propC, adjuster.token, {
        action: "reject",
        rejectReason: "policy_mismatch",
        requestId: crypto.randomUUID(),
      });
      expect(diffReqReject.status).toBe(409);
      expect((await diffReqReject.json()).code).toBe("INVALID_STATE");
    } finally {
      server.close();
    }
  });
});
