import { createHash } from "node:crypto";
import type { Request, Response, Router } from "express";
import { readProposalStatsForRoom } from "../core/proposal-engine";
import { asyncHandler } from "../http-hardening";
import { getDb } from "../store";
import { buildJourneyQualityReview } from "./core-bridge";
import { getJourney, journeyManagerSnapshot } from "./journey";
import { resolveProjectIdentity, validPlatformSession, type PlatformSession } from "./v3-access-identity";
import { readPrivateV3Config } from "./v3-improvement-access";
import { getScenarioPack, hasScenarioPack } from "./v3-packs";
import { buildMirrorProjection, isMirrorReadableMedia, type ObservationRoom } from "./v5-observation";

interface StageConfig {
  session: PlatformSession;
  ownerSubjectHash: string;
}

type StageRoom = ObservationRoom & { session: string; active: number };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const validSession = (value: string) => /^[\w-]{1,64}$/.test(value);

function stageConfig(): StageConfig | null {
  const bytes = readPrivateV3Config(process.env.CLAIM_V4_LIVE_STAGE_CONFIG);
  if (!bytes) return null;
  try {
    const config = JSON.parse(bytes.toString("utf8")) as Partial<StageConfig> | null;
    if (!config || !validPlatformSession(config.session) ||
        typeof config.ownerSubjectHash !== "string" || !/^[a-f0-9]{64}$/.test(config.ownerSubjectHash)) return null;
    return { session: config.session, ownerSubjectHash: config.ownerSubjectHash };
  } catch {
    return null;
  }
}

function forbidden(res: Response) {
  res.status(403).json({ error: "当前会话无法查看项目演练镜像" });
  return null;
}

export function isLiveStageEnabled(): boolean {
  const bind = process.env.HOST ?? "127.0.0.1";
  return ["127.0.0.1", "::1"].includes(bind) && stageConfig() !== null;
}

export type LiveStageAuthEvaluation =
  | { ok: true; actor: string; authenticated: true }
  | { ok: false; status: 401 | 403 | 503; error: string; authenticated: boolean; upstreamError: boolean };

export async function evaluateLiveStageRequest(req: Request,
  isDedicatedSeat?: (subject: string) => boolean): Promise<LiveStageAuthEvaluation> {
  const denied = (authenticated = false): LiveStageAuthEvaluation => ({
    ok: false,
    status: 403,
    error: "当前会话无法查看项目演练镜像",
    authenticated,
    upstreamError: false,
  });
  const bind = process.env.HOST ?? "127.0.0.1";
  const mode = req.headers["x-claim-platform-mode"];
  // The existing gateway sets this header on the old quality route only. The
  // platform session is verified over the trusted socket on every stage read.
  if (!["127.0.0.1", "::1"].includes(bind) || (mode !== undefined && mode !== "regular")) return denied(false);
  const before = stageConfig();
  if (!before) return denied(false);

  try {
    const identity = await resolveProjectIdentity(before.session, req.headers.cookie);
    if (!identity) {
      return { ok: false, status: 401, error: "请使用有效的普通平台会话", authenticated: false, upstreamError: false };
    }
    const current = stageConfig();
    const subject = digest(JSON.stringify(identity.subject));
    if (!current || before.ownerSubjectHash !== current.ownerSubjectHash || current.ownerSubjectHash !== subject ||
        current.session.socketPath !== before.session.socketPath || current.session.path !== before.session.path ||
        current.session.cookie !== before.session.cookie) return denied(true);
    const account = digest(identity.username);
    if (isDedicatedSeat?.(identity.subject) ||
      getDb().prepare(`SELECT 1 FROM group_v3_rooms v WHERE v.active=1 AND (v.customer=? OR v.adjuster=?
        OR EXISTS (SELECT 1 FROM group_v3_room_members m WHERE m.room_id=v.room_id AND m.actor=?))`).get(account, account, account)) {
      return denied(true);
    }
    return { ok: true, actor: subject, authenticated: true };
  } catch {
    return { ok: false, status: 503, error: "平台会话核验暂不可用", authenticated: false, upstreamError: true };
  }
}

export async function authenticateLiveStage(req: Request, res: Response,
  isDedicatedSeat?: (subject: string) => boolean) {
  const result = await evaluateLiveStageRequest(req, isDedicatedSeat);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return null;
  }
  return result.actor;
}

