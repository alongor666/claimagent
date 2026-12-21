import crypto from "node:crypto";
import { createDemoCoreClaimPort } from "../adapters/demo/demo-ports";
import { openCoreStores } from "../core/ports";
import {
  findProposalResolutionReceipt,
  formatRepairReferralBody,
  generateProposal,
  getActiveRoomProposal,
  getProposalStats,
  getRoomProposal,
  listRoomProposals,
  markProposalPrefilled,
  recordProposalResolutionReceipt,
  REPAIR_REFERRAL_STYLES,
  validateProposalOutbound,
  type ProposalStatsSummary,
  type ProposalView,
  type RepairReferralStyle,
} from "../core/proposal-engine";
import type { QualityReviewSummary } from "../core/quality-judge";
import { HttpClientError } from "../http-hardening";
import { getDb } from "../store";
import {
  currentV5Adjuster, getJourney, isV5AdjusterMember, postSingleCaseProgress, recordProposalReplyInTx, recordSingleCaseReferral,
  reviewJourneyConversation, singleCaseReferralPolicy, singleCaseSettlementStage,
} from "./journey";
import { singleCaseSettlementConflict } from "./v4-single-case";
import { hasArrangement } from "./v3-service";
import { isActiveJourneyTrigger } from "./proactive-bridge";
import {
  appendAuditLog,
  appendMessage,
  containsV5PrivateText,
  sanitizeUserTextForStorage,
  findMessageByTransaction,
  getLatestCustomerMessageId,
  getRoom,
  getRoomSnapshot,
  isMessageVisible,
} from "./store";
import type { GroupMessage } from "./types";

export type ProposalResolutionAction =
  | "approve"
  | "edit_send"
  | "reject"
  | "prefill"
  | "confirm_callback";

export interface ResolveProposalInput {
  roomId: string;
  proposalId: string;
  action: ProposalResolutionAction;
  operatorId: string;
  operatorHash?: string;
  editedBody?: string;
  rejectReason?: string;
  externalMessageId?: string;
  requestId?: string;
}

export interface ResolveProposalOutcome {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
  idempotent?: boolean;
  proposal?: ProposalView;
  sentMessageId?: string;
  executedBundledActions?: string[];
  skippedBundledActions?: string[];
}

function makeCorePort() {
  return createDemoCoreClaimPort();
}

function matchingReferralShops(roomId: string, proposal: ProposalView) {
  const shops = makeCorePort().listPartnerRepairShops(roomId).slice(0, 2);
  const action = proposal.bundledActions.find(item => item.type === "schedule_repair_referral");
  return JSON.stringify(action?.params.shopIds) === JSON.stringify(shops.map(shop => shop.shopId))
    ? shops
    : [];
}

export function previewSingleCaseReferralRewrite(
  roomId: string, actor: string | undefined, proposalId: string, style: Exclude<RepairReferralStyle, "original">,
) {
  if (!getJourney(roomId)?.singleCaseRehearsal) return null;
  const proposal = getRoomProposal(getDb(), roomId, proposalId);
  if (proposal && proposal.category !== "repair_referral") return null;
  if (!actor || actor !== currentV5Adjuster(roomId)) {
    return { ok: false as const, status: 403, error: "正式推修须由当前获授权的理赔管家处置" };
  }
  const policy = singleCaseReferralPolicy(roomId);
  if (!proposal?.singleCaseReferral || proposal.status !== "pending" || !policy?.allowed ||
      proposal.singleCaseReferral.version !== policy.version ||
      proposal.expiresOnMessageId !== getLatestCustomerMessageId(roomId)) {
    return { ok: false as const, status: 409, error: "正式推修提案已变化，请重新核对" };
  }
  const shops = matchingReferralShops(roomId, proposal);
  if (!shops.length) return { ok: false as const, status: 409, error: "本案适配网点已变化，请重新核对" };
  return { ok: true as const, rewritten: formatRepairReferralBody(shops, style) };
}

