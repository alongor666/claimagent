import { getDb } from "../store";
import { readRoomProposals, type ProposalView } from "../core/proposal-engine";
import { compactForGuardrail, hasRepairChoiceNotice, isConcreteRepairRecommendation } from "../core/outbound-filter";
import { createDemoCoreClaimPort } from "../adapters/demo/demo-ports";
import { getJourney, repairPreparationRuleId, singleCaseCurrentStage } from "./journey";
import {
  getRoom, listRoomMessageFeedback, listRoomQuestionResolutions, sanitizeUserTextForStorage,
  stableJsonSha256, verifyStoredMediaSyntheticIntegrity, v5PrivateTextCheck,
} from "./store";
import { getScenarioPack } from "./v3-packs";
import { isInjurySingleCase } from "./v4-injury-case";
import { buildV5Profile } from "./v5-profile";
import type { MessageFeedbackRecord, MessageStandInSource } from "./types";

export type ObservationRoom = { roomId: string; packId: string };
export const retentionMs = 30 * 86400_000;
export const removedV5Text = "（原话已清理）";

const eligibleRoles = new Set(["agent", "adjuster"]);
const sources = ["real", "customer_stand_in", "adjuster_stand_in", "backend_sim", "unknown"] as const;
const sourceOf = (value: unknown): MessageStandInSource =>
  sources.find(source => source === value) ?? "unknown";
const breakdown = () => Object.fromEntries(sources.map(source => [source, 0])) as Record<MessageStandInSource, number>;
const visibleAt = (createdAt: number, asOf: number) => createdAt <= asOf && asOf - createdAt <= retentionMs;

type PrivateTextCheck = ReturnType<typeof v5PrivateTextCheck>;
function safeText(blocked: PrivateTextCheck, input: string, max = 16000): string | null {
  const result = sanitizeUserTextForStorage(input, max);
  return result.ok && !blocked(result.text) ? result.text : null;
}

function disclose(blocked: PrivateTextCheck, text: string, createdAt: number, asOf: number) {
  if (!visibleAt(createdAt, asOf) || text === removedV5Text) {
    return { text: null, redactedReason: "retention_expired" as const };
  }
  const disclosed = safeText(blocked, text);
  return disclosed === null ? { text: null, redactedReason: "content_blocked" as const } : { text: disclosed };
}

export function publicMessageFeedback(record: MessageFeedbackRecord, asOf: number, blocked = v5PrivateTextCheck(record.roomId)) {
  const { sentiment, comment, version, createdAt, updatedAt } = record;
  const disclosure = disclose(blocked, comment, createdAt, asOf);
  return { sentiment, hasComment: Boolean(comment), commentText: disclosure.text || null, version, updatedAt,
    ...(disclosure.redactedReason && { redactedReason: disclosure.redactedReason }) };
}

type MessageRow = { id: string; senderRole: string; source: unknown; kind: string; body: string; media: string; createdAt: number };
function publicRows(roomId: string, asOf: number) {
  return getDb().prepare(`SELECT id, sender_role AS senderRole, sender_stand_in AS source, kind,
    body, media_ids_json AS media, created_at AS createdAt FROM group_messages
    WHERE room_id = ? AND visibility = 'all' AND recalled_at IS NULL AND created_at <= ?
    ORDER BY created_at, rowid`).all(roomId, asOf) as unknown as MessageRow[];
}

export function isMirrorReadableMedia(roomId: string, mediaId: string, asOf: number) {
  return verifyStoredMediaSyntheticIntegrity(roomId, mediaId, undefined, undefined, asOf - retentionMs);
}

function recordFor({ roomId, packId }: ObservationRoom, asOf: number) {
  const room = getRoom(roomId);
  const journey = getJourney(roomId);
  const pack = getScenarioPack(packId);
  if (!room || !journey || !pack) throw new Error("演练记录不完整");
  const messages = publicRows(roomId, asOf);
  const eligible = new Set(messages.filter(message => eligibleRoles.has(message.senderRole)).map(message => message.id));
  const feedback = listRoomMessageFeedback(roomId).filter(item => eligible.has(item.messageId) && item.updatedAt <= asOf);
  const questions = listRoomQuestionResolutions(roomId).filter(question => question.createdAt <= asOf);
  const proposals = readRoomProposals(getDb(), roomId).filter(proposal => proposal.createdAt <= asOf);
  const events = journey.events.filter(event => event.at <= asOf);
  const first = (key: string) => events.find(event => event.key === key)?.at ?? null;
  const repairCandidates = !isInjurySingleCase(journey) && first("photoConfirmed") !== null && first("closed") === null
    ? createDemoCoreClaimPort().listPartnerRepairShops(roomId) : null;
  return { room, journey, messages, eligible, feedback, questions, proposals, first, repairCandidates,
    blocked: v5PrivateTextCheck(roomId) };
}

