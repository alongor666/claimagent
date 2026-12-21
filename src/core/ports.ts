import type { DatabaseSync } from "node:sqlite";
import { types } from "node:util";
import { openAgentProposals } from "./agent-proposals";
import { openDomainEvents } from "./domain-events";
import { openScheduledTriggers } from "./scheduled-triggers";

export type ClaimEnv = "demo" | "prod";
export type ActorRole = "customer" | "adjuster" | "manager";
export type OutboundDeliveryMode = "direct_send" | "wecom_prefill";

export interface AuthenticatedActor {
  actorId: string;
  actorHash: string;
  displayName: string;
  roles: ActorRole[];
}

/** 端口 1：身份与案件归属鉴权（演练复用 V3 席位，正式继承平台会话 + 域内授权，见 #73）。 */
export interface IdentityPort {
  resolveActor(headers: Record<string, string | string[] | undefined>): Promise<AuthenticatedActor | null>;
  canAccessCase(actorHash: string, roomId: string, role: ActorRole): boolean;
}

export interface OutboundSendRequest {
  roomId: string;
  caseId: string;
  body: string;
  mode: OutboundDeliveryMode;
  idempotencyKey: string;
  operatorId?: string;
  proposalId?: string;
}

export interface OutboundSendReceipt {
  ok: boolean;
  mode: OutboundDeliveryMode;
  externalMessageId?: string;
  awaitingCallback?: boolean;
  reason?: string;
}

/** 端口 2：消息收发与通道回执（区分服务端直发与企微侧边栏回填等待回调）。 */
export interface MessagingPort {
  readonly deliveryMode: OutboundDeliveryMode;
  sendOutbound(request: OutboundSendRequest): Promise<OutboundSendReceipt>;
}

export interface ReadonlyCaseState {
  caseId: string;
  roomId: string;
  stage: string;
  stageLabel: string;
  assessmentApproved: boolean;
  handoverActive: boolean;
  handoverWaiting: boolean;
  postTakeoverCopilotReady?: boolean;
  injuryMediationSigned?: boolean;
  payoutReceiptConfirmed: boolean;
  v5?: boolean;
  closed?: boolean;
  singleCaseReferral?: { version: string | null; allowed: boolean };
  pendingWorkOrders: Array<{
    id: string;
    role: string;
    summary: string;
    status: string;
    slaLevel: string;
  }>;
  latestCustomerMessageId: string | null;
}

export interface KnowledgeSnippet {
  topic: string;
  title: string;
  summary: string;
  approvedReply?: string;
  terms: string[];
}

export interface RepairShopCandidate {
  shopId: string;
  name: string;
  district: string;
  distanceKm: number;
  brands: string[];
  warrantyMonths: number;
  synthetic: boolean;
}

export type BundledActionKind =
  | "set_promise"
  | "request_rephoto"
  | "urge_work_order"
  | "schedule_repair_referral";

export interface CoreActionRequest {
  roomId: string;
  caseId: string;
  kind: BundledActionKind;
  operatorId: string;
  params: Record<string, unknown>;
}

export interface CoreActionReceipt {
  ok: boolean;
  detail: string;
  skipped?: boolean;
}

/** 端口 3：理赔核心只读查询与受控业务写入（模型只可调用只读方法，写入须由人工确认后的业务编排调用）。 */
export interface CoreClaimPort {
  getCaseState(roomId: string): ReadonlyCaseState | null;
  searchKnowledge(query: string): KnowledgeSnippet[];
  listPartnerRepairShops(roomId: string): RepairShopCandidate[];
  executeAction(request: CoreActionRequest): CoreActionReceipt;
}

export interface ModelCompletionRequest {
  traceId: string;
  systemPrompt: string;
  /** 仅允许传入最小必要的只读上下文字段，严禁携带未脱敏全量会话或凭据。 */
  userPayload: string;
  maxTokens?: number;
}

export interface ModelCompletionResult {
  ok: boolean;
  text: string;
  desensitized: boolean;
  redactionCount: number;
  /** 模型不可用、异常或无有效回执时显式回退人工/待处理，不得自动外发或执行业务写入。 */
  fallbackToManual?: boolean;
  reason?: string;
}

/** 端口 4：受控脱敏模型网关（正式环境必须启用实体脱敏与可用配置，否则 fail-closed 拒启）。 */
export interface ModelGatewayPort {
  readonly requiresDesensitization: boolean;
  isReady(): boolean;
  complete(request: ModelCompletionRequest): Promise<ModelCompletionResult>;
}

/**
 * 端口 5：双时钟隔离端口（ADR 0016 / #79）。
 * - `wallNow()` 始终返回真实墙钟，用于租约、会话超时、人工接管首回考核与安全审计；
 * - `workOrderNow()` 用于业务工单时效推进，仅演练态允许受控快进，绝不影响 `wallNow()`。
 */
export interface ClockPort {
  readonly canAdvanceWorkOrderClock: boolean;
  wallNow(): number;
  workOrderNow(): number;
  advanceWorkOrderMs?(deltaMs: number): number;
}

/** 统一内核存储聚合：严格复用主干已合入的三份 STRICT 表工厂（#76/#78/#80），不重复建表。 */
export function openCoreStores(db: DatabaseSync) {
  const domainEvents = openDomainEvents(db);
  const agentProposals = openAgentProposals(db);
  const scheduledTriggers = openScheduledTriggers(db);
  let savepointDepth = 0;

  return {
    domainEvents,
    agentProposals,
    scheduledTriggers,
    withTransaction<T>(fn: () => T): T {
      if (types.isAsyncFunction(fn)) throw new TypeError("事务回调必须同步完成");
      const nested = savepointDepth > 0 || Boolean((db as { isTransaction?: boolean }).isTransaction);
      const spName = `core_sp_${savepointDepth + 1}`;
      if (nested) {
        db.exec(`SAVEPOINT ${spName}`);
      } else {
        db.exec("BEGIN IMMEDIATE");
      }
      savepointDepth += 1;
      try {
        const result = fn();
        if (result !== null && (typeof result === "object" || typeof result === "function") &&
            "then" in result && typeof result.then === "function") {
          if (types.isPromise(result)) void result.catch(() => undefined);
          throw new TypeError("事务回调必须同步完成");
        }
        if (nested) {
          db.exec(`RELEASE SAVEPOINT ${spName}`);
        } else {
          db.exec("COMMIT");
        }
        return result;
      } catch (error) {
        try {
          if (nested) {
            db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            db.exec(`RELEASE SAVEPOINT ${spName}`);
          } else {
            db.exec("ROLLBACK");
          }
        } catch {
          // SQLite 已自动回滚时静默忽略
        }
        throw error;
      } finally {
        savepointDepth -= 1;
      }
    },
  };
}

export type CoreStores = ReturnType<typeof openCoreStores>;
