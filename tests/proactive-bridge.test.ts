import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDemoCoreClaimPort } from "../src/adapters/demo/demo-ports";
import { drainDueProactiveTriggers } from "../src/core/proactive-worker";
import { getDb, initStore } from "../src/store";
import { initGroupStore } from "../src/group/store";
import { resolveJourneyProposal } from "../src/group/core-bridge";
import { applyJourneyAction, journeySnapshot, startJourney } from "../src/group/journey";
import { isActiveJourneyTrigger, reconcileProactiveTriggers } from "../src/group/proactive-bridge";
import { v3Packs } from "../src/group/v3-packs";

vi.hoisted(() => { process.env.DB_PATH = ":memory:"; });
vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

beforeAll(() => { initStore(); initGroupStore(); });
afterEach(() => { vi.useRealTimers(); });

function act(roomId: string, role: "customer" | "adjuster", action: string, fields: object = {}) {
  applyJourneyAction(roomId, role, { action, requestId: crypto.randomUUID(), ...fields });
}

function triggers() {
  return getDb()
    .prepare("SELECT room_id AS roomId, kind, clock_type AS clockType, due_at AS dueAt, status FROM scheduled_triggers ORDER BY kind, due_at")
    .all() as Array<{ roomId: string; kind: string; clockType: string; dueAt: number; status: string }>;
}

function drainAt(roomId: string, at: number, clockType: "wall" | "work_order" = "work_order") {
  vi.setSystemTime(at);
  const clocks = { wallNow: at, workOrderNow: at };
  return drainDueProactiveTriggers(getDb(), {
    ...clocks, ...reconcileProactiveTriggers(getDb(), clocks), clockType,
    validateTrigger: isActiveJourneyTrigger, corePort: createDemoCoreClaimPort(),
  }).find(({ trigger }) => trigger.roomId === roomId);
}