export function buildMirrorProjection(input: ObservationRoom, batch: string, actor: string, asOf: number, archived = false) {
  const { roomId, packId } = input;
  const data = recordFor(input, asOf);
  const { room, journey, feedback, messages, first, blocked } = data;
  const displayNames: Record<string, string> = { customer: room.customerName,
    adjuster: journey.singleCaseRehearsal ? room.adjusterName : "专属理赔管家",
    agent: journey.singleCaseRehearsal ? "安安 Agent" : "安安", system: "办理进度" };
  const feedbackByMessage = new Map(feedback.map(item => [item.messageId, item]));
  const mediaCache = new Map<string, boolean>();
  const timeline = messages.filter(message => Object.hasOwn(displayNames, message.senderRole)).map(message => {
    const disclosure = archived ? { text: null, redactedReason: "retention_expired" as const }
      : disclose(blocked, message.body, message.createdAt, asOf);
    const ids: unknown = archived ? [] : JSON.parse(message.media);
    const mediaIds = visibleAt(message.createdAt, asOf) && Array.isArray(ids) ? ids.filter((id): id is string => {
      if (typeof id !== "string") return false;
      if (!mediaCache.has(id)) mediaCache.set(id, Boolean(isMirrorReadableMedia(roomId, id, asOf)));
      return mediaCache.get(id) === true;
    }) : [];
    const review = feedbackByMessage.get(message.id);
    return { id: message.id, senderRole: message.senderRole,
      senderDisplayName: safeText(blocked, displayNames[message.senderRole], 80), senderStandIn: sourceOf(message.source),
      kind: message.kind, body: disclosure.text, mediaIds, createdAt: message.createdAt,
      ...(disclosure.redactedReason && { redactedReason: disclosure.redactedReason }),
      feedback: review && !archived ? publicMessageFeedback(review, asOf, blocked) : null };
  });
  const pending = [...data.questions].reverse().find(question => question.resolutionType === "pending");
  const humanAt = first("human");
  const waiting = humanAt !== null && first("humanReply") === null;
  const timer = { mode: waiting ? "waiting" : pending ? "thinking" : "idle",
    sinceAt: waiting ? humanAt : pending?.createdAt ?? null, claimed: Boolean(journey.claimedAdjuster) };
  const intake = journey.intakeMaterials;
  const item = (submitted?: number, verified?: number, rephoto = false) => ({
    status: verified !== undefined ? "confirmed" : rephoto ? "rephoto_needed" : submitted !== undefined ? "submitted" : "missing",
    confirmedAt: verified ?? null,
  });
  const progress = { joined: first("joined") !== null, intakeConfirmed: Boolean(intake?.confirmation),
    panorama: item(intake?.panorama?.submittedAt, intake?.panorama?.confirmedAt),
    closeup: item(intake?.closeup?.submittedAt, intake?.closeup?.confirmedAt, intake?.closeup?.clear === false),
    driverLicense: item(intake?.documents.driver_license?.submittedAt, intake?.documents.driver_license?.verification?.at),
    vehicleLicense: item(intake?.documents.vehicle_license?.submittedAt, intake?.documents.vehicle_license?.verification?.at),
  };
  const stageLabels = ["待入群", "已入群", "首次回应", "查勘确认", "定损处理中", "定损已核准", "已结案"];
  const milestone = first("closed") !== null ? 0
    : first("approved") !== null ? 1
    : (first("assessment") !== null || first("verifyLiability") !== null) ? 2
    : first("photoConfirmed") !== null ? 3
    : first("firstReply") !== null ? 4 : -1;
  const stage = milestone < 0 ? progress.joined ? 2 : 1 : 7 - milestone;
  const proposals = data.proposals.filter(p => p.status === "pending" || p.status === "awaiting_callback")
    .map(({ id, category, hitlLevel, status, intentSummary, createdAt, evidence }) => ({
      id, category, hitlLevel, displayStatus: status, intentSummary: safeText(blocked, intentSummary, 300), createdAt,
      evidence: evidence.map(({ sourceType, title, ref }) => ({
        sourceType, title: safeText(blocked, title, 120), ref: typeof ref === "string" ? safeText(blocked, ref, 80) : null, layer: sourceType === "handbook" ? "handbook" : null,
      })),
    }));
  const internalHints = data.questions.flatMap(question => question.citationRef ? [{
    title: "岗位知识参考", ref: safeText(blocked, question.citationRef, 80),
    topic: safeText(blocked, question.citationTopic ?? "", 80), status: question.resolutionType,
  }] : []);
  const repairPrep = data.repairCandidates === null ? null : {
    status: data.repairCandidates.length ? "ready" : "pending_manual_verify",
    candidateCount: data.repairCandidates.length,
  };
  const packTitle = getScenarioPack(packId)?.title ?? "";
  return {
    asOf, batch, packId, title: safeText(blocked, room.title || packTitle, 200), caseId: room.caseId,
    stage, stageLabel: singleCaseCurrentStage(journey) ??
      (progress.intakeConfirmed ? "收单确认（材料齐备待定损）" : stageLabels[stage - 1]),
    standIn: journey.standIn ?? null, intakeStopEnabled: journey.stopAfterIntakeConfirmation === true,
    intakeConfirmed: progress.intakeConfirmed, intakeConfirmedAt: intake?.confirmation?.at ?? null,
    signature: stableJsonSha256({ batch, actor, roomId }),
    customerPane: { displayName: safeText(blocked, displayNames.customer, 80), messages: timeline, timer, progress },
    staffPane: { displayName: displayNames.adjuster, messages: timeline, timer, progress,
      internalHints: archived ? [] : internalHints, proposals: archived ? [] : proposals,
      ananStatus: journey.claimedAdjuster || room.agentMode === "human_takeover" ? "takeover" : timer.mode,
      caseSummary: { caseId: room.caseId, scenario: journey.scenario, collision: journey.report.collision },
      profileSummary: archived ? [] : buildV5Profile(room, packId, journey.report.collision, journey.events).map(item => ({
        ...item, value: safeText(blocked, item.value, 200) ?? "待核实",
      })), repairPrep: archived ? null : repairPrep,
    },
  };
}