export function requestSingleCaseReferral(roomId: string, actor: string | undefined, requestId: unknown): ResolveProposalOutcome {
  if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId)) {
    return { ok: false, status: 400, message: "推修请求编号无效" };
  }
  const db = getDb();
  const stores = openCoreStores(db);
  return stores.withTransaction(() => {
    const run = getJourney(roomId);
    const room = getRoom(roomId);
    if (!room || !run?.singleCaseRehearsal || !actor || actor !== currentV5Adjuster(roomId)) {
      return { ok: false, status: 403, message: "仅本场理赔管家可以发起正式推修" };
    }
    const sent = run.singleCaseDetails?.referral;
    if (sent) return { ok: true, status: 200, proposal: getRoomProposal(db, roomId, sent.proposalId) ?? undefined,
      sentMessageId: sent.messageId };
    const corePort = makeCorePort();
    if (!singleCaseReferralPolicy(roomId)?.allowed || !corePort.listPartnerRepairShops(roomId).length) {
      return { ok: false, status: 409, message: "本案尚未核准、已选店、已接管或没有适配的合成网点" };
    }
    const key = `staff-repair:${roomId}:${requestId}`;
    const prior = db.prepare("SELECT event_id FROM domain_events WHERE idempotency_key=?").get(key)?.event_id;
    const eventId = typeof prior === "string" ? prior : `ev_${crypto.randomUUID()}`;
    const latestCustomerMessageId = getLatestCustomerMessageId(roomId);
    if (!prior) stores.domainEvents.append({ eventId, caseId: room.caseId, roomId,
      type: "proposal.staff_repair_requested", source: "adjuster",
      payloadJson: JSON.stringify({ actor, latestCustomerMessageId }), idempotencyKey: key,
      occurredAt: Date.now(), traceId: requestId });
    const proposal = generateProposal(db, { caseId: room.caseId, roomId, triggerEventId: eventId, latestCustomerMessageId,
      customerText: "", corePort, agentMode: room.agentMode, overrideCategory: "repair_referral",
      referralSource: "staff", supersedePending: false, traceId: requestId });
    // #14 客户可见进展播报：当前发起提案只走提案栏，客户侧无气泡；补一条 system 消息。
    // visibility=all，双端共用同一 timeline；重复点击可能带来不同请求号，按同一提案去重。
    postSingleCaseProgress(roomId, "理赔管家正在准备就近合作网点推荐，请稍候。", `single-case-referral-progress:${proposal.id}`);
    return { ok: true, status: 200, proposal };
  });
}

/** 客户发言的领域事件始终记录。开启副驾时与提案同事务提交，重传不会重复生成。 */
export function onCustomerMessageGenerateProposal(message: GroupMessage, proposalEngineEnabled: boolean): ProposalView | null {
  if (message.senderRole !== "customer" || message.recalledAt !== null || !message.body) return null;
  const db = getDb();
  const stores = openCoreStores(db);
  const idemKey = `customer-msg:${message.roomId}:${message.id}`;

  return stores.withTransaction(() => {
    const room = getRoom(message.roomId);
    if (!room) return null;

    const existing = db
      .prepare("SELECT event_id FROM domain_events WHERE idempotency_key = ?")
      .get(idemKey) as { event_id: string } | undefined;
    if (existing) return null;

    const eventId = `ev_${crypto.randomUUID()}`;
    const traceId = crypto.randomUUID();
    const appendResult = stores.domainEvents.append({
      eventId,
      caseId: room.caseId,
      roomId: room.id,
      type: "customer.message",
      source: "customer",
      payloadJson: JSON.stringify({ messageId: message.id, text: message.body }),
      idempotencyKey: idemKey,
      occurredAt: message.createdAt,
      traceId,
    });
    if (appendResult === "duplicate" || !proposalEngineEnabled) return null;

    // 重试可以补齐旧消息事件，但旧消息的提案已失去当前上下文。
    if (getLatestCustomerMessageId(room.id) !== message.id) return null;

    return generateProposal(db, {
      caseId: room.caseId,
      roomId: room.id,
      triggerEventId: eventId,
      latestCustomerMessageId: message.id,
      customerText: message.body,
      corePort: makeCorePort(),
      agentMode: room.agentMode,
      traceId,
    });
  });
}

function checkJourneyPreconditions(roomId: string): { ok: true } | { ok: false; status: number; code: string; message: string } {
  const journey = getJourney(roomId);
  if (!journey) return { ok: true };
  const hasJoined = journey.events.some((e) => e.key === "joined");
  if (!hasJoined) {
    return { ok: false, status: 409, code: "NOT_JOINED", message: "请先接受入群邀请" };
  }
  const hasHuman = journey.events.some((e) => e.key === "human");
  const hasClaim = journey.stopAfterIntakeConfirmation === undefined
    ? journey.events.some((e) => e.key === "humanClaim") : Boolean(journey.claimedAdjuster);
  if (hasHuman && !hasClaim) {
    return {
      ok: false,
      status: 409,
      code: "HUMAN_CLAIM_REQUIRED",
      message: "请先接手群聊，再回复客户",
    };
  }
  return { ok: true };
}

