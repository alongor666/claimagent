import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  drainDueProactiveTriggers,
  evaluateWorkOrderSlaTrigger,
  rankNbaQueue,
  schedulePromisePreAlert,
  scheduleRepairReferralProposal,
  scheduleSilentGapGuard,
  SUPPRESSED_RETRY_MS,
} from "../src/core/proactive-worker";
import { openCoreStores, type CoreClaimPort } from "../src/core/ports";
import { generateProposal, listRoomProposals } from "../src/core/proposal-engine";
import type { WorkCalendar } from "../src/sla/node-timing";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const require = createRequire(import.meta.url);
const { DatabaseSync: SqliteDatabase } = require("node:sqlite") as {
  DatabaseSync: new (filename: string) => DatabaseSync;
};

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function stubCorePort(overrides: Partial<CoreClaimPort> = {}): CoreClaimPort {
  return {
    getCaseState: (roomId) => ({
      caseId: `CASE-${roomId}`,
      roomId,
      stage: "approved",
      stageLabel: "已核损",
      assessmentApproved: true,
      handoverActive: false,
      handoverWaiting: false,
      payoutReceiptConfirmed: false,
      pendingWorkOrders: [],
      latestCustomerMessageId: "msg-1",
    }),
    searchKnowledge: () => [],
    listPartnerRepairShops: () => [
      {
        shopId: "SHOP-SYN-01",
        name: "示例华安认证钣喷中心（高新区店）",
        district: "高新区",
        distanceKm: 2.1,
        brands: ["新能源通用"],
        warrantyMonths: 24,
        synthetic: true,
      },
    ],
    executeAction: () => ({ ok: true, detail: "ok" }),
    ...overrides,
  };
}