const ratio = (numerator: number, denominator: number) =>
  ({ numerator, denominator, rate: denominator ? numerator / denominator : null });

function elapsed(samples: number[]) {
  const count = samples.length;
  const totalMs = samples.reduce((sum, sample) => sum + sample, 0);
  // 事件乱序是证据错误，不能修剪后输出看似正确的指标。
  if (samples.some(value => value < 0)) throw new Error("交接与回应时间顺序错误");
  return { count, totalMs, avgMs: count ? totalMs / count : null };
}

function confirmsRepairReferral(proposal: ProposalView, body: string, receiptShopIds?: readonly string[]) {
  if (proposal.finalBody !== body || !isConcreteRepairRecommendation(body) || !hasRepairChoiceNotice(body)) return false;
  const shopIds = proposal.bundledActions.find(action => action.type === "schedule_repair_referral")?.params.shopIds;
  if (!Array.isArray(shopIds)) return false;
  const text = compactForGuardrail(body);
  return proposal.evidence.some(item => {
    if (item.sourceType !== "repair_shop" || !item.ref || !shopIds.includes(item.ref) ||
        (receiptShopIds && !receiptShopIds.includes(item.ref))) return false;
    const name = compactForGuardrail(item.title);
    return Boolean(name && text.includes(name));
  });
}

