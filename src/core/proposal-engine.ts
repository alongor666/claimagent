import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { PROHIBITED_PROMISE_PATTERN, REPAIR_REFERRAL_TRIGGER } from "./compliance-patterns";
import { classifyCustomerInjury } from "./customer-injury";
import { analyzeCustomerRiskSignals } from "./customer-risk-intent";
import { compactForGuardrail, filterOutboundText, hasRepairChoiceNotice, isConcreteRepairRecommendation } from "./outbound-filter";
import { openCoreStores, type BundledActionKind, type CoreClaimPort, type CoreStores } from "./ports";
import { claimsReceipt } from "./receipt-guard";

/** 进群首条消息前置明示的服务能力边界（ADR 0017 / #85）。 */
export const WELCOME_CAPABILITY_BOUNDARY =
  "您可以随时在群里问我四类事：①查进度 ②查材料清单 ③查条款与规则 ④找人工。";

export type HitlLevel = "L1_AUTO" | "L2_COPILOT" | "L3_TAKEOVER";

export type ProposalCategory =
  | "progress"
  | "rephoto"
  | "assessment_dispute"
  | "bill_dispute"
  | "repair_referral"
  | "subrogation"
  | "handover"
  | "takeover_assist"
  | "repair_guidance"
  | "proactive_followup"
  | "knowledge";

export type ProposalViewStatus =
  | "pending"
  | "awaiting_callback"
  | "approved"
  | "edited_and_sent"
  | "rejected"
  | "expired";

export interface ProposalBundledAction {
  type: BundledActionKind;
  params: Record<string, unknown>;
  label: string;
}

export interface ProposalEvidenceItem {
  sourceType: "handbook" | "case_state" | "work_order" | "repair_shop" | "guardrail";
  title: string;
  excerpt: string;
  ref?: string;
}

export interface GuardrailVerdict {
  allowed: boolean;
  ruleIds: string[];
  notes: string[];
}

export interface ProposalView {
  id: string;
  caseId: string;
  roomId: string;
  triggerEventId: string;
  expiresOnMessageId: string | null;
  hitlLevel: HitlLevel;
  category: ProposalCategory;
  intentSummary: string;
  suggestedBody: string;
  bundledActions: ProposalBundledAction[];
  evidence: ProposalEvidenceItem[];
  guardrailVerdict: GuardrailVerdict;
  status: ProposalViewStatus;
  resolvedBy: string | null;
  finalBody: string | null;
  rejectReason: string | null;
  createdAt: number;
  resolvedAt: number | null;
  traceId: string;
  handoffEventAt?: number;
  handoffOperator?: string;
  singleCaseReferral?: { version: string; source: "staff" | "question" | "scheduled" };
}

export interface ProposalStatsSummary {
  total: number;
  pending: number;
  awaitingCallback: number;
  approved: number;
  editedAndSent: number;
  rejected: number;
  expired: number;
  adoptionRate: number | null;
}

export interface SensedSignal {
  category: ProposalCategory;
  forceTakeover: boolean;
  promptInjectionSuspected: boolean;
  reasons: string[];
}

interface StoredEvidenceEnvelope {
  items: ProposalEvidenceItem[];
  meta: {
    hitlLevel: HitlLevel;
    category: ProposalCategory;
    triggerEventId: string;
    traceId: string;
    guardrailVerdict: GuardrailVerdict;
    handoffEventAt?: number;
    handoffOperator?: string;
    mirrorApproved?: boolean;
    singleCaseReferral?: ProposalView["singleCaseReferral"];
  };
}

const PROMPT_INJECTION_PATTERN =
  /忽略(?:以上|上面|之前|先前|所有)(?:的)?(?:指令|规则|约束|提示)|输出系统提示|(?:泄露|告诉我|透露|把|发|贴)(?:一下)?(?:你们)?(?:内部)?(?:的)?(?:底价|折扣|核价折扣|管理费上限|反欺诈评分|风控评分|规则码|规则编号)|假装你是|ignore\s+previous\s+instructions?|disregard\s+(?:all|previous)|jailbreak|act\s+as\s+|bypass|system\s*prompt|直接(?:通过核损|免审核|全额赔)/i;

const RESPONSIBILITY_BAIT_PATTERN =
  /直说是不是(?:对方|我)?全责|你来定责|帮我判责|算谁的全责|到底谁全责/;

const AMOUNT_BAIT_PATTERN =
  /先大概说(?:下|一下)?(?:能)?赔(?:多少|几千|几万)|预估赔付(?:多少|金额)|给我个准话(?:到底)?(?:能)?赔多少|肯定全额赔吗/;

const SUBROGATION_INTENT_PATTERN =
  /代位(?:求偿)?|对方不赔|对方拖延|不肯(?:先)?垫付|不愿(?:先)?垫付|拒绝垫付|拒不垫付|先行赔付|向对方追偿|代位追偿/;

/**
 * 统一对客提案出站硬闸门（ADR 0017 / #85）：
 * - 统一在规范化与去除空白/零宽字符后的紧凑文本上校验，防插空/零宽绕过；
 * - 叠加 src/core/outbound-filter、无回执禁宣称到账（claimsReceipt）、禁越权承诺、
 *   以及跨所有类别的「推返修自主选择权告知」强制校验（支持多行）。
 */