/**
 * 顾问对 L2 提案执行审定（一键采纳 / 微调发送 / 驳回 / 企微回填 / 企微入群回调确认）：
 * - 全量读写放入同一事务，事务内实时读取最新客户消息锚点与接管状态；
 * - 乐观锁判定过期时正常提交事务落盘 expired，再返回 409 PROPOSAL_STALE；
 * - 出站硬门禁拦截在事务外补记审计日志并返回 422；
 * - 企微回调采用 `cb:${roomId}:${proposalId}:${externalMessageId}` 精确幂等键，防止重复回调 409、跨提案谎报或跨群冲突。
 */
export function resolveJourneyProposal(input: ResolveProposalInput): ResolveProposalOutcome {
  const rawRequestId = input.requestId;
  const requestId = typeof rawRequestId === "string" ? rawRequestId.trim() : undefined;
  if (rawRequestId !== undefined && (!requestId || requestId.length > 128 || /[\p{Cc}\p{Cf}]/u.test(requestId))) {
    return { ok: false, status: 400, code: "INVALID_REQUEST_ID", message: "请求编号无效" };
  }
  const db = getDb();
  const stores = openCoreStores(db);
  const now = Date.now();

  const blockedAuditRef: {
    value: {
      roomId: string;
      ruleId: string;
      summary: string;
      detail: Record<string, unknown>;
    } | null;
  } = { value: null };

  const result = stores.withTransaction<ResolveProposalOutcome>(() => {
    const room = getRoom(input.roomId);
    if (!room) {
      return { ok: false, status: 404, code: "ROOM_NOT_FOUND", message: "专项群不存在" };
    }
    const existing = getRoomProposal(db, input.roomId, input.proposalId);
    if (!existing) {
      return { ok: false, status: 404, code: "PROPOSAL_NOT_FOUND", message: "协同提案不存在" };
    }

    const currentMessageId = getLatestCustomerMessageId(input.roomId);
    const journey = getJourney(input.roomId);
    const receiptReceived = Boolean(journey?.events.some((e) => e.key === "receipt"));
    const manualTakeover = room.agentMode === "human_takeover";
    const v5 = journey?.stopAfterIntakeConfirmation !== undefined;
    const human = journey?.events.find(event => event.key === "human");
    const currentAdjuster = v5 ? currentV5Adjuster(input.roomId) : undefined;
    const closed = Boolean(journey?.events.some(event => event.key === "closed"));
    const postTakeoverCopilotReady = Boolean(
      currentAdjuster &&
      journey?.claimedAdjuster === currentAdjuster &&
      human &&
      journey.events.some(event => event.key === "humanReply") &&
      ((journey.report.safe && !journey.report.injury) || journey.events.some(event => event.key === "safety")) &&
      !closed,
    );
    const authorizedAssist = Boolean(currentAdjuster && isV5AdjusterMember(input.roomId, input.operatorHash) &&
      journey?.claimedAdjuster === currentAdjuster && human && existing.handoffEventAt === human.at &&
      existing.handoffOperator === currentAdjuster &&
      (existing.category === "handover" ||
        existing.category === "takeover_assist" ||
        (existing.category === "subrogation" && postTakeoverCopilotReady)) &&
      currentMessageId && existing.expiresOnMessageId === currentMessageId &&
      isMessageVisible(input.roomId, currentMessageId, "customer"));
    const effectiveTakeover = v5 ? manualTakeover && !authorizedAssist : existing.category === "handover" ? false : manualTakeover;
    const injuryMediationSigned = (room.facts.hasInjury || journey?.report.injury)
      ? Boolean(journey?.events.some((e) => e.key === "signMediation"))
      : undefined;
    const dedicatedReferral = Boolean(journey?.singleCaseRehearsal && existing.category === "repair_referral");
    const referral = existing.singleCaseReferral;
    if (dedicatedReferral && input.action !== "reject") {
      if (!currentAdjuster || input.operatorHash !== currentAdjuster) {
        return { ok: false, status: 403, message: "正式推修须由当前获授权的理赔管家处置" };
      }
      const sent = journey?.singleCaseDetails?.referral;
      const extId = input.externalMessageId?.trim();
      const repeatedCallback = input.action === "confirm_callback" && extId && db.prepare(
        "SELECT 1 FROM domain_events WHERE idempotency_key=? AND room_id=?",
      ).get(`cb:${input.roomId}:${existing.id}:${extId}`, input.roomId);
      if (sent?.proposalId === existing.id && (input.action === "approve" ||
        (input.action === "edit_send" && input.editedBody?.trim() === existing.finalBody) || repeatedCallback)) {
        return { ok: true, status: 200, proposal: existing, sentMessageId: sent.messageId };
      }
      const policy = singleCaseReferralPolicy(input.roomId);
      if (!referral || !policy?.allowed || referral.version !== policy.version || sent ||
          existing.expiresOnMessageId !== currentMessageId) {
        return { ok: false, status: 409, code: "PROPOSAL_STALE", message: "核准、网点选择或最近消息已变化，正式推修已失效" };
      }
    }

    const priorReceipt = requestId
      ? findProposalResolutionReceipt(db, input.roomId, existing.id, input.action, requestId)
      : null;
    if (priorReceipt) {
      const samePayload =
        (input.action === "approve" && existing.status === "approved") ||
        (input.action === "edit_send" &&
          (existing.status === "edited_and_sent" || existing.status === "approved") &&
          priorReceipt.editedBody === (input.editedBody ?? "").trim()) ||
        (input.action === "reject" &&
          existing.status === "rejected" &&
          priorReceipt.rejectReason === ((input.rejectReason ?? "顾问驳回").trim() || "顾问驳回")) ||
        (input.action === "confirm_callback" &&
          (existing.status === "approved" || existing.status === "edited_and_sent") &&
          priorReceipt.externalMessageId === (input.externalMessageId ?? "").trim());
      if (samePayload) {
        return {
          ok: true,
          status: 200,
          idempotent: true,
          proposal: existing,
          ...(priorReceipt.sentMessageId ? { sentMessageId: priorReceipt.sentMessageId } : {}),
          ...(priorReceipt.executedBundledActions ? { executedBundledActions: priorReceipt.executedBundledActions } : {}),
          ...(priorReceipt.skippedBundledActions ? { skippedBundledActions: priorReceipt.skippedBundledActions } : {}),
        };
      }
    }
    if (v5 && existing.category === "repair_referral" && (!room.assessmentApproved || closed) &&
        (existing.status === "pending" || existing.status === "awaiting_callback")) {
      stores.agentProposals.review({ proposalId: existing.id, caseId: existing.caseId, roomId: existing.roomId }, {
        currentMessageId, manualTakeover: true, reviewerId: input.operatorId, reviewedAt: now,
        decision: { status: "rejected", rejectReason: "repair_not_available" },
      });
      return { ok: false, status: 409, code: "PROPOSAL_STALE", message: "案件状态已变化，正式推修提案失效" };
    }
    const requiresArrangement = v5 && Boolean(human) && !journey?.events.some(event => event.key === "humanReply");
    const outboundBodyError = (body: string): ResolveProposalOutcome | null => {
      if (singleCaseSettlementConflict(singleCaseSettlementStage(journey), body)) {
        return { ok: false, status: 422, code: "SETTLEMENT_STATUS_MISMATCH",
          message: "对客说明与本案当前理算、核赔或付款回执不一致，请先核对办理进度。" };
      }
      if (dedicatedReferral) {
        const candidates = matchingReferralShops(input.roomId, existing);
        if (!candidates.length || !REPAIR_REFERRAL_STYLES.some(style => body === formatRepairReferralBody(candidates, style))) {
          return { ok: false, status: 422, code: "REPAIR_REFERRAL_BODY_MISMATCH", message: "正式推修正文须与本案适配网点和自主选择说明一致" };
        }
      }
      if (v5) {
        const clean = sanitizeUserTextForStorage(body, 800);
        if (!clean.ok || clean.text !== body || containsV5PrivateText(input.roomId, body)) {
          return { ok: false, status: 400, code: "OUTBOUND_CONTENT_BLOCKED", message: "正文含不可对客披露的内容" };
        }
      }
      return requiresArrangement && !hasArrangement(body)
        ? { ok: false, status: 400, code: "HANDOFF_ARRANGEMENT_REQUIRED", message: "请写明具体事项及下一步处理安排" }
        : null;
    };

    // 1. 驳回（严格受乐观锁保护，若本已过期则落盘 expired 不误计入 rejected）
    if (input.action === "reject") {
      if (existing.status !== "pending" && existing.status !== "awaiting_callback") {
        return {
          ok: false,
          status: 409,
          code: "INVALID_STATE",
          message: `当前提案状态为 ${existing.status}，无法驳回`,
        };
      }
      const reason = (input.rejectReason ?? "顾问驳回").trim() || "顾问驳回";
      const status = stores.agentProposals.review(
        { proposalId: existing.id, caseId: existing.caseId, roomId: existing.roomId },
        {
          currentMessageId,
          manualTakeover: effectiveTakeover,
          reviewerId: input.operatorId,
          reviewedAt: now,
          decision: { status: "rejected", rejectReason: reason },
        },
      );
      if (status === "expired") {
        return {
          ok: false,
          status: 409,
          code: "PROPOSAL_STALE",
          message: "客户已发送新消息或案件已转人工，原提案已过期作废",
          proposal: getRoomProposal(db, input.roomId, existing.id)!,
        };
      }
      if (status !== "rejected") {
        return { ok: false, status: 409, code: "INVALID_STATE", message: "提案状态已变更，请刷新" };
      }
      if (requestId) {
        recordProposalResolutionReceipt(stores, {
          caseId: existing.caseId,
          roomId: existing.roomId,
          occurredAt: now,
          traceId: existing.traceId || requestId,
          receipt: { proposalId: existing.id, action: "reject", requestId, rejectReason: reason },
        });
      }
      appendAuditLog({
        roomId: input.roomId,
        category: "hitl",
        ruleId: "PROPOSAL_REJECTED",
        effect: "rejected",
        summary: `顾问驳回提案（${reason}）`,
        detail: { proposalId: existing.id, operatorId: input.operatorId, rejectReason: reason },
      });
      return { ok: true, status: 200, proposal: getRoomProposal(db, input.roomId, existing.id)! };
    }

    if (existing.status === "pending" || existing.status === "awaiting_callback") {
      const trigger = db.prepare(`
        SELECT payload_json AS payload FROM domain_events
        WHERE event_id = ? AND room_id = ? AND source = 'timer' AND type LIKE 'trigger.%'
      `).get(existing.triggerEventId, input.roomId) as { payload: string } | undefined;
      if (trigger) {
        const source = JSON.parse(trigger.payload) as { kind: string; dedupeKey?: string; workOrderId?: string };
        if (!source.dedupeKey || !isActiveJourneyTrigger({ roomId: input.roomId, ...source, dedupeKey: source.dedupeKey })) {
          stores.agentProposals.review(
            { proposalId: existing.id, caseId: existing.caseId, roomId: existing.roomId },
            {
              currentMessageId: `__trigger_stale__:${existing.triggerEventId}`,
              manualTakeover: false,
              reviewerId: input.operatorId,
              reviewedAt: now,
              decision: { status: "rejected", rejectReason: "trigger_stale" },
            },
          );
          return {
            ok: false, status: 409, code: "PROPOSAL_STALE",
            message: "案件进展已变化，原提案已失效，请刷新查看最新建议。",
            proposal: getRoomProposal(db, input.roomId, existing.id)!,
          };
        }
      }
    }

    // 发客类动作先校验入群与转人工接手前置
    const pre = checkJourneyPreconditions(input.roomId);
    if (!pre.ok) {
      return { ok: false, status: pre.status, code: pre.code, message: pre.message };
    }

    // 2. 企微侧边栏回填等待回调
    if (input.action === "prefill") {
      const hasExplicitEdit = input.editedBody !== undefined;
      const bodyToPrefill = hasExplicitEdit ? input.editedBody!.trim() : existing.suggestedBody.trim();
      const invalid = outboundBodyError(bodyToPrefill);
      if (invalid) return invalid;
      const verdict = validateProposalOutbound(bodyToPrefill, {
        assessmentApproved: room.assessmentApproved,
        receiptReceived,
        category: existing.category,
        enforceV5Referral: v5,
        injuryMediationSigned,
      });
      if (!verdict.allowed) {
        blockedAuditRef.value = {
          roomId: input.roomId,
          ruleId: verdict.ruleIds[0] ?? "PROPOSAL_OUTBOUND_BLOCKED",
          summary: verdict.notes.join("；"),
          detail: { proposalId: existing.id, action: "prefill", ruleIds: verdict.ruleIds },
        };
        return {
          ok: false,
          status: 422,
          code: verdict.ruleIds[0] ?? "OUTBOUND_BLOCKED",
          message: verdict.notes.join("；"),
        };
      }

      const res = markProposalPrefilled(db, {
        roomId: input.roomId,
        proposalId: existing.id,
        finalBody: bodyToPrefill,
        operatorId: input.operatorId,
        readLiveState: () => ({ currentMessageId, manualTakeover: effectiveTakeover }),
        now,
      });
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          code: res.code,
          message: res.message,
          proposal: getRoomProposal(db, input.roomId, existing.id) ?? undefined,
        };
      }
      if (requestId && !priorReceipt) {
        recordProposalResolutionReceipt(stores, {
          caseId: existing.caseId,
          roomId: existing.roomId,
          occurredAt: now,
          traceId: existing.traceId || requestId,
          receipt: { proposalId: existing.id, action: "prefill", requestId, editedBody: bodyToPrefill },
        });
      }
      return { ok: true, status: 200, ...(priorReceipt ? { idempotent: true } : {}), proposal: res.proposal };
    }

    // 3. 企微入群回调确认（强幂等 + 跨提案防碰撞 + 强制复验出站硬门禁）
    if (input.action === "confirm_callback") {
      const extId = (input.externalMessageId ?? "").trim();
      if (!extId) {
        return {
          ok: false,
          status: 400,
          code: "MISSING_EXTERNAL_MESSAGE_ID",
          message: "缺少企微入群回调外部消息编号 externalMessageId",
        };
      }
      const cbKey = `cb:${input.roomId}:${existing.id}:${extId}`;

      // 优先检查本提案是否已由同一 externalMessageId 完成回调（重复重投严格幂等返回 200）
      if (existing.status === "approved" || existing.status === "edited_and_sent") {
        const doneEvent = db
          .prepare("SELECT event_id FROM domain_events WHERE idempotency_key = ?")
          .get(cbKey) as { event_id: string } | undefined;
        if (doneEvent) {
          const syncedMsg = findMessageByTransaction(input.roomId, "adjuster", cbKey);
          return {
            ok: true,
            status: 200,
            proposal: existing,
            sentMessageId: syncedMsg?.id,
          };
        }
        return {
          ok: false,
          status: 409,
          code: "INVALID_STATE",
          message: `当前提案已完成（${existing.status}），无法重复确认不同外部消息编号`,
        };
      }

      if (existing.status !== "awaiting_callback") {
        return {
          ok: false,
          status: 409,
          code: "INVALID_STATE",
          message: "仅处于等待企微入群回调状态的提案允许回调确认",
        };
      }

      // 防止同一 externalMessageId 被同群其他提案冒用
      const otherUsed = db
        .prepare(
          `SELECT json_extract(payload_json, '$.proposalId') AS pid
           FROM domain_events
           WHERE room_id = ? AND type = 'proposal.callback_confirmed'
             AND json_extract(payload_json, '$.externalMessageId') = ?`,
        )
        .get(input.roomId, extId) as { pid?: string } | undefined;
      if (otherUsed?.pid && otherUsed.pid !== existing.id) {
        return {
          ok: false,
          status: 409,
          code: "DUPLICATE_EXTERNAL_MESSAGE_ID",
          message: "该外部消息编号已用于确认其他提案，禁止跨提案复用",
        };
      }

      const finalBody = (existing.finalBody ?? existing.suggestedBody).trim();
      const invalid = outboundBodyError(finalBody);
      if (invalid) return invalid;
      const verdict = validateProposalOutbound(finalBody, {
        assessmentApproved: room.assessmentApproved,
        receiptReceived,
        category: existing.category,
        enforceV5Referral: v5,
        injuryMediationSigned,
      });
      if (!verdict.allowed) {
        blockedAuditRef.value = {
          roomId: input.roomId,
          ruleId: verdict.ruleIds[0] ?? "PROPOSAL_OUTBOUND_BLOCKED",
          summary: verdict.notes.join("；"),
          detail: { proposalId: existing.id, action: "confirm_callback", ruleIds: verdict.ruleIds },
        };
        return {
          ok: false,
          status: 422,
          code: verdict.ruleIds[0] ?? "OUTBOUND_BLOCKED",
          message: verdict.notes.join("；"),
        };
      }

      const reviewStatus = stores.agentProposals.review(
        { proposalId: existing.id, caseId: existing.caseId, roomId: existing.roomId },
        {
          currentMessageId,
          manualTakeover: effectiveTakeover,
          reviewerId: input.operatorId,
          reviewedAt: now,
          decision: { status: "approved", finalBody },
        },
      );
      if (reviewStatus === "expired") {
        return {
          ok: false,
          status: 409,
          code: "PROPOSAL_STALE",
          message: "回调确认前客户已发送新消息或案件状态变化，原提案已过期作废",
          proposal: getRoomProposal(db, input.roomId, existing.id)!,
        };
      }
      if (reviewStatus !== "approved") {
        return { ok: false, status: 409, code: "INVALID_STATE", message: "提案状态已变更" };
      }

      stores.domainEvents.append({
        eventId: `ev_${crypto.randomUUID()}`,
        caseId: existing.caseId,
        roomId: existing.roomId,
        type: "proposal.callback_confirmed",
        source: "channel_callback",
        payloadJson: JSON.stringify({ proposalId: existing.id, externalMessageId: extId }),
        idempotencyKey: cbKey,
        occurredAt: now,
        traceId: existing.traceId || crypto.randomUUID(),
      });

      const { message: synced } = appendMessage({
        roomId: input.roomId,
        clientTxnId: cbKey,
        senderRole: "adjuster",
        senderStandIn: v5 ? "real" : undefined,
        senderName: input.operatorId || "专属理赔顾问",
        visibility: "all",
        body: finalBody,
      });

      recordProposalReplyInTx(input.roomId, finalBody, synced.id, existing.expiresOnMessageId, {
        id: existing.id,
        category: existing.category,
      });
      const executed: string[] = [];
      const skipped: string[] = [];
      runBundledActions(existing, input.operatorId, executed, skipped);
      if (dedicatedReferral && referral) {
        if (skipped.length) throw new HttpClientError(409, "合成网点跟进登记失败，推荐未发送");
        recordSingleCaseReferral(input.roomId, { ...referral, proposalId: existing.id, messageId: synced.id,
          shopIds: makeCorePort().listPartnerRepairShops(input.roomId).slice(0, 2).map(shop => shop.shopId) });
      }
      if (requestId) {
        recordProposalResolutionReceipt(stores, {
          caseId: existing.caseId,
          roomId: existing.roomId,
          occurredAt: now,
          traceId: existing.traceId || requestId,
          receipt: {
            proposalId: existing.id,
            action: "confirm_callback",
            requestId,
            externalMessageId: extId,
            sentMessageId: synced.id,
            executedBundledActions: executed,
            skippedBundledActions: skipped,
          },
        });
      }
      appendAuditLog({
        roomId: input.roomId,
        category: "hitl",
        ruleId: "PROPOSAL_CALLBACK_CONFIRMED",
        effect: "approved",
        summary: "企微入群回调确认提案并完成原子同步",
        detail: {
          proposalId: existing.id,
          externalMessageId: extId,
          sentMessageId: synced.id,
          executedBundledActions: executed,
          skippedBundledActions: skipped,
        },
      });
      return {
        ok: true,
        status: 200,
        proposal: getRoomProposal(db, input.roomId, existing.id)!,
        sentMessageId: synced.id,
        executedBundledActions: executed,
        skippedBundledActions: skipped,
      };
    }

    // 4. approve（严格发送原建议正文） / edit_send（严格校验非空微调正文）
    if (existing.status !== "pending") {
      return {
        ok: false,
        status: 409,
        code: "INVALID_STATE",
        message: `当前提案状态为 ${existing.status}，无法直接发送`,
      };
    }
    const finalBody =
      input.action === "edit_send"
        ? (input.editedBody ?? "").trim()
        : existing.suggestedBody.trim();
    const invalid = outboundBodyError(finalBody);
    if (invalid) return invalid;

    const verdict = validateProposalOutbound(finalBody, {
      assessmentApproved: room.assessmentApproved,
      receiptReceived,
      category: existing.category,
      enforceV5Referral: v5,
      injuryMediationSigned,
    });
    if (!verdict.allowed) {
      blockedAuditRef.value = {
        roomId: input.roomId,
        ruleId: verdict.ruleIds[0] ?? "PROPOSAL_OUTBOUND_BLOCKED",
        summary: verdict.notes.join("；"),
        detail: { proposalId: existing.id, action: input.action, ruleIds: verdict.ruleIds },
      };
      return {
        ok: false,
        status: 422,
        code: verdict.ruleIds[0] ?? "OUTBOUND_BLOCKED",
        message: verdict.notes.join("；"),
      };
    }

    const reviewStatus = stores.agentProposals.review(
      { proposalId: existing.id, caseId: existing.caseId, roomId: existing.roomId },
      {
        currentMessageId,
        manualTakeover: effectiveTakeover,
        reviewerId: input.operatorId,
        reviewedAt: now,
        decision: { status: "approved", finalBody },
      },
    );
    if (reviewStatus === "expired") {
      return {
        ok: false,
        status: 409,
        code: "PROPOSAL_STALE",
        message: "客户已发送新消息或案件已转人工，原提案已过期作废，请刷新查看最新建议",
        proposal: getRoomProposal(db, input.roomId, existing.id)!,
      };
    }
    if (reviewStatus !== "approved") {
      return { ok: false, status: 409, code: "INVALID_STATE", message: "提案已被处理，请刷新" };
    }

    const { message: sent } = appendMessage({
      roomId: input.roomId,
      clientTxnId: `prop-send:${existing.id}`,
      senderRole: "adjuster",
      senderStandIn: v5 ? "real" : undefined,
      senderName: input.operatorId || "专属理赔顾问",
      visibility: "all",
      body: finalBody,
    });

    recordProposalReplyInTx(input.roomId, finalBody, sent.id, existing.expiresOnMessageId, {
      id: existing.id,
      category: existing.category,
    });
    const executed: string[] = [];
    const skipped: string[] = [];
    runBundledActions(existing, input.operatorId, executed, skipped);
    if (dedicatedReferral && referral) {
      if (skipped.length) throw new HttpClientError(409, "合成网点跟进登记失败，推荐未发送");
      recordSingleCaseReferral(input.roomId, { ...referral, proposalId: existing.id, messageId: sent.id,
        shopIds: makeCorePort().listPartnerRepairShops(input.roomId).slice(0, 2).map(shop => shop.shopId) });
    }

    if (requestId) {
      recordProposalResolutionReceipt(stores, {
        caseId: existing.caseId,
        roomId: existing.roomId,
        occurredAt: now,
        traceId: existing.traceId || requestId,
        receipt: {
          proposalId: existing.id,
          action: input.action,
          requestId,
          ...(input.action === "edit_send" ? { editedBody: finalBody } : {}),
          sentMessageId: sent.id,
          executedBundledActions: executed,
          skippedBundledActions: skipped,
        },
      });
    }

    const edited = finalBody !== existing.suggestedBody;
    appendAuditLog({
      roomId: input.roomId,
      category: "hitl",
      ruleId: edited ? "PROPOSAL_EDITED_AND_SENT" : "PROPOSAL_APPROVED",
      effect: edited ? "edited_and_sent" : "approved",
      summary: edited ? "顾问微调后发送提案" : "顾问一键采纳提案并发送",
      detail: {
        proposalId: existing.id,
        sentMessageId: sent.id,
        executedBundledActions: executed,
        skippedBundledActions: skipped,
      },
    });

    return {
      ok: true,
      status: 200,
      proposal: getRoomProposal(db, input.roomId, existing.id)!,
      sentMessageId: sent.id,
      executedBundledActions: executed,
      skippedBundledActions: skipped,
    };
  });

  if (blockedAuditRef.value) {
    appendAuditLog({
      roomId: blockedAuditRef.value.roomId,
      category: "outbound_filter",
      ruleId: blockedAuditRef.value.ruleId,
      effect: "blocked",
      summary: blockedAuditRef.value.summary,
      detail: blockedAuditRef.value.detail,
    });
  }

  return result;
}

