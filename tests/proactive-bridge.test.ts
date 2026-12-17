import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDemoCoreClaimPort } from "../src/adapters/demo/demo-ports";
import { drainDueProactiveTriggers } from "../src/core/proactive-worker";
import { getDb, initStore } from "../src/store";
import { initGroupStore } from "../src/group/store";
import { applyJourneyAction, startJourney } from "../src/group/journey";
import { reconcileProactiveTriggers } from "../src/group/proactive-bridge";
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

    const input = { ...times, workOrderOffsets: advanced.workOrderOffsets, corePort: createDemoCoreClaimPort() };
    drainDueProactiveTriggers(db, { ...input, clockType: "wall" });
    drainDueProactiveTriggers(db, { ...input, clockType: "work_order" });
    const rows = triggers();
    expect(rows.find((row) => row.kind === "promise_pre_alert")?.status).toBe("pending");
    expect(rows.find((row) => row.roomId === roomId && row.kind === "silent_gap")?.status).toBe("completed");
    expect(rows.find((row) => row.roomId === otherRoomId && row.kind === "silent_gap")?.status).toBe("pending");
  });
});
