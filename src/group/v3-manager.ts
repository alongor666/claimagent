import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { Request, Response } from "express";
import { getDb } from "../store";
import { journeyManagerSnapshot } from "./journey";
import { reconcileClaims } from "./manager-evidence";
import { resolveIdentity, validPlatformSession, type PlatformSession } from "./v3-access-identity";
import { v3Packs } from "./v3-packs";
import { managerExperience } from "./v3-experience-evidence";

interface Access {
  batch: string;
  managerHashes: string[];
  session: PlatformSession;
}

function readAccess(path: string | undefined, batch: string | undefined): Access | null {
  if (!path || !isAbsolute(path) || !batch) return null;
  try {
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
    try {
      const metadata = fstatSync(fd);
      if (!metadata.isFile() || metadata.size > 8192 ||
          (process.platform !== "win32" && (metadata.mode & 0o027) !== 0)) return null;
      const bytes = Buffer.alloc(8193);
      const count = readSync(fd, bytes);
      if (!count || count > 8192) return null;
      const config: Access = JSON.parse(bytes.toString("utf8", 0, count));
      if (config?.batch !== batch || !validPlatformSession(config.session) ||
          !Array.isArray(config.managerHashes) || config.managerHashes.length > 32 ||
          config.managerHashes.some(value => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))) return null;
      return config;
    } finally {
      closeSync(fd);
    }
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

function snapshot(batch: string) {
  const asOf = Date.now();
  const rooms = getDb().prepare("SELECT room_id,pack_id FROM group_v3_rooms WHERE batch=? AND active=1 ORDER BY pack_id")
    .all(batch) as Array<{ room_id: string; pack_id: string }>;
  const cases = rooms.map(({ room_id, pack_id }) => {
    if (!Object.hasOwn(v3Packs, pack_id)) throw new Error("演练资料包无效");
    const detail = journeyManagerSnapshot(room_id, pack_id, asOf);
    return { id: pack_id, batch, title: v3Packs[pack_id].title, ...detail };
  });
  const report = reconcileClaims({ synthetic: true, batch, asOf, cases });
  const experience = managerExperience(batch, rooms, asOf);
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
    res.json(snapshot(batch));
  } catch {
    res.status(503).json({ error: "本批演练记录待核对，已暂停汇总" });
  }
}
