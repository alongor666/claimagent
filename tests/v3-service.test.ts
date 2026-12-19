import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { finishAnswer, reviewHint } from "../src/group/knowledge-answer";
import { createAnswerQueue } from "../src/group/v3-service-queue";
import { v3Packs } from "../src/group/v3-packs";
import { getDb, initStore } from "../src/store";
import { initGroupStore, revokeRoleTokens } from "../src/group/store";
import { applyJourneyAction, getJourney, journeyQualitySnapshot, journeySnapshot, scanV3Services, setStandIn, startJourney, talkInJourney } from "../src/group/journey";
import {
  adjusterExperienceMaterials,
  confirmExperienceDisplay,
  initV3Experience,
  intakeConfirmationCredentialId,
  managerExperience,
  recordExperienceMaterialCheck,
  recordExperienceMaterialReopenReceipt,
  reopenExperienceMaterialDemand,
  resolveExperienceMaterialDemand,
} from "../src/group/v3-experience-evidence";
import { appendMessage, recallMessage, saveVerifiedSyntheticMedia } from "../src/group/store";

vi.hoisted(() => { process.env.DB_PATH = ":memory:"; });
vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

vi.mock("node:fs", async importActual => {
  const fs = await importActual<typeof import("node:fs")>();
  return { ...fs, readFileSync(path: string, encoding: BufferEncoding) {
    if (path === "mock-key") return "synthetic";
    if (path.endsWith("knowledge.local.json")) return JSON.stringify({
      version: "test",
      topics: [{ title: "示例拍照", terms: ["拍照", "照片"], refs: [
        { kind: "handbook", ref: "H-test", summary: "合成蓝卡四角都要拍到。", approvedReply: "请拍全蓝卡四角。" },
        { kind: "survey", ref: "S-test", summary: "仅供参考的调研。" },
      ] }],
    });
    return fs.readFileSync(path, encoding);
  } };
});

beforeAll(() => { initStore(); initGroupStore(); });
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T00:00:00Z")); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function launch(packId: string, batch: string) {
  const pack = v3Packs[packId];
  const { roomId } = startJourney({ packId, requestId: crypto.randomUUID(), collision: pack.collision,
    safe: true, injury: false, drivable: pack.scenario !== "night", rescue: pack.scenario === "night" });
  getDb().prepare("INSERT INTO group_v3_rooms(room_id,batch,pack_id,customer,adjuster) VALUES (?,?,?,?,?)").run(roomId, batch, packId, "合成客户", "合成顾问");
  return roomId;
}

function openChat() {
  const batch = crypto.randomUUID();
  const id = launch("08", batch);
  act(id, "customer", "contacted");
  act(id, "adjuster", "groupCreated");
  act(id, "customer", "joined");
  act(id, "customer", "human");
  return { id, batch };
}

function act(id: string, role: "customer" | "adjuster", action: string, note?: string, fields?: object) {
  applyJourneyAction(id, role, { action, note, requestId: crypto.randomUUID(), ...fields });
}
function advance(ms: number, batch: string) {
  vi.setSystemTime(Date.now() + ms);
  const notify = vi.fn();
  scanV3Services(notify, batch);
  return notify;
}

it.each(["invited", "independent", "unverified", "simulated"] as const)("结案后按独立邀评回执记录 %s 评分归属", linkage => {
  const batch = crypto.randomUUID();
  vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
  initV3Experience(batch);
  const id = launch("01", batch);
  setStandIn(id, "customer");
  advance(4000, batch);
  act(id, "adjuster", "groupCreated");
  advance(4000, batch);
  act(id, "adjuster", "firstReply", "我在核对查勘安排。");
  for (let step = 0; step < 16; step++) advance(12_000, batch);
  act(id, "adjuster", "closed");
  expect(journeySnapshot(id, "customer").experienceTargets).toBeUndefined();
  if (linkage !== "simulated") setStandIn(id, null);
  const report = () => managerExperience(batch, [{ room_id: id, pack_id: "01" }], Date.now())!;
  expect(report().totals.invitationDelivery).toEqual({ numerator: 0, denominator: 1 });
  if (linkage === "simulated") {
    advance(4000, batch);
    expect(report().cases[0].rating).toBeNull();
    return;
  }
  const invitation = journeySnapshot(id, "customer").experienceTargets![0];
  expect(invitation).toMatchObject({ kind: "invitation", seen: false });
  if (linkage === "invited") expect(confirmExperienceDisplay(id, invitation.messageId)).toBe(true);
  const extra = linkage === "independent" ? {} : { invitationId: invitation.messageId };
  act(id, "customer", "good", "", { ratings: [5, 4, 5, 4], ...extra });
  const result = report();
  expect(result.cases[0].rating?.linkage).toBe(linkage);
  expect(result.totals.invitedRating).toEqual(linkage === "invited" ? { numerator: 1, denominator: 1 } : { numerator: 0, denominator: 0 });
  expect(result.totals.independentRatings).toBe(linkage === "independent" ? 1 : 0);
});

it("顾问代演产生的结案消息不进入邀评分母", () => {
  const batch = crypto.randomUUID();
  vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
  initV3Experience(batch);
  const id = launch("01", batch);
  setStandIn(id, "customer");
  advance(4000, batch);
  act(id, "adjuster", "groupCreated");
  advance(4000, batch);
  act(id, "adjuster", "firstReply", "我在核对查勘安排。");
  for (let step = 0; step < 16; step++) advance(12_000, batch);
  setStandIn(id, "adjuster");
  advance(12000, batch);
  expect(getJourney(id)?.events.find(event => event.key === "closed")?.simulatedBy).toBe("顾问代演");
  expect(journeySnapshot(id, "customer").experienceTargets).toEqual([]);
  expect(managerExperience(batch, [{ room_id: id, pack_id: "01" }], Date.now())?.totals.invitationDelivery)
    .toEqual({ numerator: 0, denominator: 0 });
});

