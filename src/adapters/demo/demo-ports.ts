import crypto from "node:crypto";
import type {
  ActorRole,
  ClockPort,
  CoreActionReceipt,
  CoreActionRequest,
  CoreClaimPort,
  IdentityPort,
  KnowledgeSnippet,
  MessagingPort,
  ModelCompletionRequest,
  ModelCompletionResult,
  ModelGatewayPort,
  OutboundSendReceipt,
  OutboundSendRequest,
  ReadonlyCaseState,
  RepairShopCandidate,
} from "../../core/ports";
import { applyJourneyAction, getJourney, journeySnapshot, registerAdapterPromise, singleCaseReferralPolicy } from "../../group/journey";
import { lookup } from "../../group/knowledge";
import { getScenarioPack } from "../../group/v3-packs";
import { filterOutbound } from "../../group/outbound-filter";
import {
  appendAuditLog,
  appendMessage,
  findMessageByTransaction,
  getRoom,
  getRoomSnapshot,
  inGroupTransaction,
} from "../../group/store";
import { resolveIdentity, type PlatformSession } from "../../group/v3-access-identity";
import { singleCaseVehicleModel } from "../../group/v4-single-case";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

/** 合成示范合作修理厂清单（仅演练态提供，明确标注 synthetic: true）。 */
export const DEMO_PARTNER_SHOP_VERSION = "synthetic-shops-1";
const DEMO_PARTNER_SHOPS: ReadonlyArray<RepairShopCandidate> = [
  {
    shopId: "SHOP-SYN-01",
    name: "示例甲号认证钣喷中心（高新区店）",
    district: "高新区",
    distanceKm: 2.4,
    brands: ["新能源通用", "常见乘用车"],
    warrantyMonths: 24,
    synthetic: true,
  },
  {
    shopId: "SHOP-SYN-02",
    name: "示例品牌授权服务中心（城东店）",
    district: "城东区",
    distanceKm: 4.1,
    brands: ["主流合资", "自主品牌"],
    warrantyMonths: 18,
    synthetic: true,
  },
];

export interface DemoIdentityOptions {
  session?: PlatformSession;
  /** 合成演练授权映射（用于本地/测试核验角色与案件归属）。 */
  adjusterRooms?: Record<string, string[]>;
  managers?: string[];
  resolveAccount?: (cookie?: string) => Promise<string | null>;
}

/** 演练身份端口：复用 `v3-access-identity.ts` 平台会话解析，按合成席位核验单案归属。 */
export function createDemoIdentityPort(options: DemoIdentityOptions = {}): IdentityPort {
  const managerSet = new Set((options.managers ?? []).map(sha256));
  const adjusterMap = new Map<string, Set<string>>();
  for (const [account, rooms] of Object.entries(options.adjusterRooms ?? {})) {
    adjusterMap.set(sha256(account), new Set(rooms));
  }

  return {
    async resolveActor(headers) {
      const cookie = Array.isArray(headers.cookie) ? headers.cookie.join("; ") : headers.cookie;
      const account = options.resolveAccount
        ? await options.resolveAccount(cookie)
        : options.session
          ? await resolveIdentity(options.session, cookie, false)
          : null;
      if (!account) return null;
      const actorHash = sha256(account);
      const roles: ActorRole[] = [];
      if (adjusterMap.has(actorHash)) roles.push("adjuster");
      if (managerSet.has(actorHash)) roles.push("manager");
      return { actorId: account, actorHash, displayName: account, roles };
    },
    canAccessCase(actorHash, roomId, role) {
      if (role === "manager") return managerSet.has(actorHash);
      if (role === "adjuster") return adjusterMap.get(actorHash)?.has(roomId) ?? false;
      return false;
    },
  };
}

