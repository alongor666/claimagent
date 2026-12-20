import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, initStore } from "../src/store";
import { appendMessage, initGroupStore } from "../src/group/store";
import { applyJourneyAction, journeyQualitySnapshot, scanV3Services, startJourney } from "../src/group/journey";
import { v3Packs } from "../src/group/v3-packs";
import { reconcileClaims } from "../src/group/manager-evidence";
import {
  confirmExperienceDisplay, experienceRating, experienceTarget, initV3Experience, managerExperience,
} from "../src/group/v3-experience-evidence";

vi.hoisted(() => { process.env.DB_PATH = ":memory:"; });
vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

beforeAll(() => { initStore(); initGroupStore(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("合成工作台的真实质量投影", () => {
  it("把十个运行中案件的顾问质量字段映射到离线统计", () => {
    vi.useFakeTimers();
    const base = Date.UTC(2026, 0, 1);
    vi.setSystemTime(base);
    const batch = "合成复算";
    const rooms = Object.entries(v3Packs).sort(([a], [b]) => a.localeCompare(b)).map(([packId, pack]) => {
      const { roomId } = startJourney({ packId, requestId: crypto.randomUUID(), collision: pack.collision,
        safe: true, injury: false, drivable: pack.scenario !== "night", rescue: pack.scenario === "night" });
      getDb().prepare("INSERT INTO group_v3_rooms (room_id,batch,pack_id,customer,adjuster) VALUES (?,?,?,?,?)")
        .run(roomId, batch, packId, "合成客户", "合成顾问");
      return roomId;
    });
    const step = (roomId: string, role: "customer" | "adjuster", action: string, fields: object = {}) =>
      applyJourneyAction(roomId, role, { action, requestId: crypto.randomUUID(), ...fields });
    for (const room of rooms) {
      step(room, "customer", "contacted");
      step(room, "adjuster", "groupCreated");
      step(room, "customer", "joined");
    }
    const [timely, claimed, waiting, late] = rooms;
    for (const room of [timely, claimed, waiting, late]) step(room, "customer", "human");
    const note = "我现在核实现场查勘安排，再在群里回复下一步。";
    vi.setSystemTime(base + 15000);
    step(timely, "adjuster", "humanClaim");
    step(timely, "adjuster", "humanReply", { note });
    step(timely, "adjuster", "promise", { seconds: 60 });
    vi.setSystemTime(base + 25000);
    step(claimed, "adjuster", "humanClaim");
    for (const elapsed of [30000, 60000]) {
      vi.setSystemTime(base + elapsed);
      scanV3Services(() => {}, batch);
    }
    const dueAt = journeyQualitySnapshot(timely).promises![0].dueAt;
    step(timely, "adjuster", "fulfillPromise", { dueAt, message: "查勘已确认照片清晰，下一步安排定损。" });
    vi.setSystemTime(base + 65000);
    step(late, "adjuster", "humanClaim");
    step(late, "adjuster", "humanReply", { note });
    step(late, "adjuster", "promise", { seconds: 60 });
    vi.setSystemTime(base + 120000);
    scanV3Services(() => {}, batch);
    const cases = rooms.map(roomId => {
      const { events, standIn, escalations, promises, ratings } = journeyQualitySnapshot(roomId);
      return { id: roomId, batch, events, standIn, escalations, promises: promises ?? [], ratings };
    });
    const result = reconcileClaims({ synthetic: true, batch, asOf: Date.now(), cases });
    expect(result.cases).toHaveLength(10);
    // 09 号夜间救援入群时自动发出接手请求，因此四次手工请求之外还有一案。
    expect(result.cases.filter(c => c.requestedAt !== null).map(c => c.id))
      .toEqual([timely, claimed, waiting, late, rooms[8]]);
    expect(result.totals.response).toEqual({ eligible: 5, passed: 1 });
    expect(result.totals.promise).toEqual({ eligible: 1, passed: 1 });
    expect(result.totals.escalation).toEqual({ eligible: 10, passed: 10 });
    expect(result.cases.find(c => c.id === late)?.firstReplyAt).toBe(base + 65000);
    expect(result.cases.find(c => c.id === waiting)?.escalation.map(e => e.seconds)).toEqual([30, 60, 120]);
  });

  it("按截止时间分开统计合成邀评资格、客户触达和两类评分", () => {
    vi.useFakeTimers();
    const base = Date.UTC(2026, 0, 2);
    vi.setSystemTime(base);
    const batch = "合成邀评复验";
    vi.stubEnv("CLAIM_V3_EXPERIENCE_BATCH", batch);
    initV3Experience(batch);
    const rooms = ["01", "02", "03", "04"].map(packId => {
      const { roomId } = startJourney({
        packId, requestId: crypto.randomUUID(), collision: v3Packs[packId].collision,
        safe: true, injury: false, drivable: true, rescue: false,
      });
      getDb().prepare("INSERT INTO group_v3_rooms (room_id,batch,pack_id,customer,adjuster) VALUES (?,?,?,?,?)")
        .run(roomId, batch, packId, "合成客户", "合成顾问");
      return { room_id: roomId, pack_id: packId };
    });
    const [invited, late, unverified, independent] = rooms.map(room => room.room_id);
    const invitation = (roomId: string) => {
      const { message } = appendMessage({ roomId, senderRole: "system", senderName: "合成演练",
        visibility: "all", body: "合成邀评提示" });
      experienceTarget(roomId, "invitation", message.id);
      return message.id;
    };
    const invitedMessage = invitation(invited);
    const lateMessage = invitation(late);
    const unverifiedMessage = invitation(unverified);

    vi.setSystemTime(base + 10);
    expect(confirmExperienceDisplay(independent, invitedMessage)).toBe(false);
    expect(confirmExperienceDisplay(invited, invitedMessage)).toBe(true);
    expect(confirmExperienceDisplay(invited, invitedMessage)).toBe(true);
    experienceRating(invited, "评分-同案", invitedMessage);
    experienceRating(unverified, "评分-未触达", unverifiedMessage);
    experienceRating(independent, "评分-自主", undefined);

    const cutoff = base + 10;
    const atCutoff = managerExperience(batch, rooms, cutoff)!;
    expect(atCutoff.totals).toMatchObject({
      invitationDelivery: { numerator: 1, denominator: 3 },
      invitedRating: { numerator: 1, denominator: 1 },
      independentRatings: 1,
    });
    expect(atCutoff.cases.map(row => row.rating?.linkage ?? null))
      .toEqual(["invited", null, "unverified", "independent"]);

    vi.setSystemTime(base + 20);
    expect(confirmExperienceDisplay(late, lateMessage)).toBe(true);
    experienceRating(late, "评分-迟到", lateMessage);
    expect(managerExperience(batch, rooms, cutoff)).toEqual(atCutoff);
    expect(managerExperience(batch, rooms, Date.now())?.totals).toMatchObject({
      invitationDelivery: { numerator: 2, denominator: 3 },
      invitedRating: { numerator: 2, denominator: 2 },
      independentRatings: 1,
    });
    expect(JSON.stringify(atCutoff)).not.toContain(invitedMessage);
  });
});
