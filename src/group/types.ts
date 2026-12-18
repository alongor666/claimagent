import type { CaseFacts, Decision, PhotoMeta, Track } from "../types";

export type GroupRole = "adjuster" | "customer";
export type SenderRole = "adjuster" | "customer" | "agent" | "system";
export type MessageStandInSource = "real" | "customer_stand_in" | "adjuster_stand_in" | "backend_sim" | "unknown";
export type CustomerStandInSource = "real" | "customer_stand_in" | "unknown";
export type AgentKind = "care" | "orchestrator" | "survey" | "repair";
export type MessageVisibility = "all" | "internal";
export type MessageKind = "text" | "image" | "card";
export type AgentMode = "active" | "human_takeover";
export type AiEngineMode = "offline" | "online";
export type StageKey = "reported" | "routed" | "survey" | "assessment" | "settled";
export type DraftCategory =
  | "responsibility"
  | "low_carbon"
  | "risk_neutral"
  | "subrogation"
  | "comfort"
  | "custom";
export type DraftStatus = "pending" | "sent" | "rejected";
export type AuditCategory =
  | "route"
  | "guardrail"
  | "outbound_filter"
  | "fuse"
  | "hitl"
  | "finance";

export type FeedbackSentiment = "up" | "down";

export interface MessageFeedbackRecord {
  id: string;
  roomId: string;
  messageId: string;
  actorRole: "customer";
  targetSenderRole: "agent" | "adjuster";
  sentiment: FeedbackSentiment | null;
  comment: string;
  version: number;
  actorStandIn: CustomerStandInSource;
  messageStandIn: MessageStandInSource;
  createdAt: number;
  updatedAt: number;
}

export interface SubmitMessageFeedbackInput {
  roomId: string;
  messageId: string;
  requestId: string;
  sentiment?: FeedbackSentiment | null;
  comment?: string;
  expectedVersion?: number;
  actorStandIn: CustomerStandInSource;
}

export type SubmitMessageFeedbackOutcome =
  | { ok: true; idempotentReplay: boolean; feedback: MessageFeedbackRecord }
  | {
      ok: false;
      status: number;
      code: "ROOM_NOT_FOUND" | "MESSAGE_NOT_FOUND" | "FORBIDDEN_TARGET" | "INVALID_INPUT"
        | "IDEMPOTENCY_CONFLICT" | "FEEDBACK_VERSION_CONFLICT";
      message: string;
    };

export type QuestionResolutionType =
  | "pending" | "chitchat" | "case_fact" | "knowledge_auto" | "knowledge_gap_handoff"
  | "repair_inquiry" | "explicit_handover" | "takeover_assist" | "expired";
export type KnowledgeSourceKind = "local" | "synthetic" | "broken_local" | "none";
export type KnowledgeLayerKind = "handbook" | "survey";

export interface QuestionResolutionRecord {
  roomId: string;
  customerMessageId: string;
  domainEventId: string;
  referenceMessageId: string;
  resolutionType: QuestionResolutionType;
  reason: string | null;
  questionExcerpt: string;
  knowledgeSource: KnowledgeSourceKind;
  knowledgeVersion: string | null;
  citationTopic: string | null;
  citationRef: string | null;
  citationLayer: KnowledgeLayerKind | null;
  replyMessageId: string | null;
  handoffMessageId: string | null;
  handoffEventAt: number | null;
  proposalId: string | null;
  humanReplyMessageId: string | null;
  actorStandIn: CustomerStandInSource;
  createdAt: number;
  updatedAt: number;
}

export interface CreatePendingQuestionInput {
  roomId: string;
  customerMessageId: string;
  domainEventId: string;
  referenceMessageId?: string;
  questionExcerpt: string;
  actorStandIn?: CustomerStandInSource;
  createdAt?: number;
}

interface QuestionSettlement {
  roomId: string;
  customerMessageId: string;
  reason?: string | null;
  knowledgeSource?: KnowledgeSourceKind;
  knowledgeVersion?: string | null;
  citationTopic?: string | null;
  citationRef?: string | null;
  citationLayer?: KnowledgeLayerKind | null;
  updatedAt?: number;
}

