import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  evaluateTimingNode,
  type TimingNode,
  type TimingResult,
  type WorkCalendar,
} from "../sla/node-timing";
import { openCoreStores, type CoreClaimPort } from "./ports";
import { generateProposal, type ProposalView } from "./proposal-engine";
import type { ScheduledTrigger } from "./scheduled-triggers";

export type TriggerClockType = ScheduledTrigger["clockType"];

export type ProactiveTriggerKind =
  | "promise_pre_alert"
  | "silent_gap"
  | "sla_warning"
  | "sla_escalation"
  | "sla_overdue"
  | "repair_referral";

export interface NbaCaseCandidate {
  roomId: string;
  caseId: string;
  title: string;
  handoverWaiting: boolean;
  handoverElapsedSec: number | null;
  promiseRemainingSec: number | null;
  fuseLevel: "none" | "L1" | "L2" | "L3";
  pendingProposals: number;
  unread: number;
  updatedAt: number;
}

export interface RankedNbaItem extends NbaCaseCandidate {
  priorityRank: 1 | 2 | 3 | 4 | 5;
  urgencyScore: number;
  reasonTag: string;
}

function deterministicTriggerId(dedupeKey: string): string {
  const hash = crypto.createHash("sha256").update(dedupeKey).digest("hex").slice(0, 16);
  return `trg_${hash}`;
}

/** 1. 服务约定到期前置提醒（默认正式 300 秒 / 演练 60 秒，使用真实墙钟）。 */
export function schedulePromisePreAlert(
  db: DatabaseSync,
  input: {
    caseId: string;
    roomId: string;
    promiseDueAt: number;
    leadSeconds?: number;
    now?: number;
  },
): { triggerId: string; status: "scheduled" | "duplicate"; dueAt: number } {
  const stores = openCoreStores(db);
  const now = input.now ?? Date.now();
  const leadSeconds = Math.max(10, Math.min(3600, Math.floor(input.leadSeconds ?? 60)));
  const dueAt = Math.max(now, input.promiseDueAt - leadSeconds * 1000);
  const dedupeKey = `promise_pre_alert:${input.roomId}:${input.promiseDueAt}`;
  const triggerId = deterministicTriggerId(dedupeKey);
  const status = stores.scheduledTriggers.schedule({
    triggerId,
    caseId: input.caseId,
    roomId: input.roomId,
    kind: "promise_pre_alert",
    clockType: "wall",
    dueAt,
    dedupeKey,
  });
  return { triggerId, status, dueAt };
}

/** 2. 无声沉默空档守护（使用业务工单时钟）。 */
export function scheduleSilentGapGuard(
  db: DatabaseSync,
  input: {
    caseId: string;
    roomId: string;
    dueAt: number;
    gapKey: string;
  },
): { triggerId: string; status: "scheduled" | "duplicate"; dueAt: number } {
  const stores = openCoreStores(db);
  const dedupeKey = `silent_gap:${input.roomId}:${input.gapKey}`;
  const triggerId = deterministicTriggerId(dedupeKey);
  const status = stores.scheduledTriggers.schedule({
    triggerId,
    caseId: input.caseId,
    roomId: input.roomId,
    kind: "silent_gap",
    clockType: "work_order",
    dueAt: input.dueAt,
    dedupeKey,
  });
  return { triggerId, status, dueAt: input.dueAt };
}

/** 3. 定损核准后合作修理厂推返修 L2 触发器（严禁自动直发，仅产出硬锁自主选择权的 L2 提案）。 */
export function scheduleRepairReferralProposal(
  db: DatabaseSync,
  input: {
    caseId: string;
    roomId: string;
    approvedAt: number;
    delayMs?: number;
  },
): { triggerId: string; status: "scheduled" | "duplicate"; dueAt: number } {
  const stores = openCoreStores(db);
  const dueAt = input.approvedAt + Math.max(0, Math.floor(input.delayMs ?? 0));
  const dedupeKey = `repair_referral:${input.roomId}:${input.approvedAt}`;
  const triggerId = deterministicTriggerId(dedupeKey);
  const status = stores.scheduledTriggers.schedule({
    triggerId,
    caseId: input.caseId,
    roomId: input.roomId,
    kind: "repair_referral",
    clockType: "wall",
    dueAt,
    dedupeKey,
  });
  return { triggerId, status, dueAt };
}

