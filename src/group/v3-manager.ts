import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { getDb } from "../store";
import { getRoom } from "./store";
import { journeyManagerSnapshot } from "./journey";
import { reconcileClaims } from "./manager-evidence";
import { resolveIdentity, validPlatformSession, type PlatformSession } from "./v3-access-identity";
import { v3Packs } from "./v3-packs";
import { managerExperience } from "./v3-experience-evidence";
import { readPrivateV3Config } from "./v3-improvement-access";
import { managerImprovements, mutateImprovement } from "./v3-improvements";

interface Access {
  batch: string;
  managerHashes: string[];
  session: PlatformSession;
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

function snapshot(batch: string, actor: string) {
  const asOf = Date.now();
  const rooms = getDb().prepare("SELECT room_id,pack_id,adjuster FROM group_v3_rooms WHERE batch=? AND active=1 ORDER BY pack_id")
    .all(batch) as Array<{ room_id: string; pack_id: string; adjuster: string }>;
  const cases = rooms.map(({ room_id, pack_id }) => {
    if (!Object.hasOwn(v3Packs, pack_id)) throw new Error("演练资料包无效");
    const detail = journeyManagerSnapshot(room_id, pack_id, asOf);
    return { id: pack_id, batch, title: getRoom(room_id)?.title || v3Packs[pack_id].title, ...detail };
  });
  const report = reconcileClaims({ synthetic: true, batch, asOf, cases });
  const experience = managerExperience(batch, rooms, asOf);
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
  return {
    asOf, totals: report.totals, needs, notReady: report.notReady,
    ...(experience ? { experience } : {}),
    ...(improvements ? { improvements } : {}),
    cases: report.cases.map((row, index) => {
      const { title, events, workOrders, feedback } = cases[index];
      return { ...row, title, events, workOrders, feedback };
    }),
  };
}

export async function managerQuality(req: Request, res: Response, batch: string | undefined) {
  const unavailable = () => res.status(403).json({ error: "当前会话无法查看实时管理数据" });
  // 由受信任的回环代理覆盖该标记。缺标和体验态均关闭经理入口。
  const bind = process.env.HOST ?? "127.0.0.1";
  if (!["127.0.0.1", "::1"].includes(bind) || req.headers["x-claim-platform-mode"] !== "regular") return void unavailable();
  const path = process.env.CLAIM_V3_MANAGER_CONFIG;
  const access = readAccess(path, batch);
  if (!access || !access.managerHashes.length || !batch) return void unavailable();
  let name: string | null;
  try {
    name = await resolveIdentity(access.session, req.headers.cookie, true);
  } catch {
    return void res.status(503).json({ error: "平台会话核验暂不可用" });
  }
  if (!name) return void res.status(401).json({ error: "请使用已完成设密的普通平台会话" });
  const actor = createHash("sha256").update(name).digest("hex");
  // 等待会话核验期间，名单、批次或校验端点可能已经撤销。
  const current = readAccess(path, batch);
  if (!current?.managerHashes.includes(actor) || current.session.path !== access.session.path ||
      current.session.cookie !== access.session.cookie || current.session.socketPath !== access.session.socketPath ||
      getDb().prepare("SELECT 1 FROM group_v3_rooms WHERE active=1 AND (customer=? OR adjuster=?)").get(actor, actor)) {
    return void unavailable();
  }
  try {
    if (req.method === "POST") {
      // 此基于会话的写入只接受同源页面的 JSON 动作请求。
      if (!req.is("application/json") || req.get("x-claim-improvement") !== "1" ||
          (req.get("sec-fetch-site") && req.get("sec-fetch-site") !== "same-origin")) {
        return void res.status(403).json({ error: "请在经理看板提交整改操作" });
      }
      const result = mutateImprovement({ batch, actor, role: "manager" }, req.body ?? {});
      if ("error" in result) return void res.status(result.status).json({ error: result.error });
      return void res.json(result);
    }
    res.json(snapshot(batch, actor));
  } catch {
    res.status(503).json({ error: "本批演练记录待核对，已暂停汇总" });
  }
}