type NoQuestionReply = { replyMessageId?: null };
type NoQuestionHandoff = { handoffMessageId?: null; handoffEventAt?: null };
type NoQuestionProposal = { proposalId?: null };

export type SettleQuestionResolutionInput = QuestionSettlement & (
  | ({ resolutionType: "chitchat" | "expired"; reason: string } & NoQuestionReply & NoQuestionHandoff & NoQuestionProposal)
  | ({ resolutionType: "case_fact"; replyMessageId: string } & NoQuestionHandoff & NoQuestionProposal)
  | ({
      resolutionType: "knowledge_auto";
      knowledgeSource: "local" | "synthetic";
      knowledgeVersion: string;
      citationTopic: string;
      citationRef: string;
      citationLayer: "handbook";
      replyMessageId: string;
    } & NoQuestionHandoff & NoQuestionProposal)
  | ({
      resolutionType: "knowledge_gap_handoff" | "explicit_handover";
      handoffMessageId: string;
      handoffEventAt: number;
      proposalId: string;
    } & NoQuestionReply)
  | ({ resolutionType: "takeover_assist"; handoffEventAt: number; handoffMessageId?: null; proposalId: string } & NoQuestionReply)
  | ({ resolutionType: "repair_inquiry" } & NoQuestionHandoff & (
      | ({ reason: "case_closed_notice"; replyMessageId: string } & NoQuestionProposal)
      | ({ proposalId: string; reason?: null } & NoQuestionReply)
    ))
);

export interface LinkHumanReplyInput {
  roomId: string;
  humanReplyMessageId: string;
  replyAt?: number;
  targetCustomerMessageId?: string;
}

export type SyntheticMediaSource = "server_generated_sample" | "managed_synthetic_manifest";
export type SyntheticMediaAssetKind = "panorama" | "closeup_glare" | "closeup_clear";

export interface SyntheticMediaVerification {
  source: SyntheticMediaSource;
  assetKind: SyntheticMediaAssetKind;
  sampleId: string;
  contentSha256: string;
  verifiedByServer: true;
}

export type GroupMediaMeta = PhotoMeta & {
  decision?: Decision;
  syntheticVerification?: SyntheticMediaVerification;
};

export interface SaveMediaInput {
  roomId: string;
  uploaderRole: GroupRole;
  buffer: Buffer;
  meta?: Omit<GroupMediaMeta, "syntheticVerification"> & { syntheticVerification?: never };
}

export type SaveVerifiedSyntheticMediaInput = Omit<SaveMediaInput, "buffer"> &
  Pick<SyntheticMediaVerification, "assetKind" | "sampleId"> & (
    | { source: "server_generated_sample"; buffer?: never; allowedManifestHashes?: never }
    | { source: "managed_synthetic_manifest"; buffer: Buffer; allowedManifestHashes: ReadonlySet<string> }
  );

export interface ClaimCardAction {
  id: string;
  label: string;
  action:
    | "consent_self_service"
    | "request_onsite"
    | "open_photo_survey"
    | "request_human"
    | "approve_assessment"
    | "resume_agent";
  style?: "primary" | "secondary" | "danger";
}

export interface ClaimCard {
  type:
    | "consent_choice"
    | "photo_guide"
    | "progress"
    | "formal_assessment"
    | "payout"
    | "handover_notice"
    | "case_closed_notice"
    | "internal_alert";
  title: string;
  subtitle?: string;
  badge?: string;
  tone?: "info" | "ok" | "warn" | "danger";
  rows?: Array<{ label: string; value: string }>;
  actions?: ClaimCardAction[];
  note?: string;
}

export interface FinanceItem {
  id: string;
  label: string;
  ruleId: string;
  amount: number;
  basis: string;
  createdAt: number;
}