function listSessions(activeBatch: string | undefined, singleCasePack?: string) {
  const rows = getDb().prepare(`SELECT batch AS session, pack_id AS packId, active FROM group_v3_rooms
    ORDER BY active DESC, batch, pack_id, rowid DESC`).all() as unknown as Pick<StageRoom, "session" | "packId" | "active">[];
  const sessions = new Map<string, { id: string; title: string; active: boolean; cases: { pack: string; title: string }[] }>();
  for (const { session, packId, active } of rows) {
    if (!validSession(session) || !hasScenarioPack(packId)) continue;
    const pack = getScenarioPack(packId)!;
    let entry = sessions.get(session);
    if (!entry) {
      entry = { id: session, title: session, active: false, cases: [] };
      sessions.set(session, entry);
    }
    entry.active ||= active === 1 && session === activeBatch;
    if (!entry.cases.some(item => item.pack === packId)) {
      entry.cases.push({ pack: packId, title: pack.title });
    }
  }
  if (activeBatch && singleCasePack && hasScenarioPack(singleCasePack) && !sessions.has(activeBatch)) {
    sessions.set(activeBatch, { id: activeBatch, title: activeBatch, active: true,
      cases: [{ pack: singleCasePack, title: getScenarioPack(singleCasePack)!.title }] });
  }
  return { sessions: [...sessions.values()] };
}

export function mountLiveStage(router: Router, getBatch: () => string | undefined,
  isDedicatedSeat?: (subject: string) => boolean, getSingleCasePack?: () => string | undefined) {
  router.all(["/api/v4/live-stage/sessions", "/api/v4/live-stage/snapshot", "/api/v4/live-stage/media/:mediaId"],
    asyncHandler(async (req, res) => {
      if (req.method !== "GET") {
        res.set("Allow", "GET").status(405).json({ error: "镜像仅支持读取" });
        return;
      }
      const actor = await authenticateLiveStage(req, res, isDedicatedSeat);
      if (!actor) return;

      const path = req.path;
      const query = new URLSearchParams(req.originalUrl.split("?").slice(1).join("?"));
      try {
        const batch = getBatch();
        const singleCasePack = getSingleCasePack?.();
        if (path === "/api/v4/live-stage/sessions" && query.size === 0) {
          res.json(listSessions(batch, singleCasePack));
          return;
        }
        const session = query.get("session");
        const pack = query.get("pack");
        if ((!req.params.mediaId && path !== "/api/v4/live-stage/snapshot") || query.size !== 2 || !session || !pack ||
            !validSession(session) || !hasScenarioPack(pack)) {
          res.status(400).json({ error: "无效的场次或案件参数" });
          return;
        }
        const room = getDb().prepare(`SELECT room_id AS roomId, pack_id AS packId, active, batch AS session
          FROM group_v3_rooms WHERE batch=? AND pack_id=? ORDER BY active DESC, rowid DESC LIMIT 1`).get(session, pack) as StageRoom | undefined;
        if (!room) {
          if (path === "/api/v4/live-stage/snapshot" && session === batch && pack === singleCasePack) {
            res.json({ session, pack, awaitingReport: true });
            return;
          }
          forbidden(res);
          return;
        }
        const asOf = Date.now();
        const active = room.active === 1 && room.session === batch;
        if (req.params.mediaId) {
          const media = active ? isMirrorReadableMedia(room.roomId, req.params.mediaId, asOf) : null;
          if (!media) {
            res.status(404).json({ error: "找不到可展示的合成媒体" });
            return;
          }
          res.set("X-Content-Type-Options", "nosniff").type(media.mimeType).send(media.data);
          return;
        }
        const mirror = buildMirrorProjection(room, session, actor, asOf, !active);
        const { events, workOrders, promises, singleCase, intakeReceipt } = journeyManagerSnapshot(room.roomId, pack, asOf, true);
        const auditRows = getDb().prepare(`SELECT rule_id AS ruleId, category, effect, created_at AS createdAt
          FROM group_audit_logs
          WHERE room_id = ? AND created_at <= ?
            AND (rule_id LIKE 'OB_%' OR rule_id LIKE 'R4_%' OR rule_id LIKE 'KNOWLEDGE_%' OR rule_id LIKE 'PROPOSAL_%')
          ORDER BY created_at DESC, rowid DESC LIMIT 5`).all(room.roomId, asOf) as Array<{
            ruleId: string; category: string; effect: string; createdAt: number;
          }>;
        const quality = active ? buildJourneyQualityReview(room.roomId) : null;
        const journey = getJourney(room.roomId);
        const insights = {
          proposalStats: readProposalStatsForRoom(getDb(), room.roomId),
          auditIntercepts: auditRows,
          qualityReview: quality ? {
            checkedMessages: quality.checkedMessages,
            highRiskCount: quality.highRiskCount,
            warnCount: quality.warnCount,
            findings: quality.findings.map(({ checkId, label, status, messageId, suggestion }) => ({
              checkId, label, status, messageId, suggestion,
            })),
          } : null,
          visionMeta: journey?.visionPrecheck ? {
            result: journey.visionPrecheck.result,
            source: journey.visionPrecheck.source,
            elapsedMs: journey.visionPrecheck.elapsedMs,
          } : null,
        };
        res.json({ session, pack, active, asOf, mirror, evidence: { events, workOrders, promises, singleCase, intakeReceipt }, insights });
      } catch {
        res.status(503).json({ error: "合成演练镜像暂不可用" });
      }
    }));
}