/** 演练消息端口：复用站内专项群存储与对客确定性过滤器，按幂等键防重发。 */
export function createDemoMessagingPort(onNotify?: (roomId: string) => void): MessagingPort {
  return {
    deliveryMode: "direct_send",
    async sendOutbound(request: OutboundSendRequest): Promise<OutboundSendReceipt> {
      const idempotencyKey = request.idempotencyKey?.trim();
      if (!idempotencyKey) {
        return { ok: false, mode: request.mode, reason: "缺少有效的消息幂等键" };
      }
      if (request.mode !== "direct_send") {
        return { ok: false, mode: request.mode, reason: "站内演练不支持企微回填" };
      }
      let fresh = false;
      const receipt = inGroupTransaction((): OutboundSendReceipt => {
        const room = getRoom(request.roomId);
        if (!room) {
          return { ok: false, mode: request.mode, reason: "专项群不存在" };
        }
        if (room.caseId !== request.caseId) {
          return { ok: false, mode: request.mode, reason: "案件编号与专项群归属不一致" };
        }
        const senderName = request.operatorId ?? "专属理赔顾问";
        const clientTxnId = `core-outbound:${idempotencyKey}`;
        const existing = findMessageByTransaction(request.roomId, "adjuster", clientTxnId);
        if (existing) {
          if (existing.body !== request.body || existing.senderName !== senderName) {
            return { ok: false, mode: request.mode, reason: "幂等键已用于其他消息" };
          }
          return { ok: true, mode: request.mode, externalMessageId: existing.id };
        }
        const journey = getJourney(request.roomId);
        const injuryMediationSigned = (room.facts.hasInjury || journey?.report.injury)
          ? Boolean(journey?.events.some((e) => e.key === "signMediation"))
          : undefined;
        const gate = filterOutbound({ body: request.body }, {
          assessmentApproved: room.assessmentApproved,
          injuryMediationSigned,
        });
        if (!gate.allowed) {
          appendAuditLog({
            roomId: request.roomId,
            category: "outbound_filter",
            ruleId: gate.ruleId ?? "OUTBOUND_FILTER",
            effect: "blocked",
            summary: gate.reason ?? "对客出站过滤拦截",
            detail: { reason: gate.reason, proposalId: request.proposalId },
          });
          return { ok: false, mode: request.mode, reason: gate.reason };
        }
        const { message } = appendMessage({
          roomId: request.roomId,
          clientTxnId,
          senderRole: "adjuster",
          senderName,
          visibility: "all",
          body: request.body,
        });
        fresh = true;
        return { ok: true, mode: "direct_send", externalMessageId: message.id };
      });
      if (fresh && onNotify) {
        try {
          onNotify(request.roomId);
        } catch {
          console.error("演练消息已写入，实时通知失败");
        }
      }
      return receipt;
    },
  };
}