export interface GroupMessage {
  id: string;
  roomId: string;
  clientTxnId: string | null;
  senderRole: SenderRole;
  senderStandIn?: MessageStandInSource;
  senderName: string;
  agentKind: AgentKind | null;
  visibility: MessageVisibility;
  kind: MessageKind;
  body: string;
  card: ClaimCard | null;
  replyToId: string | null;
  mediaIds: string[];
  mediaMeta?: Array<{
    id: string;
    mimeType: string;
    meta?: GroupMediaMeta;
  }>;
  recalledAt: number | null;
  createdAt: number;
  readBy: Partial<Record<GroupRole, number>>;
}

export interface GroupDraft {
  id: string;
  roomId: string;
  category: DraftCategory;
  ruleId: string;
  basis: string;
  originalBody: string;
  editedBody: string;
  status: DraftStatus;
  sentMessageId: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface GroupAuditLog {
  id: string;
  roomId: string;
  category: AuditCategory;
  ruleId: string;
  effect: string;
  summary: string;
  detail: Record<string, unknown>;
  savedAmount: number;
  createdAt: number;
}

export interface TokenSummary {
  tokenPreview: string;
  joinCode: string;
  role: GroupRole;
  displayName: string;
  expiresAt: number;
  revokedAt: number | null;
  createdAt: number;
}

export interface IssuedToken extends TokenSummary {
  token: string;
}

export interface AuthSession {
  roomId: string;
  role: GroupRole;
  displayName: string;
  tokenHash: string;
  expiresAt: number;
}

export interface GroupRoomRecord {
  id: string;
  caseId: string;
  title: string;
  scenarioKey: string;
  track: Track;
  stage: StageKey;
  agentMode: AgentMode;
  aiMode: AiEngineMode;
  adjusterName: string;
  customerName: string;
  expectedEta: string;
  customerWantsOnsite: boolean;
  consentSelfService: boolean;
  assessmentApproved: boolean;
  formalAmount: number | null;
  payoutSent: boolean;
  lossAssessorId: string;
  acceptorId: string;
  acceptanceVerified: boolean;
  fuseHours: number;
  fuseLevel: "none" | "L1" | "L2" | "L3";
  preventedLoss: number;
  financeItems: FinanceItem[];
  facts: CaseFacts;
  decision: Decision;
  steps: string[];
  createdAt: number;
  updatedAt: number;
}

export interface CustomerRoomSnapshot {
  role: "customer";
  roomId: string;
  caseId: string;
  title: string;
  stage: StageKey;
  agentMode: AgentMode;
  adjusterName: string;
  customerName: string;
  expectedEta: string;
  customerWantsOnsite: boolean;
  consentSelfService: boolean;
  assessmentApproved: boolean;
  formalAmount: number | null;
  payoutSent: boolean;
  serverNow: number;
  messages: GroupMessage[];
  /** 对客信息透明边界声明，展示被物理屏蔽的黑名单类别 */
  privacyBoundaryNotice: string[];
}

export interface AdjusterRoomSnapshot {
  role: "adjuster";
  roomId: string;
  caseId: string;
  title: string;
  scenarioKey: string;
  track: Track;
  stage: StageKey;
  agentMode: AgentMode;
  aiMode: AiEngineMode;
  aiAvailable: boolean;
  adjusterName: string;
  customerName: string;
  expectedEta: string;
  customerWantsOnsite: boolean;
  consentSelfService: boolean;
  assessmentApproved: boolean;
  formalAmount: number | null;
  payoutSent: boolean;
  lossAssessorId: string;
  acceptorId: string;
  acceptanceVerified: boolean;
  fuseHours: number;
  fuseLevel: "none" | "L1" | "L2" | "L3";
  preventedLoss: number;
  financeItems: FinanceItem[];
  facts: CaseFacts;
  decision: Decision;
  steps: string[];
  serverNow: number;
  messages: GroupMessage[];
  drafts: GroupDraft[];
  auditLogs: GroupAuditLog[];
  tokens: TokenSummary[];
}

export type RoomSnapshot = CustomerRoomSnapshot | AdjusterRoomSnapshot;
