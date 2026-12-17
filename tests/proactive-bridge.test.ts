import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
    .prepare("SELECT kind, clock_type AS clockType, due_at AS dueAt, status FROM scheduled_triggers ORDER BY kind, due_at")
    .all() as Array<{ kind: string; clockType: string; dueAt: number; status: string }>;
}

describe("主动协同调度接线（#89 / ADR 0016）", () => {
  it("把案件状态对齐到约定前置提醒、沉默空档与在办工单 SLA，重复巡检不重复登记", () => {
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

    // 工单时钟快进 4 小时后，在办工单进入 3 小时预警线，登记 sla_warning 触发器
    const advanced = reconcileProactiveTriggers(db, {
      wallNow: base + 4 * 3_600_000,
      workOrderNow: base + 4 * 3_600_000,
    });
    const slaKinds = Object.keys(advanced.scheduled).filter((kind) => kind.startsWith("sla_"));
    expect(slaKinds.length).toBeGreaterThan(0);
    const sla = triggers().find((row) => row.kind === slaKinds[0]);
    expect(sla?.clockType).toBe("work_order");
  });
});
