import { expect, test } from "vitest";
import { setTimeout as wait } from "node:timers/promises";
import { fixture } from "../scripts/v3-fixture.mjs";
import { generateProposal } from "../src/core/proposal-engine.ts";
import { openCoreStores } from "../src/core/ports.ts";

const reportFacts = { safe: true, injury: false, drivable: true, rescue: false, collision: "single" };

test("单案从现场报案、双证和核准走到维修、支付及只读回访", async () => {
  const app = await fixture({ liveStage: true, singleCaseRehearsal: true, vision: true, v5: true });
  const customer = "c02", staff = "a02", owner = app.liveStageLogin;
  const tokens = new Map();
  let room = "";
  const request = (path, seat, body, token = tokens.get(seat)) => fetch(app.base + "api/" + path, {
    ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }),
    headers: {
      ...(seat && { cookie: "demoSeat=" + seat }),
      ...(seat === "manager" && { "x-claim-platform-mode": "regular" }),
      ...(token && { "x-claim-token": token }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
  });
  async function read(path, seat, body, status = 200, token) {
    const response = await request(path, seat, body, token);
    const json = await response.json();
    expect(response.status, path + " " + (body?.action ?? "") + " " + JSON.stringify(json)).toBe(status);
    return json;
  }
  const report = (seat, body, status) => read("v3/single-case/report", seat, body, status);
  const snapshot = (seat = staff) => read("journeys/" + room + "?peek=1", seat);
  const perform = (seat, action, fields = {}, status) => read("journeys/" + room + "/actions", seat,
    { action, requestId: crypto.randomUUID(), ...fields }, status);
  const talk = (text) => read("journeys/" + room + "/talk", customer, { text, requestId: crypto.randomUUID() });
  const resolve = (proposalId, resolution, status) => perform(staff, "resolveProposal", { proposalId, resolution }, status);
  const has = (state, key) => state.events.some(event => event.key === key);
  async function until(predicate) {
    for (let i = 0; i < 115; i++) {
      const state = await snapshot();
      if (predicate(state)) return state;
      await wait(250);
    }
    throw new Error("等待后台模拟节点超时：" + JSON.stringify((await snapshot()).events));
  }
  try {
    const reportId = crypto.randomUUID();
    const input = { ...reportFacts, requestId: reportId };
    expect(await read("v3/rooms", staff)).toMatchObject({ rooms: [], singleCase: { role: "adjuster", awaitingReport: true } });
    expect((await read("v4/live-stage/sessions", owner)).sessions).toEqual([
      expect.objectContaining({ id: "fixture", active: true, cases: [{ pack: "02", title: "倒车碰柱" }] }),
    ]);
    expect(await read("v4/live-stage/snapshot?session=fixture&pack=02", owner)).toMatchObject({ awaitingReport: true });
    await report(null, input, 401);
    await report("c01", input, 403);
    await report(staff, input, 403);
    await report(owner, input, 403);
    const [first, retry] = await Promise.all([
      request("v3/single-case/report", customer, input),
      request("v3/single-case/report", customer, input),
    ]);
    expect([first.status, retry.status].sort()).toEqual([200, 201]);
    const ready = await first.json();
    room = ready.roomId;
    expect(await retry.json()).toMatchObject({ caseId: ready.caseId, roomId: room, reportId });
    expect(ready).not.toHaveProperty("token");
    await report(customer, { ...input, requestId: crypto.randomUUID() }, 409);
    await report(customer, { ...input, injury: true }, 409);
    for (const seat of [customer, staff]) {
      expect((await read("v3/rooms", seat)).rooms).toEqual([expect.objectContaining({ roomId: room, caseId: ready.caseId })]);
      tokens.set(seat, (await read("v3/rooms/" + room + "/session", seat, {})).token);
    }
    await read("journeys/" + room, "c01", undefined, 403, tokens.get(customer));
    const mirror = () => read("v4/live-stage/snapshot?session=fixture&pack=02", owner);
    expect((await mirror()).evidence.events[0]).toMatchObject({ key: "reported", role: "customer", eventId: reportId });

    expect((await snapshot(customer)).messages).toEqual([]);
    await perform(staff, "contactOffered");
    await perform(customer, "contacted");
    await perform(staff, "groupCreated");
    await perform(customer, "joined");
    async function checkProgress(bodies) {
      const ids = [];
      for (const seat of [customer, staff]) {
        const messages = (await snapshot(seat)).messages.filter(message => bodies.includes(message.body));
        expect(messages.map(message => message.body)).toEqual(bodies);
        expect(messages.every(message => message.visibility === "all" && message.senderRole === "system")).toBe(true);
        ids.push(messages.map(message => message.id));
      }
      expect(ids[0]).toEqual(ids[1]);
    }
    await checkProgress([
      "已记录您确认的现场安全情况和单方事故信息。",
      `已收到您的合成报案，案号 ${ready.caseId}，正在为您接入理赔管家。`,
      "报案回执已生成，请留意理赔管家的联系。",
    ]);
    await perform(staff, "firstReply", { note: "我来核对查勘准备，再向您说明下一步安排。" });
    await perform(customer, "self");
    await talk("照片怎么拍？");
    await until(state => state.messages.some(message => message.body.includes("合成查勘照片") || message.body.includes("避开反光")));
    const firstPhoto = await perform(customer, "photo");
    const materials = await perform(customer, "rephoto");
    expect(materials.intakeMaterials.panorama.mediaId).toBe(firstPhoto.intakeMaterials.panorama.mediaId);
    expect(materials.intakeMaterials.closeup.mediaId).not.toBe(firstPhoto.intakeMaterials.closeup.mediaId);
    await until(state => has(state, "photoConfirmed"));
    await perform(staff, "requestRepairReferral", {}, 409);
    for (const documentKind of ["driver_license", "vehicle_license"]) {
      const submitted = await perform(customer, "submitIntakeDocs", { documentKind });
      await perform(staff, "verifyIntakeDocs", { documentKind, documentId: submitted.intakeMaterials.documents[documentKind].id });
      if (documentKind === "driver_license") expect(has(await snapshot(), "intakeConfirmed")).toBe(false);
    }
    await talk("我还需要补什么材料？");
    const initialPlan = await until(state => has(state, "plan"));
    expect(initialPlan.intakeMaterials.confirmation.evidence).toHaveLength(4);
    expect(new Set(initialPlan.intakeMaterials.confirmation.evidence).size).toBe(4);
    expect(initialPlan.actions.some(action => action.id === "assessment")).toBe(false);
    await perform(customer, "review");
    const approved = await until(state => has(state, "approved"));
    expect(approved.events.findIndex(event => event.key === "reviewDone")).toBeLessThan(
      approved.events.findIndex(event => event.key === "assessment"));
    await read("journeys/" + room + "/talk", staff, {
      text: "本案已进入财务支付流程。", requestId: crypto.randomUUID(),
    }, 422);
    await talk("赔款什么时候到账？");
    await until(state => state.messages.some(message => message.body.includes("线上定损已核准") &&
      message.body.includes("尚未发起模拟付款")));
    expect((await snapshot(customer)).singleCase.repairShops).toEqual([]);
    await perform(customer, "selectRepairShop", { shopId: "SHOP-SYN-01" }, 409);

    const proposal = (await perform(staff, "requestRepairReferral")).proposals.find(item => item.category === "repair_referral");
    expect(proposal?.singleCaseReferral?.source).toBe("staff");
    const requestAgain = await perform(staff, "requestRepairReferral");
    expect(requestAgain.proposals.filter(item => item.category === "repair_referral").map(item => item.id)).toEqual([proposal.id]);
    await checkProgress(["理赔管家正在准备就近合作网点推荐，请稍候。"]);
    await resolve(proposal.id, { action: "prefill", editedBody: "请到另一家车行，本人可自行选择修理厂且不影响赔付。" }, 422);
    const repairRecap = async () => (await read("v3/quality?view=recap&pack=02", "manager")).repair;
    expect(await repairRecap()).toMatchObject({ confirmed: 0, executedCount: 0 });
    const rewrite = (style) => perform(staff, "rewriteDraft", { proposalId: proposal.id, text: proposal.suggestedBody, style });
    const rewrites = await Promise.all(["warmer", "polish", "shorter"].map(rewrite));
    expect(new Set(rewrites.map(result => result.rewritten)).size).toBe(3);
    for (const result of rewrites) {
      expect(result.rewritten).not.toBe(proposal.suggestedBody);
      expect(result.rewritten).toContain("您完全可以自主选择任意维修机构，无论是否选择合作修理厂均不影响您的正常理赔赔付");
    }
    const edited = { action: "edit_send", editedBody: rewrites[1].rewritten };
    const sent = await resolve(proposal.id, edited);
    expect(sent.sentMessageId).toBeTruthy();
    expect((await resolve(proposal.id, edited)).sentMessageId).toBe(sent.sentMessageId);
    const choices = (await snapshot(customer)).singleCase.repairShops;
    expect(choices).toHaveLength(1);
    expect((await snapshot(customer)).messages.find(message => message.id === sent.sentMessageId)?.body).toBe(edited.editedBody);
    for (const result of rewrites) expect(result.rewritten).toContain(choices[0].name);
    expect(await repairRecap()).toMatchObject({ confirmed: 1, executedCount: 1, skippedCount: 0 });
    await perform(customer, "selectRepairShop", { shopId: choices[0].shopId });
    await perform(staff, "repairContact", { note: "模拟电话：已核对本案接车安排。" });
    await perform(customer, "startRepair");
    await perform(staff, "repairProgress", { note: "示例：网点已按核准方案安排维修。" });
    await perform(staff, "repairComplete", { note: "示例：已核对修复结果，完成交车。" });
    expect(has(await snapshot(), "bill")).toBe(false);
    const proof = (await perform(customer, "submitRepairEvidence")).singleCase.repairEvidenceId;
    await perform(staff, "verifyRepairEvidence", { repairEvidenceId: "REPAIR-other" }, 409);
    await perform(staff, "verifyRepairEvidence", { repairEvidenceId: proof });
    const billed = await until(state => has(state, "bill"));
    expect(has(billed, "paymentApproved")).toBe(false);
    await perform(customer, "human");
    await perform(staff, "humanClaim");
    await perform(staff, "humanReply", { note: "我已接手，接下来核对收款对象和支付安排。" });
    await perform(staff, "confirmRecipientCheck", { note: "已核对本案合成赔款收款对象，确认后提交模拟支付。" });
    const unissued = { receiptId: "RCPT-" + crypto.randomUUID() };
    await perform(staff, "receipt", unissued, 409);
    await perform(customer, "confirmRecipient", billed.singleCase.bill);
    const authorizedPayment = await until(state => has(state, "paymentApproved"));
    expect(has(authorizedPayment, "payout")).toBe(false);
    await talk("赔款什么时候到账？");
    const active = await until(state => state.proposals.some(proposal => proposal.category === "takeover_assist"));
    const settlementProposal = active.proposals.find(proposal => proposal.category === "takeover_assist");
    const premature = await resolve(settlementProposal.id, {
      action: "edit_send", editedBody: "本案模拟核赔已通过，已发起模拟付款。",
    }, 422);
    expect(premature.code).toBe("SETTLEMENT_STATUS_MISMATCH");
    const waiting = "本案模拟核赔已通过，尚未发起模拟付款。";
    await resolve(settlementProposal.id, { action: "prefill", editedBody: waiting });
    const paid = await until(state => has(state, "payout"));
    const stale = await resolve(settlementProposal.id, {
      action: "confirm_callback", externalMessageId: "synthetic-settlement-message",
    }, 422);
    expect(stale.code).toBe("SETTLEMENT_STATUS_MISMATCH");
    expect((await snapshot(customer)).messages.some(message => message.body === waiting)).toBe(false);
    await read("journeys/" + room + "/talk", staff, {
      text: "本案已发起模拟付款，正在等待合成到账回执。", requestId: crypto.randomUUID(),
    });
    expect(paid.singleCase.settlement).toBeUndefined();
    expect(paid.actions.some(action => action.id === "receipt")).toBe(false);
    await perform(staff, "receipt", { ...paid.singleCase.payment, ...unissued }, 409);
    await perform(staff, "closed", {}, 409);
    const settled = await until(state => Boolean(state.singleCase.settlement));
    const receipt = settled.singleCase.settlement;
    expect(receipt).toMatchObject({ ...paid.singleCase.payment, source: "synthetic_settlement" });
    expect(receipt.settledAt).toBeGreaterThan(paid.events.find(event => event.key === "payout").at);
    expect((await snapshot(customer)).singleCase).not.toHaveProperty("settlement");
    const reference = { receiptId: receipt.receiptId };
    await perform(customer, "receipt", reference, 403);
    await perform(staff, "receipt", unissued, 409);
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync(app.liveStageDb);
    try {
      const original = db.prepare("SELECT * FROM group_synthetic_settlement_receipts WHERE room_id=?").get(room);
      for (const [field, wrongValue] of [
        ["case_id", "SIM-OTHER"], ["payout_id", "PAY-OTHER"], ["bill_version", "BILL-OTHER"],
        ["recipient_id", "SYN-OTHER"], ["amount", receipt.amount + 1],
      ]) {
        const update = db.prepare(`UPDATE group_synthetic_settlement_receipts SET ${field}=? WHERE room_id=?`);
        update.run(wrongValue, room);
        await perform(staff, "receipt", { ...paid.singleCase.payment, ...reference }, 409);
        update.run(original[field], room);
      }
    } finally {
      db.close();
    }
    const waitingCustomer = await snapshot(customer);
    expect(waitingCustomer.bill.payment).toBe("已发起付款，等待回执");
    expect(has(waitingCustomer, "receipt")).toBe(false);
    await perform(staff, "closed", {}, 409);
    const confirmed = { ...reference, requestId: crypto.randomUUID() };
    await perform(staff, "receipt", confirmed);
    await perform(staff, "receipt", confirmed);
    await perform(staff, "receipt", { ...confirmed, ...unissued }, 409);
    expect((await snapshot(customer)).events.filter(event => event.key === "receipt")).toHaveLength(1);
    await perform(staff, "closed");
    await perform(customer, "good");
    const finished = await mirror();
    expect(finished.mirror).toMatchObject({ caseId: ready.caseId, intakeConfirmed: true, stageLabel: "回访已提交" });
    expect(finished.evidence.singleCase).toMatchObject({ receipt, referral: { proposalId: proposal.id, messageId: sent.sentMessageId } });
    expect(finished.evidence.events.at(-1)).toMatchObject({ key: "good", role: "customer" });
    await read("v4/live-stage/snapshot?session=fixture&pack=02", customer, undefined, 403);
    await app.activateLiveStageBatch("fixture-next", ["02"]);
    expect([401, 403]).toContain((await request("journeys/" + room, customer)).status);
    expect((await read("v3/rooms", customer)).rooms).toEqual([]);
    await report(customer, input, 409);
    expect((await read("v4/live-stage/snapshot?session=fixture&pack=02", owner)).active).toBe(false);
    app.revokeLiveStage();
    await read("v4/live-stage/snapshot?session=fixture&pack=02", owner, undefined, 403);
  } finally {
    await app.stop();
  }
}, 100_000);