describe("Phase 2 后台事件驱动主动协同与主干租约调度（#89 / ADR 0016 / 0017）", () => {
  it("复用 node-timing 法定工作日历评估 SLA 并持久化去重调度", () => {
    const db = new SqliteDatabase(":memory:");
    const calendar: WorkCalendar = {
      timeZone: "Asia/Shanghai",
      from: "2026-09-30",
      through: "2026-10-15",
      nonWorkingDates: ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07"],
      workingDates: ["2026-10-10"],
    };
    const startMs = Date.parse("2026-09-30T02:00:00Z"); // 2026-09-30 10:00 CST
    const node = {
      startEvent: "assessmentSubmitted",
      endEvent: "assessmentApproved",
      warning: { unit: "workday" as const, amount: 1 },
      deadline: { unit: "workday" as const, amount: 2 },
    };

    // 国庆假期内仍在轨，不应误报逾期
    const holidayCheck = evaluateWorkOrderSlaTrigger(db, {
      caseId: "C-SLA-89",
      roomId: "room-sla-89",
      orderKey: "assessment",
      node,
      events: { assessmentSubmitted: startMs },
      asOf: Date.parse("2026-10-05T04:00:00Z"),
      calendar,
    });
    expect(holidayCheck.timing.state).toBe("on_track");
    expect(holidayCheck.scheduledKind).toBeNull();

    // 节后第 2 个工作日截止之后触发 sla_overdue，重复评估幂等去重
    const afterDeadline = Date.parse("2026-10-10T01:00:00Z");
    const first = evaluateWorkOrderSlaTrigger(db, {
      caseId: "C-SLA-89",
      roomId: "room-sla-89",
      orderKey: "assessment",
      node,
      events: { assessmentSubmitted: startMs },
      asOf: afterDeadline,
      calendar,
    });
    expect(first.timing.state).toBe("overdue");
    expect(first.scheduledKind).toBe("sla_overdue");
    expect(first.status).toBe("scheduled");

    const dup = evaluateWorkOrderSlaTrigger(db, {
      caseId: "C-SLA-89",
      roomId: "room-sla-89",
      orderKey: "assessment",
      node,
      events: { assessmentSubmitted: startMs },
      asOf: afterDeadline + 60_000,
      calendar,
    });
    expect(dup.status).toBe("duplicate");
    db.close();
  });

  it("重启重开磁盘库后准确续跑推返修与约定前置触发器，且不重复触发", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claimagent-proactive-89-"));
    tempDirs.push(dir);
    const dbFile = path.join(dir, "proactive.db");

    const now = 1_760_000_000_000;
    const db1 = new SqliteDatabase(dbFile);
    schedulePromisePreAlert(db1, {
      caseId: "C-RESTART-1",
      roomId: "room-r1",
      promiseDueAt: now + 300_000,
      leadSeconds: 60,
    });
    scheduleRepairReferralProposal(db1, {
      caseId: "C-RESTART-2",
      roomId: "room-r2",
      approvedAt: now + 10_000,
    });
    db1.close();

    // 模拟进程重启重新打开同一磁盘 SQLite 库
    const db2 = new SqliteDatabase(dbFile);
    const createdRooms: string[] = [];
    const firstRun = drainDueProactiveTriggers(db2, {
      clockType: "wall",
      wallNow: now + 260_000,
      corePort: stubCorePort(),
      onProposalCreated: (roomId) => createdRooms.push(roomId),
    });
    expect(firstRun.length).toBe(2);
    expect(createdRooms.sort()).toEqual(["room-r1", "room-r2"]);

    // 推返修提案必须强制包含自主选择权告知，且状态为 pending（仅限顾问确认后发出）
    const referralProposals = listRoomProposals(db2, "room-r2");
    expect(referralProposals.length).toBe(1);
    expect(referralProposals[0].category).toBe("repair_referral");
    expect(referralProposals[0].status).toBe("pending");
    expect(referralProposals[0].suggestedBody).toMatch(/自主选择/);
    expect(referralProposals[0].suggestedBody).toMatch(/不影响/);

    // 约定前置提醒走 proactive_followup 分支，不再落到「回答客户咨询」的通用兜底语义
    const followup = listRoomProposals(db2, "room-r1");
    expect(followup.length).toBe(1);
    expect(followup[0].category).toBe("proactive_followup");
    expect(followup[0].intentSummary).toContain("主动进展通报");
    expect(followup[0].suggestedBody).toMatch(/主动向您同步/);
    expect(followup[0].suggestedBody).not.toMatch(/手册依据/);

    // 再次扫描不得重复生成提案
    const secondRun = drainDueProactiveTriggers(db2, {
      clockType: "wall",
      wallNow: now + 320_000,
      corePort: stubCorePort(),
    });
    expect(secondRun.length).toBe(0);
    db2.close();
  });

  it("单条触发器执行异常回滚且不阻断同批其余案件，租约到期后自动重试成功", () => {
    const db = new SqliteDatabase(":memory:");
    const now = 1_760_000_000_000;
    scheduleSilentGapGuard(db, {
      caseId: "C-FAIL",
      roomId: "room-fail",
      dueAt: now,
      gapKey: "gap-1",
    });
    scheduleSilentGapGuard(db, {
      caseId: "C-OK",
      roomId: "room-ok",
      dueAt: now,
      gapKey: "gap-1",
    });

    let failFirst = true;
    const flakyPort = stubCorePort({
      getCaseState(roomId) {
        if (roomId === "room-fail" && failFirst) {
          throw new Error("模拟单条查询抖动");
        }
        return stubCorePort().getCaseState(roomId);
      },
    });

    const run1 = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now,
      workOrderNow: now,
      leaseMilliseconds: 10_000,
      corePort: flakyPort,
    });
    // room-ok 不受 room-fail 异常阻断，立即成功
    expect(run1.map((r) => r.trigger.roomId)).toEqual(["room-ok"]);
    expect(listRoomProposals(db, "room-fail").length).toBe(0);

    // 租约未到期前不提前重试，租约到期后恢复自动重试成功
    failFirst = false;
    const midRun = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now + 5_000,
      workOrderNow: now + 5_000,
      leaseMilliseconds: 10_000,
      corePort: flakyPort,
    });
    expect(midRun.length).toBe(0);

    const retryRun = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now + 15_000,
      workOrderNow: now + 15_000,
      leaseMilliseconds: 10_000,
      corePort: flakyPort,
    });
    expect(retryRun.map((r) => r.trigger.roomId)).toEqual(["room-fail"]);
    expect(listRoomProposals(db, "room-fail").length).toBe(1);
    db.close();
  });

  it("rankNbaQueue 严格按 5 级优先级稳定排序（人工接管 > 三级/二级熔断 > 待批提案 > 约定临期 > 常规）", () => {
    const ranked = rankNbaQueue([
      {
        roomId: "r-normal",
        caseId: "C-5",
        title: "常规案件",
        handoverWaiting: false,
        handoverElapsedSec: null,
        promiseRemainingSec: 1800,
        fuseLevel: "none",
        pendingProposals: 0,
        unread: 2,
        updatedAt: 500,
      },
      {
        roomId: "r-promise",
        caseId: "C-4",
        title: "约定临期",
        handoverWaiting: false,
        handoverElapsedSec: null,
        promiseRemainingSec: 120,
        fuseLevel: "none",
        pendingProposals: 0,
        unread: 0,
        updatedAt: 400,
      },
      {
        roomId: "r-prop",
        caseId: "C-3",
        title: "待批提案",
        handoverWaiting: false,
        handoverElapsedSec: null,
        promiseRemainingSec: null,
        fuseLevel: "L1",
        pendingProposals: 1,
        unread: 1,
        updatedAt: 300,
      },
      {
        roomId: "r-fuse",
        caseId: "C-2",
        title: "三级熔断",
        handoverWaiting: false,
        handoverElapsedSec: null,
        promiseRemainingSec: null,
        fuseLevel: "L3",
        pendingProposals: 0,
        unread: 0,
        updatedAt: 200,
      },
      {
        roomId: "r-human",
        caseId: "C-1",
        title: "人工接管待首回",
        handoverWaiting: true,
        handoverElapsedSec: 65,
        promiseRemainingSec: null,
        fuseLevel: "none",
        pendingProposals: 0,
        unread: 1,
        updatedAt: 100,
      },
    ]);

    expect(ranked.map((item) => item.roomId)).toEqual([
      "r-human",
      "r-fuse",
      "r-prop",
      "r-promise",
      "r-normal",
    ]);
    expect(ranked.map((item) => item.priorityRank)).toEqual([1, 2, 3, 4, 5]);
  });

  it("人工接管期间到期触发器静默抑制主动提案并留存审计事件", () => {
    const db = new SqliteDatabase(":memory:");
    const now = 1_760_000_000_000;
    scheduleSilentGapGuard(db, {
      caseId: "C-HANDOVER",
      roomId: "room-handover",
      dueAt: now,
      gapKey: "gap-1",
    });
    const base = stubCorePort().getCaseState;
    const port = stubCorePort({
      getCaseState: (roomId) => {
        const state = base(roomId);
        return state ? { ...state, handoverActive: true } : state;
      },
    });

    const run = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now,
      workOrderNow: now,
      corePort: port,
    });
    expect(run.length).toBe(0);
    expect(listRoomProposals(db, "room-handover").length).toBe(0);
    const types = (db
      .prepare("SELECT type FROM domain_events WHERE room_id = ? ORDER BY position")
      .all("room-handover") as Array<{ type: string }>).map((row) => row.type);
    expect(types).toEqual(["trigger.silent_gap.suppressed_by_handover"]);

    // 抑制事件已记录后触发器不再重扫
    const again = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now + 10_000,
      workOrderNow: now + 10_000,
      corePort: port,
    });
    expect(again.length).toBe(0);
    db.close();
  });

  it("定损核准前不生成推返修提案，核准后才生成 L2 提案", () => {
    const db = new SqliteDatabase(":memory:");
    const now = 1_760_000_000_000;
    scheduleRepairReferralProposal(db, {
      caseId: "C-UNAPPROVED",
      roomId: "room-unapproved",
      approvedAt: now,
    });
    scheduleRepairReferralProposal(db, {
      caseId: "C-APPROVED",
      roomId: "room-approved",
      approvedAt: now,
    });
    const base = stubCorePort().getCaseState;
    const port = stubCorePort({
      getCaseState: (roomId) => {
        const state = base(roomId);
        return state ? { ...state, assessmentApproved: roomId === "room-approved" } : state;
      },
    });

    const run = drainDueProactiveTriggers(db, {
      clockType: "wall",
      wallNow: now,
      corePort: port,
    });
    expect(run.map((item) => item.trigger.roomId)).toEqual(["room-approved"]);
    expect(listRoomProposals(db, "room-unapproved").length).toBe(0);
    expect(listRoomProposals(db, "room-approved")[0].category).toBe("repair_referral");
    const suppressed = db
      .prepare("SELECT payload_json AS payload FROM domain_events WHERE type = ?")
      .get("trigger.repair_referral.suppressed_unapproved") as { payload: string } | undefined;
    expect(suppressed?.payload).toContain("assessment_not_approved");
    db.close();
  });

  it("提案已落库后通知回调异常不回滚事务也不阻断后续案件", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = new SqliteDatabase(":memory:");
    const now = 1_760_000_000_000;
    for (const suffix of ["a", "b"]) {
      scheduleSilentGapGuard(db, {
        caseId: `C-NOTIFY-${suffix}`,
        roomId: `room-notify-${suffix}`,
        dueAt: now,
        gapKey: "gap-1",
      });
    }
    const run = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now,
      workOrderNow: now,
      corePort: stubCorePort(),
      onProposalCreated: () => {
        throw new Error("模拟通知通道抖动");
      },
    });
    expect(run.length).toBe(2);
    expect(listRoomProposals(db, "room-notify-a").length).toBe(1);
    expect(listRoomProposals(db, "room-notify-b").length).toBe(1);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
    db.close();
  });

  it("同一案件多条到期触发器只消费最早一条，其余在既有待批提案时自动改期", () => {
    const db = new SqliteDatabase(":memory:");
    const now = 1_760_000_000_000;
    scheduleSilentGapGuard(db, {
      caseId: "C-MULTI",
      roomId: "room-multi",
      dueAt: now - 2000,
      gapKey: "gap-1",
    });
    scheduleSilentGapGuard(db, {
      caseId: "C-MULTI",
      roomId: "room-multi",
      dueAt: now - 1000,
      gapKey: "gap-2",
    });
    const run = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now,
      workOrderNow: now,
      corePort: stubCorePort(),
      limit: 10,
    });
    expect(run.map((item) => item.trigger.dueAt)).toEqual([now - 2000]);
    expect(listRoomProposals(db, "room-multi").length).toBe(1);

    // 第二条触发器不覆写第一条待批提案，只记审计事件并自动改期一次
    expect(listRoomProposals(db, "room-multi")[0].status).toBe("pending");
    const deferred = db
      .prepare("SELECT due_at AS dueAt, status FROM scheduled_triggers WHERE dedupe_key LIKE ?")
      .get("silent_gap:room-multi:gap-2:deferred") as { dueAt: number; status: string } | undefined;
    expect(deferred?.status).toBe("pending");
    expect(deferred?.dueAt).toBe(now + SUPPRESSED_RETRY_MS);
    db.close();
  });

  it("主动巡检不得作废同群既有待批提案：保持 pending 并改期到顾问处理之后", () => {
    const db = new SqliteDatabase(":memory:");
    const now = 1_760_000_000_000;
    const existing = generateProposal(db, {
      caseId: "C-PEND",
      roomId: "room-pend",
      triggerEventId: "ev-existing",
      latestCustomerMessageId: "msg-1",
      customerText: "我要转人工",
      corePort: stubCorePort(),
      agentMode: "human_takeover",
      now,
    });
    expect(existing.status).toBe("pending");

    scheduleSilentGapGuard(db, {
      caseId: "C-PEND",
      roomId: "room-pend",
      dueAt: now,
      gapKey: "gap-1",
    });
    const run = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now,
      workOrderNow: now,
      corePort: stubCorePort(),
    });
    expect(run.length).toBe(0);
    const kept = listRoomProposals(db, "room-pend");
    expect(kept.length).toBe(1);
    expect(kept[0].id).toBe(existing.id);
    expect(kept[0].status).toBe("pending");
    const event = db
      .prepare("SELECT payload_json AS payload FROM domain_events WHERE type = ?")
      .get("trigger.silent_gap.deferred_pending_proposal") as { payload: string } | undefined;
    expect(event?.payload).toContain("pending_proposal_exists");

    // 顾问把既有提案处理掉、改期触发器到期后，主动提案才补上
    const stores = openCoreStores(db);
    expect(stores.agentProposals.review(
      { proposalId: existing.id, caseId: "C-PEND", roomId: "room-pend" },
      {
        currentMessageId: "msg-1",
        manualTakeover: false,
        reviewerId: "advisor-1",
        reviewedAt: now + 1_000,
        decision: { status: "rejected", rejectReason: "测试：顾问已处理" },
      },
    )).toBe("rejected");
    const after = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now + SUPPRESSED_RETRY_MS,
      workOrderNow: now + SUPPRESSED_RETRY_MS,
      corePort: stubCorePort(),
    });
    expect(after.length).toBe(1);
    expect(listRoomProposals(db, "room-pend").length).toBe(2);
    db.close();
  });

  it("失败案件不占用巡检配额，51 个失败案件之后的健康案件仍能在同一次巡检内消费", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = new SqliteDatabase(":memory:");
    const now = 1_760_000_000_000;
    for (let i = 0; i < 51; i += 1) {
      scheduleSilentGapGuard(db, {
        caseId: `C-FAIL-${i}`,
        roomId: `room-fail-${i}`,
        dueAt: now - 10_000 + i,
        gapKey: "gap-1",
      });
    }
    scheduleSilentGapGuard(db, {
      caseId: "C-HEALTHY",
      roomId: "room-healthy",
      dueAt: now,
      gapKey: "gap-1",
    });
    const base = stubCorePort().getCaseState;
    const port = stubCorePort({
      getCaseState: (roomId) => {
        if (roomId.startsWith("room-fail-")) throw new Error("模拟失败案件持续报错");
        return base(roomId);
      },
    });
    const run = drainDueProactiveTriggers(db, {
      clockType: "work_order",
      wallNow: now,
      workOrderNow: now,
      leaseMilliseconds: 30_000,
      limit: 50,
      corePort: port,
    });
    expect(run.map((item) => item.trigger.roomId)).toEqual(["room-healthy"]);
    expect(listRoomProposals(db, "room-healthy").length).toBe(1);
    errorSpy.mockRestore();
    db.close();
  });

  it("4 级约定临期内部不倒挂：已逾期分数高于任意未逾期", () => {
    const base = {
      handoverWaiting: false,
      handoverElapsedSec: null,
      fuseLevel: "none" as const,
      pendingProposals: 0,
      unread: 0,
      updatedAt: 1,
    };
    const ranked = rankNbaQueue([
      { ...base, roomId: "a", caseId: "C-A", title: "余 1 秒", promiseRemainingSec: 1 },
      { ...base, roomId: "b", caseId: "C-B", title: "刚逾期", promiseRemainingSec: 0 },
      { ...base, roomId: "c", caseId: "C-C", title: "逾期 1 小时", promiseRemainingSec: -3600 },
    ]);
    expect(ranked.map((item) => item.priorityRank)).toEqual([4, 4, 4]);
    const scores = new Map(ranked.map((item) => [item.roomId, item.urgencyScore]));
    expect(scores.get("c")!).toBeGreaterThan(scores.get("b")!);
    expect(scores.get("b")!).toBeGreaterThan(scores.get("a")!);
  });

  it("约定前置提醒按到期时间确定性去重，重复登记不生成新触发器", () => {
    const db = new SqliteDatabase(":memory:");
    const promiseDueAt = 1_760_000_300_000;
    const first = schedulePromisePreAlert(db, {
      caseId: "C-PROMISE",
      roomId: "room-promise",
      promiseDueAt,
      leadSeconds: 60,
    });
    const second = schedulePromisePreAlert(db, {
      caseId: "C-PROMISE",
      roomId: "room-promise",
      promiseDueAt,
      leadSeconds: 60,
    });
    expect(first.status).toBe("scheduled");
    expect(second.status).toBe("duplicate");
    expect(second.triggerId).toBe(first.triggerId);
    expect(first.dueAt).toBe(promiseDueAt - 60_000);
    db.close();
  });
});