/** 4. 复用 src/sla/node-timing.ts 法定工作日历评估单节点时效，越级即写入持久化触发器。 */
export function evaluateWorkOrderSlaTrigger(
  db: DatabaseSync,
  input: {
    caseId: string;
    roomId: string;
    orderKey: string;
    node: TimingNode;
    events: Readonly<Record<string, number | undefined>>;
    asOf: number;
    calendar?: WorkCalendar;
  },
): { timing: TimingResult; scheduledKind: ProactiveTriggerKind | null; status?: "scheduled" | "duplicate" } {
  const timing = evaluateTimingNode(input.node, input.events, input.asOf, input.calendar);
  if (timing.state !== "warning" && timing.state !== "escalated" && timing.state !== "overdue") {
    return { timing, scheduledKind: null };
  }
  const kind: ProactiveTriggerKind =
    timing.state === "overdue"
      ? "sla_overdue"
      : timing.state === "escalated"
        ? "sla_escalation"
        : "sla_warning";
  const stores = openCoreStores(db);
  const dedupeKey = `${kind}:${input.roomId}:${input.orderKey}:${timing.startedAt}`;
  const triggerId = deterministicTriggerId(dedupeKey);
  const dueAt =
    timing.state === "overdue"
      ? timing.deadlineAt
      : timing.state === "escalated"
        ? (timing.escalationAt ?? input.asOf)
        : (timing.warningAt ?? input.asOf);
  const status = stores.scheduledTriggers.schedule({
    triggerId,
    caseId: input.caseId,
    roomId: input.roomId,
    kind,
    clockType: "work_order",
    dueAt,
    dedupeKey,
  });
  return { timing, scheduledKind: kind, status };
}

const PROMPT_BY_KIND: Record<string, string> = {
  promise_pre_alert: "约定反馈即将到期，请结合当前工单进度向客户主动更新进展。",
  silent_gap: "检测到案件沉默空档，请核对当前节点并向客户主动说明进展。",
  sla_warning: "工单进入一级滞留提醒，请核对责任岗位进展并同步客户。",
  sla_escalation: "工单进入二级预警，建议同步协调进展并向客户说明下一步。",
  sla_overdue: "工单触发三级熔断，请立即核实卡点并跟进。",
  repair_referral: "定损核准完成，请向客户发送含自主选择权告知的合作修理厂推荐。",
};

/**
 * 后台事件驱动主动协同巡检器（ADR 0016 / 0017 / #89）：
 * - 严格复用主干 openScheduledTriggers 的租约认领与原子完成契约（claimDue -> complete）；
 * - 逐条在独立事务内完成 complete + appendDomainEvent(fired:<triggerId>) + generateProposal；
 * - 单条执行异常自动回滚整个事务并记录真实错误，租约到期后自动回收重试，绝不阻断同批其余案件。
 */
