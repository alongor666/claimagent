import { existsSync } from "node:fs";
import express from "express";
import QRCode from "qrcode";
import { asyncHandler, classifyErrorCategory, isHttpClientError } from "../http-hardening";
import { isDraining } from "../shutdown";
import { getDb, listCases } from "../store";
import type { PhotoMeta } from "../types";
import {
  bootstrapDemoRoom,
  handleAdjusterMention,
  handleCustomerPhotoSurvey,
  handleCustomerPreferenceChange,
  handleCustomerTextMessage,
  isOnlineAiConfigured,
  resumeAgentMode,
  rewriteDraftText,
  sendCustomerSafeMessage,
  sendDraftToCustomer,
  triggerAcceptanceGuardrail,
  triggerAssessmentAction,
  triggerFuseTimeline,
  triggerHumanTakeover,
  triggerLowCarbonGuardrail,
} from "./agent";
import {
  buildJourneyQualityReview,
  getAdjusterProposalReceipt,
  getAdjusterProposalsPayload,
  onCustomerMessageGenerateProposal,
  previewSingleCaseReferralRewrite,
  requestSingleCaseReferral,
  resolveJourneyProposal,
  type ProposalResolutionAction,
} from "./core-bridge";
import { applyJourneyHttpAction, finishV5Question, getJourney, journeyScenarios, journeySnapshot, startJourney, talkInJourney } from "./journey";
import { activeV3Batch, isV3Room, markV3Read, mountV3Access, reservedReport } from "./v3-access";
import { finishAnswer } from "./knowledge-answer";
import {
  confirmExperienceDisplay,
  recordExperienceMaterialCheck,
  recordExperienceMaterialReopenReceipt,
  reopenExperienceMaterialDemand,
  resolveExperienceMaterialDemand,
} from "./v3-experience-evidence";
import { advisorImprovements, mutateImprovement } from "./v3-improvements";
import { publicMessageFeedback } from "./v5-observation";
import { advisorScriptDesk } from "./v3-script-route";
import type { GroupRealtimeHub } from "./realtime";
import {
  appendMessage,
  containsV5PrivateText,
  v5PrivateTextCheck,
  listRoomMessageFeedback,
  submitMessageFeedback,
  authenticateToken,
  getDraft,
  findMessageByTransaction,
  getMedia,
  getQuestionResolution,
  inGroupTransaction,
  isMediaVisible,
  isMessageVisible,
  ownsMedia,
  getRoom,
  getRoomSnapshot,
  issueRoleToken,
  listRooms,
  markMessagesRead,
  recallMessage,
  redeemJoinCode,
  resolveDraft,
  revokeRoleTokens,
  saveMedia,
  updateRoom,
} from "./store";
import type { AgentKind, AiEngineMode, AuthSession, GroupRole } from "./types";

const MAX_TEXT_BYTES = 16 * 1024;
const ALLOWED_AGENTS = new Set<AgentKind>(["care", "orchestrator", "survey", "repair"]);