test("受控推修按核准版本统一主动、问修与定时入口的活动提案和发送记录", () => {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const scope = { version: null, allowed: false };
  const corePort = {
    getCaseState: () => ({
      caseId: "SIM-REFERRAL", roomId: "RM-SYNTHETIC", stageLabel: "合成核准",
      assessmentApproved: scope.allowed, v5: true, singleCaseReferral: scope, pendingWorkOrders: [],
    }),
    searchKnowledge: () => [],
    listPartnerRepairShops: () => [{
      shopId: "SHOP-SYN-01", name: "示例甲号认证钣喷中心", district: "示例区",
      distanceKm: 2, warrantyMonths: 24, synthetic: true,
    }],
  };
  const draft = (source, latestCustomerMessageId) => generateProposal(db, {
    roomId: "RM-SYNTHETIC", caseId: "SIM-REFERRAL", triggerEventId: crypto.randomUUID(),
    latestCustomerMessageId, customerText: "", corePort, agentMode: "active", overrideCategory: "repair_referral",
    referralSource: source, supersedePending: false,
  });
  try {
    expect(draft("question", "message-before").category).toBe("repair_guidance");
    scope.version = "assessment-synthetic";
    scope.allowed = true;
    const staff = draft("staff", "message-1");
    expect(draft("scheduled", "message-1").id).toBe(staff.id);
    const updated = draft("question", "message-2");
    expect(updated.id).not.toBe(staff.id);
    expect(db.prepare("SELECT status FROM agent_proposals WHERE proposal_id=?").get(staff.id).status).toBe("expired");
    expect(draft("scheduled", "message-2").id).toBe(updated.id);
    const stores = openCoreStores(db);
    stores.agentProposals.review({ roomId: updated.roomId, caseId: updated.caseId, proposalId: updated.id }, {
      currentMessageId: "message-2", manualTakeover: false, reviewerId: "synthetic-adjuster", reviewedAt: Date.now(),
      decision: { status: "approved", finalBody: updated.suggestedBody },
    });
    expect(draft("staff", "message-after-send")).toMatchObject({ id: updated.id, status: "approved" });
    expect(draft("scheduled", null).id).toBe(updated.id);
    expect(db.prepare("SELECT count(*) AS n FROM agent_proposals WHERE status='approved'").get().n).toBe(1);
  } finally {
    db.close();
  }
});
