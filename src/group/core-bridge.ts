import crypto from "node:crypto";
import { createDemoCoreClaimPort } from "../adapters/demo/demo-ports";
import { openCoreStores } from "../core/ports";
import {
  generateProposal,
  getProposalStats,
  getRoomProposal,
  listRoomProposals,
  markProposalPrefilled,
  validateProposalOutbound,
  type ProposalStatsSummary,
  type ProposalView,
} from "../core/proposal-engine";
import { reviewRoomConversation, type QualityReviewSummary } from "../core/quality-judge";
import { getDb } from "../store";
import { getJourney } from "./journey";
import {
  appendAuditLog,
  appendMessage,
  findMessageByTransaction,
  getRoom,
  getRoomSnapshot,
} from "./store";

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
  editedBody?: string;
  rejectReason?: string;
  externalMessageId?: string;
}

export interface ResolveProposalOutcome {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
  proposal?: ProposalView;
  sentMessageId?: string;
  executedBundledActions?: string[];
  skippedBundledActions?: string[];
}

function getLatestCustomerMessageId(roomId: string): string | null {
  const snap = getRoomSnapshot(roomId, "adjuster");
  if (!snap) return null;
  for (let i = snap.messages.length - 1; i >= 0; i -= 1) {
    if (snap.messages[i].senderRole === "customer") return snap.messages[i].id;
  }
  return null;
}

function makeCorePort() {
  return createDemoCoreClaimPort();
}

/** 客户在专项群发言后，按幂等键写入领域事件并生成 L2 协同提案（重传不刷新旧提案）。 */
export function onCustomerMessageGenerateProposal(input: {
  roomId: string;
  messageId: string;
  customerText: string;
  occurredAt?: number;
}): ProposalView | null {
  const room = getRoom(input.roomId);
  if (!room) return null;
  const db = getDb();
  const stores = openCoreStores(db);
  const now = input.occurredAt ?? Date.now();
  const eventId = `ev_${crypto.randomUUID()}`;
  const traceId = crypto.randomUUID();
  const idemKey = `customer-msg:${input.roomId}:${input.messageId}`;

  const existing = db
    .prepare("SELECT event_id FROM domain_events WHERE idempotency_key = ?")
    .get(idemKey) as { event_id: string } | undefined;
  if (existing) return null;

  const appendResult = stores.domainEvents.append({
    eventId,
    caseId: room.caseId,
    roomId: room.id,
    type: "customer.message",
    source: "customer",
    payloadJson: JSON.stringify({ messageId: input.messageId, text: input.customerText }),
    idempotencyKey: idemKey,
    occurredAt: now,
    traceId,
  });
  if (appendResult === "duplicate") return null;

  return generateProposal(db, {
    caseId: room.caseId,
    roomId: room.id,
    triggerEventId: eventId,
    latestCustomerMessageId: input.messageId,
    customerText: input.customerText,
    corePort: makeCorePort(),
    agentMode: room.agentMode,
    traceId,
    now,
  });
}