function hasRepairPreparation(row: ReturnType<typeof recordFor>, asOf: number) {
  if (row.journey.stopAfterIntakeConfirmation === undefined) return Boolean(row.repairCandidates?.length);
  const survey = row.journey.events.find(event => event.key === "photoConfirmed" && event.at <= asOf);
  if (!survey) return false;
  const endAt = row.first("closed") ?? asOf;
  const receipt = survey.requestId && getDb().prepare(`
    SELECT json_array_length(detail_json, '$.shopIds') AS shopCount
    FROM group_audit_logs WHERE room_id = ? AND rule_id = ?
      AND created_at BETWEEN ? AND ? AND json_extract(detail_json, '$.surveyRequestId') = ?
      AND length(json_extract(detail_json, '$.catalogVersion')) > 0
      AND json_type(detail_json, '$.shopIds') = 'array'
    ORDER BY created_at, rowid LIMIT 1
  `).get(row.room.id, repairPreparationRuleId, survey.at, endAt, survey.requestId);
  if (receipt) return Number(receipt.shopCount) > 0;
  // 旧案依据当时留存的合成提案复盘，当前待选网点仅用于在途办理展示。
  return row.proposals.some(proposal => {
    if (proposal.caseId !== row.room.caseId || proposal.category !== "repair_referral" ||
        proposal.createdAt < survey.at || proposal.createdAt > endAt) return false;
    const shopIds = proposal.bundledActions.find(action => action.type === "schedule_repair_referral")?.params.shopIds;
    return Array.isArray(shopIds) && proposal.evidence.some(item =>
      item.sourceType === "repair_shop" && item.ref && shopIds.includes(item.ref));
  });
}