function readBearer(req: express.Request): string {
  const auth = req.header("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  const alt = req.header("x-claim-token");
  return alt?.trim() ?? "";
}

function requireSession(
  req: express.Request,
  res: express.Response,
  options: { roomId?: string; role?: GroupRole } = {},
): AuthSession | null {
  const token = readBearer(req);
  const session = authenticateToken(token);
  if (!session) {
    res.status(401).json({ error: "口令无效、已过期或已被吊销，请重新加入专项群" });
    return null;
  }
  if (options.roomId && session.roomId !== options.roomId) {
    res.status(403).json({ error: "当前口令无权访问该理赔专项群" });
    return null;
  }
  if (options.role && session.role !== options.role) {
    res.status(403).json({ error: "当前角色无权执行此操作" });
    return null;
  }
  return session;
}

function noStore(_req: express.Request, res: express.Response, next: express.NextFunction): void {
  res.setHeader("Cache-Control", "private, no-store");
  next();
}

function journeyResponse(session: AuthSession, res: express.Response) {
  const snapshot = journeySnapshot(session.roomId, session.role);
  const actor = res.locals.v3?.actor as string | undefined;
  const v5Customer = session.role === "customer" && actor &&
    getJourney(session.roomId)?.stopAfterIntakeConfirmation !== undefined;
  const reviews = v5Customer ? listRoomMessageFeedback(session.roomId) : undefined;
  const asOf = Date.now();
  const check = reviews?.length ? v5PrivateTextCheck(session.roomId) : undefined;
  const messageFeedback = reviews && Object.fromEntries(reviews
    .filter(item => isMessageVisible(session.roomId, item.messageId, "customer"))
    .map(item => [item.messageId, publicMessageFeedback(item, asOf, check)]));
  const improvements = session.role === "adjuster" && actor
    ? advisorImprovements(session.roomId, actor, activeV3Batch()) : undefined;
  const scriptDesk = session.role === "adjuster" && actor
    ? advisorScriptDesk(session.roomId, actor, activeV3Batch()) : undefined;
  return { ...snapshot, ...(improvements && { improvements }), ...(scriptDesk && { scriptDesk }),
    ...(messageFeedback && { messageFeedback }) };
}

export function createGroupRouter(
  realtime: GroupRealtimeHub,
  { proposalEngineEnabled = true }: { proposalEngineEnabled?: boolean } = {},
): express.Router {
  const router = express.Router();
  const parseMedia = express.json({ limit: "7mb" });
  const parseJson = express.json({ limit: "1mb" });
  router.use((req, res, next) => {
    const isUpload = req.method === "POST" && /^\/api\/rooms\/[^/]+\/media\/?$/i.test(req.path);
    (isUpload ? parseMedia : parseJson)(req, res, next);
  });
  router.use(noStore);
  mountV3Access(router, readBearer, roomId => realtime.notifyRoom(roomId));

  router.get("/api/journeys", (_req, res) => {
    res.json({
      demoAvailable: existsSync("web/chat/05.local.html"),
      scenarios: Object.entries(journeyScenarios).map(([id, { title, summary }]) => ({ id, title, summary })),
    });
  });

  router.post("/api/journeys", (req, res) => {
    if (req.body?.packId !== undefined || reservedReport(req.body?.requestId)) {
      return void res.status(403).json({ error: "请在分组演练中进入本人案件" });
    }
    res.status(201).json(startJourney(req.body ?? {}));
  });

  router.get("/api/journeys/:roomId", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const snapshot = journeyResponse(session, res);
    if (snapshot.joined && req.query.peek !== "1" && !isDraining()) markV3Read(session, res.locals.v3?.actor);
    res.json(snapshot);
  });

  router.post("/api/journeys/:roomId/actions", asyncHandler(async (req, res, next) => {
    const confirmDisplay = req.body?.action === "confirmExperienceDisplay";
    const reportImprovement = req.body?.action === "reportImprovement";
    const resolveProposal = req.body?.action === "resolveProposal";
    const requestReferral = req.body?.action === "requestRepairReferral";
    const rewriteDraft = req.body?.action === "rewriteDraft";
    const mentionAgent = req.body?.action === "mentionAgent";
    const materialAction = ["verifyMaterials", "recordMaterialReopenReceipt", "resolveMaterialDemand", "reopenMaterialDemand"]
      .includes(req.body?.action) ? String(req.body.action) : null;
    const session = requireSession(req, res, { roomId: req.params.roomId,
      role: confirmDisplay ? "customer" : reportImprovement || resolveProposal || requestReferral || rewriteDraft || mentionAgent || materialAction ? "adjuster" : undefined });
    if (!session) return;
    if (rewriteDraft) {
      if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
      const room = getRoom(session.roomId);
      if (!room) return void res.status(404).json({ error: "专项群不存在" });
      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      if (!text || text.length > 2000) return void res.status(400).json({ error: "待改写文本须为 1–2000 字" });
      const style = req.body?.style === "warmer" || req.body?.style === "shorter" || req.body?.style === "polish"
        ? req.body.style : "polish";
      try {
        if (typeof req.body?.proposalId === "string" && req.body.proposalId) {
          const preview = previewSingleCaseReferralRewrite(session.roomId, res.locals.v3?.actor, req.body.proposalId, style);
          if (preview && !preview.ok) return void res.status(preview.status).json({ error: preview.error });
          if (preview) {
            return void res.json({ ...preview, style, engine: "offline", summary: "保留本案适配网点和自主选择说明" });
          }
        }
        const result = await rewriteDraftText(room, text, style);
        return void res.json({ ok: true, rewritten: result.text, summary: result.summary, engine: result.engine, style });
      } catch (err) {
        return next(err);
      }
    }
    if (mentionAgent) {
      if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
      const agent = typeof req.body?.agent === "string" ? req.body.agent.trim() : "";
      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      const guides: Record<string, { kind: "care" | "orchestrator" | "survey" | "repair"; reply: string }> = {
        "关心助手": { kind: "care", reply: "内部建议：先共情回应并同步下一反馈节点，避免公式化措辞。" },
        "统筹助手": { kind: "orchestrator", reply: "内部建议：请优先核对首次回应 SLA、约定反馈时间与升级队列。" },
        "查勘助手": { kind: "survey", reply: "内部建议：保留已通过原照，仅针对模糊或反光部位发定向补拍指引。" },
        "维修助手": { kind: "repair", reply: "内部建议：推荐合作直赔网点时务必附带「可自主选择维修机构，权益不变」声明。" },
      };
      const target = guides[agent];
      if (!target || !text || text.length > 500) {
        return void res.status(400).json({ error: "请指定有效的内部协同助手与 1–500 字问题" });
      }
      const { message } = appendMessage({
        roomId: session.roomId,
        senderRole: "agent",
        senderName: agent,
        agentKind: target.kind,
        visibility: "internal",
        kind: "text",
        body: `${target.reply}（针对提问：${text.slice(0, 120)}）`,
      });
      realtime.notifyRoom(session.roomId);
      return void res.json({ ok: true, agent, message });
    }
    if (materialAction) {
      if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
      const actor = res.locals.v3?.actor as string | undefined;
      const batch = activeV3Batch();
      const outcome = inGroupTransaction(() => {
        if (!actor || !batch || !getDb().prepare(`SELECT 1 FROM group_v3_rooms v
          WHERE v.room_id=? AND v.batch=? AND v.active=1 AND (v.adjuster=?
            OR EXISTS (SELECT 1 FROM group_v3_room_members m
              WHERE m.room_id=v.room_id AND m.role='adjuster' AND m.actor=?))`)
          .get(session.roomId, batch, actor, actor) || getJourney(session.roomId)?.standIn === "adjuster") {
          return { ok: false as const, status: 403, error: "仅限同批次同案理赔顾问办理" };
        }
        if (materialAction === "verifyMaterials") {
          return recordExperienceMaterialCheck(session.roomId, req.body?.requestId, req.body?.materialsCount);
        }
        if (materialAction === "recordMaterialReopenReceipt") {
          return recordExperienceMaterialReopenReceipt(session.roomId, req.body?.requestId, {
            kind: req.body?.sourceKind,
            id: req.body?.sourceId,
          });
        }
        if (materialAction === "resolveMaterialDemand") {
          return resolveExperienceMaterialDemand(session.roomId, {
            openedBy: req.body?.openedBy,
            credentialKind: req.body?.credentialKind,
            credentialId: req.body?.credentialId,
          });
        }
        return reopenExperienceMaterialDemand(session.roomId, {
          openedBy: req.body?.openedBy,
          resolvedId: req.body?.resolvedId,
          evidenceKind: req.body?.evidenceKind,
          evidenceId: req.body?.evidenceId,
        });
      });
      if (!outcome.ok) return void res.status(outcome.status).json({ error: outcome.error });
      if (!outcome.idempotent) realtime.notifyRoom(session.roomId);
      return void res.json(outcome);
    }
    if (requestReferral) {
      if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
      if (!proposalEngineEnabled) return void res.status(409).json({ error: "协同提案已暂停" });
      const outcome = requestSingleCaseReferral(session.roomId, res.locals.v3?.actor, req.body.requestId);
      if (!outcome.ok) return void res.status(outcome.status).json({ error: outcome.message });
      realtime.notifyRoom(session.roomId);
      return void res.json(journeyResponse(session, res));
    }
    if (resolveProposal) {
      if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
      const { proposalId, resolution } = req.body;
      if (typeof proposalId !== "string" || !proposalId || !resolution ||
          !(getJourney(session.roomId)?.stopAfterIntakeConfirmation === undefined
            ? ["approve", "edit_send", "reject"] : ["approve", "edit_send", "reject", "prefill", "confirm_callback"]).includes(resolution.action)) {
        return void res.status(400).json({ error: "无效的提案处置动作" });
      }
      const resolutionPayload = resolution && typeof resolution === "object"
        ? {
            ...(resolution as Record<string, unknown>),
            ...((resolution as Record<string, unknown>).requestId === undefined && req.body.requestId !== undefined
              ? { requestId: req.body.requestId }
              : {}),
          }
        : {};
      return finishProposalResolution(session, proposalId, resolutionPayload, res);
    }
    if (confirmDisplay) {
      if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
      const messageId: unknown = req.body?.messageId;
      if (typeof messageId !== "string" || !/^MSG-[a-f0-9-]{36}$/i.test(messageId)) {
        return void res.status(400).json({ error: "消息编号无效" });
      }
      const accepted = inGroupTransaction(() => getJourney(session.roomId)?.standIn !== "customer" &&
        confirmExperienceDisplay(session.roomId, messageId));
      if (!accepted) return void res.status(404).json({ error: "未找到本案可确认的消息" });
      return void res.json({ ok: true });
    }
    if (reportImprovement) {
      const actor = res.locals.v3?.actor as string | undefined;
      if (!actor || getJourney(session.roomId)?.standIn === "adjuster") {
        return void res.status(403).json({ error: "请由本案理赔顾问回填整改" });
      }
      const result = mutateImprovement({ batch: activeV3Batch(), actor, role: "advisor", roomId: session.roomId },
        { ...req.body, action: "report" });
      if ("error" in result) return void res.status(result.status).json({ error: result.error });
      return void res.json(journeyResponse(session, res));
    }
    void applyJourneyHttpAction(session.roomId, session.role, req.body ?? {}).then(() => {
      realtime.notifyRoom(session.roomId);
      res.json(journeyResponse(session, res));
    }).catch(next);
  }));

  router.post("/api/journeys/:roomId/feedback", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "customer" });
    if (!session) return;
    const { roomId } = session;
    const actor: unknown = res.locals.v3?.actor;
    const batch = activeV3Batch();
    // 会话核验之后、读取旧回执之前，再以活动批次和客户席位校验。
    if (typeof actor !== "string" || !batch || !getDb().prepare(`SELECT 1 FROM group_v3_rooms v
      WHERE v.room_id=? AND v.batch=? AND v.active=1 AND (v.customer=?
        OR EXISTS (SELECT 1 FROM group_v3_room_members m
          WHERE m.room_id=v.room_id AND m.role='customer' AND m.actor=?))`).get(roomId, batch, actor, actor)) {
      return void res.status(403).json({ error: "当前席位无权评价" });
    }
    const run = getJourney(roomId);
    if (run?.stopAfterIntakeConfirmation === undefined || !run.events.some(event => event.key === "joined")) {
      return void res.status(403).json({ error: "请先进入已授权的 V5 合成案件" });
    }
    if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
    const body = req.body ?? {};
    const { messageId, requestId, sentiment, comment, expectedVersion } = body;
    if (Object.keys(body).some(key => !["messageId", "requestId", "sentiment", "comment", "expectedVersion"].includes(key)) ||
        typeof messageId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(messageId) ||
        typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId) ||
        (sentiment !== undefined && sentiment !== null && sentiment !== "up" && sentiment !== "down") ||
        (comment !== undefined && (typeof comment !== "string" || containsV5PrivateText(roomId, comment))) ||
        (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1))) {
      return void res.status(400).json({ error: "评价参数无效" });
    }
    const result = submitMessageFeedback({ roomId, messageId, requestId, sentiment, comment, expectedVersion,
      actorStandIn: run.standIn === "customer" ? "customer_stand_in" : "real" });
    if (!result.ok) return void res.status(result.status).json({ code: result.code, error: result.message });
    if (!result.idempotentReplay) realtime.notifyRoom(roomId);
    const view = publicMessageFeedback(result.feedback, Date.now());
    res.json({ ok: true, idempotentReplay: result.idempotentReplay, feedback: {
      ...result.feedback, comment: view.commentText ?? "", ...(view.redactedReason && { redactedReason: view.redactedReason }),
    } });
  });

  router.post("/api/journeys/:roomId/talk", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const reqBody = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const job = talkInJourney(session.roomId, session.role, reqBody);
    if (session.role === "customer" && typeof reqBody.requestId === "string" &&
        getJourney(session.roomId)?.stopAfterIntakeConfirmation === undefined) {
      const saved = findMessageByTransaction(session.roomId, "customer", reqBody.requestId);
      if (saved) {
        try {
          onCustomerMessageGenerateProposal(saved, proposalEngineEnabled);
        } catch (error) {
          console.error(
            `[core-bridge] 生成协同提案失败: category=${classifyErrorCategory(error)}`,
          );
        }
      }
    }
    realtime.notifyRoom(session.roomId);
    res.json(journeyResponse(session, res));
    const question = session.role === "customer" && getJourney(session.roomId)?.stopAfterIntakeConfirmation !== undefined
      && typeof reqBody.requestId === "string"
      ? findMessageByTransaction(session.roomId, "customer", reqBody.requestId)
      : null;
    const pending = question && getQuestionResolution(session.roomId, question.id);
    const work = pending ? finishV5Question(pending) : job ? finishAnswer(job) : undefined;
    if (work) void work.then(changed => {
      if (changed) realtime.notifyRoom(session.roomId);
    }).catch(() => console.error("演练知识答复写入失败"));
  });

  router.use("/api/rooms/:roomId", (req, res, next) => {
    const canReadImage = req.method === "GET" && /^\/media\/[^/]+\/?$/.test(req.path);
    const canRevokeRole = req.method === "POST" && /^\/tokens\/(rotate|revoke)\/?$/.test(req.path);
    if (!getJourney(req.params.roomId) || canReadImage || (canRevokeRole && !isV3Room(req.params.roomId))) return next();
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    res.status(409).json({ error: "请在手机演练入口办理该案件" });
  });

  router.get("/api/scenarios", (_req, res) => {
    const cases = listCases().map((c) => ({
      id: c.id,
      label: c.label,
      narrative: typeof c.demo?.narrative === "string" ? c.demo.narrative : "",
      track: c.decision.track,
      estimatedAmount: c.facts.estimatedAmount,
      riskFlags: c.facts.riskFlags,
    }));
    res.json({
      scenarios: cases,
      aiAvailable: isOnlineAiConfigured(),
    });
  });

  router.get("/api/rooms", (_req, res) => {
    const rooms = listRooms(15).map((r) => ({
      id: r.id,
      caseId: r.caseId,
      title: r.title,
      scenarioKey: r.scenarioKey,
      stage: r.stage,
      track: r.track,
      updatedAt: r.updatedAt,
    }));
    res.json({ rooms });
  });

  router.post("/api/rooms", (req, res) => {
    if (!req.is("application/json")) {
      res.status(415).json({ error: "建群请求需要 JSON 参数" });
      return;
    }
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const rawScenario = typeof body.scenarioKey === "string" ? body.scenarioKey : "C-DAY-001";
    const allowedScenarios = new Set(["C-DAY-001", "C-NIGHT-002", "C-SLA-003", "CUSTOM"]);
    if (!allowedScenarios.has(rawScenario)) {
      res.status(400).json({ error: "不支持的示例剧本标识" });
      return;
    }

    const aiMode: AiEngineMode = body.aiMode === "online" ? "online" : "offline";
    const customFacts =
      body.customFacts && typeof body.customFacts === "object"
        ? (body.customFacts as Record<string, unknown>)
        : undefined;

    const created = bootstrapDemoRoom({
      scenarioKey: rawScenario as "C-DAY-001" | "C-NIGHT-002" | "C-SLA-003" | "CUSTOM",
      title: typeof body.title === "string" ? body.title.slice(0, 80) : undefined,
      aiMode,
      customFacts: customFacts
        ? {
            estimatedAmount:
              typeof customFacts.estimatedAmount === "number" &&
              Number.isFinite(customFacts.estimatedAmount) &&
              customFacts.estimatedAmount >= 0
                ? customFacts.estimatedAmount
                : 3200,
            hasInjury: Boolean(customFacts.hasInjury),
            customerWantsOnsite: Boolean(customFacts.customerWantsOnsite),
            consentSelfService: customFacts.consentSelfService !== false,
            riskFlags: Array.isArray(customFacts.riskFlags)
              ? customFacts.riskFlags.filter((f): f is string => typeof f === "string").slice(0, 8)
              : [],
          }
        : undefined,
    });

    res.status(201).json({
      room: {
        id: created.room.id,
        caseId: created.room.caseId,
        title: created.room.title,
        track: created.room.track,
        stage: created.room.stage,
      },
      adjuster: {
        token: created.adjusterToken.token,
        joinCode: created.adjusterToken.joinCode,
        expiresAt: created.adjusterToken.expiresAt,
      },
      customer: {
        token: created.customerToken.token,
        joinCode: created.customerToken.joinCode,
        expiresAt: created.customerToken.expiresAt,
      },
    });
  });

  router.post("/api/join", (req, res) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const joinCode = typeof body.joinCode === "string" ? body.joinCode : "";
    const redeemed = redeemJoinCode(joinCode);
    if (!redeemed) {
      res.status(401).json({ error: "加入口令不存在、已失效或已被理赔岗吊销" });
      return;
    }
    res.json({
      roomId: redeemed.roomId,
      journey: Boolean(getJourney(redeemed.roomId)),
      role: redeemed.role,
      displayName: redeemed.displayName,
      token: redeemed.issued.token,
      joinCode: redeemed.issued.joinCode,
      expiresAt: redeemed.issued.expiresAt,
    });
  });

  router.post("/api/qr", asyncHandler(async (req, res) => {
    const target = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!target || target.length > 512 || !/^https?:\/\/[^\s]+$/i.test(target)) {
      res.status(400).json({ error: "二维码内容必须是有效的 HTTP/HTTPS 链接" });
      return;
    }
    try {
      const svg = await QRCode.toString(target, {
        type: "svg",
        margin: 1,
        width: 220,
        errorCorrectionLevel: "M",
      });
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.send(svg);
    } catch {
      res.status(500).json({ error: "二维码生成失败" });
    }
  }));

  router.get("/api/session", (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    res.json({
      roomId: session.roomId,
      role: session.role,
      displayName: session.displayName,
      expiresAt: session.expiresAt,
    });
  });

  router.post("/api/ws-ticket", (req, res, next) => {
    const session = requireSession(req, res);
    if (!session) return;
    try {
      const ticket = realtime.issueTicket(session);
      res.json({ ticket });
    } catch (err) {
      if (isHttpClientError(err)) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get("/api/rooms/:roomId/snapshot", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const snapshot = getRoomSnapshot(session.roomId, session.role, {
      aiAvailable: isOnlineAiConfigured(),
    });
    if (!snapshot) {
      res.status(404).json({ error: "专项群不存在" });
      return;
    }
    res.json(snapshot);
  });

  router.post("/api/rooms/:roomId/messages", asyncHandler(async (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const room = getRoom(session.roomId);
    if (!room) {
      res.status(404).json({ error: "专项群不存在" });
      return;
    }

    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.body === "string" ? body.body.trim() : "";
    const clientTxnId = typeof body.clientTxnId === "string" ? body.clientTxnId.slice(0, 80) : null;
    const replyToId = typeof body.replyToId === "string" && body.replyToId.trim() ? body.replyToId.trim() : null;
    const mediaIds = Array.isArray(body.mediaIds)
      ? body.mediaIds.filter((id): id is string => typeof id === "string" && id.startsWith("MED-")).slice(0, 9)
      : [];
    const requestedVisibility = body.visibility === "internal" ? "internal" : "all";
    const mentionAgent =
      typeof body.mentionAgent === "string" && ALLOWED_AGENTS.has(body.mentionAgent as AgentKind)
        ? (body.mentionAgent as AgentKind)
        : null;

    if (!text && !mediaIds.length) {
      res.status(400).json({ error: "消息正文与图片不能同时为空" });
      return;
    }
    if (Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES) {
      res.status(400).json({ error: "消息正文超过长度限制" });
      return;
    }

    // 客户绝不能发内部消息或调用后台多 Agent 路由
    if (session.role === "customer" && (requestedVisibility === "internal" || mentionAgent)) {
      res.status(403).json({ error: "客户角色无权发送内部消息或调用后台 Agent" });
      return;
    }

    const existing = findMessageByTransaction(room.id, session.role, clientTxnId);
    if (existing) {
      res.status(201).json({ status: "sent", message: existing });
      return;
    }
    const visibleTo = requestedVisibility === "all" && !mentionAgent ? "customer" : session.role;
    if (replyToId && !isMessageVisible(room.id, replyToId, visibleTo)) {
      res.status(404).json({ error: "引用消息不存在或不可见" });
      return;
    }
    if (!mediaIds.every((id) => ownsMedia(room.id, id, session.role))) {
      res.status(404).json({ error: "附件不存在或不属于当前角色" });
      return;
    }

    if (session.role === "adjuster") {
      if (requestedVisibility === "internal" || mentionAgent) {
        const { message, deduplicated } = appendMessage({
          roomId: room.id,
          clientTxnId,
          senderRole: "adjuster",
          senderName: room.adjusterName,
          visibility: "internal",
          kind: mediaIds.length ? "image" : "text",
          body: text,
          replyToId,
          mediaIds,
        });
        if (!deduplicated && mentionAgent) {
          realtime.notifyRoom(room.id);
          await handleAdjusterMention(room.id, mentionAgent, text);
        }
        realtime.notifyRoom(room.id);
        res.status(201).json({ status: "sent", message });
        return;
      }

      // 理赔岗对客发言：必须经过独立出站过滤器！
      const safe = sendCustomerSafeMessage(room, {
        senderRole: "adjuster",
        senderName: room.adjusterName,
        body: text,
        replyToId,
        clientTxnId,
        mediaIds,
      });
      realtime.notifyRoom(room.id);
      if (!safe.ok) {
        res.status(422).json({
          error: safe.reason,
          ruleId: safe.ruleId,
          matched: safe.matched,
        });
        return;
      }
      res.status(201).json({ status: "sent", message: safe.message });
      return;
    }

    // 客户发言：始终对群内可见，并交由理赔 Agent 判断 L1/L2/L3 响应
    const journeyRun = getJourney(room.id);
    const { message, deduplicated } = appendMessage({
      roomId: room.id,
      clientTxnId,
      senderRole: "customer",
      senderName: room.customerName,
      visibility: "all",
      kind: mediaIds.length ? "image" : "text",
      body: text,
      replyToId,
      mediaIds,
      ...(journeyRun ? { senderStandIn: journeyRun.standIn === "customer" ? "customer_stand_in" : "real" } : {}),
    });
    if (!deduplicated && text) {
      realtime.notifyRoom(room.id);
      await handleCustomerTextMessage(room.id, text, message.id);
    }
    realtime.notifyRoom(room.id);
    res.status(201).json({ status: "sent", message });
  }));

  router.delete("/api/rooms/:roomId/messages/:messageId", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const result = recallMessage(session.roomId, req.params.messageId, session.role);
    if (!result.ok) {
      res.status(result.status).json({ error: result.reason ?? "撤回失败" });
      return;
    }
    realtime.notifyRoom(session.roomId);
    res.json({ ok: true });
  });

  router.post("/api/rooms/:roomId/read", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const ids = Array.isArray(body.messageIds)
      ? body.messageIds.filter((id): id is string => typeof id === "string" && id.startsWith("MSG-"))
      : [];
    const updated = markMessagesRead(session.roomId, session.role, ids);
    if (updated > 0) realtime.notifyRoom(session.roomId);
    res.json({ ok: true, updated });
  });

  router.post("/api/rooms/:roomId/media", (req, res, next) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const room = getRoom(session.roomId);
    if (!room) {
      res.status(404).json({ error: "专项群不存在" });
      return;
    }

    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const rawBase64 = typeof body.dataBase64 === "string" ? body.dataBase64.trim() : "";
    const stripped = rawBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
    if (!stripped) {
      res.status(400).json({ error: "缺少图片数据" });
      return;
    }

    let buffer: Buffer;
    try {
      buffer = Buffer.from(stripped, "base64");
    } catch {
      res.status(400).json({ error: "图片编码格式无效" });
      return;
    }

    const metaInput = body.meta && typeof body.meta === "object" ? (body.meta as Record<string, unknown>) : null;
    const source: "camera" | "gallery" = metaInput?.source === "gallery" ? "gallery" : "camera";
    const gpsKm =
      typeof metaInput?.gpsKm === "number" && Number.isFinite(metaInput.gpsKm) && metaInput.gpsKm >= 0
        ? metaInput.gpsKm
        : 0.2;
    const photoMeta: PhotoMeta = {
      source,
      gpsKm,
      takenAt: typeof metaInput?.takenAt === "string" ? metaInput.takenAt : new Date().toISOString(),
    };

    const survey = body.survey === true && session.role === "customer";
    const txn = typeof body.clientTxnId === "string" ? body.clientTxnId.slice(0, 80) : null;
    const caption = typeof body.caption === "string" ? body.caption.trim() : "";
    if (survey && Buffer.byteLength(caption, "utf8") > MAX_TEXT_BYTES) {
      res.status(400).json({ error: "图片说明超过长度限制" });
      return;
    }

    try {
      const uploaded = inGroupTransaction(() => {
        const existing = survey ? findMessageByTransaction(room.id, session.role, txn) : null;
        if (existing) {
          const media = existing.mediaMeta?.[0];
          return media ? { id: media.id, mimeType: media.mimeType, message: existing } : null;
        }

        const saved = saveMedia({
          roomId: room.id,
          uploaderRole: session.role,
          buffer,
          meta: survey ? photoMeta : undefined,
        });
        if (!survey) return { id: saved.id, mimeType: saved.mimeType };

        const journeyRun = getJourney(room.id);
        const { message } = appendMessage({
          roomId: room.id,
          clientTxnId: txn,
          senderRole: "customer",
          senderName: room.customerName,
          kind: "image",
          body: caption || "已上传合成查勘照片",
          mediaIds: [saved.id],
          ...(journeyRun ? { senderStandIn: journeyRun.standIn === "customer" ? "customer_stand_in" : "real" } : {}),
        });
        handleCustomerPhotoSurvey(room.id, photoMeta, saved.id);
        return { id: saved.id, mimeType: saved.mimeType, message };
      });
      if (!uploaded) {
        res.status(409).json({ error: "该次上传已撤回或已用于其他消息" });
        return;
      }
      if (uploaded.message) realtime.notifyRoom(room.id);
      res.status(201).json(uploaded);
    } catch (err) {
      if (isHttpClientError(err)) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  router.get("/api/rooms/:roomId/media/:mediaId", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const mediaId = req.params.mediaId;
    const media = isMediaVisible(session.roomId, mediaId, session.role) && getMedia(session.roomId, mediaId);
    if (!media) {
      res.status(404).json({ error: "图片不存在" });
      return;
    }
    res.setHeader("Content-Type", media.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(media.data);
  });

  router.post("/api/rooms/:roomId/card-action", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "consent_self_service" || action === "request_onsite") {
      if (session.role !== "customer") {
        res.status(403).json({ error: "仅客户可主动变更服务方式意愿" });
        return;
      }
      handleCustomerPreferenceChange(
        session.roomId,
        action === "consent_self_service" ? "self_service" : "onsite",
      );
      realtime.notifyRoom(session.roomId);
      res.json({ ok: true });
      return;
    }

    if (action === "request_human") {
      triggerHumanTakeover(
        session.roomId,
        session.role === "customer" ? "客户点击卡片按钮「立即转专属顾问」" : "理赔岗主动接管群聊",
      );
      realtime.notifyRoom(session.roomId);
      res.json({ ok: true });
      return;
    }

    if (action === "resume_agent") {
      if (session.role !== "adjuster") {
        res.status(403).json({ error: "仅理赔岗可恢复助理协同状态" });
        return;
      }
      resumeAgentMode(session.roomId);
      realtime.notifyRoom(session.roomId);
      res.json({ ok: true });
      return;
    }

    res.status(400).json({ error: "不支持的卡片动作" });
  });

  // ===== 以下均为理赔岗专属接口（客户访问严格返回 403） =====

  router.post("/api/rooms/:roomId/tokens/rotate", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const room = getRoom(session.roomId);
    if (!room) {
      res.status(404).json({ error: "专项群不存在" });
      return;
    }
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const targetRole: GroupRole = body.role === "adjuster" ? "adjuster" : "customer";
    revokeRoleTokens(room.id, targetRole);
    realtime.disconnectRole(room.id, targetRole);
    const issued = issueRoleToken(
      room.id,
      targetRole,
      targetRole === "customer" ? room.customerName : room.adjusterName,
    );
    realtime.notifyRoom(room.id);
    res.json({
      role: issued.role,
      token: issued.token,
      joinCode: issued.joinCode,
      expiresAt: issued.expiresAt,
    });
  });

  router.post("/api/rooms/:roomId/tokens/revoke", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const role: GroupRole = req.body?.role === "adjuster" ? "adjuster" : "customer";
    const count = revokeRoleTokens(session.roomId, role);
    realtime.disconnectRole(session.roomId, role);
    realtime.notifyRoom(session.roomId);
    res.json({ ok: true, revoked: count });
  });

  router.post("/api/rooms/:roomId/drafts/:draftId/send", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.body === "string" ? body.body : "";
    const result = sendDraftToCustomer(session.roomId, req.params.draftId, text);
    realtime.notifyRoom(session.roomId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.reason, ruleId: result.ruleId });
      return;
    }
    res.json({ ok: true, message: result.message });
  });

  router.post("/api/rooms/:roomId/drafts/:draftId/reject", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const updated = resolveDraft(session.roomId, req.params.draftId, { status: "rejected" });
    if (!updated) {
      const exists = getDraft(session.roomId, req.params.draftId);
      res.status(exists ? 409 : 404).json({ error: exists ? "该草稿已处理" : "草稿不存在" });
      return;
    }
    realtime.notifyRoom(session.roomId);
    res.json({ ok: true, draft: updated });
  });

  router.post("/api/rooms/:roomId/rewrite", asyncHandler(async (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const room = getRoom(session.roomId);
    if (!room) {
      res.status(404).json({ error: "专项群不存在" });
      return;
    }
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const style =
      body.style === "warmer" || body.style === "shorter" || body.style === "polish"
        ? body.style
        : "polish";
    if (!text) {
      res.status(400).json({ error: "待改写文本不能为空" });
      return;
    }
    const rewritten = await rewriteDraftText(room, text, style);
    res.json(rewritten);
  }));

  router.post("/api/rooms/:roomId/guardrails/low-carbon", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const out = triggerLowCarbonGuardrail(session.roomId);
    if (!out.result) {
      res.status(422).json({ error: "当前剧本没有低碳核价数据，请使用日间小额剧本演练。" });
      return;
    }
    realtime.notifyRoom(session.roomId);
    res.json({ result: out.result, preventedLoss: out.room.preventedLoss });
  });

  router.post("/api/rooms/:roomId/guardrails/assessment", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const action =
      body.action === "approve_and_send" || body.action === "send_payout"
        ? body.action
        : "try_send_formal";
    const out = triggerAssessmentAction(session.roomId, action);
    realtime.notifyRoom(session.roomId);
    res.json({ decision: out.decision, assessmentApproved: out.room.assessmentApproved });
  });

  router.post("/api/rooms/:roomId/guardrails/acceptance", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const lossAssessorId = typeof body.lossAssessorId === "string" && body.lossAssessorId.trim()
      ? body.lossAssessorId.trim()
      : "ASSESSOR-01";
    const acceptorId = typeof body.acceptorId === "string" && body.acceptorId.trim()
      ? body.acceptorId.trim()
      : "ACCEPTOR-02";
    const onsite = Boolean(body.onsite);
    const out = triggerAcceptanceGuardrail(session.roomId, lossAssessorId, acceptorId, onsite);
    realtime.notifyRoom(session.roomId);
    res.json({ decision: out.decision });
  });

  router.post("/api/rooms/:roomId/fuse", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const hours = typeof body.hours === "number" && Number.isFinite(body.hours) ? body.hours : 0;
    const out = triggerFuseTimeline(session.roomId, hours);
    realtime.notifyRoom(session.roomId);
    res.json({ hours: out.room.fuseHours, level: out.level });
  });

  router.post("/api/rooms/:roomId/agent-mode", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    if (body.mode === "human_takeover") {
      triggerHumanTakeover(session.roomId, "理赔岗主动切换为人工接管模式");
    } else {
      resumeAgentMode(session.roomId);
    }
    realtime.notifyRoom(session.roomId);
    res.json({ ok: true });
  });

  router.post("/api/rooms/:roomId/ai-mode", (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const mode: AiEngineMode = body.mode === "online" ? "online" : "offline";
    if (mode === "online" && !isOnlineAiConfigured()) {
      res.status(400).json({ error: "尚未配置平台模型网关，当前仅可使用离线确定性模式" });
      return;
    }
    updateRoom(session.roomId, { aiMode: mode });
    realtime.notifyRoom(session.roomId);
    res.json({ ok: true, aiMode: mode });
  });

  // L2 协同提案查询、秒批审定与四项质检（仅理赔顾问可见可操作，客户访问严格返回 403）
  const handleGetProposals: express.RequestHandler = (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const proposalId = req.query.proposalId;
    if (proposalId === undefined) {
      res.json(getAdjusterProposalsPayload(session.roomId));
      return;
    }
    if (typeof proposalId !== "string" || !/^prop_[0-9a-f-]{36}$/i.test(proposalId)) {
      res.status(400).json({ error: "无效的协同提案编号", code: "INVALID_PROPOSAL_ID" });
      return;
    }
    const receipt = getAdjusterProposalReceipt(session.roomId, proposalId);
    if (!receipt) {
      res.status(404).json({ error: "协同提案不存在", code: "PROPOSAL_NOT_FOUND" });
      return;
    }
    res.json(receipt);
  };

  function finishProposalResolution(
    session: AuthSession, proposalId: string, body: Record<string, unknown>, res: express.Response,
  ) {
    const rawAction = typeof body.action === "string" ? body.action : "";
    const normalizedAction = rawAction === "edit_and_send" ? "edit_send" : rawAction;
    const allowed: ProposalResolutionAction[] = [
      "approve",
      "edit_send",
      "reject",
      "prefill",
      "confirm_callback",
    ];
    if (!allowed.includes(normalizedAction as ProposalResolutionAction)) {
      res.status(400).json({ error: "无效的提案处置动作" });
      return;
    }
    if (!proposalEngineEnabled && (normalizedAction === "approve" || normalizedAction === "edit_send" || normalizedAction === "prefill")) {
      res.status(409).json({ error: "协同提案已暂停，请在群内手动回应", code: "PROPOSAL_ENGINE_PAUSED" });
      return;
    }
    if (body.requestId !== undefined && typeof body.requestId !== "string") {
      res.status(400).json({ error: "请求编号无效", code: "INVALID_REQUEST_ID" });
      return;
    }
    const outcome = resolveJourneyProposal({
      roomId: session.roomId,
      proposalId,
      action: normalizedAction as ProposalResolutionAction,
      operatorId: session.displayName || "专属理赔顾问",
      operatorHash: res.locals.v3?.actor,
      editedBody: typeof body.editedBody === "string" ? body.editedBody : undefined,
      rejectReason: typeof body.rejectReason === "string" ? body.rejectReason : undefined,
      externalMessageId: typeof body.externalMessageId === "string" ? body.externalMessageId : undefined,
      requestId: typeof body.requestId === "string" ? body.requestId : undefined,
    });
    if (!outcome.ok) {
      res.status(outcome.status).json({
        error: outcome.message,
        code: outcome.code,
        proposal: outcome.proposal,
      });
      return;
    }
    if (!outcome.idempotent) realtime.notifyRoom(session.roomId);
    const hasJourney = Boolean(getJourney(session.roomId));
    res.json({
      ...outcome,
      ...(hasJourney ? { snapshot: journeyResponse(session, res) } : {}),
    });
  }

  const handleResolveProposal: express.RequestHandler = (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    finishProposalResolution(session, req.params.proposalId, body, res);
  };

  const handleQualityReview: express.RequestHandler = (req, res) => {
    const session = requireSession(req, res, { roomId: req.params.roomId, role: "adjuster" });
    if (!session) return;
    const review = buildJourneyQualityReview(session.roomId);
    if (!review) {
      res.status(404).json({ error: "专项群不存在" });
      return;
    }
    res.json(review);
  };

  router.get("/api/journeys/:roomId/proposals", handleGetProposals);
  router.post("/api/journeys/:roomId/proposals/:proposalId/resolve", handleResolveProposal);
  router.get("/api/journeys/:roomId/quality-review", handleQualityReview);

  return router;
}