/** 顾问对 L2 提案执行审定（一键采纳 / 微调发送 / 驳回 / 企微回填 / 企微入群回调确认）。 */
export function resolveJourneyProposal(input: ResolveProposalInput): ResolveProposalOutcome {
  const room = getRoom(input.roomId);
  if (!room) {
    return { ok: false, status: 404, code: "ROOM_NOT_FOUND", message: "专项群不存在" };
  }

  const db = getDb();
  const stores = openCoreStores(db);
  const existing = getRoomProposal(db, input.roomId, input.proposalId);
  if (!existing) {
    return { ok: false, status: 404, code: "PROPOSAL_NOT_FOUND", message: "协同提案不存在" };
  }

  const currentMessageId = getLatestCustomerMessageId(input.roomId);
  const journey = getJourney(input.roomId);
  const receiptReceived = Boolean(journey?.events.some((e) => e.key === "receipt"));
  const manualTakeover = room.agentMode === "human_takeover";
  const effectiveTakeover = existing.category === "handover" ? false : manualTakeover;
  const now = Date.now();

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
        currentMessageId: existing.expiresOnMessageId,
        manualTakeover: false,
        reviewerId: input.operatorId,
        reviewedAt: now,
        decision: { status: "rejected", rejectReason: reason },
      },
    );
    if (!status) {
      return { ok: false, status: 409, code: "INVALID_STATE", message: "提案状态已变更，请刷新" };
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

  if (input.action === "prefill") {
    const bodyToPrefill = (input.editedBody?.trim() || existing.suggestedBody).trim();
    const verdict = validateProposalOutbound(bodyToPrefill, {
      assessmentApproved: room.assessmentApproved,
      receiptReceived,
      category: existing.category,
    });
    if (!verdict.allowed) {
      appendAuditLog({
        roomId: input.roomId,
        category: "outbound_filter",
        ruleId: verdict.ruleIds[0] ?? "PROPOSAL_OUTBOUND_BLOCKED",
        effect: "blocked",
        summary: verdict.notes.join("；"),
        detail: { proposalId: existing.id, action: "prefill", ruleIds: verdict.ruleIds },
      });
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
      currentMessageId,
      manualTakeover: effectiveTakeover,
      now,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, code: res.code, message: res.message };
    }
    return { ok: true, status: 200, proposal: res.proposal };
  }

  if (input.action === "confirm_callback") {
    if (existing.status !== "awaiting_callback") {
      return {
        ok: false,
        status: 409,
        code: "INVALID_STATE",
        message: "仅处于等待企微入群回调状态的提案允许回调确认",
      };
    }
    const extId = (input.externalMessageId ?? "").trim();
    if (!extId) {
      return {
        ok: false,
        status: 400,
        code: "MISSING_EXTERNAL_MESSAGE_ID",
        message: "缺少企微入群回调外部消息编号 externalMessageId",
      };
    }
    const finalBody = (existing.finalBody ?? existing.suggestedBody).trim();
    const cbKey = `cb:${extId}`;

    // 若同一外部消息编号已回调入账，直接幂等返回
    const existingSync = findMessageByTransaction(input.roomId, "adjuster", cbKey);
    if (existingSync) {
      return {
        ok: true,
        status: 200,
        proposal: getRoomProposal(db, input.roomId, existing.id)!,
        sentMessageId: existingSync.id,
      };
    }

    const executed: string[] = [];
    const skipped: string[] = [];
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

    // 企微回调仅做本地记录幂等同步，不二次外发外部群消息
    const { message: synced } = appendMessage({
      roomId: input.roomId,
      clientTxnId: cbKey,
      senderRole: "adjuster",
      senderName: input.operatorId || "专属理赔顾问",
      visibility: "all",
      body: finalBody,
    });

    runBundledActions(existing, input.operatorId, executed, skipped);
    appendAuditLog({
      roomId: input.roomId,
      category: "hitl",
      ruleId: "PROPOSAL_CALLBACK_CONFIRMED",
      effect: "approved",
      summary: "企微入群回调确认提案并完成原子同步",
      detail: {
        proposalId: existing.id,
        externalMessageId: extId,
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

  // approve / edit_send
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
      : (input.editedBody?.trim() || existing.suggestedBody).trim();

  const verdict = validateProposalOutbound(finalBody, {
    assessmentApproved: room.assessmentApproved,
    receiptReceived,
    category: existing.category,
  });
  if (!verdict.allowed) {
    // 拦截审计落盘在事务之外，确保 422 拒绝时仍有完整合规审计记录
    appendAuditLog({
      roomId: input.roomId,
      category: "outbound_filter",
      ruleId: verdict.ruleIds[0] ?? "PROPOSAL_OUTBOUND_BLOCKED",
      effect: "blocked",
      summary: verdict.notes.join("；"),
      detail: { proposalId: existing.id, action: input.action, ruleIds: verdict.ruleIds },
    });
    return {
      ok: false,
      status: 422,
      code: verdict.ruleIds[0] ?? "OUTBOUND_BLOCKED",
      message: verdict.notes.join("；"),
    };
  }

  // 先在主干 agent_proposals 执行原子乐观锁裁定（过期时直接落盘 expired，不被业务回滚抹除）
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
    senderName: input.operatorId || "专属理赔顾问",
    visibility: "all",
    body: finalBody,
  });

  const executed: string[] = [];
  const skipped: string[] = [];
  runBundledActions(existing, input.operatorId, executed, skipped);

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

export function getAdjusterProposalsPayload(roomId: string): {
  proposals: ProposalView[];
  activeProposal: ProposalView | null;
  proposalStats: ProposalStatsSummary;
} {
  const db = getDb();
  const proposals = listRoomProposals(db, roomId, 20);
  const activeProposal =
    proposals.find((p) => p.status === "pending" || p.status === "awaiting_callback") ?? null;
  const proposalStats = getProposalStats(db, roomId);
  return { proposals, activeProposal, proposalStats };
}

export function buildJourneyQualityReview(roomId: string): QualityReviewSummary | null {
  const snap = getRoomSnapshot(roomId, "adjuster");
  if (!snap) return null;
  const journey = getJourney(roomId);
  const receiptReceived = Boolean(journey?.events.some((e) => e.key === "receipt"));
  return reviewRoomConversation({
    roomId,
    messages: snap.messages.map((m) => ({
      id: m.id,
      senderRole: m.senderRole,
      visibility: m.visibility,
      body: m.body,
    })),
    receiptReceived,
  });
}
