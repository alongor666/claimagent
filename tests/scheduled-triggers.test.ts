import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDomainEvents } from "../src/core/domain-events";
import { openScheduledTriggers, type ScheduledTrigger } from "../src/core/scheduled-triggers";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const trigger: ScheduledTrigger = {
  triggerId: "示例触发器-1",
  caseId: "示例案件-1",
  roomId: "示例房间-1",
  kind: "示例跟进",
  clockType: "wall",
  dueAt: 1000,
  dedupeKey: "示例去重键-1",
};
const times = { clockType: "wall" as const, wallNow: 1000, leaseMilliseconds: 50 };

let directory: string;
let path: string;
let db: DatabaseSync;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "claimagent-triggers-"));
  path = join(directory, "triggers.sqlite");
  db = new DatabaseSync(path);
});

afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

it("只去重完全相同的任务并拒绝变更归属或时点", () => {
  const store = openScheduledTriggers(db);
  expect(store.schedule(trigger)).toBe("scheduled");
  expect(store.schedule({ ...trigger })).toBe("duplicate");
  expect(() => store.schedule({ ...trigger, roomId: "示例其他房间" })).toThrow("去重键");
  expect(() => store.schedule({ ...trigger, dueAt: 2000 })).toThrow("去重键");
  expect(store.claimDue({ ...trigger, caseId: "示例其他案件" }, times)).toBeUndefined();
});

it("区分时钟域，工单时钟快进不缩短真实租期", () => {
  const store = openScheduledTriggers(db);
  store.schedule(trigger);
  const business = { ...trigger, triggerId: "示例触发器-2", dedupeKey: "示例去重键-2", clockType: "work_order" as const };
  store.schedule(business);
  const fastForward = { ...times, clockType: "work_order" as const, workOrderNow: 5000, wallNow: 900 };
  const lease = store.claimDue(trigger, fastForward);
  expect(lease).toMatchObject({ triggerId: business.triggerId, leaseUntil: 950 });
  expect(store.claimDue(trigger, { ...fastForward, workOrderNow: 9000 })).toBeUndefined();
  expect(store.claimDue(trigger, { ...times, wallNow: 999 })).toBeUndefined();
  expect(store.claimDue(trigger, times)?.triggerId).toBe(trigger.triggerId);
});

it("同案在不同房间和时钟域串行，其他案件可同时认领", () => {
  const store = openScheduledTriggers(db);
  const sameCase = {
    ...trigger, triggerId: "示例触发器-2", dedupeKey: "示例去重键-2",
    roomId: "示例房间-2", clockType: "work_order" as const,
  };
  const otherCase = {
    ...trigger, triggerId: "示例触发器-3", dedupeKey: "示例去重键-3", caseId: "示例案件-2",
  };
  const businessTime = { ...times, clockType: "work_order" as const, workOrderNow: 5000 };
  store.schedule(trigger);
  store.schedule(sameCase);
  store.schedule(otherCase);
  const first = store.claimDue(trigger, times);
  expect(first).toBeDefined();
  expect(store.claimDue(sameCase, businessTime)).toBeUndefined();
  expect(store.claimDue(otherCase, times)?.triggerId).toBe(otherCase.triggerId);
  expect(store.complete(first!, times.wallNow)).toBe(true);
  expect(store.claimDue(sameCase, businessTime)?.triggerId).toBe(sameCase.triggerId);
});

it("重开库后可以回收到期认领，旧认领和已完成任务均不能再次完成", () => {
  const store = openScheduledTriggers(db);
  store.schedule(trigger);
  const first = store.claimDue(trigger, times);
  expect(first).toBeDefined();
  db.close();
  db = new DatabaseSync(path);
  const reopened = openScheduledTriggers(db);
  expect(reopened.claimDue(trigger, { ...times, wallNow: 1049 })).toBeUndefined();
  expect(reopened.complete(first!, 1050)).toBe(false);
  const next = reopened.claimDue(trigger, { ...times, wallNow: 1050 });
  expect(next?.leaseToken).not.toBe(first?.leaseToken);
  expect(reopened.complete(first!, 1051)).toBe(false);
  expect(reopened.complete(next!, 1051)).toBe(true);
  expect(reopened.complete(next!, 1052)).toBe(false);
  expect(reopened.claimDue(trigger, { ...times, wallNow: 1200 })).toBeUndefined();
});

it("延期必须持有有效租约，释放后仅到新时点才可再次认领", () => {
  const store = openScheduledTriggers(db);
  store.schedule(trigger);
  const first = store.claimDue(trigger, times)!;
  expect(store.defer(first, 1050, 2000)).toBe(false);
  const next = store.claimDue(trigger, { ...times, wallNow: 1050 })!;
  expect(store.defer(first, 1051, 2000)).toBe(false);
  expect(store.defer(next, 1051, 2000)).toBe(true);
  expect(store.claimDue(trigger, { ...times, wallNow: 1999 })).toBeUndefined();
  expect(store.claimDue(trigger, { ...times, wallNow: 2000 })?.triggerId).toBe(trigger.triggerId);
});

it("触发完成与领域事件参加同一个事务，可以一起回滚", () => {
  const store = openScheduledTriggers(db);
  const events = openDomainEvents(db);
  store.schedule(trigger);
  const lease = store.claimDue(trigger, times);
  expect(lease).toBeDefined();
  db.exec("BEGIN IMMEDIATE");
  try {
    expect(store.complete(lease!, 1010)).toBe(true);
    events.append({
      eventId: "示例触发审计", caseId: trigger.caseId, roomId: trigger.roomId,
      type: "示例完成", source: "合成演练", payloadJson: "{}",
      idempotencyKey: "示例触发审计键", occurredAt: 1010, traceId: "示例链路-1",
    });
    expect(events.replay(trigger.caseId, trigger.roomId)).toHaveLength(1);
  } finally { db.exec("ROLLBACK"); }
  expect(events.replay(trigger.caseId, trigger.roomId)).toEqual([]);
  expect(store.complete(lease!, 1010)).toBe(true);
});

it("两个进程争抢同案多条到期任务时只有一个取得认领", async () => {
  const store = openScheduledTriggers(db);
  store.schedule(trigger);
  store.schedule({ ...trigger, triggerId: "示例触发器-2", dedupeKey: "示例去重键-2" });
  const script = `
    import { DatabaseSync } from "node:sqlite";
    import { openScheduledTriggers } from "./src/core/scheduled-triggers.ts";
    const db = new DatabaseSync(process.argv[1]);
    try {
      const lease = openScheduledTriggers(db).claimDue(JSON.parse(process.argv[2]), JSON.parse(process.argv[3]));
      process.stdout.write(lease ? "leased" : "unavailable");
    } finally { db.close(); }
  `;
  const run = promisify(execFile);
  const claim = () => run(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e", script, path, JSON.stringify(trigger), JSON.stringify(times),
  ]);
  const results = await Promise.all([claim(), claim()]);
  expect(results.map(result => result.stdout).sort()).toEqual(["leased", "unavailable"]);
});