export function buildRecap(rooms: ObservationRoom[], batch: string, actor: string, asOf: number, scope: "case" | "batch") {
  const rows = rooms.map(room => ({ ...room, ...recordFor(room, asOf) }));
  const policy = new Map(rows.map(row => [row.roomId, row.blocked]));
  const feedback = rows.flatMap(row => row.feedback).sort((a, b) => b.updatedAt - a.updatedAt);
  const questions = rows.flatMap(row => row.questions).sort((a, b) => b.createdAt - a.createdAt);
  const replies = rows.reduce((sum, row) => sum + row.eligible.size, 0);
  const latestComments = feedback.filter(item => item.comment).flatMap(item => {
    const { commentText, redactedReason, ...view } = publicMessageFeedback(item, asOf, policy.get(item.roomId)!);
    return [{ ...view, messageId: item.messageId, commentText, redactedReason,
      actorStandIn: sourceOf(item.actorStandIn), messageStandIn: sourceOf(item.messageStandIn) }];
  }).slice(0, 20);
  const gaps = questions.filter(question => question.resolutionType === "knowledge_gap_handoff");
  const knowledge = questions.filter(question => question.resolutionType === "knowledge_auto" ||
    question.resolutionType === "knowledge_gap_handoff");
  const direct = rows.flatMap(row => row.questions.filter(question => question.resolutionType === "knowledge_auto" &&
    row.eligible.has(question.replyMessageId ?? "")));
  const gapReasons: Record<string, number> = Object.create(null);
  for (const gap of gaps) gapReasons[gap.reason ?? "unknown"] = (gapReasons[gap.reason ?? "unknown"] ?? 0) + 1;
  const claimTimes: number[] = [];
  const replyTimes: number[] = [];
  const waitingTimes: number[] = [];
  const proposals = { pending: 0, awaiting_callback: 0, approved: 0, edited_and_sent: 0, rejected: 0, expired: 0, total: 0 };
  const repair = { surveyed: 0, prepared: 0, confirmed: 0, executedCount: 0, skippedCount: 0, denominator: rooms.length };
  const messageSources = breakdown();
  const feedbackActors = breakdown();
  const feedbackTargets = breakdown();
  const questionSources = breakdown();
  for (const row of rows) {
    // 与 manager-evidence 口径一致：剔除代演样本，避免混入真人 SLA 耗时分母（ADR 0036）。
    const roomEvents = row.journey.events.filter(event => event.at <= asOf);
    const handoffEvent = roomEvents.find(event => event.key === "human");
    const claimedEvent = roomEvents.find(event => event.key === "humanClaim");
    const repliedEvent = roomEvents.find(event => event.key === "humanReply");
    const isSimulated = row.journey.standIn === "adjuster"
      || Boolean(handoffEvent?.simulatedBy || claimedEvent?.simulatedBy || repliedEvent?.simulatedBy);
    if (handoffEvent && !isSimulated) {
      if (claimedEvent) claimTimes.push(claimedEvent.at - handoffEvent.at);
      if (repliedEvent) replyTimes.push(repliedEvent.at - handoffEvent.at);
      else waitingTimes.push(asOf - handoffEvent.at);
    }
    for (const message of row.messages) if (row.eligible.has(message.id)) messageSources[sourceOf(message.source)]++;
    for (const proposal of row.proposals) { proposals[proposal.status]++; proposals.total++; }
    if (row.first("photoConfirmed") !== null) repair.surveyed++;
    if (hasRepairPreparation(row, asOf)) repair.prepared++;
    const audit = getDb().prepare(`SELECT
      json_extract(detail_json, '$.proposalId') AS proposalId,
      json_extract(detail_json, '$.sentMessageId') AS messageId,
      COALESCE(json_array_length(detail_json, '$.executedBundledActions'), 0) AS executed,
      COALESCE(json_array_length(detail_json, '$.skippedBundledActions'), 0) AS skipped
      FROM group_audit_logs WHERE room_id = ? AND created_at <= ?
        AND rule_id IN ('PROPOSAL_APPROVED','PROPOSAL_EDITED_AND_SENT','PROPOSAL_CALLBACK_CONFIRMED')`).all(row.roomId, asOf);
    const approvedAt = row.first("approved") ?? Infinity;
    const referrals = new Map(row.proposals.filter(p => p.category === "repair_referral" &&
      (p.status === "approved" || p.status === "edited_and_sent") &&
      p.resolvedAt !== null && p.resolvedAt >= approvedAt).map(p => [p.id, p]));
    const sentByAdjuster = new Map(row.messages.filter(message => message.senderRole === "adjuster" && message.createdAt >= approvedAt)
      .map(message => [message.id, message.body]));
    const singleCaseReferral = row.journey.singleCaseDetails?.referral;
    let confirmed = false;
    for (const entry of audit) {
      const proposal = referrals.get(String(entry.proposalId));
      const messageId = String(entry.messageId);
      const body = sentByAdjuster.get(messageId);
      if (!proposal || body === undefined) continue;
      referrals.delete(proposal.id);
      // 历史跳过动作照实保留。正式推修另以实际对客消息和已选网点证明判定。
      repair.executedCount += Number(entry.executed);
      repair.skippedCount += Number(entry.skipped);
      const dedicatedReceipt = !row.journey.singleCaseRehearsal ||
        (singleCaseReferral?.proposalId === proposal.id && singleCaseReferral.messageId === messageId &&
          singleCaseReferral.shopIds.length > 0);
      if (dedicatedReceipt && confirmsRepairReferral(proposal, body, singleCaseReferral?.shopIds)) confirmed = true;
    }
    if (confirmed) repair.confirmed++;
  }
  for (const item of feedback) {
    feedbackActors[sourceOf(item.actorStandIn)]++;
    feedbackTargets[sourceOf(item.messageStandIn)]++;
  }
  const questionTypes: Record<string, number> = Object.create(null);
  for (const question of questions) {
    questionSources[sourceOf(question.actorStandIn)]++;
    questionTypes[question.resolutionType] = (questionTypes[question.resolutionType] ?? 0) + 1;
  }
  return {
    asOf, batch, scope, packs: rooms.map(room => room.packId),
    signature: stableJsonSha256({ batch, actor, rooms }),
    feedbackCoverage: ratio(feedback.length, replies),
    feedbackCounts: { up: feedback.filter(item => item.sentiment === "up").length,
      down: feedback.filter(item => item.sentiment === "down").length,
      comments: feedback.filter(item => item.comment).length, denominator: replies, latestComments },
    knowledgeDirect: ratio(direct.length, knowledge.length),
    knowledgeGaps: { count: gaps.length, denominator: knowledge.length, reasons: gapReasons,
      samples: gaps.slice(0, 20).map(gap => {
        const { text, redactedReason } = disclose(policy.get(gap.roomId)!, gap.questionExcerpt, gap.createdAt, asOf);
        return { messageId: gap.customerMessageId, proposalId: gap.proposalId, eventAt: gap.handoffEventAt,
          reason: gap.reason, questionExcerpt: text, redactedReason, knowledgeSource: gap.knowledgeSource };
      }) },
    claimTime: elapsed(claimTimes), replyTime: elapsed(replyTimes),
    longestWait: { count: waitingTimes.length, maxMs: waitingTimes.length ? Math.max(...waitingTimes) : null },
    proposals, repair, questionTypes, sources: { messages: messageSources,
      feedbackActors, feedbackTargets, questions: questionSources },
  };
}
