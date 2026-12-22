import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { isDraining } from "../shutdown";
import { getDb } from "../store";
import { inGroupTransaction } from "./store";
import { resolveCaseIdentity, resolveIdentity, validPlatformSession, type PlatformSession } from "./v3-access-identity";
import { readPrivateV3Config } from "./v3-improvement-access";
import { enforceScriptPolicy, readScriptPolicy, scriptAnnouncement, scriptHash } from "./v3-script-policy";
import { changeScript, demoChangeScript, demoScriptWorklist, scriptWorklist } from "./v3-scripts";

export const isDemoDirectScriptMode = () =>
  process.env.CLAIM_ENV !== "prod" && process.env.CLAIM_V3_SCRIPT_DEMO_DIRECT === "1" && !process.env.CLAIM_V3_SCRIPT_CONFIG;

function readManagerConfig(batch: string): { session?: PlatformSession; managerHashes: string[] } | null {
  const bytes = readPrivateV3Config(process.env.CLAIM_V3_MANAGER_CONFIG);
  if (!bytes) return null;
  try {
    const config = JSON.parse(bytes.toString("utf8")) as { batch?: unknown; managerHashes?: unknown; session?: Partial<PlatformSession> };
    if (config.batch !== batch) return null;
    return {
      session: validPlatformSession(config.session) ? config.session : undefined,
      managerHashes: Array.isArray(config.managerHashes) ? config.managerHashes : [],
    };
  } catch {
    return null;
  }
}

const sameSession = (a: PlatformSession, b: PlatformSession) =>
  a.socketPath === b.socketPath && a.path === b.path && a.cookie === b.cookie;

// 演练席位只返回同案导航。提报、审核及建议仍须在工作台核验普通平台会话。
export function advisorScriptDesk(roomId: string, seat: string, batch: string | undefined) {
  if (!batch || isDraining()) return undefined;
  const queryPackId = () => (getDb().prepare(`SELECT v.pack_id FROM group_v3_rooms v
    WHERE v.batch=? AND v.room_id=? AND v.active=1 AND (v.adjuster=?
      OR EXISTS (SELECT 1 FROM group_v3_room_members m
        WHERE m.room_id=v.room_id AND m.role='adjuster' AND m.actor=?))`)
    .get(batch, roomId, seat, seat) as { pack_id: string } | undefined)?.pack_id;
  if (isDemoDirectScriptMode()) {
    try {
      return queryPackId();
    } catch {
      return undefined;
    }
  }
  if (!process.env.CLAIM_V3_SCRIPT_CONFIG) return undefined;
  try {
    return inGroupTransaction(() => {
      const now = Date.now();
      const policy = enforceScriptPolicy(batch, readScriptPolicy(batch, now), now);
      if (!policy) return undefined;
      const packId = queryPackId();
      return policy.cases.find(row => row.id === packId && row.seat === seat)?.id;
    });
  } catch {
    return undefined;
  }
}

export async function scriptQuality(req: Request, res: Response, batch: string | undefined, session?: PlatformSession) {
  res.set("Cache-Control", "no-store");
  if (isDraining()) return void res.status(503).json({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
  const unavailable = () => res.status(403).json({ error: "当前会话无法使用话术工作台" });
  if (!batch || !["127.0.0.1", "::1"].includes(process.env.HOST ?? "127.0.0.1") ||
      req.get("x-claim-platform-mode") !== "regular") return void unavailable();
  if (req.method === "POST" && (!req.is("application/json") || req.get("x-claim-script") !== "1" ||
      (req.get("sec-fetch-site") && req.get("sec-fetch-site") !== "same-origin"))) return void unavailable();

  if (isDemoDirectScriptMode()) {
    const managerConfig = readManagerConfig(batch);
    const primarySession = managerConfig?.session ?? session;
    if (!primarySession) return void unavailable();
    try {
      let username = await resolveIdentity(primarySession, req.headers.cookie);
      if (!username && session && !sameSession(primarySession, session)) {
        try {
          username = await resolveIdentity(session, req.headers.cookie);
        } catch {
          username = null;
        }
      }
      if (!username) return void res.status(401).json({ error: "请使用可核验的普通平台会话" });
      if (isDraining()) {
        return void res.status(503).json({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
      }
      const actor = createHash("sha256").update(username).digest("hex");
      const operation = inGroupTransaction(() => {
        const now = Date.now();
        const db = getDb();
        const rooms = (managerConfig?.managerHashes.includes(actor)
          ? db.prepare("SELECT room_id, pack_id FROM group_v3_rooms WHERE batch=? AND active=1 ORDER BY pack_id").all(batch)
          : db.prepare(`SELECT v.room_id, v.pack_id FROM group_v3_rooms v
              WHERE v.batch=? AND v.active=1 AND (v.adjuster=?
                OR EXISTS (SELECT 1 FROM group_v3_room_members m
                  WHERE m.room_id=v.room_id AND m.role='adjuster' AND m.actor=?))
              ORDER BY v.pack_id`).all(batch, actor, actor)) as Array<{ room_id: string; pack_id: string }>;
        if (!rooms.length) return;
        if (req.method === "POST") return demoChangeScript(batch, actor, rooms, req.body, now);
        const cases = demoScriptWorklist(batch, rooms, now);
        if (cases.length) return { validForMs: 6000, demoDirect: true, cases };
      });
      if (!operation) return void unavailable();
      if ("error" in operation) return void res.status(operation.status).json({ error: operation.error });
      res.json(operation);
    } catch {
      res.status(503).json({ error: "话术会话或记录待核验，已暂停操作" });
    }
    return;
  }

  try {
    const snapshot = readScriptPolicy(batch);
    if (!snapshot || snapshot.disabled) {
      inGroupTransaction(() => {
        const now = Date.now();
        const current = readScriptPolicy(batch, now);
        enforceScriptPolicy(batch, current, now);
        if (current?.disabled) scriptAnnouncement(current, now);
      });
      return void unavailable();
    }
    const identity = await resolveCaseIdentity(snapshot.session, req.headers.cookie);
    if (!identity) return void res.status(401).json({ error: "请使用可核验的普通平台会话" });
    if (isDraining()) {
      return void res.status(503).json({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
    }
    const principal = { subject: scriptHash(identity.subject), organization: scriptHash([identity.branch, identity.organization]) };
    const operation = inGroupTransaction(() => {
      const now = Date.now();
      const policy = enforceScriptPolicy(batch, readScriptPolicy(batch, now), now);
      if (!policy || policy.digest !== snapshot.digest) return;
      if (req.method === "POST") return changeScript(policy, principal, req.body, now);
      const cases = scriptWorklist(policy, principal, now);
      if (cases.length) return { validForMs: Math.min(6000, policy.expiresAt - now), cases,
        ...(principal.subject === policy.roles.publisher ? { announcement: scriptAnnouncement(policy, now) } : {}) };
    });
    if (!operation) return void unavailable();
    if ("error" in operation) return void res.status(operation.status).json({ error: operation.error });
    res.json(operation);
  } catch {
    res.status(503).json({ error: "话术会话或记录待核验，已暂停操作" });
  }
}