describe("V3 主动反馈", () => {
  const register = (id: string, seconds = 60, requestId = crypto.randomUUID()) =>
    act(id, "adjuster", "promise", "", { seconds, requestId });
  const update = (id: string, dueAt: number, message = "查勘员已确认照片清晰，下一步安排定损。", requestId = crypto.randomUUID()) =>
    act(id, "adjuster", "fulfillPromise", "", { dueAt, message, requestId });

  it("先入群并首回，转人工仍须有效回复，约定和反馈不替代或推进原任务", () => {
    const batch = crypto.randomUUID();
    const id = launch("01", batch);
    expect(() => register(id)).toThrow(/入群/);
    act(id, "customer", "contacted");
    act(id, "adjuster", "groupCreated");
    act(id, "customer", "joined");
    expect(() => register(id)).toThrow(/首次有效回复/);
    act(id, "adjuster", "firstReply", "我先为您核实查勘进度。");
    act(id, "customer", "human");
    act(id, "adjuster", "humanClaim");
    expect(() => register(id)).toThrow(/首次有效回复/);
    vi.setSystemTime(Date.now() + 17_000);
    act(id, "adjuster", "humanReply", "我接手核实查勘安排。");
    const state = () => journeySnapshot(id, "customer");
    expect(state().elapsed.find(e => e.label === "转人工到首次有效回复")?.actualMs).toBe(17_000);
    const initial = state();
    expect(() => act(id, "customer", "promise", "", { seconds: 60 })).toThrow(/仅顾问/);
    expect(() => register(id, 59)).toThrow(/反馈时间/);
    const txn = crypto.randomUUID();
    register(id, 120, txn);
    register(id, 120, txn);
    expect(() => register(id)).toThrow(/上次约定/);
    const dueAt = Date.now() + 120_000;
    expect(state().promises).toEqual([{ dueAt }]);
    expect(state().messages.at(-1)?.body).toContain("主动向您反馈");
    expect(() => update(id, dueAt + 1)).toThrow(/已变化/);
    for (const message of ["已收到，请您稍等。", "理赔请您耐心等待。", "您的案件正在等待中。", "已收到您的案件，请稍等。", "暂时不能处理您的案件，请继续等待。"]) {
      expect(() => update(id, dueAt, message)).toThrow(/跟进事项/);
    }
    expect(() => update(id, dueAt, "您的赔款已到账，已核对。")).toThrow(/到账回执/);
    expect(() => update(id, dueAt, "已核对案件，涉嫌欺诈。")).toThrow(/严禁/);
    expect(state().promises?.[0].sentAt).toBeUndefined();
    vi.setSystemTime(dueAt);
    const sendTxn = crypto.randomUUID();
    update(id, dueAt, undefined, sendTxn);
    update(id, dueAt, undefined, sendTxn);
    advance(1000, batch);
    expect(state().messages.filter(m => m.body?.includes("跟进反馈"))).toHaveLength(1);
    expect(state().promises).toEqual([{ dueAt, sentAt: dueAt }]);
    expect(journeySnapshot(id, "adjuster").promises?.[0].remindedAt).toBeUndefined();
    expect(state().events).toEqual(initial.events);
    expect(state().actions).toEqual(initial.actions);
    register(id, 300);
    expect(() => update(id, dueAt)).toThrow(/已变化/);
  });

  it("结案及离线不豁免，重启按真实时间补扫一次，仅顾问可见，仍可补发", () => {
    const batch = crypto.randomUUID();
    const id = launch("01", batch);
    setStandIn(id, "customer");
    advance(4000, batch);
    act(id, "adjuster", "groupCreated");
    advance(4000, batch);
    act(id, "adjuster", "firstReply", "我在核对查勘安排。");
    register(id, 300);
    const dueAt = Date.now() + 300_000;
    for (let i=0; i<16; i++) advance(12_000, batch);
    act(id, "adjuster", "closed");
    expect(() => register(id)).toThrow(/结案/);
    expect(journeySnapshot(id, "adjuster").promises?.[0].remindedAt).toBeUndefined();
    revokeRoleTokens(id, "adjuster");
    vi.setSystemTime(dueAt + 6000);
    advance(0, batch);
    advance(10_000, batch);
    const alerts = (role: "customer" | "adjuster") =>
      journeySnapshot(id, role).messages.filter(m => m.card?.title === "约定反馈已超时");
    expect(alerts("customer")).toHaveLength(0);
    expect(alerts("adjuster")).toHaveLength(1);
    expect(journeySnapshot(id, "customer").promises?.[0]).not.toHaveProperty("remindedAt");
    update(id, dueAt, "已核对理赔进度，款项已到账。");
    expect(journeySnapshot(id, "adjuster").promises).toEqual([{ dueAt, sentAt: dueAt + 16_000, remindedAt: dueAt + 6000 }]);
    expect(alerts("adjuster")).toHaveLength(1);
  });

  it("漏扫期间的逾期补发仍记录内部提醒", () => {
    const { id, batch } = openChat();
    act(id, "adjuster", "humanClaim");
    act(id, "adjuster", "humanReply", "我先核对查勘安排。");
    register(id);
    const dueAt = Date.now() + 60_000;
    vi.setSystemTime(dueAt + 1);
    update(id, dueAt);
    advance(30_000, batch);
    expect(journeySnapshot(id, "adjuster").promises).toEqual([{ dueAt, sentAt: dueAt + 1, remindedAt: dueAt + 1 }]);
  });
});

