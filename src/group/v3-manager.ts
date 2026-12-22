import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { isHttpClientError } from "../http-hardening";
import { getDb } from "../store";
import { getRoom } from "./store";
import { journeyManagerSnapshot } from "./journey";
import { reconcileClaims } from "./manager-evidence";
import { resolveIdentity, validPlatformSession, type PlatformSession } from "./v3-access-identity";
import { getScenarioPack, hasScenarioPack } from "./v3-packs";
import { managerExperience } from "./v3-experience-evidence";
import { readPrivateV3Config } from "./v3-improvement-access";
import { managerImprovements, mutateImprovement } from "./v3-improvements";
import { isPackReopenEnabled, isSingleCaseV3Batch, reopenV3PackRoom } from "./v3-access";

interface Access {
  batch: string;
  managerHashes: string[];
  session: PlatformSession;
  mirrorAccess?: unknown;
}

function readAccess(path: string | undefined, batch: string | undefined): Access | null {
  if (!batch) return null;
  const bytes = readPrivateV3Config(path);
  if (!bytes) return null;
  try {
    const config: Access = JSON.parse(bytes.toString("utf8"));
    if (config?.batch !== batch || !validPlatformSession(config.session) ||
        !Array.isArray(config.managerHashes) || config.managerHashes.length > 32 ||
        config.managerHashes.some(value => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))) return null;
    return config;
  } catch {
    return null;
  }
}

const knownNeeds = [
  { label: "人工接管", start: "human", end: "humanReply" },
  { label: "现场查勘", start: "requestOnsite", end: "onsite" },
  { label: "修换复核", start: "review", end: "reviewDone" },
  { label: "账单异议", start: "billReview", end: "billReviewDone" },
  { label: "回访问题", start: "low", end: "feedback", alternate: "supervisorFeedback" },
] as const;

function projectExperienceWhitelist(experience: NonNullable<ReturnType<typeof managerExperience>>) {
  const proof = (item: { id: string; at: number }) => ({ id: item.id, at: item.at });
  return {
    cases: experience.cases.map(row => ({
      id: row.id,
      observed: row.observed,
      needs: row.needs.map(need => ({
        label: need.label,
        demands: need.demands,
        open: need.open,
        resolved: need.resolved,
        followUps: need.followUps,
        reopens: need.reopens,
        evidence: need.evidence.map(item => ({ id: item.id, at: item.at, kind: item.kind })),
        episodes: need.episodes.map(episode => ({
          openedBy: episode.openedBy,
          status: episode.status,
          followUps: episode.followUps,
          reopens: episode.reopens,
          resolvedBy: episode.resolvedBy ? {
            id: episode.resolvedBy.id,
            at: episode.resolvedBy.at,
            credentialKind: episode.resolvedBy.credentialKind,
          } : null,
          evidence: episode.evidence.map(item => ({ id: item.id, at: item.at, kind: item.kind })),
        })),
      })),
      feedback: row.feedback.map(item => ({ sent: proof(item.sent), read: item.read ? proof(item.read) : null })),
      invitations: row.invitations.map(item => ({ eligible: proof(item.eligible), delivered: item.delivered ? proof(item.delivered) : null })),
      rating: row.rating ? { id: row.rating.id, at: row.rating.at, linkage: row.rating.linkage } : null,
    })),
    totals: {
      observationCoverage: experience.totals.observationCoverage,
      needs: experience.totals.needs.map(item => ({ label: item.label, numerator: item.numerator, denominator: item.denominator })),
      demandCounts: experience.totals.demandCounts.map(item => ({
        key: item.key,
        label: item.label,
        cases: item.cases,
        demands: item.demands,
        open: item.open,
        resolved: item.resolved,
        followUps: item.followUps,
        reopens: item.reopens,
      })),
      feedbackRead: experience.totals.feedbackRead,
      invitationDelivery: experience.totals.invitationDelivery,
      invitedRating: experience.totals.invitedRating,
      independentRatings: experience.totals.independentRatings,
    },
  };
}