/** 演练核心业务端口：复用 `journey.ts`、`knowledge.ts` 与 `store.ts`，零重复业务规则。 */
export function createDemoCoreClaimPort(): CoreClaimPort {
  return {
    getCaseState(roomId: string): ReadonlyCaseState | null {
      const room = getRoom(roomId);
      if (!room) return null;
      const journey = getJourney(roomId);
      const snap = getRoomSnapshot(roomId, "adjuster");
      const jSnap = journey ? journeySnapshot(roomId, "adjuster") : null;
      const latestCustomerMessage = [...(snap?.messages ?? [])]
        .reverse()
        .find((m) => m.senderRole === "customer");
      const hasHuman = Boolean(journey?.events.some((e) => e.key === "human"));
      const hasClaim = journey?.stopAfterIntakeConfirmation !== undefined
        ? Boolean(journey.claimedAdjuster)
        : Boolean(journey?.events.some((e) => e.key === "humanClaim"));
      const hasHumanReply = Boolean(journey?.events.some((e) => e.key === "humanReply"));
      const safetySatisfied = !journey || (journey.report.safe && !journey.report.injury)
        || journey.events.some((e) => e.key === "safety");
      const closed = Boolean(journey?.events.some(event => event.key === "closed"));
      const postTakeoverCopilotReady = Boolean(
        room.agentMode === "human_takeover" &&
        hasHuman &&
        hasClaim &&
        hasHumanReply &&
        safetySatisfied &&
        !closed,
      );
      const injuryMediationSigned = (room.facts.hasInjury || journey?.report.injury)
        ? Boolean(journey?.events.some((e) => e.key === "signMediation"))
        : undefined;
      return {
        caseId: room.caseId,
        roomId: room.id,
        stage: room.stage,
        stageLabel: String(jSnap?.stage ?? room.stage),
        assessmentApproved: room.assessmentApproved,
        handoverActive: room.agentMode === "human_takeover",
        handoverWaiting: Boolean(
          room.agentMode === "human_takeover" &&
            hasHuman &&
            !hasHumanReply,
        ),
        postTakeoverCopilotReady,
        ...(injuryMediationSigned !== undefined ? { injuryMediationSigned } : {}),
        payoutReceiptConfirmed: Boolean(journey?.events.some((e) => e.key === "receipt")),
        v5: journey?.stopAfterIntakeConfirmation !== undefined,
        singleCaseReferral: singleCaseReferralPolicy(roomId),
        closed,
        pendingWorkOrders: (jSnap?.workOrders ?? [])
          .filter((item) => item.status === "active" || item.status === "waiting")
          .map((item) => ({
            id: item.key,
            role: item.owner,
            summary: item.title,
            status: item.status,
            slaLevel: item.level,
          })),
        latestCustomerMessageId: latestCustomerMessage?.id ?? null,
      };
    },

    searchKnowledge(query: string): KnowledgeSnippet[] {
      const result = lookup(query);
      if (!result.evidence) return [];
      return [
        {
          topic: result.evidence.topic,
          title: result.evidence.topic,
          summary: result.evidence.summary,
          approvedReply: result.evidence.approvedReply,
          terms: result.evidence.terms,
        },
      ];
    },

    listPartnerRepairShops(roomId): RepairShopCandidate[] {
      const journey = getJourney(roomId);
      if (journey?.stopAfterIntakeConfirmation === undefined) return [...DEMO_PARTNER_SHOPS];
      const model = journey.singleCaseRehearsal ? singleCaseVehicleModel
        : getScenarioPack(journey.packId)?.v5?.packFacts.vehicleModel;
      return model ? DEMO_PARTNER_SHOPS.filter(shop => shop.brands.some(brand => model.includes(brand))) : [];
    },

    executeAction(request: CoreActionRequest): CoreActionReceipt {
      const room = getRoom(request.roomId);
      if (!room) return { ok: false, detail: "案件专项群不存在" };
      if (room.caseId !== request.caseId) {
        return { ok: false, detail: "案件编号与专项群归属不一致" };
      }
      if (request.kind === "schedule_repair_referral" && getJourney(request.roomId)?.stopAfterIntakeConfirmation !== undefined) {
        const journey = getJourney(request.roomId);
        const shopIds = request.params.shopIds;
        const candidates = this.listPartnerRepairShops(request.roomId);
        if (!room.assessmentApproved || room.agentMode !== "active" || journey?.events.some(event => event.key === "closed") ||
            !Array.isArray(shopIds) || !shopIds.length || shopIds.some(id => !candidates.some(shop => shop.shopId === id))) {
          return { ok: false, skipped: true, detail: "本案状态或车型不满足合成网点跟进登记条件" };
        }
        appendAuditLog({ roomId: room.id, category: "hitl", ruleId: "CORE_ACTION_SCHEDULE_REPAIR_REFERRAL",
          effect: "executed", summary: "已登记合成网点跟进", detail: { operatorId: request.operatorId, shopIds } });
        return { ok: true, detail: "已登记合成网点跟进" };
      }
      if (request.kind === "urge_work_order" && request.params.source === "sla_overdue") {
        try {
          applyJourneyAction(request.roomId, "adjuster", {
            action: "noteWorkOrder",
            requestId: crypto.randomUUID(),
            key: request.params.key,
            note: "顾问采纳三级熔断催办建议，请责任岗位核对卡点和预计完成时间。",
          });
          return { ok: true, detail: "已登记工单催办记录" };
        } catch {
          return { ok: false, skipped: true, detail: "工单未能登记催办，请刷新后核对" };
        }
      }
      if (request.kind === "set_promise") {
        const journey = getJourney(request.roomId);
        if (!journey?.packId) {
          appendAuditLog({
            roomId: request.roomId,
            category: "hitl",
            ruleId: "CORE_ACTION_SET_PROMISE_SKIPPED",
            effect: "skipped",
            summary: "非多群演练案件不支持主动反馈约定登记，已跳过",
            detail: { operatorId: request.operatorId },
          });
          return { ok: false, skipped: true, detail: "非多群演练案件无法登记主动反馈约定" };
        }
        const { seconds: inputSeconds, minutes, requestId = crypto.randomUUID() } = request.params;
        const seconds = inputSeconds === undefined ? (typeof minutes === "number" ? minutes * 60 : 120) : inputSeconds;
        if ((seconds !== 60 && seconds !== 120 && seconds !== 300) ||
            (minutes !== undefined && (typeof minutes !== "number" || minutes * 60 !== seconds))) {
          return { ok: false, detail: "请选择有效的演练反馈时间" };
        }
        if (typeof requestId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requestId)) {
          return { ok: false, detail: "无效的演练反馈请求编号" };
        }
        const fingerprint = sha256(JSON.stringify([request.roomId, request.caseId, request.operatorId, request.kind, seconds]));
        try {
          const dueAt = registerAdapterPromise(request.roomId, requestId, seconds, fingerprint);
          return dueAt === undefined
            ? { ok: false, detail: "主动反馈约定未取得登记回执" }
            : { ok: true, detail: `已登记 ${seconds} 秒内主动反馈约定` };
        } catch (error) {
          const status =
            error && typeof error === "object" && "status" in error
              ? Number((error as { status?: unknown }).status)
              : 500;
          const message = error instanceof Error ? error.message : String(error);
          if (status === 409) {
            return { ok: false, skipped: true, detail: message };
          }
          return { ok: false, detail: "主动反馈约定登记失败" };
        }
      }
      appendAuditLog({
        roomId: request.roomId,
        category: "hitl",
        ruleId: `CORE_ACTION_${request.kind.toUpperCase()}`,
        effect: "skipped",
        summary: `当前演练未接入受控动作 ${request.kind}`,
        detail: { operatorId: request.operatorId },
      });
      return { ok: false, skipped: true, detail: "当前演练未接入该动作" };
    },
  };
}

/** 演练只读脱敏模型替身：仅在演练环境使用，返回确定性受控草稿且异常时回退人工。 */
export function createDemoModelGateway(
  customComplete?: (request: ModelCompletionRequest) => Promise<ModelCompletionResult>,
): ModelGatewayPort {
  return {
    requiresDesensitization: false,
    isReady: () => true,
    async complete(request: ModelCompletionRequest): Promise<ModelCompletionResult> {
      if (customComplete) {
        try {
          return await customComplete(request);
        } catch (error) {
          return {
            ok: false,
            text: "",
            desensitized: false,
            redactionCount: 0,
            fallbackToManual: true,
            reason: `演练模型调用失败（${error instanceof Error ? error.message : String(error)}），已回退人工处理`,
          };
        }
      }
      return {
        ok: true,
        text: "您好，我已核对当前案件进度，后续安排将在确认后第一时间在群内向您同步。",
        desensitized: false,
        redactionCount: 0,
      };
    },
  };
}

export interface DemoPortsBundle {
  clock: ClockPort;
  identity: IdentityPort;
  messaging: MessagingPort;
  coreClaim: CoreClaimPort;
  modelGateway: ModelGatewayPort;
}
