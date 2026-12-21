import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  evaluateTimingNode,
  type TimingNode,
  type TimingResult,
  type WorkCalendar,
} from "../sla/node-timing";
import { openCoreStores, type ClockPort, type CoreClaimPort } from "./ports";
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

/** 静默抑制后的自动改期间隔（真实时间，毫秒）：给顾问留处理窗口，避免每次巡检重复抑制同一案件。 */
export const SUPPRESSED_RETRY_MS = 60_000;

/**
 * 静默抑制后的自动改期：
 * - 普通触发器仅当去重键尚无 `:deferred` 后缀时改期一次，避免无限兜圈；
 * - 三级熔断首次创建后继任务；后续在巡检事务中原位顺延，避免无限增加记录。
 */
function scheduleDeferredRetry(
  stores: ReturnType<typeof openCoreStores>,
  lease: ScheduledTrigger,
  clockNow: number,
  delayMs = SUPPRESSED_RETRY_MS,
  allowRepeat = false,
): { deferred: boolean; dueAt: number | null; dedupeKey: string | null } {
  const dueAt = clockNow + Math.max(0, Math.floor(delayMs));
  let dedupeKey: string;
  if (allowRepeat) {
    const rootKey = lease.dedupeKey.replace(/:deferred(?::\d+)?$/, "");
    const match = /:deferred:(\d+)$/.exec(lease.dedupeKey);
    const nextAttempt = match ? Number(match[1]) + 1 : 1;
    dedupeKey = `${rootKey}:deferred:${nextAttempt}`;
  } else {
    if (lease.dedupeKey.includes(":deferred")) return { deferred: false, dueAt: null, dedupeKey: null };
    dedupeKey = `${lease.dedupeKey}:deferred`;
  }
  const status = stores.scheduledTriggers.schedule({
    triggerId: deterministicTriggerId(dedupeKey),
    caseId: lease.caseId,
    roomId: lease.roomId,
    kind: lease.kind,
    clockType: lease.clockType,
    dueAt,
    dedupeKey,
  });
  return { deferred: status === "scheduled", dueAt, dedupeKey };
}

/**
 * 1. 服务约定到期前置提醒（默认正式 300 秒 / 演练 60 秒，使用真实墙钟）。
 * `dueAt` 严格由 `promiseDueAt - leadSeconds * 1000` 确定性计算，避免窗口内重调时因 `now` 漂移撞去重键。
 */