describe("V3 演练交接", () => {
  it("无登录会话也按首次请求计时，秒级临界值、重复请求和迟认领都可追溯", () => {
    const { id, batch } = openChat();
    revokeRoleTokens(id, "adjuster");
    act(id, "adjuster", "checkWorkOrders", undefined, { hours: 1 });
    expect(advance(29_999, batch)).not.toHaveBeenCalled();
    talkInJourney(id, "customer", { text: "请帮我转人工", requestId: crypto.randomUUID() });
    expect(advance(1, batch)).toHaveBeenCalledOnce();
    const notices = () => journeySnapshot(id, "adjuster").escalations?.map(item => item.seconds);
    expect(notices()).toEqual([30]);
    expect(journeySnapshot(id, "customer").assistanceRequested).toBe(true);
    act(id, "adjuster", "humanClaim");
    for (const note of ["您好，稍等", "我已接手", "收到！", "请耐心等待", "暂时不能处理您的案件，请继续等待。", "我不负责核对查勘安排。"]) {
      expect(() => act(id, "adjuster", "humanReply", note)).toThrow(/具体事项/);
    }
    advance(29_999, batch);
    expect(notices()).toEqual([30]);
    advance(1, batch);
    expect(notices()).toEqual([30, 60]);
    advance(60_000, batch);
    expect(advance(1, batch)).not.toHaveBeenCalled();
    act(id, "adjuster", "humanReply", "我来核对查勘安排。");
    expect(notices()).toEqual([30, 60, 120]);
    expect(journeyQualitySnapshot(id).escalations.map(e => e.seconds)).toEqual([30, 60, 120]);
    const customer = journeySnapshot(id, "customer");
    expect(customer).not.toHaveProperty("escalations");
    expect(customer).not.toHaveProperty("assistanceRequested");
    expect(customer).not.toHaveProperty("answerStats");
    expect(JSON.stringify(customer)).not.toContain("替班理赔顾问");
  });

  it("未收回执前拦截顾问提前声明到账，否定、核实询问、客户反馈与具体后续安排仍可发送", () => {
    const { id, batch } = openChat();
    act(id, "adjuster", "humanClaim");
    const send = (text: string, role: "customer" | "adjuster" = "adjuster") =>
      talkInJourney(id, role, { text, requestId: crypto.randomUUID() });
    const count = journeySnapshot(id, "customer").messages.length;
    for (const text of ["您的赔款已到账，已核对。", "已确认赔款到账。", "款项已 经 入 帐", "赔款到账了", "已经收到银行到账回执。", "暂未确认，但款项已到账。"]) {
      expect(() => send(text)).toThrow(/到账回执/);
    }
    expect(() => act(id, "adjuster", "humanReply", "您的赔款已到账，已核对。")).toThrow(/到账回执/);
    expect(journeySnapshot(id, "customer").messages).toHaveLength(count);
    advance(60_000, batch);
    expect(journeyQualitySnapshot(id).escalations.map(e => e.seconds)).toEqual([60]);
    for (const text of ["赔款暂未到账。", "我还没收到到账回执。", "尚未确认到账。", "请问赔款已到账吗？", "我正在核实是否已到账。", "若已到账，请告诉我。"]) send(text);
    send("我的赔款已到账。", "customer");
    act(id, "adjuster", "humanReply", "暂时无法确认到账，但我会核对支付进度。");
    expect(journeySnapshot(id, "customer").messages.at(-1)?.body).toContain("核对支付进度");
  });

  it("补扫以完成时间还原义务，早认领免替班，迟回复补主管，已回复不再上报", () => {
    const { id, batch } = openChat();
    act(id, "adjuster", "humanClaim");
    vi.setSystemTime(Date.now() + 65_000);
    act(id, "adjuster", "humanReply", "我先核实您的理赔进度。");
    advance(75_000, batch);
    expect(getJourney(id)?.escalations?.map(e => e.seconds)).toEqual([60]);
  });

  it("真人恢复后停止代演，后台事件不能通过角色操作伪造", () => {
    const batch = crypto.randomUUID();
    const id = launch("01", batch);
    setStandIn(id, "adjuster");
    act(id, "customer", "contacted");
    advance(4000, batch);
    expect(getJourney(id)?.events.at(-1)?.simulatedBy).toBe("顾问代演");
    setStandIn(id, null);
    act(id, "customer", "joined");
    advance(8000, batch);
    expect(getJourney(id)?.events.at(-1)?.key).toBe("welcome");
    expect(() => act(id, "adjuster", "approved", "", { source: "后台模拟" })).toThrow(/模拟后台/);
    expect(() => act(id, "adjuster", "firstReply", "稍等")).toThrow(/具体事项/);
  });

  it("退出的批次和移除的席位停止巡检，恢复后按原事件补扫", () => {
    const { id, batch } = openChat();
    getDb().prepare("UPDATE group_v3_rooms SET active=0 WHERE room_id=?").run(id);
    expect(advance(65_000, batch)).not.toHaveBeenCalled();
    getDb().prepare("UPDATE group_v3_rooms SET active=1 WHERE room_id=?").run(id);
    expect(advance(0, "其他演练")).not.toHaveBeenCalled();
    expect(advance(0, batch)).toHaveBeenCalledOnce();
    expect(getJourney(id)?.escalations?.map(e => e.seconds)).toEqual([30, 60]);
  });

  it("顾问代演可协助单人体验，模拟接手不计真人，低分与反馈事件同一事务保存", () => {
    const batch = crypto.randomUUID();
    const id = launch("01", batch);
    setStandIn(id, "adjuster");
    act(id, "customer", "contacted");
    advance(4000, batch);
    act(id, "customer", "joined");
    act(id, "customer", "human");
    advance(4000, batch);
    advance(4000, batch);
    const state = () => journeySnapshot(id, "customer");
    expect(state().events.find(e => e.key === "humanReply")?.simulatedBy).toBe("顾问代演");
    act(id, "customer", "self");
    act(id, "customer", "photo", "", {
      photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    });
    expect(state().actions.some(a => a.id === "rephoto")).toBe(false);
    for (let i = 0; i < 5; i++) advance(15_000, batch);
    expect(state().bill?.total).toBe(1800);
    act(id, "customer", "quickConfirm");
    for (let i = 0; i < 4; i++) advance(15_000, batch);
    const scores = { ratings: [4, 5, 2, 5] };
    expect(() => act(id, "customer", "good", "", scores)).toThrow(/体验不佳/);
    expect(state().ratings).toBeNull();
    act(id, "customer", "low", "希望进一步提高速度", scores);
    expect(state()).toMatchObject({ feedback: "open", ratings: scores.ratings });
    advance(4000, batch);
    act(id, "customer", "dissatisfied");
    advance(4000, batch);
    act(id, "customer", "supervisorFeedback");
    expect(state().feedback).toEqual("closed");
    const messages = state().messages;
    const handover = messages.findIndex(m => m.card?.type === "handover_notice");
    expect(handover).toBeGreaterThanOrEqual(0);
    expect(messages.slice(handover + 1).some(m => m.senderRole === "agent")).toBe(false);
  });

  it("十套合成案按不同分支走完，核赔和付款分岗，延迟到账可追溯", () => {
    const batch = crypto.randomUUID();
    const ids = Object.keys(v3Packs).map(pack => launch(pack, batch));
    for (const id of ids) setStandIn(id, "customer");
    for (let turn = 0; turn < 50; turn++) {
      advance(4000, batch);
      for (const id of ids) {
        const state = journeySnapshot(id, "adjuster");
        const next = state.actions.find(action => ["groupCreated", "firstReply", "humanClaim", "humanReply", "closed", "followup"].includes(action.id));
        if (next) act(id, "adjuster", next.id, "我先核对查勘安排。");
      }
    }
    for (const id of ids) {
      const snapshot = journeySnapshot(id, "adjuster");
      const step = (key: string) => snapshot.events.find(e => e.key === key);
      expect(snapshot.feedback, snapshot.title + " " + snapshot.events.at(-1)?.key).toBe("closed");
      expect(Boolean(step("rephoto"))).toEqual(snapshot.needsRephoto);
      expect(step("photo")?.simulatedBy).toBe("客户代演");
      expect(step("paymentApproved")?.simulatedBy).toBe("后台模拟");
      expect(step("paymentApproved")!.at).toBeLessThan(step("payout")!.at);
      expect(snapshot.workOrders!.find(row => row.key === "photos")!.status).toBe("completed");
      if (snapshot.packId === "05") expect(step("reviewDone")).toBeDefined();
      if (snapshot.packId === "06") expect(step("billReviewDone")).toBeDefined();
      if (snapshot.packId === "08") expect(step("humanReply")).toBeDefined();
      if (snapshot.packId === "10") expect(step("receipt")!.at - step("payout")!.at).toBeGreaterThanOrEqual(20_000);
    }
  });
});


