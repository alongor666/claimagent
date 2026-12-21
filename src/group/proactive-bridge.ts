import type { DatabaseSync } from "node:sqlite";
import {
  evaluateWorkOrderSlaTrigger,
  schedulePromisePreAlert,
  scheduleRepairReferralProposal,
  scheduleSilentGapGuard,
  type ProactiveTriggerKind,
} from "../core/proactive-worker";
import { THRESHOLDS } from "../rules/engine";
import { getJourney, projectWorkOrders } from "./journey";
import { isInjurySingleCase } from "./v4-injury-case";

/** 服务约定反馈的前置提醒提前量（秒）。 */
const PROMISE_LEAD_SECONDS = 60;
/** 核损核准后推迟多久登记推返修建议（毫秒）：不与核损通过当下的对话抢话。 */
const REFERRAL_DELAY_MS = 5 * 60_000;
/** 沉默空档阈值（毫秒，按工单时钟计）。 */
const SILENT_GAP_MS = 30 * 60_000;

function silentGap(run: NonNullable<ReturnType<typeof getJourney>>) {
  const event = run.events.at(-1);
  if (!event || run.events.some((item) => item.key === "closed")) return null;
  const workAt = event.simulatedAt + (event.workOffset ?? 0);
  return { dueAt: workAt + SILENT_GAP_MS, gapKey: `${event.key}:${workAt}:${run.events.length}` };
}

/** 起草及顾问发送前，按本案当前事件和原触发来源复核。 */
export function isActiveJourneyTrigger(input: {
  roomId: string;
  kind: string;
  dedupeKey: string;
  workOrderId?: string;
}): boolean {
  const { roomId, kind, dedupeKey, workOrderId } = input;
  const run = getJourney(roomId);
  if (!run) return false;
  const prefix = `${kind}:${roomId}:`;
  if (kind === "promise_pre_alert") {
    return (run.promises ?? []).some((promise) =>
      promise.sentAt === undefined && dedupeKey.startsWith(`${prefix}${promise.dueAt}:`),
    );
  }
  if (kind === "silent_gap") {
    const gap = silentGap(run);
    return gap !== null && dedupeKey === prefix + gap.gapKey;
  }
  if (kind === "repair_referral") {
    if (isInjurySingleCase(run)) return false;
    const approved = run.events.find((event) => event.key === "approved");
    if (run.singleCaseRehearsal && (run.singleCaseDetails?.shopId || run.singleCaseDetails?.referral)) return false;
    return Boolean(approved && dedupeKey === prefix + approved.at && !run.events.some((event) => event.key === "closed"));
  }
  const order = projectWorkOrders(run).find((item) => item.key === workOrderId && item.status === "active");
  return Boolean(order && dedupeKey === `${prefix}${order.key}:${order.workStartedAt}`);
}

export interface ProactiveReconcileSummary {
  rooms: number;
  scheduled: Partial<Record<ProactiveTriggerKind, number>>;
  workOrderOffsets: ReadonlyMap<string, number>;
  activeTriggerIds: ReadonlySet<string>;
  slaWorkOrderIds: ReadonlyMap<string, string>;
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
  const activeTriggerIds = new Set<string>();
  const slaWorkOrderIds = new Map<string, string>();
  const summary: ProactiveReconcileSummary = { rooms: 0, scheduled: {}, workOrderOffsets, activeTriggerIds, slaWorkOrderIds };
  const bump = (kind: ProactiveTriggerKind) => {
    summary.scheduled[kind] = (summary.scheduled[kind] ?? 0) + 1;
  };

  const rooms = db.prepare(`
    SELECT rooms.id AS roomId, rooms.case_id AS caseId
    FROM group_journeys AS journeys JOIN group_rooms AS rooms ON rooms.id = journeys.room_id
    LEFT JOIN group_v3_rooms AS assignment ON assignment.room_id = rooms.id
    WHERE assignment.room_id IS NULL OR assignment.active = 1
  `).all() as Array<{ roomId: string; caseId: string }>;
  for (const { roomId, caseId } of rooms) {
    let run: ReturnType<typeof getJourney>;
    try {
      run = getJourney(roomId);
    } catch {
      continue;
    }
    if (!run) continue;
    const offset = run.clockOffset + (run.workClock ?? 0);
    if (offset > 0) workOrderOffsets.set(roomId, offset);
    summary.rooms += 1;

    // 1. 服务约定前置提醒：未兑现的约定按到期时间登记（用户说得清、触发器可重算）
    for (const promise of run.promises ?? []) {
      if (promise.sentAt !== undefined) continue;
      const registered = schedulePromisePreAlert(db, {
        caseId,
        roomId,
        promiseDueAt: promise.dueAt,
        leadSeconds: input.leadSeconds ?? PROMISE_LEAD_SECONDS,
      });
      activeTriggerIds.add(registered.triggerId);
      if (registered.status === "scheduled") bump("promise_pre_alert");
    }

    // 2. 定损核准后的合作修理厂推返修建议（延迟登记，仍只产出 L2 待批提案；11 组人伤单案不触发推修）
    const closed = run.events.some((event) => event.key === "closed");
    const approved = run.events.find((event) => event.key === "approved");
    if (!closed && approved && !isInjurySingleCase(run) && !(run.singleCaseRehearsal && (run.singleCaseDetails?.shopId || run.singleCaseDetails?.referral))) {
      const registered = scheduleRepairReferralProposal(db, {
        caseId,
        roomId,
        approvedAt: approved.at,
        delayMs: REFERRAL_DELAY_MS,
      });
      activeTriggerIds.add(registered.triggerId);
      if (registered.status === "scheduled") bump("repair_referral");
    }

    // 3. 沉默空档从最近事件发生时的工单时钟开始计时。
    const gap = silentGap(run);
    if (gap) {
      const registered = scheduleSilentGapGuard(db, {
        caseId,
        roomId,
        ...gap,
      });
      activeTriggerIds.add(registered.triggerId);
      if (registered.status === "scheduled") bump("silent_gap");
    }

    // 4. 在办工单的三级时效：复用 node-timing 与引擎同一套 3h / 18h / 24h 阈值口径
    for (const order of projectWorkOrders(run, input.workOrderNow)) {
      if (order.status !== "active" || order.workStartedAt === null) continue;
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
        events: { nodeStarted: order.workStartedAt },
        asOf: input.workOrderNow + offset,
      });
      if (evaluated.triggerId) {
        activeTriggerIds.add(evaluated.triggerId);
        slaWorkOrderIds.set(evaluated.triggerId, order.key);
      }
      if (evaluated.scheduledKind && evaluated.status === "scheduled") bump(evaluated.scheduledKind);
    }
  }

  return summary;
}