export function schedulePromisePreAlert(
  db: DatabaseSync,
  input: {
    caseId: string;
    roomId: string;
    promiseDueAt: number;
    leadSeconds?: number;
  },
): { triggerId: string; status: "scheduled" | "duplicate"; dueAt: number } {
  const stores = openCoreStores(db);
  const leadSeconds = Math.max(10, Math.min(3600, Math.floor(input.leadSeconds ?? 60)));
  const dueAt = input.promiseDueAt - leadSeconds * 1000;
  const dedupeKey = `promise_pre_alert:${input.roomId}:${input.promiseDueAt}:${leadSeconds}`;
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
): { timing: TimingResult; scheduledKind: ProactiveTriggerKind | null; status?: "scheduled" | "duplicate"; triggerId?: string } {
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
  return { timing, scheduledKind: kind, status, triggerId };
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
 * - 候选查询排除当前已有活跃租约的案件防止饥饿；同案多条到期触发器按到期先后顺序消费，
 *   已有待批提案时不再叠新提案，只记审计事件并改期一次；
 * - 若案件已处于人工接管状态（handoverActive）、推返修前核损未通过或同群已有待批提案，
 *   静默抑制提案生成并记录领域审计事件，绝不覆写既有待批提案（`supersedePending: false`）；
 * - 配额只计事务成功提交的触发器，失败案件不会吃掉健康案件的巡检配额；
 * - 通知回调独立容错，不与数据库事务回滚混淆。
 */
export function drainDueProactiveTriggers(
  db: DatabaseSync,
  input: {
    clockType: TriggerClockType;
    /** 墙钟用于租约和审计，工单时钟用于比较到期时间。显式时间优先。 */
    clock?: Pick<ClockPort, "wallNow" | "workOrderNow">;
    wallNow?: number;
    workOrderNow?: number;
    /** 演练案件独立推进的工单时钟偏移，单位为毫秒。 */
    workOrderOffsets?: ReadonlyMap<string, number>;
    /** 按案件当前状态核算出的有效触发器，包含已登记但仍有效的项目。 */
    activeTriggerIds?: ReadonlySet<string>;
    slaWorkOrderIds?: ReadonlyMap<string, string>;
    validateTrigger?: (source: { roomId: string; kind: string; dedupeKey: string; workOrderId?: string }) => boolean;
    leaseMilliseconds?: number;
    limit?: number;
    corePort: CoreClaimPort;
    getLatestCustomerMessageId?: (roomId: string) => string | null;
    onProposalCreated?: (roomId: string, proposal: ProposalView, trigger: ScheduledTrigger) => void;
  },
): Array<{ trigger: ScheduledTrigger; proposal: ProposalView }> {
  const stores = openCoreStores(db);
  const wallNow = input.wallNow ?? input.clock?.wallNow();
  if (wallNow === undefined) throw new Error("主动巡检缺少墙钟时间：请传入 clock 或 wallNow");
  const baseDueNow = input.clockType === "wall"
    ? wallNow
    : (input.workOrderNow ?? input.clock?.workOrderNow() ?? wallNow);
  const offsets = input.clockType === "work_order" && input.workOrderOffsets
    ? Object.fromEntries(input.workOrderOffsets)
    : {};
  const leaseMilliseconds = Math.max(1000, Math.floor(input.leaseMilliseconds ?? 30_000));
  const limit = Math.max(1, Math.min(200, Math.floor(input.limit ?? 50)));

  // GROUP BY 确定性排序，且排除同 case_id 已有未过期租约的案件防止配额饥饿；
  // 认领扫描上限放宽到 limit 的 10 倍（最多 1000 个 scope）：失败 scope 已持有租约、下次扫描被排除，不会反复占用配额。
  const scanLimit = Math.min(1000, Math.max(limit, limit * 10));
  const scopes = db
    .prepare(
      `SELECT candidate.case_id AS caseId, candidate.room_id AS roomId,
              :baseDueNow + COALESCE(room_clock.value, 0) AS dueNow
       FROM scheduled_triggers AS candidate
       LEFT JOIN json_each(:offsets) AS room_clock ON room_clock.key = candidate.room_id
       WHERE candidate.clock_type = :clockType
         AND candidate.due_at <= :baseDueNow + COALESCE(room_clock.value, 0)
         AND (candidate.status = 'pending' OR (candidate.status = 'leased' AND candidate.lease_until <= :wallNow))
         AND NOT EXISTS (
           SELECT 1 FROM scheduled_triggers AS active
           WHERE active.case_id = candidate.case_id
             AND active.status = 'leased'
             AND active.lease_until > :wallNow
         )
       GROUP BY candidate.case_id, candidate.room_id
       ORDER BY MIN(candidate.due_at) ASC, MIN(candidate.trigger_id) ASC
       LIMIT :scanLimit`,
    )
    .all({ clockType: input.clockType, baseDueNow, offsets: JSON.stringify(offsets), wallNow, scanLimit }) as Array<{
      caseId: string;
      roomId: string;
      dueNow: number;
    }>;

  const results: Array<{ trigger: ScheduledTrigger; proposal: ProposalView }> = [];
  let processed = 0;
  for (const scope of scopes) {
    const { dueNow } = scope;
    const claimTime = input.clockType === "wall"
      ? { clockType: "wall" as const, wallNow, leaseMilliseconds }
      : { clockType: "work_order" as const, wallNow, workOrderNow: dueNow, leaseMilliseconds };
    while (processed < limit) {
      const lease = stores.scheduledTriggers.claimDue(scope, claimTime);
      if (!lease) break;

      let committedOutcome: { trigger: ScheduledTrigger; proposal: ProposalView } | null = null;
      try {
        committedOutcome = stores.withTransaction(() => {
          const rootKey = lease.dedupeKey.replace(/:deferred(?::\d+)?$/, "");
          const rootId = deterministicTriggerId(rootKey);
          const workOrderId = input.slaWorkOrderIds?.get(rootId);
          const source = { roomId: lease.roomId, kind: lease.kind, dedupeKey: rootKey, workOrderId };
          const active = (!input.activeTriggerIds || input.activeTriggerIds.has(rootId)) && input.validateTrigger?.(source) !== false;
          const caseState = active ? input.corePort.getCaseState(lease.roomId) : null;
          const pendingProposal = active ? db
            .prepare("SELECT proposal_id AS proposalId FROM agent_proposals WHERE room_id = ? AND status = 'pending' LIMIT 1")
            .get(lease.roomId) as { proposalId: string } | undefined : undefined;

          // 已延期的三级熔断复用同一行；保留原任务的首次审计和去重键。
          // 租约校验及顺延在同一事务内，失败时不能丢失任务。
          if (active && lease.kind === "sla_overdue" && /:deferred(?::\d+)?$/.test(lease.dedupeKey)
              && (caseState?.handoverActive || pendingProposal)) {
            if (!stores.scheduledTriggers.defer(lease, wallNow, dueNow + SUPPRESSED_RETRY_MS)) {
              throw new Error("延期触发器租约已失效");
            }
            return null;
          }

          const completed = stores.scheduledTriggers.complete(lease, wallNow);
          if (!completed) return null;

          const eventId = `ev_${crypto.randomUUID()}`;
          const traceId = crypto.randomUUID();
          const idemKey = `fired:${lease.triggerId}`;
          const existingEvent = db
            .prepare("SELECT event_id FROM domain_events WHERE idempotency_key = ?")
            .get(idemKey) as { event_id: string } | undefined;
          if (existingEvent) return null;

          if (!active) {
            stores.domainEvents.append({
              eventId,
              caseId: lease.caseId,
              roomId: lease.roomId,
              type: `trigger.${lease.kind}.stale`,
              source: "timer",
              payloadJson: JSON.stringify({ triggerId: lease.triggerId }),
              idempotencyKey: idemKey,
              occurredAt: wallNow,
              traceId,
            });
            return null;
          }

          // 人工接管静默红线：处于人工接管时严禁主动生成推返修/跟进提案，也不得作废既有 L3 接管提案
          if (caseState?.handoverActive) {
            const retry = scheduleDeferredRetry(stores, lease, dueNow, SUPPRESSED_RETRY_MS, lease.kind === "sla_overdue");
            stores.domainEvents.append({
              eventId,
              caseId: lease.caseId,
              roomId: lease.roomId,
              type: `trigger.${lease.kind}.suppressed_by_handover`,
              source: "timer",
              payloadJson: JSON.stringify({
                triggerId: lease.triggerId,
                kind: lease.kind,
                reason: "handover_active",
                deferred: retry.deferred,
                deferredDueAt: retry.dueAt,
              }),
              idempotencyKey: idemKey,
              occurredAt: wallNow,
              traceId,
            });
            return null;
          }

          // 定损核准前严禁生成合作修理厂推返修提案
          if (lease.kind === "repair_referral" && !caseState?.assessmentApproved) {
            const retry = scheduleDeferredRetry(stores, lease, dueNow);
            stores.domainEvents.append({
              eventId,
              caseId: lease.caseId,
              roomId: lease.roomId,
              type: "trigger.repair_referral.suppressed_unapproved",
              source: "timer",
              payloadJson: JSON.stringify({
                triggerId: lease.triggerId,
                kind: lease.kind,
                reason: "assessment_not_approved",
                deferred: retry.deferred,
                deferredDueAt: retry.dueAt,
              }),
              idempotencyKey: idemKey,
              occurredAt: wallNow,
              traceId,
            });
            return null;
          }

          // 既有待批提案保护红线：主动巡检只补新提案，绝不作废同群顾问已看到、正在审批的待批提案
          if (pendingProposal) {
            const retry = scheduleDeferredRetry(stores, lease, dueNow, SUPPRESSED_RETRY_MS, lease.kind === "sla_overdue");
            stores.domainEvents.append({
              eventId,
              caseId: lease.caseId,
              roomId: lease.roomId,
              type: `trigger.${lease.kind}.deferred_pending_proposal`,
              source: "timer",
              payloadJson: JSON.stringify({
                triggerId: lease.triggerId,
                kind: lease.kind,
                reason: "pending_proposal_exists",
                pendingProposalId: pendingProposal.proposalId,
                deferred: retry.deferred,
                deferredDueAt: retry.dueAt,
              }),
              idempotencyKey: idemKey,
              occurredAt: wallNow,
              traceId,
            });
            return null;
          }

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
              dedupeKey: rootKey,
              workOrderId,
            }),
            idempotencyKey: idemKey,
            occurredAt: wallNow,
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
            referralSource: "scheduled",
            workOrderId,
            suggestWorkOrderUrge: lease.kind === "sla_overdue",
            // 主动巡检不得过期作废同群既有待批提案（上一步已抑制，这里再加一道保险）
            supersedePending: false,
            traceId,
            now: wallNow,
          });
          return { trigger: lease, proposal };
        });
      } catch (error) {
        console.error(
          `[proactive-worker] 触发器 ${lease.triggerId} (${lease.kind}) 执行失败，已回滚待租约到期重试:`,
          error instanceof Error ? error.message : String(error),
        );
        // 该案已持有失败租约，同案其余触发器待租约到期后统一重试；失败不占用 limit 配额
        break;
      }

      // 只在事务成功提交（触发器确实被消费）时计配额，失败 scope 不吃掉健康案件的配额
      processed += 1;

      if (committedOutcome) {
        results.push(committedOutcome);
        try {
          input.onProposalCreated?.(lease.roomId, committedOutcome.proposal, committedOutcome.trigger);
        } catch (notifyError) {
          console.error(
            `[proactive-worker] 触发器 ${lease.triggerId} 提案已落库，但通知回调失败:`,
            notifyError instanceof Error ? notifyError.message : String(notifyError),
          );
        }
      }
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
      // 4 级内部不得倒挂：已逾期必须高于任意未逾期（未逾期区间 2000..2599，逾期起点 2600）。
      const urgencyScore =
        item.promiseRemainingSec <= 0
          ? 2600 + Math.min(Math.floor(-item.promiseRemainingSec / 60), 300)
          : 2000 + (600 - item.promiseRemainingSec);
      return {
        ...item,
        priorityRank: 4,
        urgencyScore,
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