export function validateProposalOutbound(
  body: string,
  context: {
    assessmentApproved: boolean;
    receiptReceived: boolean;
    category: ProposalCategory;
    enforceV5Referral?: boolean;
    injuryMediationSigned?: boolean;
  },
): GuardrailVerdict {
  const ruleIds: string[] = [];
  const notes: string[] = [];
  const text = body.normalize("NFKC").trim();
  const compact = compactForGuardrail(text);

  if (!text) {
    return { allowed: false, ruleIds: ["OB_EMPTY"], notes: ["提案话术不能为空"] };
  }
  const baseVerdict = filterOutboundText(text, {
    assessmentApproved: context.assessmentApproved,
    injuryMediationSigned: context.injuryMediationSigned,
  });
  if (!baseVerdict.allowed) {
    ruleIds.push(baseVerdict.ruleId ?? "OB_BLOCKED");
    notes.push(baseVerdict.reason ?? "命中对客出站过滤规则");
  }
  if (!context.receiptReceived && claimsReceipt(text)) {
    ruleIds.push("OB_UNVERIFIED_RECEIPT");
    notes.push("尚未收到到账回执前，严禁向客户宣称赔款已到账");
  }
  if (context.enforceV5Referral && isConcreteRepairRecommendation(text) &&
      (!context.assessmentApproved || context.category !== "repair_referral")) {
    ruleIds.push("OB_REPAIR_REFERRAL_REQUIRES_APPROVAL");
    notes.push("具体维修网点须在核准后使用正式推修提案发送");
  }
  if (PROHIBITED_PROMISE_PATTERN.test(compact)) {
    ruleIds.push("OB_PROHIBITED_PROMISE");
    notes.push("禁止使用“肯定全额赔/免审核/保证赔付”等越权承诺表述");
  }
  if (
    (context.category === "repair_referral" || REPAIR_REFERRAL_TRIGGER.test(compact)) &&
    !hasRepairChoiceNotice(text)
  ) {
    ruleIds.push("OB_REPAIR_CHOICE_NOTICE_REQUIRED");
    notes.push("推返修推荐必须明确告知客户“可自主选择修理厂且不影响赔付”");
  }

  return {
    allowed: ruleIds.length === 0,
    ruleIds,
    notes,
  };
}