function runBundledActions(
  proposal: ProposalView,
  operatorId: string,
  executed: string[],
  skipped: string[],
): void {
  const corePort = makeCorePort();
  for (const action of proposal.bundledActions) {
    const receipt = corePort.executeAction({
      roomId: proposal.roomId,
      caseId: proposal.caseId,
      kind: action.type,
      operatorId,
      params: action.params,
    });
    if (receipt.ok && !receipt.skipped) {
      executed.push(`${action.type}: ${receipt.detail}`);
    } else {
      skipped.push(`${action.type}: ${receipt.detail}`);
    }
  }
}

export function getAdjusterProposalReceipt(roomId: string, proposalId: string): {
  proposal: ProposalView;
  sentMessageId: string | null;
} | null {
  const db = getDb();
  const proposal = getRoomProposal(db, roomId, proposalId);
  if (!proposal) return null;
  const audit = db.prepare(`
    SELECT json_extract(detail_json, '$.sentMessageId') AS sentMessageId,
      json_extract(detail_json, '$.externalMessageId') AS externalMessageId
    FROM group_audit_logs
    WHERE room_id = ? AND json_extract(detail_json, '$.proposalId') = ?
      AND rule_id IN ('PROPOSAL_APPROVED', 'PROPOSAL_EDITED_AND_SENT', 'PROPOSAL_CALLBACK_CONFIRMED')
    ORDER BY created_at DESC, rowid DESC LIMIT 1
  `).get(roomId, proposalId);
  if (typeof audit?.sentMessageId === "string") return { proposal, sentMessageId: audit.sentMessageId };
  // 兼容原先只在审计中记录外部消息编号的回调。
  const sentMessageId = typeof audit?.externalMessageId === "string"
    ? findMessageByTransaction(roomId, "adjuster", `cb:${roomId}:${proposalId}:${audit.externalMessageId}`)?.id
    : undefined;
  return { proposal, sentMessageId: sentMessageId ?? null };
}

export function getAdjusterProposalsPayload(roomId: string): {
  proposals: ProposalView[];
  activeProposal: ProposalView | null;
  proposalStats: ProposalStatsSummary;
} {
  const db = getDb();
  const proposals = listRoomProposals(db, roomId, 20);
  const activeProposal =
    proposals.find((p) => p.status === "pending" || p.status === "awaiting_callback")
    ?? getActiveRoomProposal(db, roomId);
  const proposalStats = getProposalStats(db, roomId);
  return { proposals, activeProposal, proposalStats };
}

export function buildJourneyQualityReview(roomId: string): QualityReviewSummary | null {
  const snap = getRoomSnapshot(roomId, "adjuster");
  if (!snap) return null;
  return reviewJourneyConversation(roomId, snap.messages, getJourney(roomId));
}
