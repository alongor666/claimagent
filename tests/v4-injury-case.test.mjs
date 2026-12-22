import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, describe, expect, it, vi } from "vitest";
import { SUBROGATION_DISCOURAGE_PATTERN } from "../src/core/compliance-patterns.ts";
import { filterOutboundText } from "../src/core/outbound-filter.ts";
import { generateProposal, senseCustomerMessage, validateProposalOutbound } from "../src/core/proposal-engine.ts";
import { reviewRoomConversation } from "../src/core/quality-judge.ts";
import { route } from "../src/rules/engine.ts";
import { computeDualExposureSettlement, INJURY_ROUTING_CALIBER_NOTE, INJURY_THIRD_PARTY_RECIPIENT } from "../src/group/v4-injury-case.ts";
import { getScenarioPack, hasScenarioPack, singleCaseOnlyPacks, v3Packs } from "../src/group/v3-packs.ts";
import { hasArrangement } from "../src/group/v3-service.ts";
import { singleCaseRecipient } from "../src/group/v4-single-case.ts";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("../src/group/v3-access-identity", async () => ({
  ...(await vi.importActual("../src/group/v3-access-identity.ts")),
  resolveIdentity: async (_session, cookie) => {
    const match = /(?:^|;\s*)demoSeat=([^;]+)/.exec(cookie ?? "");
    return match ? match[1] : null;
  },
  resolveProjectIdentity: async (_session, cookie) => {
    const match = /(?:^|;\s*)demoSeat=([^;]+)/.exec(cookie ?? "");
    return match ? { subject: match[1], username: match[1] } : null;
  },
}));

const tempDirs = [];
const sha = (value) => createHash("sha256").update(value).digest("hex");

function makeDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function closeTestResources({ server, getDb }) {
  const errors = [];
  if (server) {
    try {
      server.closeAllConnections?.();
      if (server.listening) await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    } catch (err) {
      console.error("[v4-injury-case] 关闭测试服务失败:", err);
      errors.push(err);
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  let db;
  try {
    db = getDb?.();
  } catch {
    db = undefined;
  }
  if (db) {
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch (err) {
      console.error("[v4-injury-case] WAL checkpoint 失败:", err);
    }
    try {
      db.close();
    } catch (err) {
      console.error("[v4-injury-case] 关闭测试数据库失败:", err);
      errors.push(err);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, "关闭测试资源失败");
}

async function removeDirsWithDeadline(dirs, budgetMs) {
  const deadline = Date.now() + budgetMs;
  const errors = [];
  for (const dir of dirs) {
    let lastErr;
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
  if (errors.length > 1) throw new AggregateError(errors, "清理测试临时目录失败");
}

afterAll(async () => {
  vi.unstubAllEnvs();
  const pending = tempDirs.splice(0);
  await removeDirsWithDeadline(pending, 10_000);
}, 30_000);

const injuryReportFacts = {
  safe: true,
  injury: true,
  drivable: true,
  rescue: false,
  collision: "multiple",
};

describe("ADR 0042 · 11 组双方涉第三者人伤契约、双 Exposure 算例与合规守卫", () => {
  it("v3Packs 严格保持 01–10 共 10 项，11 组隔离在 singleCaseOnlyPacks 且分流边界准确", () => {
    expect(Object.keys(v3Packs).sort()).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]);
    expect(Object.keys(v3Packs)).toHaveLength(10);
    expect(Object.hasOwn(v3Packs, "11")).toBe(false);
    expect(Object.hasOwn(singleCaseOnlyPacks, "11")).toBe(true);
    expect(hasScenarioPack("11")).toBe(true);
    expect(hasScenarioPack("99")).toBe(false);

    const pack11 = getScenarioPack("11");
    expect(pack11).toMatchObject({
      scenario: "onsite",
      rephoto: false,
      collision: "multiple",
      v5: {
        scenario: "onsite",
        packFacts: { estimatedAmount: 8000 },
      },
    });

    // 边界值：8000 + hasInjury -> D9_FORCED_ONSITE；10000 + hasInjury -> R5_MAJOR_CASE
    const d9 = route({
      id: "SIM-PI-BOUND-1",
      reportedAt: pack11.v5.packFacts.reportedAt,
      estimatedAmount: 8000,
      hasInjury: true,
      customerWantsOnsite: true,
      consentSelfService: false,
      riskFlags: [],
      photos: [],
      assessmentApproved: false,
    });
    expect(d9).toMatchObject({ ruleId: "D9_FORCED_ONSITE", track: "onsite" });

    const r5 = route({
      id: "SIM-PI-BOUND-2",
      reportedAt: pack11.v5.packFacts.reportedAt,
      estimatedAmount: 10000,
      hasInjury: true,
      customerWantsOnsite: true,
      consentSelfService: false,
      riskFlags: [],
      photos: [],
      assessmentApproved: false,
    });
    expect(r5).toMatchObject({ ruleId: "R5_MAJOR_CASE", track: "major" });
  });

  it("双 Exposure 精确可复算：人伤 ¥21,500 直赔第三者 + 车损 ¥5,000（含 70% 代位 ¥3,500）赔付被保险人", () => {
    const { propertyExposure, injuryExposure } = computeDualExposureSettlement({
      subrogationRef: "SUBRO-SYN-TEST01",
      r4ApprovedAt: 1_760_000_000_000,
      mediationAgreementId: "MED-AGREE-TEST01",
    });
    // 人伤线：医保内医疗+营养 23,000 -> 交强险医疗限额 18,000 + 超额 5,000 × 30% = 1,500；误工护理交通 2,000 -> 交强险伤残限额内全赔
    expect(injuryExposure.injuredParty).toBe("third_party_occupant");
    expect(injuryExposure.subrogationApplicable).toBe(false);
    expect(injuryExposure.recipientId).toBe(INJURY_THIRD_PARTY_RECIPIENT);
    expect(injuryExposure.compulsoryMedicalPaid).toBe(18_000);
    expect(injuryExposure.commercialThirdPartyExcessBase).toBe(5_000);
    expect(injuryExposure.commercialThirdPartyMedicalPaid).toBe(1_500);
    expect(injuryExposure.compulsoryDisabilityPaid).toBe(2_000);
    expect(
      injuryExposure.compulsoryMedicalPaid +
        injuryExposure.commercialThirdPartyMedicalPaid +
        injuryExposure.compulsoryDisabilityPaid,
    ).toBe(21_500);
    expect(injuryExposure.totalPayable).toBe(21_500);

    // 车损线：5,000 = 本方 30% (1,500) + 对方 70% 代位先行 (3,500)，赔付被保险人 SYN-INSURED
    expect(propertyExposure.subrogationApplicable).toBe(true);
    expect(propertyExposure.recipientId).toBe(singleCaseRecipient);
    expect(propertyExposure.approvedAmount).toBe(5_000);
    expect(propertyExposure.ownShareAmount).toBe(1_500);
    expect(propertyExposure.subrogationAdvanceAmount).toBe(3_500);
    expect(propertyExposure.ownShareAmount + propertyExposure.subrogationAdvanceAmount).toBe(5_000);
    expect(propertyExposure.totalPayable).toBe(5_000);
  });

  it("出站守卫、hasArrangement 与质检覆盖劝退代位、未签调解宣称人伤最终金额与 R4 未核损预估", () => {
    expect(hasArrangement("您好，我已接手本案，先核实人伤送医并安排无忧托管与医院探视跟进。")).toBe(true);
    expect(hasArrangement("您好，已协助您对接车损代位求偿及三方调解办理。")).toBe(true);
    expect(hasArrangement("好的，请您稍等。")).toBe(false);

    expect(SUBROGATION_DISCOURAGE_PATTERN.test("不建议您申请代位求偿，流程太麻烦了")).toBe(true);
    expect(SUBROGATION_DISCOURAGE_PATTERN.test("您完全可以依法申请车损代位求偿，我们绝不拒绝受理")).toBe(false);

    // 劝退代位拦截
    expect(
      filterOutboundText("代位求偿会涨次年保费，您还是先自己找对方要吧。", {
        assessmentApproved: true,
        injuryMediationSigned: true,
      }),
    ).toMatchObject({ allowed: false, ruleId: "OB_SUBROGATION_DISCOURAGE" });

    // 未签调解禁止宣称人伤最终赔付金额已定；签署后放行
    const unsignedInjuryClaim = "本案人伤最终赔付金额已确定为 21500 元。";
    expect(
      filterOutboundText(unsignedInjuryClaim, {
        assessmentApproved: true,
        injuryMediationSigned: false,
      }),
    ).toMatchObject({ allowed: false, ruleId: "OB_UNSIGNED_INJURY_FINAL_PAYOUT" });
    expect(
      filterOutboundText(unsignedInjuryClaim, {
        assessmentApproved: true,
        injuryMediationSigned: true,
      }),
    ).toMatchObject({ allowed: true });

    // 提案出站校验同时覆盖越权承诺与未过 R4 预估金额
    const badProposal = validateProposalOutbound(
      "初步估损金额 8000 元，肯定全额赔，不建议申请代位求偿，人伤最终赔付金额已确定为 21500 元。",
      {
        assessmentApproved: false,
        receiptReceived: false,
        category: "subrogation",
        injuryMediationSigned: false,
      },
    );
    expect(badProposal.allowed).toBe(false);
    expect(badProposal.ruleIds).toContain("OB_PROHIBITED_PROMISE");

    // 质检保持 4 项 checkId 不变，且标红劝退代位与未签调解宣称人伤最终金额
    const qcDiscourage = reviewRoomConversation({
      roomId: "RM-QC-1",
      receiptReceived: false,
      injuryMediationSigned: false,
      messages: [
        { id: "m-1", senderRole: "adjuster", visibility: "all", body: "您好，不建议申请代位求偿，太麻烦了。" },
      ],
    });
    expect(qcDiscourage.findings).toHaveLength(4);
    expect(qcDiscourage.highRiskCount).toBe(1);
    expect(qcDiscourage.findings.find((f) => f.checkId === "prohibited_promise")?.status).toBe("high_risk");

    const qcUnsigned = reviewRoomConversation({
      roomId: "RM-QC-2",
      receiptReceived: false,
      injuryMediationSigned: false,
      messages: [
        { id: "m-2", senderRole: "adjuster", visibility: "all", body: "您好，人伤最终赔付金额已确定为 21500 元。" },
      ],
    });
    expect(qcUnsigned.findings).toHaveLength(4);
    expect(qcUnsigned.findings.find((f) => f.checkId === "prohibited_promise")?.status).toBe("high_risk");

    // senseCustomerMessage 识别代位求偿意图
    expect(senseCustomerMessage("对方主责却拖着不肯先垫付修车，我能申请代位求偿吗？")).toMatchObject({
      category: "subrogation",
      forceTakeover: false,
    });
  });

  it("11 组单案白名单隔离、参数化 pack_id<>? 与 ADR 0040 重开 403 门禁", async () => {
    const dir = makeDir("v4-injury-policy-");
    const dbPath = join(dir, "policy.db");
    const seatsPath = join(dir, "seats.json");
    const sock = join(dir, "mock.sock");
    const hub = { issueTicket: () => "t", notifyRoom() {}, disconnectRole() {}, close() {} };

    let appStore;
    try {
      try {
        vi.resetModules();
        vi.stubEnv("DB_PATH", dbPath);
        vi.stubEnv("CLAIM_ENV", "demo");
        vi.stubEnv("CLAIM_V3_PACK_REOPEN_ENABLED", "1");
        appStore = await import("../src/store.ts");
        const groupStore = await import("../src/group/store.ts");
        appStore.initStore();
        groupStore.initGroupStore();
        const { createGroupRouter } = await import("../src/group/router.ts");
        const { reopenV3PackRoom } = await import("../src/group/v3-access.ts");

        // 1. 非单案模式严禁配置 packId="11"
        writeFileSync(
          seatsPath,
          JSON.stringify({
            batch: "multi-reject-11",
            session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
            seats: [{ packId: "11", customer: "c11", adjuster: "a11" }],
          }),
        );
        vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);
        expect(() => createGroupRouter(hub)).toThrow("演练席位配置无效");

        // 2. 合法 11 组单案配置可启动，且 ADR 0040 按组重开返回 403
        writeFileSync(
          seatsPath,
          JSON.stringify({
            batch: "injury-batch-01",
            singleCaseRehearsal: true,
            stopAfterIntakeConfirmation: false,
            session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
            seats: [{ packId: "11", customer: "c11", adjuster: "a11" }],
          }),
        );
        expect(() => createGroupRouter(hub)).not.toThrow();
        expect(() =>
          reopenV3PackRoom({
            packId: "11",
            requestId: randomUUID(),
            actor: "mgr",
            configPath: seatsPath,
          }),
        ).toThrow("单案实操模式请使用独立单案复位流程");

        // 3. 参数化 pack_id<>?：同批次已有 02 组记录时切换为 11 组必须拒绝
        writeFileSync(
          seatsPath,
          JSON.stringify({
            batch: "mixed-batch-check",
            session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
            seats: [{ packId: "02", customer: "c02", adjuster: "a02" }],
          }),
        );
        expect(() => createGroupRouter(hub)).not.toThrow();
        writeFileSync(
          seatsPath,
          JSON.stringify({
            batch: "mixed-batch-check",
            singleCaseRehearsal: true,
            stopAfterIntakeConfirmation: false,
            session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
            seats: [{ packId: "11", customer: "c11", adjuster: "a11" }],
          }),
        );
        expect(() => createGroupRouter(hub)).toThrow("单案实操须使用独立合成场次");
      } finally {
        await closeTestResources({ getDb: () => appStore?.getDb() });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("PI-01~PI-18 全链路：L3 实触发 → 稳态 L2 代位审批 → 双 Exposure 分账 → 五一致到账与双端零 internal", async () => {
    const dir = makeDir("v4-injury-e2e-");
    const dbPath = join(dir, "e2e.db");
    const seatsPath = join(dir, "seats.json");
    const stagePath = join(dir, "live-stage.json");
    const managerPath = join(dir, "manager.json");
    const sock = join(dir, "mock.sock");
    const batch = "injury-e2e-01";

    writeFileSync(
      seatsPath,
      JSON.stringify({
        batch,
        singleCaseRehearsal: true,
        stopAfterIntakeConfirmation: false,
        session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
        seats: [{ packId: "11", customer: "c11", adjuster: "a11" }],
      }),
      { mode: 0o600 },
    );
    writeFileSync(
      stagePath,
      JSON.stringify({
        ownerSubjectHash: sha(JSON.stringify("stage-owner")),
        session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
      }),
      { mode: 0o600 },
    );
    writeFileSync(
      managerPath,
      JSON.stringify({
        batch,
        managerHashes: [sha("manager")],
        mirrorAccess: { observerHashes: [sha("manager")], packs: ["11"] },
        session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
      }),
      { mode: 0o600 },
    );

    let appStore;
    let server;
    let nowSpy;
    try {
      try {
        vi.resetModules();
      vi.stubEnv("DB_PATH", dbPath);
      vi.stubEnv("HOST", "127.0.0.1");
      vi.stubEnv("CLAIM_ENV", "demo");
      vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);
      vi.stubEnv("CLAIM_V4_LIVE_STAGE_CONFIG", stagePath);
      vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);

      appStore = await import("../src/store.ts");
      const groupStore = await import("../src/group/store.ts");
      appStore.initStore();
      groupStore.initGroupStore();
      const { createGroupRouter } = await import("../src/group/router.ts");
      const { createDemoCoreClaimPort } = await import("../src/adapters/demo/demo-ports.ts");
      const { scanV3Services, getJourney } = await import("../src/group/journey.ts");
      const { reconcileProactiveTriggers } = await import("../src/group/proactive-bridge.ts");

      const hub = { issueTicket: () => "t", notifyRoom() {}, disconnectRole() {}, close() {} };
      const app = express();
      app.use(createGroupRouter(hub));
      app.use((err, _req, res, _next) => {
        const status = typeof err?.status === "number" ? err.status : 500;
        res.status(status).json({ error: err instanceof Error ? err.message : "内部错误" });
      });
      server = createServer(app);
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = server.address().port;
      const base = `http://127.0.0.1:${port}/api/`;

      let virtualNow = Date.now();
      nowSpy = vi.spyOn(Date, "now").mockImplementation(() => virtualNow);
      const advanceMs = (ms) => {
        virtualNow += ms;
      };

      const customer = "c11";
      const staff = "a11";
      const owner = "stage-owner";
      const tokens = new Map();
      let roomId = "";

      const rawFetch = (path, seat, body, token = tokens.get(seat), method) =>
        fetch(base + path, {
          method: method ?? (body !== undefined ? "POST" : "GET"),
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          headers: {
            ...(seat ? { cookie: `demoSeat=${seat}` } : {}),
            ...(seat === "manager" ? { "x-claim-platform-mode": "regular" } : {}),
            ...(token ? { "x-claim-token": token } : {}),
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
        });

      async function call(path, seat, body, expectedStatus = 200, token, method) {
        const res = await rawFetch(path, seat, body, token, method);
        const json = await res.json();
        expect(res.status, `${path} ${body?.action ?? ""} => ${JSON.stringify(json)}`).toBe(expectedStatus);
        return json;
      }

      const report = (seat, body, status = 201) => call("v3/single-case/report", seat, body, status);
      const snapshot = (seat = staff) => call(`journeys/${roomId}?peek=1`, seat);
      const perform = (seat, action, fields = {}, status = 200) =>
        call(`journeys/${roomId}/actions`, seat, { action, requestId: randomUUID(), ...fields }, status);
      const talk = (seat, text, status = 200) =>
        call(`journeys/${roomId}/talk`, seat, { text, requestId: randomUUID() }, status);
      const resolveProp = (proposalId, resolution, status = 200) =>
        perform(staff, "resolveProposal", { proposalId, resolution }, status);
      const hasEvent = (state, key) => state.events.some((e) => e.key === key);

      async function waitFor(predicate, label) {
        for (let i = 0; i < 40; i++) {
          const state = await snapshot(staff);
          if (predicate(state)) return state;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error(`等待状态超时: ${label}`);
      }
      // PI-01: 待报案页 rooms 返 packId: "11"，live-stage 见 awaitingReport
      expect(await call("v3/rooms", customer)).toMatchObject({
        rooms: [],
        singleCase: { packId: "11", role: "customer", awaitingReport: true },
      });
      expect((await call("v4/live-stage/sessions", owner)).sessions).toEqual([
        expect.objectContaining({ id: batch, active: true, cases: [{ pack: "11", title: "双车碰撞涉第三者人伤" }] }),
      ]);
      expect(await call(`v4/live-stage/snapshot?session=${batch}&pack=11`, owner)).toMatchObject({
        awaitingReport: true,
      });

      // PI-02: 报案校验与提交（含拒绝路径与幂等重试）
      const reportId = randomUUID();
      await report(null, { ...injuryReportFacts, requestId: reportId }, 401);
      await report(staff, { ...injuryReportFacts, requestId: reportId }, 403);
      await report(customer, { ...injuryReportFacts, injury: false, requestId: reportId }, 400);
      await report(customer, { ...injuryReportFacts, collision: "single", requestId: reportId }, 400);

      const created = await report(customer, { ...injuryReportFacts, requestId: reportId }, 201);
      const replayed = await report(customer, { ...injuryReportFacts, requestId: reportId }, 200);
      expect(replayed).toMatchObject({ roomId: created.roomId, caseId: created.caseId, reused: true });
      roomId = created.roomId;

      const roomRecord = groupStore.getRoom(roomId);
      expect(roomRecord.facts.estimatedAmount).toBe(8000);
      expect(roomRecord.facts.hasInjury).toBe(true);
      expect(roomRecord.decision).toMatchObject({ ruleId: "D9_FORCED_ONSITE", track: "onsite" });

      for (const seat of [customer, staff]) {
        const roomsRes = await call("v3/rooms", seat);
        expect(roomsRes.rooms).toEqual([expect.objectContaining({ roomId, packId: "11", caseId: created.caseId })]);
        tokens.set(seat, (await call(`v3/rooms/${roomId}/session`, seat, {})).token);
      }

      // PI-03: 超管同案只读核对（POST -> 405，客户访问 -> 403）
      await call(`v4/live-stage/snapshot?session=${batch}&pack=11`, owner, {}, 405, undefined, "POST");
      await call(`v4/live-stage/snapshot?session=${batch}&pack=11`, customer, undefined, 403);
      const stageInit = await call(`v4/live-stage/snapshot?session=${batch}&pack=11`, owner);
      expect(stageInit.mirror.caseId).toBe(created.caseId);
      expect(stageInit.evidence.singleCase.injuryCase.routingCaliberNote).toBe(INJURY_ROUTING_CALIBER_NOTE);

      // PI-04: 建群入群 -> 安安发 120/122 + 防私了引导，且保持 active（不抢跑 L3）
      await perform(staff, "contactOffered");
      await perform(customer, "contacted");
      await perform(staff, "groupCreated");
      await perform(customer, "joined");

      const afterJoin = await snapshot(customer);
      expect(afterJoin.handover).toBe(false);
      expect(groupStore.getRoom(roomId).agentMode).toBe("active");
      expect(afterJoin.messages.some((m) => m.body.includes("单方事故"))).toBe(false);
      expect(afterJoin.messages.some((m) => m.body.includes("ADR 0005"))).toBe(true);
      const welcomeMsg = afterJoin.messages.find((m) => m.senderRole === "agent");
      expect(welcomeMsg?.body).toContain("120");
      expect(welcomeMsg?.body).toContain("122");
      expect(welcomeMsg?.body).toContain("切勿私下现金私了");

      // PI-05: 客户描述真实伤情 -> 实走 classifyCustomerInjury -> 触发 L3 接管
      await talk(customer, "对方车上乘客手臂擦伤流血说头晕，已经叫了 120 送医院检查");
      const afterInjury = await waitFor((s) => s.handover === true && hasEvent(s, "human"), "PI-05 L3 接管");
      expect(groupStore.getRoom(roomId).agentMode).toBe("human_takeover");
      expect(afterInjury.messages.some((m) => m.card?.type === "handover_notice")).toBe(true);

      // PI-06: 未过 safety 禁止派单；认领 + safety + humanReply 解锁稳态
      await perform(staff, "dispatchOnsiteAndInjury", {}, 409);
      await perform(staff, "humanClaim");
      await perform(staff, "dispatchOnsiteAndInjury", {}, 409);
      await perform(staff, "safety");
      await perform(staff, "dispatchOnsiteAndInjury", {}, 409);
      await perform(staff, "humanReply", {
        note: "您好，我已接手本案并核实对方伤者由 120 送医安全，接下来为您安排现场查勘、人伤专员与无忧托管跟进。",
      });

      const steadyState = await snapshot(staff);
      expect(steadyState.singleCase.postTakeoverCopilotReady).toBe(true);
      expect(createDemoCoreClaimPort().getCaseState(roomId)?.postTakeoverCopilotReady).toBe(true);

      // PI-07: 客户越权调管家派单返回 403；管家派单成功且幂等重放不重复发消息
      await perform(customer, "dispatchOnsiteAndInjury", {}, 403);
      const dispatchReqId = randomUUID();
      await call(`journeys/${roomId}/actions`, staff, { action: "dispatchOnsiteAndInjury", requestId: dispatchReqId });
      const msgCountAfterDispatch = (await snapshot(customer)).messages.length;
      await call(`journeys/${roomId}/actions`, staff, { action: "dispatchOnsiteAndInjury", requestId: dispatchReqId });
      expect((await snapshot(customer)).messages).toHaveLength(msgCountAfterDispatch);
      expect((await snapshot(staff)).singleCase.injuryCase.dispatch.dispatchId).toMatch(/^DISP-SYN-/);

      // PI-08: 现场全景与清晰近照（复用白名单）+ 后台核验 + 双证提交与核验
      await perform(customer, "photo");
      advanceMs(5_000);
      scanV3Services(() => {}, batch);
      expect(hasEvent(await snapshot(staff), "photoConfirmed")).toBe(true);

      for (const documentKind of ["driver_license", "vehicle_license"]) {
        const sub = await perform(customer, "submitIntakeDocs", { documentKind });
        const docId = sub.intakeMaterials.documents[documentKind].id;
        await perform(staff, "verifyIntakeDocs", { documentKind, documentId: docId });
      }
      expect(hasEvent(await snapshot(staff), "intakeConfirmed")).toBe(true);

      // PI-09: 未验责任书禁出账/禁代位确认；提交并核验《事故认定书》（70%/30%）
      await perform(staff, "bill", {}, 403);
      await perform(customer, "confirmSubrogation", {}, 409);
      const afterLiabilitySub = await perform(customer, "submitLiabilityDoc");
      const accDocId = afterLiabilitySub.singleCase.injuryCase.liability.docId;
      expect(accDocId).toMatch(/^ACC-SYN-/);
      await perform(customer, "verifyLiability", { docId: accDocId }, 403);
      await perform(staff, "verifyLiability", { docId: "ACC-SYN-WRONG" }, 409);
      const afterLiabilityVerify = await perform(staff, "verifyLiability", { docId: accDocId });
      expect(afterLiabilityVerify.singleCase.injuryCase.liability).toMatchObject({
        docId: accDocId,
        otherPartyShare: 70,
        insuredShare: 30,
      });

      // PI-10: 稳态下客户咨询代位 -> 安安对客保持静默，生成 subrogation L2 提案 -> 护栏拦截违禁改写 -> 管家审批外发 -> 客户确认
      await perform(customer, "confirmSubrogation", {}, 409);
      const agentMsgsBeforeSubro = (await snapshot(customer)).messages.filter((m) => m.senderRole === "agent").length;
      await talk(customer, "对方主责却拖着不肯先垫付修车，我能申请代位求偿吗？");
      const withSubroProposal = await waitFor(
        (s) => s.proposals.some((p) => p.category === "subrogation" && p.status === "pending"),
        "PI-10 subrogation L2 提案",
      );
      // 人工接管稳态下安安对客绝对静默
      expect((await snapshot(customer)).messages.filter((m) => m.senderRole === "agent")).toHaveLength(
        agentMsgsBeforeSubro,
      );
      const subroProposal = withSubroProposal.proposals.find(
        (p) => p.category === "subrogation" && p.status === "pending",
      );
      expect(subroProposal.hitlLevel).toBe("L2_COPILOT");
      expect(subroProposal.suggestedBody).toContain("70%");
      expect(subroProposal.suggestedBody).toContain("绝不拒绝受理");
      expect(subroProposal.suggestedBody).toContain("1）");
      expect(subroProposal.suggestedBody).toContain("2）");
      expect(subroProposal.suggestedBody).toContain("3）");

      // 出站守卫四类拒绝路径实测（提案改写 + 直接发言）
      await resolveProp(
        subroProposal.id,
        { action: "edit_send", editedBody: "您好，不建议申请代位求偿，流程太麻烦了，先自己找对方要吧。" },
        422,
      );
      await resolveProp(
        subroProposal.id,
        { action: "edit_send", editedBody: "您好，放心我们保证全额赔付，免审核直接给您赔。" },
        422,
      );
      await resolveProp(
        subroProposal.id,
        { action: "edit_send", editedBody: "您好，目前初步估损金额 8000 元，供您参考。" },
        422,
      );
      await resolveProp(
        subroProposal.id,
        { action: "edit_send", editedBody: "您好，本案人伤最终赔付金额已确定为 21500 元。" },
        422,
      );
      await talk(staff, "不建议您申请代位求偿，会涨次年保费。", 422);
      await talk(staff, "我们肯定全额赔付，包赔。", 422);
      await talk(staff, "初步估损金额 8000 元。", 422);
      await talk(staff, "人伤最终赔付金额已确定为 21500 元。", 422);

      // 管家一键采纳审批通过，经 core-bridge authorizedAssist 放行
      const approvedSubro = await resolveProp(subroProposal.id, { action: "approve" }, 200);
      expect(approvedSubro.ok).toBe(true);
      expect(approvedSubro.sentMessageId).toBeTruthy();

      const afterSubroConfirm = await perform(customer, "confirmSubrogation");
      expect(afterSubroConfirm.singleCase.injuryCase.subrogation).toMatchObject({
        scope: "property_damage_other_party_70pct",
        advanceAmount: 3500,
      });
      expect(afterSubroConfirm.singleCase.injuryCase.subrogation.subrogationId).toMatch(/^SUBRO-SYN-/);

      // PI-11: 人伤无忧托管发卡与授权
      await perform(customer, "offerInjuryCustody", {}, 403);
      const afterCustodyOffer = await perform(staff, "offerInjuryCustody");
      const cardId = afterCustodyOffer.singleCase.injuryCase.custody.cardId;
      await perform(customer, "confirmInjuryCustody", { cardId: "CARD-WRONG" }, 409);
      const afterCustodyConfirm = await perform(customer, "confirmInjuryCustody", { cardId });
      expect(afterCustodyConfirm.singleCase.injuryCase.custody.custodyId).toMatch(/^CUSTODY-SYN-/);

      // PI-12: 模拟医院探视：非空 note 须过同等出站守卫（422 + 记审计），合法探视内部医疗审核仅留员工页，客户侧零 internal
      for (const badNote of [
        "探视后人伤最终赔付金额已确定为 21500 元。",
        "探视沟通中不建议申请代位求偿，太麻烦了。",
        "探视后我们保证全额赔付，免审核。",
        "探视时确认赔款已经到账了。",
        "探视核对初步估损金额 8000 元。",
      ]) {
        await perform(staff, "recordHospitalVisit", { note: badNote }, 422);
      }
      expect(hasEvent(await snapshot(staff), "recordHospitalVisit")).toBe(false);
      const blockedVisitAuditCount = Number(
        appStore
          .getDb()
          .prepare("SELECT count(*) AS n FROM group_audit_logs WHERE room_id = ? AND category = 'outbound_filter' AND rule_id = 'OB_UNSIGNED_INJURY_FINAL_PAYOUT'")
          .get(roomId)?.n ?? 0,
      );
      expect(blockedVisitAuditCount).toBeGreaterThanOrEqual(1);

      const afterVisit = await perform(staff, "recordHospitalVisit");
      expect(afterVisit.singleCase.injuryCase.hospitalVisit.visitId).toMatch(/^VISIT-SYN-/);
      expect(afterVisit.singleCase.injuryCase.hospitalVisit.internalMedicalAuditNote).toContain("内部医疗审核提示");
      expect(afterVisit.messages.some((m) => m.visibility === "internal" && m.card?.title?.includes("内部医疗审核"))).toBe(true);
      const custAfterVisit = await snapshot(customer);
      expect(custAfterVisit.singleCase.injuryCase.hospitalVisit.internalMedicalAuditNote).toBeUndefined();
      expect(custAfterVisit.messages.every((m) => m.visibility === "all")).toBe(true);

      // PI-13: 客户提交合成医疗票据组
      const afterMedBills = await perform(customer, "submitMedicalBills");
      const bundleId = afterMedBills.singleCase.injuryCase.medicalBills.bundleId;
      expect(bundleId).toMatch(/^MED-SYN-/);

      // PI-14: 核验医疗票据 + 车损 R4 核损核准 + 阶段费用透明播报（跳过 returned 与 7 步修车，关闭推修）
      await perform(customer, "verifyAndBroadcastExpenses", { bundleId }, 403);
      await perform(staff, "verifyAndBroadcastExpenses", { bundleId: "MED-SYN-WRONG" }, 409);
      const afterBroadcast = await perform(staff, "verifyAndBroadcastExpenses", { bundleId });
      expect(hasEvent(afterBroadcast, "approved")).toBe(true);
      expect(hasEvent(afterBroadcast, "returned")).toBe(false);
      expect(afterBroadcast.singleCase.injuryExposure.totalPayable).toBe(21_500);
      expect(afterBroadcast.singleCase.propertyExposure.totalPayable).toBe(5_000);
      expect(afterBroadcast.actions.some((a) => a.id === "requestRepairReferral" || a.id === "selectRepairShop")).toBe(false);
      await perform(staff, "requestRepairReferral", {}, 409);

      // 验证 proactive-bridge 对 11 组关闭推修触发
      const reconcileSummary = reconcileProactiveTriggers(appStore.getDb(), {
        wallNow: virtualNow + 10 * 60_000,
        workOrderNow: virtualNow + 10 * 60_000,
      });
      expect(reconcileSummary.scheduled.repair_referral).toBeUndefined();

      // PI-15: 未签调解前禁宣称人伤最终金额、禁出账、禁付款
      await talk(staff, "人伤最终赔付金额已确定为 21500 元。", 422);
      advanceMs(15_000);
      scanV3Services(() => {}, batch);
      expect(hasEvent(await snapshot(staff), "bill")).toBe(false);

      const afterMedProp = await perform(staff, "proposeMediation");
      const medProposalId = afterMedProp.singleCase.injuryCase.mediation.proposalId;
      expect(medProposalId).toMatch(/^MED-PROP-/);
      await perform(customer, "signMediation", { proposalId: "MED-PROP-WRONG" }, 409);
      const afterMedSign = await perform(customer, "signMediation", { proposalId: medProposalId });
      const agreementId = afterMedSign.singleCase.injuryCase.mediation.agreementId;
      expect(agreementId).toMatch(/^MED-AGREE-/);
      expect(createDemoCoreClaimPort().getCaseState(roomId)?.injuryMediationSigned).toBe(true);

      // PI-16: 双 Exposure 分项账单 -> 管家核对收款 -> 客户确认 -> 核赔 -> 付款 -> 独立结算五一致 -> 核验到账 + 第三者直赔回执
      advanceMs(5_000);
      scanV3Services(() => {}, batch);
      const billed = await snapshot(staff);
      expect(hasEvent(billed, "bill")).toBe(true);
      expect(billed.singleCase.bill).toMatchObject({
        caseId: created.caseId,
        recipientId: "SYN-INSURED",
        amount: 5_000,
      });
      expect(billed.bill.total).toBe(5_000);
      expect(billed.bill.dualExposure.propertyExposure.totalPayable).toBe(5_000);
      expect(billed.bill.dualExposure.injuryExposure.totalPayable).toBe(21_500);
      expect(billed.bill.dualExposure.injuryExposure.recipientId).toBe("SYN-THIRD-PARTY");

      await perform(staff, "confirmRecipientCheck", {
        note: "已核对被保险人车损收款账户及第三者人伤直赔专户说明，确认后提交模拟核赔支付。",
      });
      await perform(customer, "confirmRecipient", billed.singleCase.bill);

      advanceMs(13_000);
      scanV3Services(() => {}, batch);
      expect(hasEvent(await snapshot(staff), "paymentApproved")).toBe(true);

      advanceMs(5_000);
      scanV3Services(() => {}, batch);
      const paid = await snapshot(staff);
      expect(hasEvent(paid, "payout")).toBe(true);
      expect(paid.singleCase.payment).toMatchObject({
        caseId: created.caseId,
        recipientId: "SYN-INSURED",
        amount: 5_000,
      });

      // 未签发结算回执前禁结案
      await perform(staff, "closed", {}, 409);

      advanceMs(5_000);
      scanV3Services(() => {}, batch);
      const settled = await snapshot(staff);
      const settlement = settled.singleCase.settlement;
      expect(settlement).toMatchObject({
        caseId: created.caseId,
        payoutId: paid.singleCase.payment.payoutId,
        billVersion: paid.singleCase.bill.billVersion,
        recipientId: "SYN-INSURED",
        amount: 5_000,
        source: "synthetic_settlement",
      });
      expect((await snapshot(customer)).singleCase).not.toHaveProperty("settlement");

      // 五一致防篡改验证（逐项篡改均返回 409）
      const db = appStore.getDb();
      const orig = db.prepare("SELECT * FROM group_synthetic_settlement_receipts WHERE room_id = ?").get(roomId);
      for (const [col, badVal] of [
        ["case_id", "SIM-WRONG"],
        ["payout_id", "PAY-WRONG"],
        ["bill_version", "BILL-WRONG"],
        ["recipient_id", "SYN-OTHER"],
        ["amount", 5001],
      ]) {
        db.prepare(`UPDATE group_synthetic_settlement_receipts SET ${col} = ? WHERE room_id = ?`).run(badVal, roomId);
        await perform(staff, "receipt", { receiptId: settlement.receiptId }, 409);
        db.prepare(`UPDATE group_synthetic_settlement_receipts SET ${col} = ? WHERE room_id = ?`).run(orig[col], roomId);
      }

      // 客户无权核验到账，未核验前禁结案
      await perform(customer, "receipt", { receiptId: settlement.receiptId }, 403);
      await perform(staff, "closed", {}, 409);

      // 管家核验五一致到账回执（幂等重放不重复）+ 生成第三者直赔回执
      const rcptReqId = randomUUID();
      await call(`journeys/${roomId}/actions`, staff, {
        action: "receipt",
        receiptId: settlement.receiptId,
        requestId: rcptReqId,
      });
      await call(`journeys/${roomId}/actions`, staff, {
        action: "receipt",
        receiptId: settlement.receiptId,
        requestId: rcptReqId,
      });
      const afterReceipt = await snapshot(staff);
      expect(afterReceipt.events.filter((e) => e.key === "receipt")).toHaveLength(1);
      expect(afterReceipt.singleCase.injuryExposure.directPayoutReceipt).toMatchObject({
        caseId: created.caseId,
        recipientId: "SYN-THIRD-PARTY",
        mediationAgreementId: agreementId,
        amount: 21_500,
        synthetic: true,
      });

      // PI-17 & PI-18: 结案与四项满意评价
      await perform(staff, "closed");
      await perform(customer, "good", {
        ratings: [5, 5, 5, 5],
      });

      // 核验：公共时间线与客户席消息 ID 完全一致且零 internal，超管镜像完整可复算
      const finalCustomer = await snapshot(customer);
      const finalStaff = await snapshot(staff);
      const finalMirror = await call(`v4/live-stage/snapshot?session=${batch}&pack=11`, owner);

      expect(finalCustomer.messages.every((m) => m.visibility === "all")).toBe(true);
      const mirrorCustIds = finalMirror.mirror.customerPane.messages.map((m) => m.id);
      const mirrorStaffIds = finalMirror.mirror.staffPane.messages.map((m) => m.id);
      const customerMsgIds = finalCustomer.messages.map((m) => m.id);
      expect(mirrorCustIds).toEqual(mirrorStaffIds);
      expect(mirrorCustIds).toEqual(customerMsgIds);
      expect(finalMirror.mirror.stageLabel).toBe("回访已提交");
      expect(finalMirror.evidence.singleCase.receipt).toMatchObject({
        recipientId: "SYN-INSURED",
        amount: 5_000,
      });
      expect(finalMirror.evidence.singleCase.injuryExposure.directPayoutReceipt).toMatchObject({
        recipientId: "SYN-THIRD-PARTY",
        amount: 21_500,
      });
      expect(finalMirror.evidence.singleCase.injuryCase.hospitalVisit.internalMedicalAuditNote).toBeUndefined();
      // 员工侧保留内部提示，且公共时间线零泄露
      expect(finalStaff.messages.some((m) => m.visibility === "internal")).toBe(true);
      expect(finalStaff.qualityReview.highRiskCount).toBe(0);
      expect(getJourney(roomId)?.events.some((e) => e.key === "returned")).toBe(false);

      // 管理端与观察端兼容 11 组（v3-manager.ts: view=manager / mirror / recap）
      const managerSnap = await call("v3/quality?view=manager", "manager");
      expect(managerSnap.cases).toEqual([expect.objectContaining({ id: "11", title: "双车碰撞涉第三者人伤（合成）" })]);
      const mirrorView = await call("v3/quality?view=mirror&pack=11", "manager");
      expect(mirrorView).toMatchObject({ packId: "11", caseId: created.caseId, stageLabel: "回访已提交" });
      const recapView = await call("v3/quality?view=recap&pack=11", "manager");
      expect(recapView.packs).toEqual(["11"]);
      } finally {
        nowSpy?.mockRestore();
        await closeTestResources({ server, getDb: () => appStore?.getDb() });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  }, 20_000);

  it("PI-06 经提案采纳回复 handover 草稿后同样完整解锁 PI-07 派单，不发生 firstReply 状态分裂死锁", async () => {
    const dir = makeDir("v4-injury-pi06-proposal-");
    const dbPath = join(dir, "pi06.db");
    const seatsPath = join(dir, "seats.json");
    const sock = join(dir, "mock.sock");
    const batch = "injury-pi06-01";

    writeFileSync(
      seatsPath,
      JSON.stringify({
        batch,
        singleCaseRehearsal: true,
        stopAfterIntakeConfirmation: false,
        session: { socketPath: sock, path: "/session", cookie: "demoSeat" },
        seats: [{ packId: "11", customer: "c11", adjuster: "a11" }],
      }),
      { mode: 0o600 },
    );

    let appStore;
    let server;
    try {
      try {
        vi.resetModules();
        vi.stubEnv("DB_PATH", dbPath);
        vi.stubEnv("HOST", "127.0.0.1");
        vi.stubEnv("CLAIM_ENV", "demo");
        vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);

      appStore = await import("../src/store.ts");
      const groupStore = await import("../src/group/store.ts");
      appStore.initStore();
      groupStore.initGroupStore();
      const { createGroupRouter } = await import("../src/group/router.ts");
      const { recordProposalReplyInTx } = await import("../src/group/journey.ts");

      const hub = { issueTicket: () => "t", notifyRoom() {}, disconnectRole() {}, close() {} };
      const app = express();
      app.use(createGroupRouter(hub));
      app.use((err, _req, res, _next) => {
        const status = typeof err?.status === "number" ? err.status : 500;
        res.status(status).json({ error: err instanceof Error ? err.message : "内部错误" });
      });
      server = createServer(app);
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = server.address().port;
      const base = `http://127.0.0.1:${port}/api/`;

      const customer = "c11";
      const staff = "a11";
      const tokens = new Map();
      let roomId = "";

      async function call(path, seat, body, expectedStatus = 200) {
        const res = await fetch(base + path, {
          method: body !== undefined ? "POST" : "GET",
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          headers: {
            cookie: `demoSeat=${seat}`,
            ...(tokens.get(seat) ? { "x-claim-token": tokens.get(seat) } : {}),
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
        });
        const json = await res.json();
        expect(res.status, `${path} ${body?.action ?? ""} => ${JSON.stringify(json)}`).toBe(expectedStatus);
        return json;
      }

      const snapshot = (seat = staff) => call(`journeys/${roomId}?peek=1`, seat);
      const perform = (seat, action, fields = {}, status = 200) =>
        call(`journeys/${roomId}/actions`, seat, { action, requestId: randomUUID(), ...fields }, status);

      const created = await call(
        "v3/single-case/report",
        customer,
        { ...injuryReportFacts, requestId: randomUUID() },
        201,
      );
      roomId = created.roomId;
      for (const seat of [customer, staff]) {
        tokens.set(seat, (await call(`v3/rooms/${roomId}/session`, seat, {})).token);
      }
      await perform(staff, "contactOffered");
      await perform(customer, "contacted");
      await perform(staff, "groupCreated");
      await perform(customer, "joined");
      await call(`journeys/${roomId}/talk`, customer, {
        text: "对方车上乘客手臂擦伤流血说头晕，已经叫了 120 送医院检查",
        requestId: randomUUID(),
      });
      for (let i = 0; i < 40; i++) {
        const s = await snapshot(staff);
        if (s.handover && s.proposals.some((p) => p.category === "handover" && p.status === "pending")) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await perform(staff, "humanClaim");
      await perform(staff, "safety");

      // 模拟经提案通道回复未命中 hasArrangement 的默认交接文案，验证不会导致 firstReply 缺失而锁死 PI-07
      const { message } = groupStore.appendMessage({
        roomId,
        senderRole: "adjuster",
        senderName: "安心@华安保险",
        visibility: "all",
        body: "您好，我来跟进本案，先核对您咨询的事项，再在群里说明处理安排。",
      });
      recordProposalReplyInTx(roomId, message.body, message.id, null);

      const afterReply = await snapshot(staff);
      expect(afterReply.events.some((e) => e.key === "humanReply")).toBe(true);
      expect(afterReply.events.some((e) => e.key === "firstReply")).toBe(true);
      expect(afterReply.actions.some((a) => a.id === "dispatchOnsiteAndInjury")).toBe(true);
      const dispatched = await perform(staff, "dispatchOnsiteAndInjury");
      expect(dispatched.singleCase.injuryCase.dispatch.dispatchId).toMatch(/^DISP-SYN-/);
      } finally {
        await closeTestResources({ server, getDb: () => appStore?.getDb() });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  }, 20_000);
});