describe("主动协同调度接线（#89 / ADR 0016）", () => {
  it("幂等登记触发器，快进只影响本群工单时钟", () => {
    vi.useFakeTimers();
    const base = Date.UTC(2026, 0, 1, 2, 0, 0);
    vi.setSystemTime(base);
    const pack = v3Packs["08"];
    const { roomId } = startJourney({
      packId: "08",
      requestId: crypto.randomUUID(),
      collision: pack.collision,
      safe: true,
      injury: false,
      drivable: pack.scenario !== "night",
      rescue: pack.scenario === "night",
    });
    const db = getDb();
    db.prepare("INSERT INTO group_v3_rooms(room_id,batch,pack_id,customer,adjuster) VALUES (?,?,?,?,?)")
      .run(roomId, "合成批次", "08", "合成客户", "合成顾问");
    act(roomId, "customer", "contacted");
    act(roomId, "adjuster", "groupCreated");
    act(roomId, "customer", "joined");
    act(roomId, "customer", "human");
    act(roomId, "adjuster", "humanClaim");
    act(roomId, "adjuster", "humanReply", { note: "我来核实现场查勘安排，确认后在群里回复下一步。" });
    act(roomId, "adjuster", "promise", { seconds: 300 });

    const first = reconcileProactiveTriggers(db, { wallNow: Date.now(), workOrderNow: Date.now() });
    expect(first.rooms).toBeGreaterThan(0);
    expect(first.scheduled.promise_pre_alert).toBe(1);
    expect(first.scheduled.silent_gap).toBe(1);

    const promise = triggers().find((row) => row.kind === "promise_pre_alert");
    expect(promise?.clockType).toBe("wall");
    expect(promise?.dueAt).toBe(base + 300_000 - 60_000);
    const gap = triggers().find((row) => row.kind === "silent_gap");
    expect(gap?.clockType).toBe("work_order");
    expect(gap?.dueAt).toBe(base + 30 * 60_000);

    // 同一状态重复巡检不重复登记（去重键稳定，不会因时钟前移报「去重键不一致」）
    const again = reconcileProactiveTriggers(db, { wallNow: Date.now(), workOrderNow: Date.now() });
    expect(again.scheduled).toEqual({});

    const { roomId: otherRoomId } = startJourney({
      scenario: "quick",
      requestId: crypto.randomUUID(),
      collision: pack.collision,
      safe: true,
      injury: false,
      drivable: true,
      rescue: false,
    });
    act(otherRoomId, "customer", "contacted");
    for (let hour = 0; hour < 4; hour += 1) {
      act(roomId, "adjuster", "checkWorkOrders", { hours: 1 });
    }

    const times = { wallNow: base, workOrderNow: base };
    const advanced = reconcileProactiveTriggers(db, times);
    expect([...advanced.workOrderOffsets]).toEqual([[roomId, 4 * 3_600_000]]);
    const sla = triggers().filter((row) => row.kind.startsWith("sla_"));
    expect(sla.length).toBeGreaterThan(0);
    expect(sla.every((row) => row.roomId === roomId && row.clockType === "work_order")).toBe(true);

    const input = { ...times, ...advanced, validateTrigger: isActiveJourneyTrigger, corePort: createDemoCoreClaimPort() };
    drainDueProactiveTriggers(db, { ...input, clockType: "wall" });
    drainDueProactiveTriggers(db, { ...input, clockType: "work_order" });
    const rows = triggers();
    expect(rows.find((row) => row.kind === "promise_pre_alert")?.status).toBe("pending");
    expect(rows.find((row) => row.roomId === roomId && row.kind === "silent_gap")?.status).toBe("completed");
    expect(rows.find((row) => row.roomId === otherRoomId && row.kind === "silent_gap")?.status).toBe("pending");
  });

  it("快进后开启的新工单从当前工单时间起算，并停止已经有后续事件的提醒", () => {
    vi.useFakeTimers();
    const base = Date.UTC(2026, 0, 2, 2);
    vi.setSystemTime(base);
    const { roomId } = startJourney({
      scenario: "quick", requestId: crypto.randomUUID(), safe: true, injury: false,
      collision: "multiple", drivable: true, rescue: false,
    });
    const db = getDb();
    const times = { wallNow: base, workOrderNow: base };
    reconcileProactiveTriggers(db, times);
    for (let hour = 0; hour < 4; hour += 1) act(roomId, "adjuster", "checkWorkOrders", { hours: 1 });
    act(roomId, "customer", "contacted");
    const orders = journeySnapshot(roomId, "adjuster", true).workOrders ?? [];
    expect(orders.find((order) => order.key === "invite")).toMatchObject({ elapsedMs: 0, level: "none" });
    const advanced = reconcileProactiveTriggers(db, times);
    const results = drainDueProactiveTriggers(db, { ...times, ...advanced, clockType: "work_order", validateTrigger: isActiveJourneyTrigger, corePort: createDemoCoreClaimPort() });
    expect(results.some(({ trigger }) => trigger.roomId === roomId)).toBe(false);
    expect(triggers().filter((row) => row.roomId === roomId)).toMatchObject([
      { kind: "silent_gap", status: "completed" },
      { kind: "silent_gap", status: "pending", dueAt: base + 4 * 3_600_000 + 30 * 60_000 },
    ]);

    const gap = drainAt(roomId, base + 30 * 60_000)!;
    expect(gap.trigger.kind).toBe("silent_gap");
    expect(resolveJourneyProposal({
      roomId, proposalId: gap.proposal.id, action: "reject", operatorId: "合成顾问",
    }).ok).toBe(true);

    const overdue = drainAt(roomId, base + 25 * 3_600_000)!;
    expect(overdue.trigger.kind).toBe("sla_overdue");
    expect(overdue.proposal.hitlLevel).toBe("L2_COPILOT");
    expect(overdue.proposal.suggestedBody).toContain("建群并发邀请");
    expect(overdue.proposal.evidence).toContainEqual(expect.objectContaining({ sourceType: "work_order", ref: "invite" }));
    expect(resolveJourneyProposal({
      roomId, proposalId: overdue.proposal.id, action: "approve", operatorId: "合成顾问",
    })).toMatchObject({ ok: false, code: "NOT_JOINED" });
  });

  it("已经兑现的服务约定不会从待认领触发器产生提醒提案", () => {
    vi.useFakeTimers();
    const base = Date.UTC(2026, 0, 3, 2);
    vi.setSystemTime(base);
    const pack = v3Packs["08"];
    const { roomId } = startJourney({
      packId: "08", requestId: crypto.randomUUID(), collision: pack.collision,
      safe: true, injury: false, drivable: true, rescue: false,
    });
    const db = getDb();
    db.prepare("INSERT INTO group_v3_rooms(room_id,batch,pack_id,customer,adjuster) VALUES (?,?,?,?,?)")
      .run(roomId, "合成复审批次", "08", "合成客户", "合成顾问");
    act(roomId, "customer", "contacted");
    act(roomId, "adjuster", "groupCreated");
    act(roomId, "customer", "joined");
    act(roomId, "adjuster", "firstReply", { note: "我来核实现场查勘安排，确认后在群里回复下一步。" });
    act(roomId, "adjuster", "promise", { seconds: 300 });
    reconcileProactiveTriggers(db, { wallNow: base, workOrderNow: base });
    expect(triggers().find((row) => row.roomId === roomId && row.kind === "promise_pre_alert")?.status).toBe("pending");
    vi.setSystemTime(base + 60_000);
    act(roomId, "adjuster", "fulfillPromise", {
      dueAt: base + 300_000,
      message: "我已联系查勘员，目前正在核对您上传的现场照片，核对完成后会在群里反馈。",
    });
    expect(journeySnapshot(roomId, "adjuster", true).promises?.[0]?.sentAt).toBe(base + 60_000);
    vi.setSystemTime(base + 240_000);
    expect(drainAt(roomId, base + 240_000, "wall")).toBeUndefined();
    expect(triggers().find((row) => row.roomId === roomId && row.kind === "promise_pre_alert")?.status).toBe("completed");
    expect(db.prepare("SELECT type FROM domain_events WHERE room_id = ? AND type = 'trigger.promise_pre_alert.stale'").get(roomId)).toBeDefined();
  });

  it.each([false, true])("入群后三级提案按当前工单决定是否发送，审批前已办结=%s", (completed) => {
    vi.useFakeTimers();
    const base = Date.UTC(2026, 0, completed ? 5 : 7, 2);
    vi.setSystemTime(base);
    const { roomId } = startJourney({
      scenario: "quick", requestId: crypto.randomUUID(), safe: true, injury: false,
      collision: "multiple", drivable: true, rescue: false,
    });
    act(roomId, "customer", "contacted");
    act(roomId, "adjuster", "groupCreated");
    act(roomId, "customer", "joined");
    const gap = drainAt(roomId, base + 30 * 60_000)!;
    expect(gap.trigger.kind).toBe("silent_gap");
    const overdueAt = base + 25 * 3_600_000;
    expect(drainAt(roomId, overdueAt)).toBeUndefined();
    expect(drainAt(roomId, overdueAt + 60_000)).toBeUndefined();
    expect(triggers().filter((row) => row.roomId === roomId && row.kind === "sla_overdue"))
      .toMatchObject([
        { status: "completed" },
        { status: "completed", dueAt: overdueAt + 60_000 },
        { status: "pending", dueAt: overdueAt + 120_000 },
      ]);
    expect(resolveJourneyProposal({
      roomId, proposalId: gap.proposal.id, action: "reject", operatorId: "合成顾问",
    }).ok).toBe(true);
    const overdue = drainAt(roomId, overdueAt + 120_000)!;
    expect(overdue.trigger.kind).toBe("sla_overdue");
    expect(overdue.proposal.suggestedBody).toContain("首次有效响应");
    expect(overdue.proposal.bundledActions[0]).toMatchObject({ type: "urge_work_order", params: { key: "first" } });
    expect(journeySnapshot(roomId, "adjuster").workNotes).toEqual([]);
    if (completed) act(roomId, "adjuster", "firstReply", { note: "我来核实现场查勘安排，确认后在群里回复下一步。" });
    const outcome = resolveJourneyProposal({
      roomId, proposalId: overdue.proposal.id, action: "approve", operatorId: "合成顾问",
    });
    if (completed) {
      expect(outcome).toMatchObject({ ok: false, status: 409, code: "PROPOSAL_STALE", proposal: { status: "expired" } });
      expect(outcome.sentMessageId).toBeUndefined();
      expect(journeySnapshot(roomId, "adjuster").workNotes).toEqual([]);
    } else {
      expect(outcome).toMatchObject({ ok: true, executedBundledActions: ["urge_work_order: 已登记工单催办记录"] });
      expect(outcome.sentMessageId).toBeDefined();
      expect(journeySnapshot(roomId, "adjuster").workNotes).toMatchObject([{ key: "first" }]);
    }
  });
});