function snapshot(batch: string, actor: string) {
  const asOf = Date.now();
  const rooms = getDb().prepare("SELECT room_id,pack_id,adjuster FROM group_v3_rooms WHERE batch=? AND active=1 ORDER BY pack_id")
    .all(batch) as Array<{ room_id: string; pack_id: string; adjuster: string }>;
  const cases = rooms.map(({ room_id, pack_id }) => {
    if (!hasScenarioPack(pack_id)) throw new Error("演练资料包无效");
    const detail = journeyManagerSnapshot(room_id, pack_id, asOf);
    return { id: pack_id, batch, title: getRoom(room_id)?.title || getScenarioPack(pack_id)!.title, ...detail };
  });
  const report = reconcileClaims({ synthetic: true, batch, asOf, cases });
  const rawExperience = managerExperience(batch, rooms, asOf);
  const experience = rawExperience ? projectExperienceWhitelist(rawExperience) : undefined;
  const improvements = managerImprovements(batch, actor, rooms, asOf);
  const needs = knownNeeds.map(kind => {
    const groups = cases.flatMap(({ id, events }) => {
      const start = events.findIndex(event => event.key === kind.start);
      return start < 0 ? [] : [{
        id,
        resolved: events.slice(start + 1).some(event => event.key === kind.end ||
          ("alternate" in kind && event.key === kind.alternate)),
        simulated: Boolean(events[start].simulatedBy),
      }];
    });
    return { label: kind.label, groups };
  });
  // 仅输出不可逆摘要作为批次变更标识，避免外泄内部批次号（保留既有安全断言）。
  const batchToken = createHash("sha256").update(batch).digest("hex").slice(0, 16);
  return {
    asOf, totals: report.totals, needs, notReady: report.notReady,
    ...(isPackReopenEnabled() && !isSingleCaseV3Batch() ? { packReopenEnabled: true } : {}),
    ...(experience ? { experience } : {}),
    ...(improvements ? { improvements } : {}),
    cases: report.cases.map((row, index) => {
      const { title, events, workOrders, feedback } = cases[index];
      return { ...row, batchToken, title, events, workOrders, feedback };
    }),
  };
}

function mirrorGrant(access: Access) {
  const value = access.mirrorAccess;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { observerHashes, packs } = value as { observerHashes?: unknown; packs?: unknown };
  if (Object.keys(value).some(key => key !== "observerHashes" && key !== "packs") ||
      !Array.isArray(observerHashes) || !observerHashes.length || observerHashes.length > 32 ||
      observerHashes.some(hash => typeof hash !== "string" || !access.managerHashes.includes(hash)) ||
      new Set(observerHashes).size !== observerHashes.length ||
      (packs !== undefined && (!Array.isArray(packs) || !packs.length ||
        packs.some(pack => typeof pack !== "string" || !hasScenarioPack(pack)) ||
        new Set(packs).size !== packs.length))) return null;
  return { observerHashes: observerHashes as string[], packs: packs as string[] | undefined };
}

const isLoopbackBind = () => ["127.0.0.1", "::1"].includes(process.env.HOST ?? "127.0.0.1");

export function readManagerCapabilities(batch: string | undefined): {
  managerEnabled: boolean;
  mirrorEnabled: boolean;
} {
  if (!isLoopbackBind() || !batch) return { managerEnabled: false, mirrorEnabled: false };
  const access = readAccess(process.env.CLAIM_V3_MANAGER_CONFIG, batch);
  const managerEnabled = Boolean(access?.managerHashes.length);
  const mirrorEnabled = Boolean(managerEnabled && access && mirrorGrant(access));
  return { managerEnabled, mirrorEnabled };
}

type ManagerAuthEvaluation =
  | { ok: true; batch: string; actor: string; packs?: string[]; authenticated: true }
  | { ok: false; status: 401 | 403 | 503; error: string; authenticated: boolean; upstreamError: boolean };

async function evaluateManagerRequest(req: Request,
  getBatch: () => string | undefined, mode: "manager" | "mirror", dedicatedMirrorResource = false): Promise<ManagerAuthEvaluation> {
  const unavailable = (authenticated = false): ManagerAuthEvaluation => ({
    ok: false,
    status: 403,
    error: "当前会话无法查看实时管理数据",
    authenticated,
    upstreamError: false,
  });
  const platformMode = req.headers["x-claim-platform-mode"];
  const allowUnsetMode = dedicatedMirrorResource && mode === "mirror" && platformMode === undefined;
  if (!isLoopbackBind() || (platformMode !== "regular" && !allowUnsetMode)) return unavailable(false);
  const batch = getBatch();
  const path = process.env.CLAIM_V3_MANAGER_CONFIG;
  const access = readAccess(path, batch);
  if (!access?.managerHashes.length || !batch || (mode === "mirror" && !mirrorGrant(access))) return unavailable(false);
  let name: string | null;
  try {
    name = await resolveIdentity(access.session, req.headers.cookie, true);
  } catch {
    return { ok: false, status: 503, error: "平台会话核验暂不可用", authenticated: false, upstreamError: true };
  }
  if (!name) {
    return { ok: false, status: 401, error: "请使用已完成设密的普通平台会话", authenticated: false, upstreamError: false };
  }
  const actor = createHash("sha256").update(name).digest("hex");
  const current = readAccess(process.env.CLAIM_V3_MANAGER_CONFIG, getBatch());
  if (batch !== getBatch() || !current?.managerHashes.includes(actor) ||
      current.session.path !== access.session.path || current.session.cookie !== access.session.cookie ||
      current.session.socketPath !== access.session.socketPath ||
      getDb().prepare(`SELECT 1 FROM group_v3_rooms v WHERE v.active=1 AND (v.customer=? OR v.adjuster=?
        OR EXISTS (SELECT 1 FROM group_v3_room_members m WHERE m.room_id=v.room_id AND m.actor=?))`).get(actor, actor, actor)) {
    return unavailable(true);
  }
  const grant = mode === "mirror" ? mirrorGrant(current) : null;
  if (mode === "mirror" && !grant?.observerHashes.includes(actor)) return unavailable(true);
  return { ok: true, batch, actor, packs: grant?.packs, authenticated: true };
}