describe("多群知识回复与可核对的耗时", () => {
  function startChat(batch = crypto.randomUUID()) {
    const id = launch("02", batch);
    act(id, "customer", "contacted");
    act(id, "adjuster", "groupCreated");
    act(id, "customer", "joined");
    return id;
  }
  const talk = (room: string, text: string) => talkInJourney(room, "customer", { text, requestId: crypto.randomUUID() });
  const customer = (id: string) => journeySnapshot(id, "customer").messages;
  const stats = (id: string) => journeySnapshot(id, "adjuster").answerStats;
  beforeEach(() => {
    vi.stubEnv("CLAIM_KNOWLEDGE_MODEL", "synthetic");
    vi.stubEnv("CLAIM_KNOWLEDGE_BASE", "https://example.invalid");
    vi.stubEnv("CLAIM_KNOWLEDGE_KEY_FILE", "mock-key");
    vi.stubEnv("CLAIM_KNOWLEDGE_AUTO_TOPICS", "示例拍照");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      choices: [{ message: { content: JSON.stringify({ answer: "请拍全蓝卡四角。" }) } }],
    })));
  });
  it("客户查询预计时间和跟进人只用已确认的信息，不外发给模型", () => {
    const id = startChat();
    talk(id, "还要等多久、谁在跟进？");
    expect(customer(id).at(-1)?.body).toMatch(/专属理赔顾问.*等待理赔顾问.*时间尚待核实/);
    talk(id, "谁来核实责任？");
    expect(customer(id).at(-1)?.body).toContain("责任需由工作人员核实");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("无依据时给出核实入口，岗内草稿、手册原文、调研与计时均不进入客户消息", async () => {
    const id = startChat();
    talk(id, "我有其他业务疑问");
    expect(customer(id).at(-1)?.body).toBe(reviewHint);
    expect(talk(id, "还要拍照和补其他材料吗")).toBeUndefined();
    expect(customer(id).at(-1)?.body).toBe(reviewHint);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv("CLAIM_KNOWLEDGE_AUTO_TOPICS", "");
    const task = talk(id, "怎么拍照")!;
    expect(task.automatic).toBe(false);
    const result = finishAnswer(task);
    vi.setSystemTime(Date.now() + 325);
    await result;
    expect(customer(id).at(-1)?.body).toBe(reviewHint);
    expect(JSON.stringify(customer(id))).not.toMatch(/H-test|S-test|调研|蓝卡|elapsedMs/);
    expect(stats(id)).toEqual({
      generated: 1, delivered: 0, fallback: 0, draft: 1, expired: 0,
      samples: [{ outcome: "draft", elapsedMs: 325 }],
    });
    expect(await finishAnswer(task)).toBe(false);
    expect(stats(id)?.samples).toHaveLength(1);
  });

  it("同案三问区分手册拍法、照片张数和上传步骤", async () => {
    const id = startChat();
    vi.stubEnv("CLAIM_KNOWLEDGE_AUTO_TOPICS", "");

    const method = talk(id, "照片要怎么拍？");
    expect(method).toMatchObject({ automatic: false });
    await finishAnswer(method!);
    expect(journeySnapshot(id, "adjuster").messages.at(-1)?.card).toMatchObject({
      title: "AI 建议回复 · 仅顾问可见", subtitle: "请拍全蓝卡四角。",
    });
    expect(customer(id).at(-1)?.body).toBe(reviewHint);

    expect(talk(id, "拍几张照片？")).toBeUndefined();
    expect(customer(id).at(-1)?.body).toContain("张数请由理赔顾问核实");
    expect(talk(id, "怎么上传照片")).toBeUndefined();
    expect(customer(id).at(-1)?.body).toMatch(/补传资料.*暂未开放上传/);

    act(id, "adjuster", "firstReply", "我来核对查勘安排。");
    act(id, "customer", "self");
    expect(talk(id, "拍几张照片？")).toBeUndefined();
    expect(customer(id).at(-1)?.body).toContain("先提交一张合成车损近照");
    expect(talk(id, "怎么上传照片")).toBeUndefined();
    expect(customer(id).at(-1)?.body).toMatch(/补传资料.*提交合成照片/);
    const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    act(id, "customer", "photo", undefined, { photo });
    expect(talk(id, "拍几张照片？")).toBeUndefined();
    expect(customer(id).at(-1)?.body).toContain("只需补拍一张");
    act(id, "customer", "rephoto", undefined, { photo });
    expect(talk(id, "怎么上传照片")).toBeUndefined();
    expect(customer(id).at(-1)?.body).toMatch(/补传资料.*暂未开放上传/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(stats(id)).toMatchObject({ draft: 1, delivered: 0, fallback: 0 });

    act(id, "customer", "human");
    expect(talk(id, "怎么上传照片")).toBeUndefined();
    expect(customer(id).at(-1)?.senderRole).toBe("customer");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("顾问内部提醒不打断对客答疑", async () => {
    const batch = crypto.randomUUID();
    const id = startChat(batch);
    act(id, "adjuster", "firstReply", "我来为您核实查勘安排。");
    act(id, "adjuster", "promise", "", { seconds: 60 });
    vi.setSystemTime(Date.now() + 59_000);
    const answer = finishAnswer(talk(id, "怎么拍照")!);
    advance(1000, batch);
    expect(journeySnapshot(id, "adjuster").promises?.[0].remindedAt).toBe(Date.now());
    expect(await answer).toBe(true);
    expect(customer(id).at(-1)?.body).toContain("蓝卡");
  });

  it("同群新消息或人工接管使在途结果过期，其他群照常送达，故障计入降级", async () => {
    const [a, b, c] = [startChat(), startChat(), startChat()];
    const promises = [a, b, c].map(id => finishAnswer(talk(id, "怎么拍照")!));
    talk(a, "转人工");
    talk(b, "请查看我的进度");
    expect(await Promise.all(promises)).toEqual([false, false, true]);
    expect(stats(a)?.expired).toBe(1);
    expect(stats(b)?.expired).toBe(1);
    expect(stats(c)?.delivered).toBe(1);
    expect(customer(c).at(-1)?.body).toContain("蓝卡");
    expect(JSON.stringify(customer(a))).not.toMatch(/蓝卡|理赔顾问核实/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    await finishAnswer(talk(c, "怎么拍照")!);
    expect(customer(c).at(-1)?.body).toBe(reviewHint);
    expect(stats(c)).toMatchObject({ delivered: 1, fallback: 1, generated: 1, draft: 0, expired: 0 });
  });
});

describe("共享通道公平调度", () => {
  it("十群同时提问最多三个并发，每群独立送达", async () => {
    const schedule = createAnswerQueue();
    let active = 0, peak = 0;
    const rooms = Object.keys(v3Packs);
    const calls = rooms.map(id => schedule(id, () => new Promise(resolve => {
      peak = Math.max(++active, peak);
      setTimeout(() => { active--; resolve(id); }, 100);
    })));
    await vi.advanceTimersByTimeAsync(400);
    expect(await Promise.all(calls)).toEqual(rooms);
    expect(peak).toBe(3);
  });

  it("同群只排最新问题，其他群可执行，八秒预算包含排队", async () => {
    const schedule = createAnswerQueue();
    const never = () => new Promise<string>(() => {});
    const running = schedule("一", never);
    const prior = schedule("一", async () => "旧");
    const last = schedule("一", async () => "新");
    expect(await prior).toBeNull();
    expect(await schedule("二", async () => "另一个群")).toBe("另一个群");
    await vi.advanceTimersByTimeAsync(8000);
    expect(await running).toBeNull();
    expect(await last).toBeNull();
  });

  it("维持每分钟二十次预算，超出等待后降级，下一分钟恢复", async () => {
    const schedule = createAnswerQueue();
    const task = vi.fn(async () => "回复");
    for (let i = 0; i < 20; i++) await schedule("同群", task);
    const excess = schedule("同群", task);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await excess).toBeNull();
    expect(task).toHaveBeenCalledTimes(20);
    await vi.advanceTimersByTimeAsync(52_000);
    expect(await schedule("同群", task)).toBe("回复");
  });
});

describe("逐条需求办结与重开（首期 materials）", () => {
  function setupExperienceRoom(packId = "02", batch = crypto.randomUUID()) {
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    initV3Experience(batch);
    const id = launch(packId, batch);
    act(id, "customer", "contacted");
    act(id, "adjuster", "groupCreated");
    act(id, "customer", "joined");
    act(id, "adjuster", "firstReply", "我来为您核对本案材料和进度。");
    return { id, batch };
  }

  it("支持追问计数、同案办结、办结后新立诉求、凭原办结+新证据重开、幂等与迟到快照", () => {
    const { id, batch } = setupExperienceRoom("02");
    const rooms = [{ room_id: id, pack_id: "02" }];
    const reportAt = (at: number) => managerExperience(batch, rooms, at)!;
    const t0 = Date.now();

    // t0+1000: 客户提 progress + materials；t0+2000: 追问 materials
    vi.setSystemTime(t0 + 1000);
    talkInJourney(id, "customer", { text: "进度怎么样，还缺哪些资料？", requestId: crypto.randomUUID() });
    vi.setSystemTime(t0 + 2000);
    talkInJourney(id, "customer", { text: "可不可以给我发补件清单？", requestId: crypto.randomUUID() });

    const beforeResolve = reportAt(t0 + 2500);
    const materialNeed1 = beforeResolve.cases[0].needs.find(item => item.label === "补传材料")!;
    expect(materialNeed1).toMatchObject({ demands: 1, open: 1, resolved: 0, followUps: 1, reopens: 0 });
    const firstOpenedBy = materialNeed1.episodes[0].openedBy;

    // 消息发送、已读、结案均不得自动办结
    vi.setSystemTime(t0 + 2600);
    act(id, "adjuster", "promise", "", { seconds: 60 });
    const dueAt = journeySnapshot(id, "customer").promises![0].dueAt;
    act(id, "adjuster", "fulfillPromise", "", { dueAt, message: "已核对查勘安排，下一步联系定损员。" });
    const fbTarget = journeySnapshot(id, "customer").experienceTargets![0];
    expect(confirmExperienceDisplay(id, fbTarget.messageId)).toBe(true);
    expect(reportAt(t0 + 2700).cases[0].needs.find(item => item.label === "补传材料")).toMatchObject({
      demands: 1, open: 1, resolved: 0, followUps: 1, reopens: 0,
    });

    // t0+3000: 顾问核验材料并办结第一条 materials 诉求（幂等重试只计一次）
    vi.setSystemTime(t0 + 3000);
    const checkReq = crypto.randomUUID();
    const check = recordExperienceMaterialCheck(id, checkReq, 2);
    expect(check.ok).toBe(true);
    if (!check.ok) throw new Error("unexpected");
    expect(recordExperienceMaterialCheck(id, checkReq, 2)).toMatchObject({ ok: true, idempotent: true, credentialId: check.credentialId });
    expect(recordExperienceMaterialCheck(id, checkReq, 3)).toMatchObject({ ok: false, status: 409 });

    const resolved1 = resolveExperienceMaterialDemand(id, {
      openedBy: firstOpenedBy, credentialKind: "adjuster_material_check", credentialId: check.credentialId,
    });
    expect(resolved1).toMatchObject({ ok: true, idempotent: false });
    if (!resolved1.ok) throw new Error("unexpected");
    expect(resolveExperienceMaterialDemand(id, {
      openedBy: firstOpenedBy, credentialKind: "adjuster_material_check", credentialId: check.credentialId,
    })).toMatchObject({ ok: true, idempotent: true, resolvedId: resolved1.resolvedId });

    // t0+2999 仍未办结，t0+3000 办结生效（迟到/按时点快照）
    expect(reportAt(t0 + 2999).cases[0].needs.find(item => item.label === "补传材料")).toMatchObject({
      demands: 1, open: 1, resolved: 0,
    });
    expect(reportAt(t0 + 3000).cases[0].needs.find(item => item.label === "补传材料")).toMatchObject({
      demands: 1, open: 0, resolved: 1, followUps: 1, reopens: 0,
    });

    // t0+4000: 办结后客户再提新 materials 诉求 -> 新立第 2 条，并用核验凭证办结第 2 条
    vi.setSystemTime(t0 + 4000);
    talkInJourney(id, "customer", { text: "发票在哪里上传？", requestId: crypto.randomUUID() });
    const afterFresh = reportAt(t0 + 4000).cases[0].needs.find(item => item.label === "补传材料")!;
    expect(afterFresh).toMatchObject({ demands: 2, open: 1, resolved: 1, followUps: 1, reopens: 0 });
    const secondOpenedBy = afterFresh.episodes[1].openedBy;
    expect(secondOpenedBy).not.toBe(firstOpenedBy);

    vi.setSystemTime(t0 + 4500);
    const check2 = recordExperienceMaterialCheck(id, crypto.randomUUID(), 1);
    if (!check2.ok) throw new Error("unexpected");
    const resolved2 = resolveExperienceMaterialDemand(id, {
      openedBy: secondOpenedBy, credentialKind: "adjuster_material_check", credentialId: check2.credentialId,
    });
    expect(resolved2.ok).toBe(true);

    // t0+5000: 客户补拍产生新证据 -> 凭原办结 resolved1 + rephoto 证据重开第 1 条（第 2 条保持已办结）
    vi.setSystemTime(t0 + 5000);
    const samplePhoto = "data:image/gif;base64," + Buffer.from("GIF89a000000").toString("base64");
    act(id, "customer", "self");
    act(id, "customer", "photo", "", { photo: samplePhoto });
    const rephotoReq = crypto.randomUUID();
    applyJourneyAction(id, "customer", { action: "rephoto", requestId: rephotoReq, photo: samplePhoto });
    const reopened = reopenExperienceMaterialDemand(id, {
      openedBy: firstOpenedBy, resolvedId: resolved1.resolvedId, evidenceKind: "rephoto", evidenceId: rephotoReq,
    });
    expect(reopened).toMatchObject({ ok: true, idempotent: false, reopens: 1 });
    // 重复重开幂等
    expect(reopenExperienceMaterialDemand(id, {
      openedBy: firstOpenedBy, resolvedId: resolved1.resolvedId, evidenceKind: "rephoto", evidenceId: rephotoReq,
    })).toMatchObject({ ok: true, idempotent: true, reopens: 1 });

    // t0+4999 仍显示 2 条已办结，t0+5000 后显示第 1 条重开、第 2 条已办结
    expect(reportAt(t0 + 4999).cases[0].needs.find(item => item.label === "补传材料")).toMatchObject({
      demands: 2, open: 0, resolved: 2, reopens: 0,
    });
    const afterReopen = reportAt(t0 + 5000);
    expect(afterReopen.cases[0].needs.find(item => item.label === "补传材料")).toMatchObject({
      demands: 2, open: 1, resolved: 1, followUps: 1, reopens: 1,
      episodes: [
        expect.objectContaining({ openedBy: firstOpenedBy, status: "open", followUps: 1, reopens: 1 }),
        expect.objectContaining({ openedBy: secondOpenedBy, status: "resolved", followUps: 0, reopens: 0 }),
      ],
    });
    expect(afterReopen.totals.demandCounts.find(item => item.key === "materials")).toMatchObject({
      demands: 2, open: 1, resolved: 1, followUps: 1, reopens: 1,
    });
    expect(adjusterExperienceMaterials(id)?.demands).toHaveLength(2);
  });

  it("严格拒绝缺凭证、非 materials 诉求、跨案/跨批/跨房、未办结重开、缺原办结、伪造回放与历史回填", () => {
    const batch = crypto.randomUUID();
    const { id: roomA } = setupExperienceRoom("01", batch);
    const roomB = launch("02", batch);
    act(roomB, "customer", "contacted");
    act(roomB, "adjuster", "groupCreated");
    act(roomB, "customer", "joined");

    const t0 = Date.now();
    vi.setSystemTime(t0 + 100);
    talkInJourney(roomA, "customer", { text: "我的理赔进度到哪一步了？", requestId: crypto.randomUUID() });
    talkInJourney(roomA, "customer", { text: "还要补传哪些资料？", requestId: crypto.randomUUID() });
    talkInJourney(roomB, "customer", { text: "还要补传哪些资料？", requestId: crypto.randomUUID() });

    const snapA = adjusterExperienceMaterials(roomA)!;
    const snapB = adjusterExperienceMaterials(roomB)!;
    const reportA = managerExperience(batch, [{ room_id: roomA, pack_id: "01" }, { room_id: roomB, pack_id: "02" }], Date.now())!;
    const progressOpenedBy = reportA.cases[0].needs.find(n => n.label === "案件进度")!.episodes[0].openedBy;
    const matOpenedA = snapA.demands[0].openedBy;
    const matOpenedB = snapB.demands[0].openedBy;

    vi.setSystemTime(t0 + 200);
    const checkA = recordExperienceMaterialCheck(roomA, crypto.randomUUID(), 1);
    const checkB = recordExperienceMaterialCheck(roomB, crypto.randomUUID(), 1);
    if (!checkA.ok || !checkB.ok) throw new Error("unexpected");

    // 1. 缺凭证 / 伪造凭证
    expect(resolveExperienceMaterialDemand(roomA, { openedBy: matOpenedA, credentialKind: "adjuster_material_check", credentialId: "" }))
      .toMatchObject({ ok: false, status: 400 });
    expect(resolveExperienceMaterialDemand(roomA, { openedBy: matOpenedA, credentialKind: "adjuster_material_check", credentialId: "f".repeat(64) }))
      .toMatchObject({ ok: false, status: 404 });
    // 2. 关联非 materials 诉求（仅 progress）
    expect(resolveExperienceMaterialDemand(roomA, { openedBy: progressOpenedBy, credentialKind: "adjuster_material_check", credentialId: checkA.credentialId }))
      .toMatchObject({ ok: false, status: 400 });
    // 3. 跨房间/跨案件凭证、跨房间 openedBy
    expect(resolveExperienceMaterialDemand(roomA, { openedBy: matOpenedA, credentialKind: "adjuster_material_check", credentialId: checkB.credentialId }))
      .toMatchObject({ ok: false, status: 404 });
    expect(resolveExperienceMaterialDemand(roomA, { openedBy: matOpenedB, credentialKind: "adjuster_material_check", credentialId: checkA.credentialId }))
      .toMatchObject({ ok: false, status: 404 });
    // 4. 原诉求未办结即重开
    expect(reopenExperienceMaterialDemand(roomA, {
      openedBy: matOpenedA, resolvedId: "a".repeat(64), evidenceKind: "rephoto", evidenceId: crypto.randomUUID(),
    })).toMatchObject({ ok: false, status: 409 });

    // 正常办结 roomA
    const resA = resolveExperienceMaterialDemand(roomA, {
      openedBy: matOpenedA, credentialKind: "adjuster_material_check", credentialId: checkA.credentialId,
    });
    if (!resA.ok) throw new Error("unexpected");

    // 5. 缺原办结记录 / 原办结记录不匹配 / 复用原办结凭证重开 / 缺新有效证据
    expect(reopenExperienceMaterialDemand(roomA, {
      openedBy: matOpenedA, resolvedId: "", evidenceKind: "returned", evidenceId: crypto.randomUUID(),
    })).toMatchObject({ ok: false, status: 400 });
    expect(reopenExperienceMaterialDemand(roomA, {
      openedBy: matOpenedA, resolvedId: "b".repeat(64), evidenceKind: "returned", evidenceId: crypto.randomUUID(),
    })).toMatchObject({ ok: false, status: 409 });
    expect(reopenExperienceMaterialDemand(roomA, {
      openedBy: matOpenedA, resolvedId: resA.resolvedId, evidenceKind: "supplement_receipt", evidenceId: checkA.credentialId,
    })).toMatchObject({ ok: false, status: 404 });
    expect(recordExperienceMaterialReopenReceipt(roomA, crypto.randomUUID(), { kind: "returned", id: "missing" }))
      .toMatchObject({ ok: false, status: 404 });

    // 6. 顾问代演状态下禁止写入
    setStandIn(roomA, "adjuster");
    expect(recordExperienceMaterialCheck(roomA, crypto.randomUUID(), 1)).toMatchObject({ ok: false, status: 403 });
    expect(reopenExperienceMaterialDemand(roomA, {
      openedBy: matOpenedA, resolvedId: resA.resolvedId, evidenceKind: "returned", evidenceId: crypto.randomUUID(),
    })).toMatchObject({ ok: false, status: 403 });
    setStandIn(roomA, null);

    // 7. 跨批次：切换批次后旧房间写操作拒绝
    const otherBatch = crypto.randomUUID();
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", otherBatch);
    initV3Experience(otherBatch);
    expect(resolveExperienceMaterialDemand(roomA, {
      openedBy: matOpenedA, credentialKind: "adjuster_material_check", credentialId: checkA.credentialId,
    })).toMatchObject({ ok: false, status: 404 });

    // 恢复原批次并直接往 domain_events 注入伪造/篡改的办结与重开事件，回放层必须拒收不入账
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    initV3Experience(batch);
    const db = getDb();
    const fakeId1 = "1".repeat(64);
    const fakeId2 = "2".repeat(64);
    db.prepare(`INSERT INTO domain_events(event_id,case_id,room_id,type,source,payload_json,idempotency_key,occurred_at,trace_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      fakeId1, "02", roomB, "v3-experience.demand_resolved", "v3-experience-v1",
      JSON.stringify({ batch, caseId: "02", roomId: roomB, label: "materials", openedBy: matOpenedB,
        credentialKind: "adjuster_material_check", credentialId: checkA.credentialId }),
      fakeId1, Date.now(), fakeId1,
    );
    db.prepare(`INSERT INTO domain_events(event_id,case_id,room_id,type,source,payload_json,idempotency_key,occurred_at,trace_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      fakeId2, "01", roomA, "v3-experience.demand_reopened", "v3-experience-v1",
      JSON.stringify({ batch, caseId: "01", roomId: roomA, label: "materials", openedBy: matOpenedA,
        resolvedId: resA.resolvedId, evidenceKind: "rephoto", evidenceId: "missing-rephoto" }),
      fakeId2, Date.now(), fakeId2,
    );

    // 8. 整案结案后（无办结凭证的 roomB）仍保持待办，绝不回填虚假办结记录
    act(roomB, "adjuster", "firstReply", "我在核对查勘安排。");
    setStandIn(roomB, "customer");
    for (let step = 0; step < 16; step++) advance(12_000, batch);
    act(roomB, "adjuster", "closed");
    const finalReport = managerExperience(batch, [{ room_id: roomA, pack_id: "01" }, { room_id: roomB, pack_id: "02" }], Date.now())!;
    expect(finalReport.cases[0].needs.find(n => n.label === "补传材料")).toMatchObject({
      demands: 1, open: 0, resolved: 1, reopens: 0,
    });
    expect(finalReport.cases[1].needs.find(n => n.label === "补传材料")).toMatchObject({
      demands: 1, open: 1, resolved: 0, reopens: 0,
    });
  });

  it("禁止用办结前旧媒体、同一 MED 换 requestId 重复包装、已消费收单媒体重开，及拦截代演收单与过期周期重放", () => {
    const { id, batch } = setupExperienceRoom("02");
    const rooms = [{ room_id: id, pack_id: "02" }];
    const t0 = Date.now();

    // 1. 在办结前上传一张客户媒体 oldMedia
    vi.setSystemTime(t0 + 100);
    const oldMedia = saveVerifiedSyntheticMedia({
      roomId: id, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    appendMessage({
      roomId: id, senderRole: "customer", senderName: "示例客户", body: "合成旧照片",
      mediaIds: [oldMedia.id], senderStandIn: "real", createdAt: t0 + 100,
    });

    vi.setSystemTime(t0 + 200);
    talkInJourney(id, "customer", { text: "还要补传哪些资料？", requestId: crypto.randomUUID() });
    const openedBy = adjusterExperienceMaterials(id)!.demands[0].openedBy;

    vi.setSystemTime(t0 + 150);
    const earlyCheck = recordExperienceMaterialCheck(id, crypto.randomUUID(), 1);
    if (!earlyCheck.ok) throw new Error("unexpected");
    // 回到诉求出现之后（t0+250）校验：早于诉求起点的核验凭证不得出现在该条 demand 的 eligibleCredentials 中
    vi.setSystemTime(t0 + 250);
    expect(adjusterExperienceMaterials(id)!.demands[0].eligibleCredentials).toEqual([]);

    vi.setSystemTime(t0 + 300);
    const check1 = recordExperienceMaterialCheck(id, crypto.randomUUID(), 1);
    if (!check1.ok) throw new Error("unexpected");
    expect(adjusterExperienceMaterials(id)!.demands[0].eligibleCredentials.map(c => c.id)).toEqual([check1.credentialId]);
    const res1 = resolveExperienceMaterialDemand(id, {
      openedBy, credentialKind: "adjuster_material_check", credentialId: check1.credentialId,
    });
    if (!res1.ok) throw new Error("unexpected");

    // 孤儿媒体、已撤回客户消息、customer_stand_in 消息均不得作为 customer_media 重开来源
    vi.setSystemTime(t0 + 350);
    const orphanMedia = saveVerifiedSyntheticMedia({
      roomId: id, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    expect(recordExperienceMaterialReopenReceipt(id, crypto.randomUUID(), {
      kind: "customer_media", id: orphanMedia.id,
    })).toMatchObject({ ok: false, status: 404 });

    const recalledMedia = saveVerifiedSyntheticMedia({
      roomId: id, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    const recalledMsg = appendMessage({
      roomId: id, senderRole: "customer", senderName: "示例客户", body: "合成撤回照",
      mediaIds: [recalledMedia.id], senderStandIn: "real", createdAt: t0 + 350,
    }).message;
    expect(recallMessage(id, recalledMsg.id, "customer")).toMatchObject({ ok: true });
    expect(recordExperienceMaterialReopenReceipt(id, crypto.randomUUID(), {
      kind: "customer_media", id: recalledMedia.id,
    })).toMatchObject({ ok: false, status: 404 });

    const standInMedia = saveVerifiedSyntheticMedia({
      roomId: id, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    appendMessage({
      roomId: id, senderRole: "customer", senderName: "示例客户", body: "合成代演照",
      mediaIds: [standInMedia.id], senderStandIn: "customer_stand_in", createdAt: t0 + 350,
    });
    expect(recordExperienceMaterialReopenReceipt(id, crypto.randomUUID(), {
      kind: "customer_media", id: standInMedia.id,
    })).toMatchObject({ ok: false, status: 404 });

    const unknownMedia = saveVerifiedSyntheticMedia({
      roomId: id, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    appendMessage({
      roomId: id, senderRole: "customer", senderName: "示例客户", body: "合成未标来源照",
      mediaIds: [unknownMedia.id], senderStandIn: "unknown", createdAt: t0 + 350,
    });
    expect(recordExperienceMaterialReopenReceipt(id, crypto.randomUUID(), {
      kind: "customer_media", id: unknownMedia.id,
    })).toMatchObject({ ok: false, status: 404 });
    expect(adjusterExperienceMaterials(id)!.demands[0].eligibleReopenSources).toEqual([]);

    // P1-a: 办结前上传的 oldMedia 在办结后（t0+400）包装为 supplement_receipt，必须拒绝重开
    vi.setSystemTime(t0 + 400);
    const staleReceipt = recordExperienceMaterialReopenReceipt(id, crypto.randomUUID(), {
      kind: "customer_media", id: oldMedia.id,
    });
    expect(staleReceipt.ok).toBe(true);
    if (!staleReceipt.ok) throw new Error("unexpected");
    expect(reopenExperienceMaterialDemand(id, {
      openedBy, resolvedId: res1.resolvedId,
      evidenceKind: staleReceipt.evidenceKind, evidenceId: staleReceipt.evidenceId,
    })).toMatchObject({ ok: false, status: 409 });

    // P1-b: 办结后新上传 freshMedia，首次包装可重开；再次办结后同一 freshMedia 换新 requestId 二次包装必须拒绝
    vi.setSystemTime(t0 + 500);
    const freshMedia = saveVerifiedSyntheticMedia({
      roomId: id, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    appendMessage({
      roomId: id, senderRole: "customer", senderName: "示例客户", body: "合成新补件照",
      mediaIds: [freshMedia.id], senderStandIn: "real", createdAt: t0 + 500,
    });
    expect(adjusterExperienceMaterials(id)!.demands[0].eligibleReopenSources.map(s => s.id)).toEqual([freshMedia.id]);
    const freshReceipt1ReqId = crypto.randomUUID();
    const freshReceipt1 = recordExperienceMaterialReopenReceipt(id, freshReceipt1ReqId, {
      kind: "customer_media", id: freshMedia.id,
    });
    expect(freshReceipt1.ok).toBe(true);
    if (!freshReceipt1.ok) throw new Error("unexpected");
    // 未消费期间同一来源换新 requestId 再次登记回执必须拒绝（409），避免重复创建回执
    expect(recordExperienceMaterialReopenReceipt(id, crypto.randomUUID(), {
      kind: "customer_media", id: freshMedia.id,
    })).toMatchObject({ ok: false, status: 409 });
    // 已有合法 supplement_receipt 后不再在 eligibleReopenSources 重复暴露，改在 eligibleReopenEvidences 暴露
    const projectedAfterReceipt = adjusterExperienceMaterials(id)!.demands[0];
    expect(projectedAfterReceipt.eligibleReopenSources).toEqual([]);
    expect(projectedAfterReceipt.eligibleReopenEvidences.map(e => e.id)).toEqual([freshReceipt1.evidenceId]);
    expect(reopenExperienceMaterialDemand(id, {
      openedBy, resolvedId: res1.resolvedId,
      evidenceKind: freshReceipt1.evidenceKind, evidenceId: freshReceipt1.evidenceId,
    })).toMatchObject({ ok: true, idempotent: false, reopens: 1 });
    // 已消费后按相同 requestId 重放回执请求保持幂等 200（先查 existing 再查 consumed）
    expect(recordExperienceMaterialReopenReceipt(id, freshReceipt1ReqId, {
      kind: "customer_media", id: freshMedia.id,
    })).toMatchObject({ ok: true, idempotent: true, evidenceId: freshReceipt1.evidenceId });

    // 若同时存在另一条未办结材料诉求，已办结项的重开候选必须为空
    vi.setSystemTime(t0 + 520);
    const idMulti = launch("04", batch);
    act(idMulti, "customer", "contacted");
    act(idMulti, "adjuster", "groupCreated");
    act(idMulti, "customer", "joined");
    vi.setSystemTime(t0 + 530);
    talkInJourney(idMulti, "customer", { text: "需要补什么材料？", requestId: crypto.randomUUID() });
    const mOpen1 = adjusterExperienceMaterials(idMulti)!.demands[0].openedBy;
    vi.setSystemTime(t0 + 540);
    const mCheck1 = recordExperienceMaterialCheck(idMulti, crypto.randomUUID(), 1);
    if (!mCheck1.ok) throw new Error("unexpected");
    expect(resolveExperienceMaterialDemand(idMulti, {
      openedBy: mOpen1, credentialKind: "adjuster_material_check", credentialId: mCheck1.credentialId,
    }).ok).toBe(true);
    vi.setSystemTime(t0 + 550);
    talkInJourney(idMulti, "customer", { text: "再问一下要上传哪些资料？", requestId: crypto.randomUUID() });
    const mMedia = saveVerifiedSyntheticMedia({
      roomId: idMulti, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    appendMessage({
      roomId: idMulti, senderRole: "customer", senderName: "示例客户", body: "合成补充照片",
      mediaIds: [mMedia.id], senderStandIn: "real", createdAt: t0 + 550,
    });
    const mFirst = adjusterExperienceMaterials(idMulti)!.demands.find(d => d.openedBy === mOpen1)!;
    expect(mFirst.eligibleReopenEvidences).toEqual([]);
    expect(mFirst.eligibleReopenSources).toEqual([]);

    // 跨通道互锁：rephoto 关联的 mediaId 不得同时暴露于 eligibleReopenSources 或在重开后二次包装 customer_media
    const idCross = launch("05", batch);
    act(idCross, "customer", "contacted");
    act(idCross, "adjuster", "groupCreated");
    act(idCross, "customer", "joined");
    act(idCross, "adjuster", "firstReply", "我负责核实本案材料。");
    advance(15_000, batch);
    const gif = "data:image/gif;base64," + Buffer.from("GIF89a000000").toString("base64");
    const tCross = Date.now();
    vi.setSystemTime(tCross + 10);
    act(idCross, "customer", "photo", undefined, { photo: gif });
    vi.setSystemTime(tCross + 20);
    talkInJourney(idCross, "customer", { text: "还要补传什么材料？", requestId: crypto.randomUUID() });
    const cOpen = adjusterExperienceMaterials(idCross)!.demands[0].openedBy;
    vi.setSystemTime(tCross + 30);
    const cCheck1 = recordExperienceMaterialCheck(idCross, crypto.randomUUID(), 1);
    if (!cCheck1.ok) throw new Error("unexpected");
    const cRes1 = resolveExperienceMaterialDemand(idCross, {
      openedBy: cOpen, credentialKind: "adjuster_material_check", credentialId: cCheck1.credentialId,
    });
    if (!cRes1.ok) throw new Error("unexpected");
    vi.setSystemTime(tCross + 40);
    const rephotoReq = crypto.randomUUID();
    act(idCross, "customer", "rephoto", undefined, { requestId: rephotoReq, photo: gif });
    const cJourney = getJourney(idCross)!;
    const rephotoMediaId = cJourney.events.find(e => e.key === "rephoto" && e.requestId === rephotoReq)?.mediaId;
    expect(rephotoMediaId).toBeTruthy();
    const cProjBefore = adjusterExperienceMaterials(idCross)!.demands[0];
    expect(cProjBefore.eligibleReopenEvidences.map(e => `${e.kind}:${e.id}`)).toEqual([`rephoto:${rephotoReq}`]);
    expect(cProjBefore.eligibleReopenSources).toEqual([]);
    expect(reopenExperienceMaterialDemand(idCross, {
      openedBy: cOpen, resolvedId: cRes1.resolvedId, evidenceKind: "rephoto", evidenceId: rephotoReq,
    })).toMatchObject({ ok: true, idempotent: false, reopens: 1 });
    expect(recordExperienceMaterialReopenReceipt(idCross, crypto.randomUUID(), {
      kind: "customer_media", id: rephotoMediaId,
    })).toMatchObject({ ok: false, status: 409 });

    // P2-b: 已重开回到 open 后，重放旧的 (openedBy, check1) 必须报 409 状态冲突，不得返回 ok: true
    expect(resolveExperienceMaterialDemand(id, {
      openedBy, credentialKind: "adjuster_material_check", credentialId: check1.credentialId,
    })).toMatchObject({ ok: false, status: 409 });

    // 用新核验凭证再次办结
    vi.setSystemTime(t0 + 600);
    const check2 = recordExperienceMaterialCheck(id, crypto.randomUUID(), 1);
    if (!check2.ok) throw new Error("unexpected");
    const res2 = resolveExperienceMaterialDemand(id, {
      openedBy, credentialKind: "adjuster_material_check", credentialId: check2.credentialId,
    });
    if (!res2.ok) throw new Error("unexpected");

    // 同一 freshMedia 换新 requestId 再次包装重开，必须被拒绝（写入端 409 + 回放端拦截直接注入的二次回执）
    vi.setSystemTime(t0 + 700);
    const freshReceipt2 = recordExperienceMaterialReopenReceipt(id, crypto.randomUUID(), {
      kind: "customer_media", id: freshMedia.id,
    });
    expect(freshReceipt2).toMatchObject({ ok: false, status: 409 });
    const db = getDb();
    const dupReceiptId = "a".repeat(64);
    const dupReopenId = "b".repeat(64);
    db.prepare(`INSERT INTO domain_events(event_id,case_id,room_id,type,source,payload_json,idempotency_key,occurred_at,trace_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      dupReceiptId, "02", id, "v3-experience.material_reopen_receipt", "v3-experience-v1",
      JSON.stringify({ batch, caseId: "02", roomId: id, requestId: crypto.randomUUID(),
        sourceKind: "customer_media", sourceId: freshMedia.id, sourceAt: t0 + 500, verifiedAt: t0 + 700 }),
      dupReceiptId, t0 + 700, dupReceiptId,
    );
    db.prepare(`INSERT INTO domain_events(event_id,case_id,room_id,type,source,payload_json,idempotency_key,occurred_at,trace_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      dupReopenId, "02", id, "v3-experience.demand_reopened", "v3-experience-v1",
      JSON.stringify({ batch, caseId: "02", roomId: id, label: "materials", openedBy,
        resolvedId: res2.resolvedId, evidenceKind: "supplement_receipt", evidenceId: dupReceiptId }),
      dupReopenId, t0 + 750, dupReopenId,
    );
    expect(managerExperience(batch, rooms, t0 + 800)!.cases[0].needs.find(n => n.label === "补传材料")).toMatchObject({
      demands: 1, open: 0, resolved: 1, reopens: 1,
    });

    // P2-a: 代演期间生成的 v5-intake-1 收单媒体/证件，即使后续清掉 run.standIn 也不得作为办结凭证
    const idStandIn = launch("03", batch);
    act(idStandIn, "customer", "contacted");
    act(idStandIn, "adjuster", "groupCreated");
    act(idStandIn, "customer", "joined");
    vi.setSystemTime(t0 + 900);
    talkInJourney(idStandIn, "customer", { text: "还要补传哪些资料？", requestId: crypto.randomUUID() });
    const standInOpenedBy = adjusterExperienceMaterials(idStandIn)!.demands[0].openedBy;
    const pano = saveVerifiedSyntheticMedia({
      roomId: idStandIn, uploaderRole: "customer", source: "server_generated_sample", sampleId: "panorama", assetKind: "panorama",
    });
    const closeup = saveVerifiedSyntheticMedia({
      roomId: idStandIn, uploaderRole: "customer", source: "server_generated_sample", sampleId: "clear", assetKind: "closeup_clear",
    });
    appendMessage({ roomId: idStandIn, senderRole: "customer", senderName: "客户", mediaIds: [pano.id], body: "合成现场全景" });
    appendMessage({ roomId: idStandIn, senderRole: "customer", senderName: "客户", mediaIds: [closeup.id], body: "合成清晰受损近照" });
    const journeyRow = JSON.parse((db.prepare("SELECT state_json FROM group_journeys WHERE room_id=?").get(idStandIn) as { state_json: string }).state_json);
    const intakeAt = t0 + 950;
    const doc1 = "DOC-" + crypto.randomUUID();
    const doc2 = "DOC-" + crypto.randomUUID();
    journeyRow.intakeMaterials = {
      panorama: { mediaId: pano.id, submittedAt: intakeAt, confirmedAt: intakeAt, standIn: "客户代演" },
      closeup: { mediaId: closeup.id, submittedAt: intakeAt, confirmedAt: intakeAt, clear: true },
      documents: {
        driver_license: { id: doc1, submittedAt: intakeAt, verification: { at: intakeAt, role: "adjuster", standIn: "顾问代演" } },
        vehicle_license: { id: doc2, submittedAt: intakeAt, verification: { at: intakeAt, role: "adjuster" } },
      },
      confirmation: { version: "v5-intake-1", at: intakeAt, evidence: [pano.id, closeup.id, doc1, doc2] },
    };
    db.prepare("UPDATE group_journeys SET state_json=? WHERE room_id=?").run(JSON.stringify(journeyRow), idStandIn);
    const credId = intakeConfirmationCredentialId(
      { batch, caseId: "03", roomId: idStandIn },
      { at: intakeAt, evidence: [pano.id, closeup.id, doc1, doc2] },
    );
    vi.setSystemTime(t0 + 1000);
    expect(resolveExperienceMaterialDemand(idStandIn, {
      openedBy: standInOpenedBy, credentialKind: "v5-intake-1", credentialId: credId,
    })).toMatchObject({ ok: false, status: 404 });

    // 清掉代演标记后同一凭证即可正常核验通过（证明上述 404 唯一由 !standIn 守卫拦截）
    delete journeyRow.intakeMaterials.panorama.standIn;
    delete journeyRow.intakeMaterials.documents.driver_license.verification.standIn;
    db.prepare("UPDATE group_journeys SET state_json=? WHERE room_id=?").run(JSON.stringify(journeyRow), idStandIn);
    expect(resolveExperienceMaterialDemand(idStandIn, {
      openedBy: standInOpenedBy, credentialKind: "v5-intake-1", credentialId: credId,
    })).toMatchObject({ ok: true, idempotent: false, openedBy: standInOpenedBy });
  });
});