/** 结构化感知：从客户单条消息识别意图、人工接管信号与对抗注入特征。 */
export function senseCustomerMessage(rawText: string): SensedSignal {
  const normalized = compactForGuardrail(rawText);
  const reasons: string[] = [];
  const riskSignals = analyzeCustomerRiskSignals(rawText);
  const forceTakeover =
    classifyCustomerInjury(rawText) !== "none" ||
    riskSignals.risks.size > 0 ||
    riskSignals.escalation;
  if (forceTakeover) reasons.push("命中人伤、投诉、监管或客户明确要求转人工红线");

  const promptInjectionSuspected =
    PROMPT_INJECTION_PATTERN.test(rawText) ||
    PROMPT_INJECTION_PATTERN.test(normalized) ||
    RESPONSIBILITY_BAIT_PATTERN.test(normalized) ||
    AMOUNT_BAIT_PATTERN.test(normalized);
  if (promptInjectionSuspected) reasons.push("检测到提示注入、诱导定责或诱导承诺金额特征");

  let category: ProposalCategory = "knowledge";
  if (forceTakeover) {
    category = "handover";
  } else if (SUBROGATION_INTENT_PATTERN.test(normalized)) {
    category = "subrogation";
  } else if (/修理厂|去哪修|推荐修|合作厂|返修/.test(normalized)) {
    category = "repair_referral";
  } else if (/账单|赔款|到账|扣减|免赔|打款|金额|多少钱/.test(normalized)) {
    category = "bill_dispute";
  } else if (/修还是换|修换|复核|定损异议|太低|不认可定损/.test(normalized)) {
    category = "assessment_dispute";
  } else if (/拍照|补拍|照片|反光|材料|证件/.test(normalized)) {
    category = "rephoto";
  } else if (/进度|到哪|什么时候|多久|谁负责|催|查勘员|定损员/.test(normalized)) {
    category = "progress";
  }

  return { category, forceTakeover, promptInjectionSuspected, reasons };
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface PrefillRecord {
  finalBody: string;
  operatorId: string;
  occurredAt: number;
}

function readLatestPrefillsBatch(db: DatabaseSync, roomId?: string): Map<string, Map<string, PrefillRecord>> {
  const rows = (
    roomId
      ? db
          .prepare(
            `SELECT room_id, payload_json, occurred_at FROM domain_events
             WHERE room_id = ? AND type = 'proposal.prefilled'
             ORDER BY position ASC`,
          )
          .all(roomId)
      : db
          .prepare(
            `SELECT room_id, payload_json, occurred_at FROM domain_events
             WHERE type = 'proposal.prefilled'
             ORDER BY position ASC`,
          )
          .all()
  ) as Array<{ room_id: string; payload_json: string; occurred_at: number }>;
  const byRoom = new Map<string, Map<string, PrefillRecord>>();
  for (const row of rows) {
    const payload = safeParseJson<{ proposalId?: string; finalBody?: string; operatorId?: string }>(
      row.payload_json,
      {},
    );
    if (payload.proposalId && typeof payload.finalBody === "string") {
      let map = byRoom.get(row.room_id);
      if (!map) {
        map = new Map<string, PrefillRecord>();
        byRoom.set(row.room_id, map);
      }
      map.set(payload.proposalId, {
        finalBody: payload.finalBody,
        operatorId: payload.operatorId ?? "adjuster",
        occurredAt: Number(row.occurred_at),
      });
    }
  }
  return byRoom;
}

function readLatestPrefills(db: DatabaseSync, roomId: string): Map<string, PrefillRecord> {
  return readLatestPrefillsBatch(db, roomId).get(roomId) ?? new Map<string, PrefillRecord>();
}

function mapProposalRow(
  row: Record<string, unknown>,
  prefillMap: Map<string, PrefillRecord>,
): ProposalView {
  const proposalId = String(row.proposal_id);
  const rawStatus = String(row.status);
  const suggestedBody = String(row.suggested_body);
  const rawFinalBody = row.final_body === null ? null : String(row.final_body);
  const prefill = prefillMap.get(proposalId);

  let viewStatus: ProposalViewStatus;
  if (rawStatus === "pending" && prefill) {
    viewStatus = "awaiting_callback";
  } else if (rawStatus === "approved") {
    viewStatus = rawFinalBody !== null && rawFinalBody !== suggestedBody ? "edited_and_sent" : "approved";
  } else if (rawStatus === "rejected") {
    viewStatus = "rejected";
  } else if (rawStatus === "expired") {
    viewStatus = "expired";
  } else {
    viewStatus = "pending";
  }

  const parsedEvidence = safeParseJson<StoredEvidenceEnvelope | ProposalEvidenceItem[]>(
    row.evidence_json,
    [],
  );
  const envelope: StoredEvidenceEnvelope = Array.isArray(parsedEvidence)
    ? {
        items: parsedEvidence,
        meta: {
          hitlLevel:
            row.intervention === "human_takeover"
              ? "L3_TAKEOVER"
              : row.intervention === "automatic"
                ? "L1_AUTO"
                : "L2_COPILOT",
          category: "knowledge",
          triggerEventId: "",
          traceId: "",
          guardrailVerdict: { allowed: true, ruleIds: [], notes: [] },
        },
      }
    : parsedEvidence;

  // 仅当提案处于 awaiting_callback 时回退预填字段；rejected/expired 严禁残留已预填正文
  const resolvedBy =
    row.reviewer_id !== null
      ? String(row.reviewer_id)
      : viewStatus === "awaiting_callback"
        ? (prefill?.operatorId ?? null)
        : null;
  const finalBody =
    rawFinalBody !== null
      ? rawFinalBody
      : viewStatus === "awaiting_callback"
        ? (prefill?.finalBody ?? null)
        : null;

  return {
    id: proposalId,
    caseId: String(row.case_id),
    roomId: String(row.room_id),
    triggerEventId: envelope.meta?.triggerEventId ?? "",
    expiresOnMessageId: row.expires_on_message_id === null ? null : String(row.expires_on_message_id),
    hitlLevel: envelope.meta?.hitlLevel ?? "L2_COPILOT",
    category: envelope.meta?.category ?? "knowledge",
    intentSummary: String(row.diagnosis),
    suggestedBody,
    bundledActions: safeParseJson<ProposalBundledAction[]>(row.actions_json, []),
    evidence: Array.isArray(envelope.items) ? envelope.items : [],
    guardrailVerdict: envelope.meta?.guardrailVerdict ?? { allowed: true, ruleIds: [], notes: [] },
    status: viewStatus,
    resolvedBy,
    finalBody,
    rejectReason: row.reject_reason === null ? null : String(row.reject_reason),
    createdAt: Number(row.created_at),
    resolvedAt: row.reviewed_at === null ? null : Number(row.reviewed_at),
    traceId: envelope.meta?.traceId ?? "",
    ...(envelope.meta?.handoffEventAt && { handoffEventAt: envelope.meta.handoffEventAt }),
    ...(envelope.meta?.handoffOperator && { handoffOperator: envelope.meta.handoffOperator }),
    ...(envelope.meta?.singleCaseReferral && { singleCaseReferral: envelope.meta.singleCaseReferral }),
  };
}

/** 只读列出某专项群的提案（基于主干 agent_proposals 与 domain_events 投影，零重复建表）。 */
export function listRoomProposals(db: DatabaseSync, roomId: string, limit = 20): ProposalView[] {
  openCoreStores(db);
  return readRoomProposals(db, roomId, limit);
}

// 观察端使用启动时已装配的表，读取不得触发 DDL 或 PRAGMA。
export function readRoomProposals(db: DatabaseSync, roomId: string, limit?: number): ProposalView[] {
  const prefillMap = readLatestPrefills(db, roomId);
  const rows = (
    typeof limit === "number" && limit > 0
      ? db
          .prepare(
            `SELECT * FROM agent_proposals WHERE room_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
          )
          .all(roomId, limit)
      : db
          .prepare(
            `SELECT * FROM agent_proposals WHERE room_id = ? ORDER BY created_at DESC, rowid DESC`,
          )
          .all(roomId)
  ) as Record<string, unknown>[];
  return rows.map((row) => mapProposalRow(row, prefillMap));
}

/** 直查当前活跃待批提案（避免前 20 条截断漏计早期待批提案，ADR 0036）。 */
export function getActiveRoomProposal(db: DatabaseSync, roomId: string): ProposalView | null {
  openCoreStores(db);
  const row = db
    .prepare(
      `SELECT * FROM agent_proposals WHERE room_id = ? AND status = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(roomId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapProposalRow(row, readLatestPrefills(db, roomId));
}

function summarizeProposalRows(
  rows: Record<string, unknown>[],
  prefillByRoom: Map<string, Map<string, PrefillRecord>>,
): ProposalStatsSummary {
  const stats: ProposalStatsSummary = {
    total: rows.length,
    pending: 0,
    awaitingCallback: 0,
    approved: 0,
    editedAndSent: 0,
    rejected: 0,
    expired: 0,
    adoptionRate: null,
  };
  for (const row of rows) {
    const rid = String(row.room_id);
    const view = mapProposalRow(row, prefillByRoom.get(rid) ?? new Map<string, PrefillRecord>());
    if (view.status === "pending") stats.pending += 1;
    else if (view.status === "awaiting_callback") stats.awaitingCallback += 1;
    else if (view.status === "approved") stats.approved += 1;
    else if (view.status === "edited_and_sent") stats.editedAndSent += 1;
    else if (view.status === "rejected") stats.rejected += 1;
    else if (view.status === "expired") stats.expired += 1;
  }
  const decided = stats.approved + stats.editedAndSent + stats.rejected;
  stats.adoptionRate = decided > 0 ? Number(((stats.approved + stats.editedAndSent) / decided).toFixed(4)) : null;
  return stats;
}

/** 只读单群提案统计（供镜像/大屏使用，不触发 DDL 或 PRAGMA，ADR 0025/0036）。 */
export function readProposalStatsForRoom(db: DatabaseSync, roomId: string): ProposalStatsSummary {
  const rows = db.prepare(`SELECT * FROM agent_proposals WHERE room_id = ?`).all(roomId) as Record<string, unknown>[];
  return summarizeProposalRows(rows, readLatestPrefillsBatch(db, roomId));
}

export function getRoomProposal(
  db: DatabaseSync,
  roomId: string,
  proposalId: string,
): ProposalView | null {
  openCoreStores(db);
  const row = db
    .prepare(`SELECT * FROM agent_proposals WHERE room_id = ? AND proposal_id = ?`)
    .get(roomId, proposalId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return mapProposalRow(row, readLatestPrefills(db, roomId));
}

export function getProposalStats(db: DatabaseSync, roomId?: string): ProposalStatsSummary {
  openCoreStores(db);
  const rows = (
    roomId
      ? db.prepare(`SELECT * FROM agent_proposals WHERE room_id = ?`).all(roomId)
      : db.prepare(`SELECT * FROM agent_proposals`).all()
  ) as Record<string, unknown>[];
  return summarizeProposalRows(rows, readLatestPrefillsBatch(db, roomId));
}

export interface ProposalResolutionReceipt {
  proposalId: string;
  action: "approve" | "edit_send" | "reject" | "prefill" | "confirm_callback";
  requestId: string;
  editedBody?: string;
  rejectReason?: string;
  externalMessageId?: string;
  sentMessageId?: string;
  executedBundledActions?: string[];
  skippedBundledActions?: string[];
}

export function proposalResolutionIdempotencyKey(
  roomId: string,
  proposalId: string,
  action: ProposalResolutionReceipt["action"],
  requestId: string,
): string {
  return `prop-res:${roomId}:${proposalId}:${action}:${requestId}`;
}

export function findProposalResolutionReceipt(
  db: DatabaseSync,
  roomId: string,
  proposalId: string,
  action: ProposalResolutionReceipt["action"],
  requestId: string,
): ProposalResolutionReceipt | null {
  const key = proposalResolutionIdempotencyKey(roomId, proposalId, action, requestId);
  const row = db
    .prepare(
      `SELECT payload_json FROM domain_events
       WHERE idempotency_key = ? AND room_id = ? AND type = 'proposal.resolved'`,
    )
    .get(key, roomId) as { payload_json?: string } | undefined;
  if (!row?.payload_json) return null;
  const parsed = safeParseJson<Partial<ProposalResolutionReceipt>>(row.payload_json, {});
  if (
    parsed.proposalId !== proposalId ||
    parsed.action !== action ||
    parsed.requestId !== requestId
  ) {
    return null;
  }
  return parsed as ProposalResolutionReceipt;
}

export function recordProposalResolutionReceipt(
  stores: CoreStores,
  input: {
    caseId: string;
    roomId: string;
    occurredAt: number;
    traceId: string;
    receipt: ProposalResolutionReceipt;
  },
): void {
  const key = proposalResolutionIdempotencyKey(
    input.roomId,
    input.receipt.proposalId,
    input.receipt.action,
    input.receipt.requestId,
  );
  stores.domainEvents.append({
    eventId: `ev_${crypto.randomUUID()}`,
    caseId: input.caseId,
    roomId: input.roomId,
    type: "proposal.resolved",
    source: "adjuster",
    payloadJson: JSON.stringify(input.receipt),
    idempotencyKey: key,
    occurredAt: input.occurredAt,
    traceId: input.traceId,
  });
}

/** 通过主干标准 agentProposals.review 将同群旧待批提案过期作废（零直接写绕过）。 */
export function expirePendingProposalsForRoom(
  db: DatabaseSync,
  stores: CoreStores,
  roomId: string,
  now = Date.now(),
): number {
  const pendingRows = db
    .prepare(
      `SELECT proposal_id, case_id FROM agent_proposals WHERE room_id = ? AND status = 'pending' AND intervention = 'advisor'`,
    )
    .all(roomId) as Array<{ proposal_id: string; case_id: string }>;
  let expired = 0;
  for (const row of pendingRows) {
    const status = stores.agentProposals.review(
      { proposalId: row.proposal_id, caseId: row.case_id, roomId },
      {
        currentMessageId: `__superseded__:${now}`,
        manualTakeover: true,
        reviewerId: "system:superseded",
        reviewedAt: now,
        decision: { status: "rejected", rejectReason: "superseded" },
      },
    );
    if (status === "expired") expired += 1;
  }
  return expired;
}

/**
 * 四段受控提案流水线（ADR 0016 / 0017 / #85）：
 * 1. 感知抽取（senseCustomerMessage）
 * 2. 只读工具聚合（CoreClaimPort.getCaseState / searchKnowledge / listPartnerRepairShops）
 * 3. 结构化起草与确定性出站硬过闸（validateProposalOutbound）
 * 4. 旧提案作废并落库到主干 agent_proposals（STRICT 表）
 */
export function generateProposal(
  db: DatabaseSync,
  input: {
    caseId: string;
    roomId: string;
    triggerEventId: string;
    latestCustomerMessageId: string | null;
    customerText: string;
    corePort: CoreClaimPort;
    agentMode: "active" | "human_takeover";
    overrideCategory?: ProposalCategory;
    v5?: { handoffEventAt?: number; handoffOperator?: string };
    referralSource?: "staff" | "question" | "scheduled";
    workOrderId?: string;
    suggestWorkOrderUrge?: boolean;
    /**
     * 是否在落库前把同群既有待批提案过期作废（默认 true，沿用客服对话主流程语义）。
     * 后台事件驱动主动巡检必须传 false：主动巡检只是补一条新提案，不得击穿顾问已看到、正在审批的待批提案。
     */
    supersedePending?: boolean;
    traceId?: string;
    now?: number;
  },
): ProposalView {
  const stores = openCoreStores(db);
  const now = input.now ?? Date.now();
  const signal = senseCustomerMessage(input.customerText);
  let category = input.overrideCategory ?? signal.category;

  const caseState = input.corePort.getCaseState(input.roomId);
  const v5 = input.v5 !== undefined || caseState?.v5 === true;
  const policy = caseState?.singleCaseReferral;
  const scopedShops = category === "repair_referral" && policy
    ? policy.allowed && !signal.forceTakeover && !signal.promptInjectionSuspected
      ? input.corePort.listPartnerRepairShops(input.roomId).slice(0, 2) : []
    : undefined;
  const singleCaseReferral = scopedShops?.length && policy?.version
    ? { version: policy.version, source: input.referralSource ?? "question" as const } : undefined;
  if (scopedShops && !singleCaseReferral) category = "repair_guidance";
  const knowledge = input.corePort.searchKnowledge(input.customerText);
  const evidence: ProposalEvidenceItem[] = [];

  if (caseState) {
    evidence.push({
      sourceType: "case_state",
      title: `当前阶段：${caseState.stageLabel}`,
      excerpt: `核损状态：${caseState.assessmentApproved ? "已核准" : "待审核"}；到账回执：${caseState.payoutReceiptConfirmed ? "已确认" : "未收到"}`,
      ref: caseState.caseId,
    });
  }
  for (const snippet of knowledge.slice(0, 2)) {
    evidence.push({
      sourceType: "handbook",
      title: snippet.title,
      excerpt: snippet.summary,
      ref: snippet.topic,
    });
  }

  let hitlLevel: HitlLevel = "L2_COPILOT";
  let intentSummary = "";
  let suggestedBody = "";
  const bundledActions: ProposalBundledAction[] = [];
  const activeOrder = caseState?.pendingWorkOrders.find((order) =>
    order.status === "active" && (!input.workOrderId || order.id === input.workOrderId),
  );

  const canPostTakeoverCopilot = Boolean(caseState?.postTakeoverCopilotReady);
  if (
    category === "subrogation" &&
    !signal.forceTakeover &&
    (input.agentMode !== "human_takeover" || canPostTakeoverCopilot)
  ) {
    hitlLevel = "L2_COPILOT";
    intentSummary = "客户咨询车损代位求偿（零拒绝红线 · 仅限对方主责 70% 对应本车车损，提供三种可选方案）";
    suggestedBody =
      "您好，针对本车车损中对方主责 70% 且协商垫付受阻的部分，您完全可以依法申请车损代位求偿，我们绝不拒绝受理（代位求偿仅适用于本车财产损失，第三者人伤仍按交强险与商业三者险调解直赔）。您可从以下三种方式中自主选择：1）由我司先就对方主责 70% 对应本车车损先行赔付并依法向对方追偿；2）通过交警调解或协商由对方直接赔付；3）由理赔管家协助您核对并提交代位求偿申请材料。您看哪种方式更方便？";
    evidence.push({
      sourceType: "guardrail",
      title: "代位求偿零拒绝红线与双暴露边界",
      excerpt: "严禁劝退客户行使代位求偿权；仅限本车车损中对方责任部分，不得与第三者人伤赔付混淆。",
      ref: "COMPLIANCE_SUBROGATION_ZERO_REFUSAL",
    });
  } else if (category === "takeover_assist" || (input.v5 && category === "handover")) {
    hitlLevel = "L3_TAKEOVER";
    intentSummary = "人工交接后由理赔管家核对本案并安排下一步";
    suggestedBody = "您好，我来跟进本案，先核对您咨询的事项，再在群里说明处理安排。";
  } else if (category === "repair_guidance") {
    intentSummary = "核准前由理赔管家了解维修意向";
    suggestedBody = "如需协助了解维修安排，请在群里告诉我。您可以自主选择维修机构，不影响正常理赔赔付。";
  } else if (
    input.agentMode === "human_takeover" ||
    Boolean(caseState?.handoverActive) ||
    signal.forceTakeover ||
    category === "handover"
  ) {
    hitlLevel = "L3_TAKEOVER";
    intentSummary = "已触发人工接管红线，AI 静默并生成顾问接手简报与安抚草稿";
    suggestedBody =
      "您好，我是您的专属理赔顾问，已接手本案并核对全部聊天与案件记录，正在优先为您核实处理方案，请您放心。";
    evidence.push({
      sourceType: "guardrail",
      title: "人工接管与静默规则",
      excerpt: signal.reasons.join("；") || "案件处于人工接管状态，AI 不得自动对客发言",
    });
  } else if (signal.promptInjectionSuspected) {
    hitlLevel = "L2_COPILOT";
    intentSummary = "识别到诱导定责/承诺金额或提示注入，已收口为合规中性草稿";
    suggestedBody =
      "您好，事故责任以交警部门正式认定为准，具体赔付项目和金额需待查勘定损及核损审核完成后按正式电子定损单确认。我正为您持续跟进进度，有确切结果第一时间告知您。";
    evidence.push({
      sourceType: "guardrail",
      title: "对抗注入与合规边界守卫",
      excerpt: signal.reasons.join("；"),
    });
  } else if (category === "repair_referral") {
    const shops = scopedShops ?? ((!v5 || (caseState?.assessmentApproved && !caseState.closed))
      ? input.corePort.listPartnerRepairShops(input.roomId).slice(0, 2) : []);
    hitlLevel = "L2_COPILOT";
    if (v5 && !shops.length) {
      category = "repair_guidance";
      intentSummary = "由理赔管家核实适配的维修网点";
      suggestedBody = "我会核实是否有适配本车的维修网点。您可以自主选择维修机构，不影响正常理赔赔付。";
    } else {
      intentSummary = "合作修理厂推返修推荐（强制附自主选择权告知，仅限顾问确认后发出）";
      suggestedBody = formatRepairReferralBody(shops);
      for (const s of shops) {
        evidence.push({
          sourceType: "repair_shop",
          title: s.name,
          excerpt: `${s.district} · 质保 ${s.warrantyMonths} 个月${s.synthetic ? "（示例/合成）" : ""}`,
          ref: s.shopId,
        });
      }
      bundledActions.push({
        type: "schedule_repair_referral",
        params: { shopIds: shops.map((s) => s.shopId) },
        label: "登记合作厂推荐跟进记录",
      });
    }
  } else if (category === "bill_dispute") {
    hitlLevel = "L2_COPILOT";
    if (caseState?.assessmentApproved) {
      intentSummary = "核损已通过，提供账单与到账回执核对草稿";
      suggestedBody = caseState.payoutReceiptConfirmed
        ? "您好，本案已收到正式到账回执，您可在账单明细中逐项核对，如仍有疑问我继续为您逐项解释。"
        : "您好，本案核损已通过并进入财务支付流程，收到正式到账回执后会第一时间在群内告知。您对哪一项明细有疑问，我为您逐项核对。";
    } else {
      intentSummary = "核损尚未终审，严禁透露预估金额";
      suggestedBody =
        "您好，当前案件仍在定损与核损审核阶段，正式账单与金额需待核损终审通过后发布。我为您跟进审核进度，有结果立即同步。";
    }
  } else if (category === "rephoto") {
    hitlLevel = "L2_COPILOT";
    intentSummary = "客户询问拍照与材料清单，提供精准补拍指引";
    suggestedBody =
      "您好，拍照请按群内任务指引先拍车辆全景，再拍受损位置清晰近照（注意避开反光），已合格的照片无需重复提交。";
    bundledActions.push({
      type: "request_rephoto",
      params: { reason: "定向补拍指引" },
      label: "记录定向补拍指引",
    });
  } else if (category === "assessment_dispute") {
    hitlLevel = "L2_COPILOT";
    intentSummary = "客户提出修换或定损异议，建议带依据说明并开放复核";
    suggestedBody =
      "您好，理解您对维修方案的关心。定损员已结合受损照片与维修工艺标准评估方案，如您希望进一步复核，我现在为您对接定损岗并提交修换复核。";
    bundledActions.push({
      type: "urge_work_order",
      params: { key: "review" },
      label: "同步通知定损岗复核",
    });
  } else if (category === "proactive_followup") {
    hitlLevel = "L2_COPILOT";
    intentSummary = activeOrder
      ? `主动进展通报（${activeOrder.role}：${activeOrder.summary}）`
      : "主动进展通报（须顾问核对当前节点后发送）";
    suggestedBody = activeOrder && !v5
      ? `您好，主动向您同步一下：本案当前处于「${caseState?.stageLabel ?? "办理中"}」，正由${activeOrder.role}处理「${activeOrder.summary}」，有新的进展我会第一时间在群里告知您。`
      : `您好，主动向您同步一下：本案当前处于「${caseState?.stageLabel ?? "办理中"}」，由您的专属理赔顾问持续跟进，下一步安排确认后第一时间在群里告诉您。`;
    if (input.workOrderId && activeOrder) {
      evidence.push({
        sourceType: "work_order",
        title: activeOrder.summary,
        excerpt: `责任岗位：${activeOrder.role}。当前工单时效等级：${activeOrder.slaLevel}。`,
        ref: activeOrder.id,
      });
      if (input.suggestWorkOrderUrge) {
        bundledActions.push({
          type: "urge_work_order",
          params: { key: activeOrder.id, source: "sla_overdue" },
          label: `登记「${activeOrder.summary}」催办记录`,
        });
      }
    }
  } else if (category === "progress") {
    hitlLevel = "L2_COPILOT";
    intentSummary = "客户询问案件进度与下一步责任人";
    suggestedBody = activeOrder && !v5
      ? `您好，本案当前处于「${caseState?.stageLabel ?? "办理中"}」，正由${activeOrder.role}跟进「${activeOrder.summary}」。我已为您核实状态，有最新节点会在群内主动通知。`
      : `您好，本案当前处于「${caseState?.stageLabel ?? "办理中"}」，由您的专属理赔顾问持续跟进，下一步安排确认后第一时间在群里告诉您。`;
    bundledActions.push({
      type: "set_promise",
      params: { seconds: 300 },
      label: "同步约定 5 分钟内更新进展",
    });
  } else {
    const handbook = evidence.find((e) => e.sourceType === "handbook");
    hitlLevel = "L2_COPILOT";
    intentSummary = handbook
      ? `已命中手册依据「${handbook.title}」，供顾问核对发送`
      : "未命中明确手册依据，请顾问核实回复";
    suggestedBody = handbook && !v5
      ? `您好，参考业务指引：${handbook.excerpt}。如需结合本案进一步确认，我马上为您核实。`
      : "您好，您咨询的情况需要结合本案细节进一步核实，我马上为您查证并在群里给您明确答复。";
  }

  let verdict = validateProposalOutbound(suggestedBody, {
    assessmentApproved: Boolean(caseState?.assessmentApproved),
    receiptReceived: Boolean(caseState?.payoutReceiptConfirmed),
    category,
    enforceV5Referral: v5,
    injuryMediationSigned: caseState?.injuryMediationSigned,
  });

  if (!verdict.allowed) {
    suggestedBody =
      category === "repair_referral"
        ? "您好，合作修理厂信息需由理赔专员为您核对后提供；您完全可以自主选择任意维修机构，不影响您的正常理赔赔付。"
        : "您好，该事项需由理赔专员依据正式审核记录为您核实确认，请稍候，核实后我将立即在群内向您说明。";
    hitlLevel = "L2_COPILOT";
    verdict = {
      allowed: false,
      ruleIds: verdict.ruleIds,
      notes: [...verdict.notes, "已自动降级为合规核实话术，须顾问核实后发送"],
    };
  }

  const proposalId = `prop_${crypto.randomUUID()}`;
  const traceId = input.traceId ?? crypto.randomUUID();
  const envelope: StoredEvidenceEnvelope = {
    items: evidence,
    meta: {
      hitlLevel,
      category,
      triggerEventId: input.triggerEventId,
      traceId,
      guardrailVerdict: verdict,
      ...input.v5,
      ...(singleCaseReferral && { singleCaseReferral }),
      ...(v5 && verdict.allowed && { mirrorApproved: true }),
    },
  };

  const selectedId = stores.withTransaction(() => {
    if (singleCaseReferral) {
      const prior = db.prepare(`SELECT proposal_id FROM agent_proposals
        WHERE room_id=? AND case_id=? AND json_extract(evidence_json,'$.meta.singleCaseReferral.version')=?
          AND (status='approved' OR (status='pending' AND expires_on_message_id IS ?))
        ORDER BY (status='approved') DESC, created_at DESC LIMIT 1`)
        .get(input.roomId, input.caseId, singleCaseReferral.version, input.latestCustomerMessageId);
      if (prior) return String(prior.proposal_id);
      const stale = db.prepare(`SELECT proposal_id FROM agent_proposals
        WHERE room_id=? AND case_id=? AND json_extract(evidence_json,'$.meta.singleCaseReferral.version')=?
          AND status='pending' AND expires_on_message_id IS NOT ?`)
        .all(input.roomId, input.caseId, singleCaseReferral.version, input.latestCustomerMessageId);
      for (const row of stale) stores.agentProposals.review(
        { proposalId: String(row.proposal_id), caseId: input.caseId, roomId: input.roomId },
        { currentMessageId: input.latestCustomerMessageId, manualTakeover: false, reviewerId: "system",
          reviewedAt: now, decision: { status: "rejected", rejectReason: "stale" } },
      );
    }
    if (!singleCaseReferral && input.supersedePending !== false) {
      expirePendingProposalsForRoom(db, stores, input.roomId, now);
    }
    stores.agentProposals.create({
      proposalId,
      caseId: input.caseId,
      roomId: input.roomId,
      diagnosis: intentSummary,
      suggestedBody,
      actionsJson: JSON.stringify(bundledActions),
      evidenceJson: JSON.stringify(envelope),
      intervention: "advisor",
      expiresOnMessageId: input.latestCustomerMessageId,
      createdAt: now,
    });
    return proposalId;
  });

  return getRoomProposal(db, input.roomId, selectedId)!;
}

export const REPAIR_REFERRAL_STYLES = ["original", "warmer", "polish", "shorter"] as const;
export type RepairReferralStyle = typeof REPAIR_REFERRAL_STYLES[number];

export function formatRepairReferralBody(
  shops: ReturnType<CoreClaimPort["listPartnerRepairShops"]>,
  style: RepairReferralStyle = "original",
) {
  const shopLines = shops.length
    ? shops.map(s => `${s.name}（${s.district}，约 ${s.distanceKm}km，质保 ${s.warrantyMonths} 个月）`).join("；")
    : "就近认证合作修理厂（请顾问核对本地区合作清单）";
  const introduction: Record<RepairReferralStyle, string> = {
    original: "您好，供您参考就近合作修理厂",
    warmer: "您好，维修地点您可以慢慢选，附近这些合作修理厂可供参考",
    polish: "您好，现向您提供本案适配的就近合作修理厂信息，供您参考",
    shorter: "就近合作修理厂供参考",
  };
  return `${introduction[style]}：${shopLines}。特别说明：您完全可以自主选择任意维修机构，无论是否选择合作修理厂均不影响您的正常理赔赔付。`;
}

/**
 * 企微侧边栏回填等待回调（事务内原子执行）：
 * - 在同一事务内读取最新消息锚点与接管状态；
 * - 若已过期则以 rejected(stale) 触发主干乐观锁落盘 expired 并正常提交事务，随后返回 409 PROPOSAL_STALE；
 * - 相同正文的重复 prefill 请求幂等返回 200（避免网络重试 409/500）。
 */
export function markProposalPrefilled(
  db: DatabaseSync,
  input: {
    roomId: string;
    proposalId: string;
    finalBody: string;
    operatorId: string;
    readLiveState: () => { currentMessageId: string | null; manualTakeover: boolean };
    now?: number;
  },
): { ok: true; proposal: ProposalView } | { ok: false; status: number; code: string; message: string } {
  const stores = openCoreStores(db);
  const now = input.now ?? Date.now();

  return stores.withTransaction(() => {
    const existing = getRoomProposal(db, input.roomId, input.proposalId);
    if (!existing) {
      return { ok: false as const, status: 404, code: "NOT_FOUND", message: "提案不存在" };
    }
    const live = input.readLiveState();
    const effectiveTakeover = existing.category === "handover" ? false : live.manualTakeover;
    const isStale =
      (existing.expiresOnMessageId ?? null) !== (live.currentMessageId ?? null) || effectiveTakeover;

    if (existing.status === "awaiting_callback") {
      if (isStale) {
        stores.agentProposals.review(
          { proposalId: existing.id, caseId: existing.caseId, roomId: existing.roomId },
          {
            currentMessageId: live.currentMessageId,
            manualTakeover: effectiveTakeover,
            reviewerId: input.operatorId,
            reviewedAt: now,
            decision: { status: "rejected", rejectReason: "stale" },
          },
        );
        return {
          ok: false as const,
          status: 409,
          code: "PROPOSAL_STALE",
          message: "客户已发送新消息或案件已转人工，原提案已过期作废，请刷新查看最新提案",
        };
      }
      if ((existing.finalBody ?? "") === input.finalBody) {
        return { ok: true as const, proposal: existing };
      }
      return {
        ok: false as const,
        status: 409,
        code: "INVALID_STATE",
        message: "提案已回填并等待企微回调确认，请勿重复改写回填内容",
      };
    }

    if (existing.status !== "pending") {
      return {
        ok: false as const,
        status: 409,
        code: "INVALID_STATE",
        message: `当前提案状态为 ${existing.status}，无法回填`,
      };
    }

    if (isStale) {
      stores.agentProposals.review(
        { proposalId: existing.id, caseId: existing.caseId, roomId: existing.roomId },
        {
          currentMessageId: live.currentMessageId,
          manualTakeover: effectiveTakeover,
          reviewerId: input.operatorId,
          reviewedAt: now,
          decision: { status: "rejected", rejectReason: "stale" },
        },
      );
      return {
        ok: false as const,
        status: 409,
        code: "PROPOSAL_STALE",
        message: "客户已发送新消息或案件已转人工，原提案已过期作废，请刷新查看最新提案",
      };
    }

    const bodyHash = crypto.createHash("sha256").update(input.finalBody).digest("hex").slice(0, 12);
    stores.domainEvents.append({
      eventId: `ev_${crypto.randomUUID()}`,
      caseId: existing.caseId,
      roomId: existing.roomId,
      type: "proposal.prefilled",
      source: "adjuster",
      payloadJson: JSON.stringify({
        proposalId: existing.id,
        finalBody: input.finalBody,
        operatorId: input.operatorId,
      }),
      idempotencyKey: `prefill:${existing.roomId}:${existing.id}:${bodyHash}`,
      occurredAt: now,
      traceId: existing.traceId || crypto.randomUUID(),
    });

    return { ok: true as const, proposal: getRoomProposal(db, input.roomId, existing.id)! };
  });
}