export async function evaluateManagerCapabilities(req: Request, getBatch: () => string | undefined): Promise<{
  authenticated: boolean;
  manager: boolean;
  observer: boolean;
  upstreamError: boolean;
}> {
  const result = await evaluateManagerRequest(req, getBatch, "manager");
  if (!result.ok) {
    return { authenticated: result.authenticated, manager: false, observer: false, upstreamError: result.upstreamError };
  }
  let observer = false;
  const current = readAccess(process.env.CLAIM_V3_MANAGER_CONFIG, getBatch());
  const grant = current && result.batch === getBatch() ? mirrorGrant(current) : null;
  if (grant?.observerHashes.includes(result.actor)) {
    const rooms = getDb().prepare(
      "SELECT pack_id AS packId FROM group_v3_rooms WHERE batch = ? AND active = 1 ORDER BY pack_id",
    ).all(result.batch) as Array<{ packId: string }>;
    observer = rooms.some(room => !grant.packs || grant.packs.includes(room.packId));
  }
  return { authenticated: true, manager: true, observer, upstreamError: false };
}

export async function authenticateManagerRequest(req: Request, res: Response,
  getBatch: () => string | undefined, mode: "manager" | "mirror", dedicatedMirrorResource = false) {
  const result = await evaluateManagerRequest(req, getBatch, mode, dedicatedMirrorResource);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return null;
  }
  return { batch: result.batch, actor: result.actor, packs: result.packs };
}

export async function managerQuality(req: Request, res: Response, getBatch: () => string | undefined) {
  const principal = await authenticateManagerRequest(req, res, getBatch, "manager");
  if (!principal) return;
  const { batch, actor } = principal;
  if (req.method === "POST") {
    // 此基于会话的写入只接受同源页面的 JSON 动作请求。
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.action === "reopen_pack") {
      if (!req.is("application/json") || req.get("x-claim-reopen-pack") !== "1" ||
          (req.get("sec-fetch-site") && req.get("sec-fetch-site") !== "same-origin")) {
        return void res.status(403).json({ error: "请在经理看板提交按组重开操作" });
      }
      if (!isPackReopenEnabled() || isSingleCaseV3Batch()) {
        return void res.status(403).json({ error: "当前环境未开启按组归档重开" });
      }
      const packId = typeof body.packId === "string" ? body.packId.trim() : "";
      const confirmPackId = typeof body.confirmPackId === "string" ? body.confirmPackId.trim() : "";
      if (!packId || confirmPackId !== packId) {
        return void res.status(400).json({ error: "请输入与目标群号一致的确认群号" });
      }
      try {
        const result = reopenV3PackRoom({
          packId,
          requestId: typeof body.requestId === "string" ? body.requestId : "",
          actor,
          reason: typeof body.reason === "string" ? body.reason : undefined,
        });
        return void res.status(result.reused ? 200 : 201).json(result);
      } catch (err) {
        if (isHttpClientError(err)) {
          return void res.status(err.status).json({ error: err.message });
        }
        throw err;
      }
    }
  }
  try {
    if (req.method === "POST") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (!req.is("application/json") || req.get("x-claim-improvement") !== "1" ||
          (req.get("sec-fetch-site") && req.get("sec-fetch-site") !== "same-origin")) {
        return void res.status(403).json({ error: "请在经理看板提交整改操作" });
      }
      const result = mutateImprovement({ batch, actor, role: "manager" }, body);
      if ("error" in result) return void res.status(result.status).json({ error: result.error });
      return void res.json(result);
    }
    res.json(snapshot(batch, actor));
  } catch {
    res.status(503).json({ error: "本批演练记录待核对，已暂停汇总" });
  }
}