export function drainDueProactiveTriggers(
  db: DatabaseSync,
  input: {
    clockType: TriggerClockType;
    wallNow: number;
    workOrderNow?: number;
    leaseMilliseconds?: number;
    limit?: number;
    corePort: CoreClaimPort;
    getLatestCustomerMessageId?: (roomId: string) => string | null;
    onProposalCreated?: (roomId: string, proposal: ProposalView, trigger: ScheduledTrigger) => void;
  },
): Array<{ trigger: ScheduledTrigger; proposal: ProposalView }> {
  const stores = openCoreStores(db);
  const dueNow = input.clockType === "wall" ? input.wallNow : (input.workOrderNow ?? input.wallNow);
  const leaseMilliseconds = Math.max(1000, Math.floor(input.leaseMilliseconds ?? 30_000));
  const limit = Math.max(1, Math.min(200, Math.floor(input.limit ?? 50)));

  // 只读列举候选 (case_id, room_id) 作用域，实际认领完全走主干 CAS 租约 claimDue
  const scopes = db
    .prepare(
      `SELECT DISTINCT case_id AS caseId, room_id AS roomId
       FROM scheduled_triggers
       WHERE clock_type = ? AND due_at <= ?
         AND (status = 'pending' OR (status = 'leased' AND lease_until <= ?))
       ORDER BY due_at ASC, trigger_id ASC
       LIMIT ?`,
    )
    .all(input.clockType, dueNow, input.wallNow, limit) as Array<{ caseId: string; roomId: string }>;

  const results: Array<{ trigger: ScheduledTrigger; proposal: ProposalView }> = [];
  const claimTime =
    input.clockType === "wall"
      ? { clockType: "wall" as const, wallNow: input.wallNow, leaseMilliseconds }
      : {
          clockType: "work_order" as const,
          wallNow: input.wallNow,
          workOrderNow: dueNow,
          leaseMilliseconds,
        };

  for (const scope of scopes) {
    const lease = stores.scheduledTriggers.claimDue(scope, claimTime);
    if (!lease) continue;

    try {
      const outcome = stores.withTransaction(() => {
        const completed = stores.scheduledTriggers.complete(lease, input.wallNow);
        if (!completed) return null;

        const eventId = `ev_${crypto.randomUUID()}`;
        const traceId = crypto.randomUUID();
        const idemKey = `fired:${lease.triggerId}`;
        const existingEvent = db
          .prepare("SELECT event_id FROM domain_events WHERE idempotency_key = ?")
          .get(idemKey) as { event_id: string } | undefined;
        if (existingEvent) return null;

        const appendResult = stores.domainEvents.append({
          eventId,
          caseId: lease.caseId,
          roomId: lease.roomId,
          type: `trigger.${lease.kind}`,
          source: "timer",
          payloadJson: JSON.stringify({
            triggerId: lease.triggerId,
            kind: lease.kind,
            clockType: lease.clockType,
            dueAt: lease.dueAt,
          }),
          idempotencyKey: idemKey,
          occurredAt: input.wallNow,
          traceId,
        });
        if (appendResult === "duplicate") return null;

        const latestMsgId = input.getLatestCustomerMessageId?.(lease.roomId) ?? null;
        const proposal = generateProposal(db, {
          caseId: lease.caseId,
          roomId: lease.roomId,
          triggerEventId: eventId,
          latestCustomerMessageId: latestMsgId,
          customerText: PROMPT_BY_KIND[lease.kind] ?? "请核对当前案件进度并主动更新客户。",
          corePort: input.corePort,
          agentMode: "active",
          overrideCategory: lease.kind === "repair_referral" ? "repair_referral" : "proactive_followup",
          traceId,
          now: input.wallNow,
        });
        return { trigger: lease, proposal };
      });

      if (outcome) {
        input.onProposalCreated?.(lease.roomId, outcome.proposal, outcome.trigger);
        results.push(outcome);
      }
    } catch (error) {
      console.error(
        `[proactive-worker] 触发器 ${lease.triggerId} (${lease.kind}) 执行失败，已回滚待租约到期重试:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return results;
}

/**
 * 待办优先级（Next Best Action）5 级排序（ADR 0016 / 0018 / #89）：
 * 1 级：人工接管等待首回（按已等待时长越长越前）
 * 2 级：工单三级/二级熔断预警
 * 3 级：存在待批/待回调 L2 协同提案
 * 4 级：服务约定即将到期（≤10 分钟）或已逾期
 * 5 级：其余常规案件（按未读数与最近活跃时间排序）
 */
export function rankNbaQueue(items: readonly NbaCaseCandidate[]): RankedNbaItem[] {
  const scored: RankedNbaItem[] = items.map((item) => {
    if (item.handoverWaiting) {
      const elapsed = Math.max(0, item.handoverElapsedSec ?? 0);
      return {
        ...item,
        priorityRank: 1,
        urgencyScore: 5000 + Math.min(elapsed, 3600),
        reasonTag: elapsed >= 30 ? `人工接管已等 ${elapsed} 秒` : "待顾问首回",
      };
    }
    if (item.fuseLevel === "L3" || item.fuseLevel === "L2") {
      const base = item.fuseLevel === "L3" ? 4500 : 4000;
      return {
        ...item,
        priorityRank: 2,
        urgencyScore: base + Math.min(item.unread, 99),
        reasonTag: item.fuseLevel === "L3" ? "三级超时熔断" : "二级时效预警",
      };
    }
    if (item.pendingProposals > 0) {
      return {
        ...item,
        priorityRank: 3,
        urgencyScore: 3000 + Math.min(item.pendingProposals * 50, 500) + Math.min(item.unread, 99),
        reasonTag: `待秒批提案 ×${item.pendingProposals}`,
      };
    }
    if (item.promiseRemainingSec !== null && item.promiseRemainingSec <= 600) {
      const overdueBonus = item.promiseRemainingSec <= 0 ? 500 : 600 - item.promiseRemainingSec;
      return {
        ...item,
        priorityRank: 4,
        urgencyScore: 2000 + overdueBonus,
        reasonTag:
          item.promiseRemainingSec <= 0
            ? "服务约定已逾期"
            : `约定余 ${Math.max(1, Math.ceil(item.promiseRemainingSec / 60))} 分钟`,
      };
    }
    return {
      ...item,
      priorityRank: 5,
      urgencyScore: Math.min(item.unread * 10, 900) + (item.fuseLevel === "L1" ? 50 : 0),
      reasonTag: item.fuseLevel === "L1" ? "一级提醒" : item.unread > 0 ? `${item.unread} 条未读` : "常规跟进",
    };
  });

  return scored.sort(
    (a, b) =>
      a.priorityRank - b.priorityRank ||
      b.urgencyScore - a.urgencyScore ||
      b.updatedAt - a.updatedAt ||
      a.caseId.localeCompare(b.caseId),
  );
}
