import type { DatabaseSync } from "node:sqlite";
import {
  evaluateWorkOrderSlaTrigger,
  schedulePromisePreAlert,
  scheduleRepairReferralProposal,
  scheduleSilentGapGuard,
  type ProactiveTriggerKind,
} from "../core/proactive-worker";
import { THRESHOLDS } from "../rules/engine";
import { journeySnapshot } from "./journey";

/** 服务约定反馈的前置提醒提前量（秒）。 */
const PROMISE_LEAD_SECONDS = 60;
/** 核损核准后推迟多久登记推返修建议（毫秒）：不与核损通过当下的对话抢话。 */
const REFERRAL_DELAY_MS = 5 * 60_000;
/** 沉默空档阈值（毫秒，按工单时钟计）。 */
const SILENT_GAP_MS = 30 * 60_000;

interface SnapshotLike {
  caseId: string;
  promises?: Array<{ dueAt: number; sentAt?: number }>;
  events: Array<{ key: string; at: number }>;
  workOrders?: Array<{ key: string; status: string; startedAt: number | null }>;
}

export interface ProactiveReconcileSummary {
  rooms: number;
  scheduled: Partial<Record<ProactiveTriggerKind, number>>;
  workOrderOffsets: ReadonlyMap<string, number>;
}

/**
 * 主动协同调度接线器（#89 / ADR 0016）：
 * 把演练案件当前状态对齐到四个持久化触发器入口（约定前置提醒 / 沉默空档 / 定损核准推返修 / 在办工单 SLA），
 * 每次巡检幂等重算，触发器去重键稳定，重复调用不会重复登记。
 * 这里只负责“什么时候该看”，真正的提案生成仍由 drainDueProactiveTriggers 按租约认领后决定。
 */
export function reconcileProactiveTriggers(
  db: DatabaseSync,
  input: { wallNow: number; workOrderNow: number; leadSeconds?: number },
): ProactiveReconcileSummary {
  const workOrderOffsets = new Map<string, number>();
  const summary: ProactiveReconcileSummary = { rooms: 0, scheduled: {}, workOrderOffsets };
  const bump = (kind: ProactiveTriggerKind) => {
    summary.scheduled[kind] = (summary.scheduled[kind] ?? 0) + 1;
  };

  const rooms = db.prepare(`
    SELECT room_id AS roomId, json_extract(state_json, '$.workClock') AS workOffset
    FROM group_journeys
  `).all() as Array<{ roomId: string; workOffset: number | null }>;
  for (const { roomId, workOffset } of rooms) {
    const offset = workOffset ?? 0;
    if (offset > 0) workOrderOffsets.set(roomId, offset);
    let snap: SnapshotLike;
    try {
      snap = journeySnapshot(roomId, "adjuster", true) as unknown as SnapshotLike;
    } catch {
      continue; // 群已删除或状态不可读，本轮跳过，不影响其他案件
    }
    summary.rooms += 1;
    const caseId = String(snap.caseId ?? roomId);

    // 1. 服务约定前置提醒：未兑现的约定按到期时间登记（用户说得清、触发器可重算）
    for (const promise of snap.promises ?? []) {
      if (promise.sentAt !== undefined) continue;
      const registered = schedulePromisePreAlert(db, {
        caseId,
        roomId,
        promiseDueAt: promise.dueAt,
        leadSeconds: input.leadSeconds ?? PROMISE_LEAD_SECONDS,
      });
      if (registered.status === "scheduled") bump("promise_pre_alert");
    }

    // 2. 定损核准后的合作修理厂推返修建议（延迟登记，仍只产出 L2 待批提案）
    const approved = snap.events.find((event) => event.key === "approved");
    if (approved) {
      const registered = scheduleRepairReferralProposal(db, {
        caseId,
        roomId,
        approvedAt: approved.at,
        delayMs: REFERRAL_DELAY_MS,
      });
      if (registered.status === "scheduled") bump("repair_referral");
    }

    // 3. 沉默空档守护（工单时钟）：到期时间由最近一次案件事件锛点确定性推导，
    //    既保证重复巡检撞去重键时不漂移，又使工单时钟快进后旧案件立即到期。
    const closed = snap.events.some((event) => event.key === "closed");
    const lastEvent = snap.events.at(-1);
    if (!closed && lastEvent) {
      const registered = scheduleSilentGapGuard(db, {
        caseId,
        roomId,
        dueAt: lastEvent.at + SILENT_GAP_MS,
        gapKey: `${lastEvent.key}:${lastEvent.at}:${snap.events.length}`,
      });
      if (registered.status === "scheduled") bump("silent_gap");
    }

    // 4. 在办工单的三级时效：复用 node-timing 与引擎同一套 3h / 18h / 24h 阈值口径
    for (const order of snap.workOrders ?? []) {
      if (order.status !== "active" || order.startedAt === null) continue;
      const evaluated = evaluateWorkOrderSlaTrigger(db, {
        caseId,
        roomId,
        orderKey: order.key,
        node: {
          startEvent: "nodeStarted",
          endEvent: "nodeDone",
          warning: { unit: "hour", amount: THRESHOLDS.l1Hours },
          escalation: { unit: "hour", amount: THRESHOLDS.l2Hours },
          deadline: { unit: "hour", amount: THRESHOLDS.l3Hours },
        },
        events: { nodeStarted: order.startedAt },
        asOf: input.workOrderNow + offset,
      });
      if (evaluated.scheduledKind && evaluated.status === "scheduled") bump(evaluated.scheduledKind);
    }
  }

  return summary;
}
