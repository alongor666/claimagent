import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import express from "express";
import { rankNbaQueue } from "../core/proactive-worker";
import { openCoreStores } from "../core/ports";
import { readProposalStatsForRoom, type ProposalStatsSummary } from "../core/proposal-engine";
import type { QualityFinding, QualityFindingStatus } from "../core/quality-judge";
import { asyncHandler, HttpClientError } from "../http-hardening";
import { isDraining } from "../shutdown";
import { getDb } from "../store";
import { buildJourneyQualityReview } from "./core-bridge";
import { getJourney, journeyQualitySnapshot, journeySnapshot, releaseV5Claim, setStandIn, startJourney } from "./journey";
import { appendAuditLog, authenticateToken, containsV5PrivateText, getRoom, inGroupTransaction, issueRoleToken, revokeRoleTokens, settleQuestionResolution } from "./store";
import type { AuthSession, GroupRole } from "./types";
import { messageDraftKey, resolveIdentity, resolveProjectIdentity, validPlatformSession, type PlatformSession } from "./v3-access-identity";
import { readPrivateV3Config } from "./v3-improvement-access";
import { getScenarioPack, hasScenarioPack, v3Packs } from "./v3-packs";
import { initV3Experience } from "./v3-experience-evidence";
import { evaluateManagerCapabilities, managerQuality } from "./v3-manager";
import { scriptQuality } from "./v3-script-route";
import { mirrorMediaRoute, observationQuality } from "./v5-observation-route";
import { knowledgeSearchRoute } from "./knowledge-search-route";
import { evaluateLiveStageRequest, mountLiveStage } from "./v4-live-stage";

interface Seat {
  packId: string;
  customer?: string;
  adjuster?: string;
  customers?: string[];
  adjusters?: string[];
  simulate?: GroupRole;
}
interface Config {
  batch: string;
  seats: Seat[];
  session: PlatformSession;
  stopAfterIntakeConfirmation?: boolean;
  singleCaseRehearsal?: boolean;
}
type Membership = { room_id: string; pack_id: string; role: GroupRole };
const hash = (account: string) => createHash("sha256").update(account).digest("hex");

function seatCustomers(seat: Seat): string[] {
  if (Array.isArray(seat?.customers)) return seat.customers;
  return typeof seat?.customer === "string" ? [seat.customer] : [];
}

function seatAdjusters(seat: Seat): string[] {
  if (Array.isArray(seat?.adjusters)) return seat.adjusters;
  return typeof seat?.adjuster === "string" ? [seat.adjuster] : [];
}

function loadConfig(path: string): Config {
  if (!isAbsolute(path)) throw new Error("演练席位配置须使用绝对路径");
  const config: Config = JSON.parse(readFileSync(path, "utf8"));
  const { seats, batch, session } = config;
  const validUser = (name: unknown): name is string =>
    typeof name === "string" && name.trim() === name && name.length > 0 && name.length <= 128;
  const validUsers = (list: unknown): list is string[] =>
    Array.isArray(list) && list.length > 0 && list.length <= 64
    && list.every(validUser) && new Set(list).size === list.length;
  const validSeat = (seat: Seat) => {
    const validPack = config.singleCaseRehearsal
      ? typeof seat?.packId === "string" && Object.hasOwn(SINGLE_CASE_PROFILES, seat.packId) && hasScenarioPack(seat.packId)
      : typeof seat?.packId === "string" && Object.hasOwn(v3Packs, seat.packId);
    if (!seat || !validPack) return false;
    if (seat.simulate !== undefined && !["customer", "adjuster"].includes(seat.simulate)) return false;
    if (seat.customers !== undefined && !Array.isArray(seat.customers)) return false;
    if (seat.adjusters !== undefined && !Array.isArray(seat.adjusters)) return false;
    if (!validUsers(seatCustomers(seat)) || !validUsers(seatAdjusters(seat))) return false;
    if (seat.customers !== undefined && seat.customer !== undefined && seat.customer !== seat.customers[0]) return false;
    if (seat.adjusters !== undefined && seat.adjuster !== undefined && seat.adjuster !== seat.adjusters[0]) return false;
    return true;
  };
  const allCustomers = Array.isArray(seats) ? seats.flatMap(seat => seatCustomers(seat)) : [];
  const allAdjusters = Array.isArray(seats) ? seats.flatMap(seat => seatAdjusters(seat)) : [];
  const adjusterSet = new Set(allAdjusters);
  if (!validPlatformSession(session)
    || typeof batch !== "string" || !/^[\w-]{1,64}$/.test(batch)
    || (config.stopAfterIntakeConfirmation !== undefined && typeof config.stopAfterIntakeConfirmation !== "boolean")
    || (config.singleCaseRehearsal !== undefined && typeof config.singleCaseRehearsal !== "boolean")
    || !Array.isArray(seats) || !seats.length || seats.length > 10
    || !seats.every(validSeat)
    || new Set(seats.map(s => s.packId)).size !== seats.length
    || allCustomers.some(name => adjusterSet.has(name))
    || (config.singleCaseRehearsal && (seats.length !== 1 || !Object.hasOwn(SINGLE_CASE_PROFILES, seats[0].packId)
      || seats[0].simulate !== undefined || config.stopAfterIntakeConfirmation !== false
      || seatCustomers(seats[0]).length !== 1 || seatAdjusters(seats[0]).length !== 1))) {
    throw new Error("演练席位配置无效");
  }
  return config;
}

function syncRoomMembers(roomId: string, customers: string[], adjusters: string[]) {
  const db = getDb();
  db.prepare("DELETE FROM group_v3_room_members WHERE room_id=?").run(roomId);
  const insert = db.prepare("INSERT OR IGNORE INTO group_v3_room_members (room_id, role, actor) VALUES (?, ?, ?)");
  for (const name of customers) insert.run(roomId, "customer", hash(name));
  for (const name of adjusters) insert.run(roomId, "adjuster", hash(name));
}

function createPackRoom(batch: string, seat: Seat, stopAfterIntakeConfirmation?: boolean): string {
  const db = getDb();
  const { packId, simulate } = seat;
  const customers = seatCustomers(seat);
  const adjusters = seatAdjusters(seat);
  const { scenario, collision } = v3Packs[packId];
  const { roomId } = startJourney({ scenario, packId, requestId: randomUUID(), collision,
    safe: true, injury: false, drivable: scenario !== "night", rescue: scenario === "night" },
  stopAfterIntakeConfirmation);
  // 旧演练建案生成的双角色凭据不用于 V3。
  revokeRoleTokens(roomId, "customer");
  revokeRoleTokens(roomId, "adjuster");
  db.prepare("INSERT INTO group_v3_rooms (room_id,batch,pack_id,customer,adjuster,active) VALUES (?,?,?,?,?,1)")
    .run(roomId, batch, packId, hash(customers[0]), hash(adjusters[0]));
  syncRoomMembers(roomId, customers, adjusters);
  if (simulate) setStandIn(roomId, simulate);
  return roomId;
}

// 启动时由受控配置分配，浏览器不得自行声明账号、角色或案件归属。
function provision(config: Config | null) {
  const batch = config?.batch ?? "";
  const db = getDb();
  const singlePackId = config?.singleCaseRehearsal ? config.seats[0]?.packId : undefined;
  inGroupTransaction(() => {
    if (singlePackId && db.prepare(
      "SELECT 1 FROM group_v3_rooms WHERE batch=? AND pack_id<>?",
    ).get(batch, singlePackId)) throw new Error("单案实操须使用独立合成场次");
    // 每次重启按本批配置重新核准，移除的席位和旧批次保留记录但停止服务。
    db.exec("UPDATE group_v3_rooms SET active=0 WHERE active=1");
    db.exec(`INSERT OR IGNORE INTO group_v3_room_members (room_id, role, actor)
      SELECT room_id, 'customer', customer FROM group_v3_rooms
      UNION
      SELECT room_id, 'adjuster', adjuster FROM group_v3_rooms`);
    for (const seat of config?.seats ?? []) {
      const { packId, simulate } = seat;
      const customers = seatCustomers(seat);
      const adjusters = seatAdjusters(seat);
      const customer = customers[0];
      const adjuster = adjusters[0];
      // 按组归档重开后可能存在历史行，重启时仅取最新一轮房间（ADR 0040）。
      const old = db.prepare("SELECT * FROM group_v3_rooms WHERE batch=? AND pack_id=? ORDER BY rowid DESC LIMIT 1").get(batch, packId);
      if (old) {
        const run = getJourney(String(old.room_id));
        if (Boolean(run?.singleCaseRehearsal) !== Boolean(config?.singleCaseRehearsal)) {
          throw new Error("变更单案实操策略须建立独立合成场次");
        }
        if (old.customer !== hash(customer)) throw new Error("更换客户需建立新的合成演练批次");
        if (old.adjuster !== hash(adjuster)) {
          revokeRoleTokens(String(old.room_id), "adjuster");
          releaseV5Claim(String(old.room_id));
          db.prepare("UPDATE group_v3_rooms SET adjuster=? WHERE room_id=?").run(hash(adjuster), old.room_id);
        }
        if (run?.stopAfterIntakeConfirmation !== config?.stopAfterIntakeConfirmation) {
          throw new Error("变更 V5 收单策略须建立独立合成演练批次");
        }
        const current = run?.standIn;
        if (current && current !== simulate) setStandIn(String(old.room_id), null);
        syncRoomMembers(String(old.room_id), customers, adjusters);
        db.prepare("UPDATE group_v3_rooms SET active=1 WHERE room_id=?").run(old.room_id);
        continue;
      }
      if (config?.singleCaseRehearsal) continue;
      createPackRoom(batch, seat, config?.stopAfterIntakeConfirmation);
    }
    db.prepare(`UPDATE group_tokens SET revoked_at=? WHERE revoked_at IS NULL
      AND room_id IN (SELECT room_id FROM group_v3_rooms WHERE active=0)`).run(Date.now());
    const inactive = db.prepare(`SELECT q.room_id, q.customer_message_id FROM group_question_resolutions q
      JOIN group_v3_rooms v USING(room_id) WHERE v.active=0 AND q.resolution_type='pending'`).all();
    for (const question of inactive) settleQuestionResolution({ roomId: String(question.room_id),
      customerMessageId: String(question.customer_message_id), resolutionType: "expired", reason: "batch_deactivated" });
  });
}

export const SINGLE_CASE_PROFILES = {
  "02": {
    report: { safe: true, injury: false, drivable: true, rescue: false, collision: "single" as const },
    invalidMessage: "请确认本场单方、无人伤且无需救援的合成案情",
  },
  "11": {
    report: { safe: true, injury: true, drivable: true, rescue: false, collision: "multiple" as const },
    invalidMessage: "请确认本场双方事故、涉第三者人伤、现场已安全且无需救援的合成案情",
  },
} as const;

type SingleCaseProfileId = keyof typeof SINGLE_CASE_PROFILES;

function submitSingleCase(config: Config, body: Record<string, unknown>) {
  const db = getDb();
  const seat = config.seats[0];
  const profile = Object.hasOwn(SINGLE_CASE_PROFILES, seat.packId)
    ? SINGLE_CASE_PROFILES[seat.packId as SingleCaseProfileId]
    : undefined;
  if (!profile) {
    throw new HttpClientError(400, "当前单案剧本未获准入");
  }
  const requestId = typeof body?.requestId === "string" ? body.requestId.toLowerCase() : "";
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId)) {
    throw new HttpClientError(400, "报案请求编号无效");
  }
  const validFacts = Object.keys(body).length === Object.keys(profile.report).length + 1
    && Object.entries(profile.report).every(([key, value]) => body[key] === value);
  return inGroupTransaction(() => {
    const existing = db.prepare(`SELECT v.room_id, j.report_id FROM group_v3_rooms v
      JOIN group_journeys j USING(room_id) WHERE v.batch=? AND v.pack_id=? AND v.active=1`)
      .get(config.batch, seat.packId);
    if (existing) {
      if (!validFacts || existing.report_id !== requestId) {
        throw new HttpClientError(409, "当前场次已有合成案件，请进入原案");
      }
      const room = getRoom(String(existing.room_id))!;
      return { roomId: room.id, caseId: room.caseId, reportId: requestId, reused: true };
    }
    if (!validFacts) {
      throw new HttpClientError(400, profile.invalidMessage);
    }
    if (db.prepare("SELECT 1 FROM group_journeys WHERE report_id=?").get(requestId)) {
      throw new HttpClientError(409, "报案编号已被使用");
    }
    const { roomId } = startJourney({ ...profile.report, packId: seat.packId, requestId }, false, { singleCaseRehearsal: true });
    revokeRoleTokens(roomId, "customer");
    revokeRoleTokens(roomId, "adjuster");
    const customers = seatCustomers(seat);
    const adjusters = seatAdjusters(seat);
    db.prepare("INSERT INTO group_v3_rooms (room_id,batch,pack_id,customer,adjuster) VALUES (?,?,?,?,?)")
      .run(roomId, config.batch, seat.packId, hash(customers[0]), hash(adjusters[0]));
    syncRoomMembers(roomId, customers, adjusters);
    return { roomId, caseId: getRoom(roomId)!.caseId, reportId: requestId, reused: false };
  });
}

export function isV3Room(id: string): boolean {
  return Boolean(getDb().prepare("SELECT 1 FROM group_v3_rooms WHERE room_id=?").get(id));
}

export function reservedReport(requestId: unknown): boolean {
  return typeof requestId === "string" && Boolean(getDb().prepare(
    "SELECT 1 FROM group_journeys JOIN group_v3_rooms USING(room_id) WHERE report_id=?",
  ).get(requestId));
}

export function markV3Read(session: AuthSession, actor?: string) {
  if (isDraining() || !isV3Room(session.roomId)) return;
  const room = getDb().prepare("SELECT customer, adjuster FROM group_v3_rooms WHERE room_id=?")
    .get(session.roomId) as { customer: string; adjuster: string } | undefined;
  if (!room) return;
  const reader = typeof actor === "string" && actor
    ? actor : session.role === "customer" ? room.customer : room.adjuster;
  getDb().prepare(`INSERT INTO group_v3_seen (room_id, actor, position)
    SELECT room_id, ?,
      (SELECT COALESCE(MAX(rowid),0) FROM group_messages WHERE room_id=?)
    FROM group_v3_rooms WHERE room_id=?
    ON CONFLICT(room_id,actor) DO UPDATE SET position=excluded.position WHERE position<excluded.position`)
    .run(reader, session.roomId, session.roomId);
}

function overview({ room_id, role, pack_id }: Membership, actor: string) {
  const room = getRoom(room_id)!;
  const title = room.title || getScenarioPack(pack_id)?.title || "";
  const { roomId, caseId, stage, joined, intake, handover, assigned, events, workOrders, promises } = journeySnapshot(room_id, role, true);
  // 与网页 isReference 保持一致，参考卡不在聊天流中，岗位升级提醒仍须计入。
  const unread = joined ? Number(getDb().prepare(`SELECT count(*) AS total FROM group_messages
    WHERE room_id=? AND sender_role<>? AND recalled_at IS NULL AND (visibility='all' OR ?='adjuster')
      AND NOT (visibility='internal' AND COALESCE(json_extract(card_json,'$.title'),'') IN ('岗位知识参考','群内规则执行'))
      AND rowid>COALESCE((SELECT position FROM group_v3_seen WHERE room_id=? AND actor=?),0)`)
    .get(roomId, role, role, roomId, actor)?.total) : 0;
  const urgent = role === "adjuster" && ((handover && !events.some(e => e.key === "humanReply"))
    || Boolean(promises?.some(p => p.sentAt === undefined && p.dueAt <= Date.now()))
    || Boolean(workOrders?.some(order => order.level !== "none")));
  const updatedAt = Math.max(room.updatedAt, events.at(-1)?.at ?? 0);
  const now = Date.now();
  let nba: ReturnType<typeof rankNbaQueue>[number] | undefined;
  if (role === "adjuster") {
    const humanEvent = [...events].reverse().find(e => e.key === "human");
    const handoverWaiting = Boolean(handover && !events.some(e => e.key === "humanReply"));
    const pendingPromise = (promises ?? [])
      .filter(p => p.sentAt === undefined)
      .sort((a, b) => a.dueAt - b.dueAt)[0];
    const highestFuse = workOrders?.some(o => o.level === "L3") ? "L3"
      : workOrders?.some(o => o.level === "L2") ? "L2"
      : workOrders?.some(o => o.level === "L1") ? "L1" : "none";
    // 直接按状态计数，避免 listRoomProposals 的 20 条截断漏计早期待批提案（awaiting_callback 底层仍为 pending）
    openCoreStores(getDb());
    const pendingProposals = Number((getDb().prepare(
      "SELECT count(*) AS total FROM agent_proposals WHERE room_id = ? AND status = 'pending'",
    ).get(roomId) as { total: number } | undefined)?.total ?? 0);
    nba = rankNbaQueue([{
      roomId,
      caseId,
      title,
      handoverWaiting,
      handoverElapsedSec: humanEvent ? Math.floor((now - humanEvent.at) / 1000) : null,
      promiseRemainingSec: pendingPromise ? Math.floor((pendingPromise.dueAt - now) / 1000) : null,
      fuseLevel: highestFuse,
      pendingProposals,
      unread,
      updatedAt,
    }])[0];
  }
  return { roomId, role, packId: pack_id, caseId, title, stage, joined, intake,
    handover, assigned, unread, urgent, updatedAt, ...(nba ? { nba } : {}) };
}

let activeBatch: string | undefined;
let activeStopAfterIntake = false;
let activeSingleCase = false;
let activeSingleCasePackId: string | null = null;
let notifyRoomHook: ((roomId: string) => void) | undefined;

export function getBatchPolicy(batch: string) {
  return { stopAfterIntakeConfirmation: batch === activeBatch && activeStopAfterIntake };
}
export function activeV3Batch() { return activeBatch; }
export function isSingleCaseV3Batch() { return activeSingleCase; }
export function activeSingleCasePack(): string | null { return activeSingleCasePackId; }
export function isPackReopenEnabled() {
  return process.env.CLAIM_ENV !== "prod" && process.env.CLAIM_V3_PACK_REOPEN_ENABLED === "1";
}

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function reopenV3PackRoom(input: {
  packId: string;
  requestId: string;
  actor: string;
  reason?: string;
  configPath?: string;
  notifyRoom?: (roomId: string) => void;
}) {
  if (process.env.CLAIM_ENV === "prod") {
    throw new HttpClientError(403, "生产环境禁止按组归档重开");
  }
  const path = input.configPath ?? process.env.CLAIM_V3_CONFIG;
  if (!path) {
    throw new HttpClientError(503, "当前环境未启用分组演练");
  }
  const config = loadConfig(path);
  if (config.singleCaseRehearsal) {
    throw new HttpClientError(403, "单案实操模式请使用独立单案复位流程");
  }
  const packId = typeof input.packId === "string" ? input.packId.trim() : "";
  if (!Object.hasOwn(v3Packs, packId)) {
    throw new HttpClientError(400, "无效的演练群号");
  }
  const seat = config.seats.find(item => item.packId === packId);
  if (!seat) {
    throw new HttpClientError(404, "当前批次未配置该演练群号");
  }
  const requestId = typeof input.requestId === "string" ? input.requestId.trim().toLowerCase() : "";
  if (!UUID_PATTERN.test(requestId)) {
    throw new HttpClientError(400, "重开请求编号无效");
  }
  const actor = typeof input.actor === "string" ? input.actor.trim() : "";
  if (!actor || actor.length > 128) {
    throw new HttpClientError(400, "操作者标识无效");
  }
  const reason = (typeof input.reason === "string" ? input.reason.trim() : "") || "彩排重演";
  if (reason.length > 200) {
    throw new HttpClientError(400, "重开原因过长");
  }

  const db = getDb();
  const result = inGroupTransaction(() => {
    const existing = db.prepare(
      "SELECT batch, pack_id, previous_room_id, new_room_id FROM group_v3_pack_reopens WHERE request_id=?",
    ).get(requestId) as { batch: string; pack_id: string; previous_room_id: string | null; new_room_id: string } | undefined;
    if (existing) {
      if (existing.batch !== config.batch || existing.pack_id !== packId) {
        throw new HttpClientError(409, "重开请求编号已用于其他场次或群组");
      }
      const room = getRoom(existing.new_room_id);
      return {
        batch: config.batch,
        packId,
        previousRoomId: existing.previous_room_id,
        roomId: existing.new_room_id,
        caseId: room?.caseId ?? "",
        reused: true,
      };
    }

    const old = db.prepare(
      "SELECT room_id FROM group_v3_rooms WHERE batch=? AND pack_id=? AND active=1",
    ).get(config.batch, packId) as { room_id: string } | undefined;
    const previousRoomId = old ? String(old.room_id) : null;
    const now = Date.now();
    if (previousRoomId) {
      db.prepare("UPDATE group_v3_rooms SET active=0 WHERE room_id=?").run(previousRoomId);
      db.prepare("UPDATE group_tokens SET revoked_at=? WHERE revoked_at IS NULL AND room_id=?")
        .run(now, previousRoomId);
      releaseV5Claim(previousRoomId);
      const pending = db.prepare(
        "SELECT customer_message_id FROM group_question_resolutions WHERE room_id=? AND resolution_type='pending'",
      ).all(previousRoomId) as Array<{ customer_message_id: string }>;
      for (const question of pending) {
        settleQuestionResolution({
          roomId: previousRoomId,
          customerMessageId: String(question.customer_message_id),
          resolutionType: "expired",
          reason: "pack_reopened",
        });
      }
    }

    const newRoomId = createPackRoom(config.batch, seat, config.stopAfterIntakeConfirmation);
    db.prepare(`INSERT INTO group_v3_pack_reopens
      (request_id, batch, pack_id, previous_room_id, new_room_id, actor, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(requestId, config.batch, packId, previousRoomId, newRoomId, actor, reason, now);
    appendAuditLog({
      roomId: newRoomId,
      category: "route",
      ruleId: "V3_PACK_REOPEN",
      effect: "reopen",
      summary: "按组归档旧房并新开一轮",
      detail: { batch: config.batch, packId, previousRoomId, newRoomId, actor, reason },
    });
    const newRoom = getRoom(newRoomId)!;
    return {
      batch: config.batch,
      packId,
      previousRoomId,
      roomId: newRoomId,
      caseId: newRoom.caseId,
      reused: false,
    };
  });

  if (!result.reused && result.previousRoomId) {
    (input.notifyRoom ?? notifyRoomHook)?.(result.previousRoomId);
  }
  return result;
}

const FINDING_SEVERITY: Record<QualityFindingStatus, number> = { pass: 0, warn: 1, high_risk: 2 };

function summarizeAdjusterQuality(db: ReturnType<typeof getDb>, roomIds: readonly string[], asOf: number) {
  const proposalStats: ProposalStatsSummary = {
    total: 0,
    pending: 0,
    awaitingCallback: 0,
    approved: 0,
    editedAndSent: 0,
    rejected: 0,
    expired: 0,
    adoptionRate: null,
  };
  const hasProposalTable = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agent_proposals'").get(),
  );
  if (hasProposalTable) {
    for (const roomId of roomIds) {
      const roomStats = readProposalStatsForRoom(db, roomId);
      proposalStats.total += roomStats.total;
      proposalStats.pending += roomStats.pending;
      proposalStats.awaitingCallback += roomStats.awaitingCallback;
      proposalStats.approved += roomStats.approved;
      proposalStats.editedAndSent += roomStats.editedAndSent;
      proposalStats.rejected += roomStats.rejected;
      proposalStats.expired += roomStats.expired;
    }
    const decided = proposalStats.approved + proposalStats.editedAndSent + proposalStats.rejected;
    proposalStats.adoptionRate = decided > 0
      ? Number(((proposalStats.approved + proposalStats.editedAndSent) / decided).toFixed(4))
      : null;
  }

  let checkedMessages = 0;
  let highRiskCount = 0;
  let warnCount = 0;
  let reviewedRooms = 0;
  const mergedFindings = new Map<QualityFinding["checkId"], QualityFinding>();
  for (const roomId of roomIds) {
    const review = buildJourneyQualityReview(roomId);
    if (!review) continue;
    reviewedRooms += 1;
    checkedMessages += review.checkedMessages;
    highRiskCount += review.highRiskCount;
    warnCount += review.warnCount;
    for (const finding of review.findings) {
      const safeFinding: QualityFinding = {
        checkId: finding.checkId,
        label: finding.label,
        status: finding.status,
        messageId: finding.messageId,
        excerpt: containsV5PrivateText(roomId, finding.excerpt) ? "（含受限原文，请回群内核对）" : finding.excerpt,
        suggestion: finding.suggestion,
      };
      const current = mergedFindings.get(finding.checkId);
      if (
        !current ||
        FINDING_SEVERITY[safeFinding.status] > FINDING_SEVERITY[current.status] ||
        (FINDING_SEVERITY[safeFinding.status] === FINDING_SEVERITY[current.status] && !current.messageId && safeFinding.messageId)
      ) {
        mergedFindings.set(finding.checkId, safeFinding);
      }
    }
  }

  const qualityReview = reviewedRooms > 0
    ? {
        checkedMessages,
        highRiskCount,
        warnCount,
        reviewedAt: asOf,
        findings: [...mergedFindings.values()],
      }
    : null;

  return { qualityReview, proposalStats };
}

function readConfiguredPlatformSession(
  envPath: string | undefined,
  expectedBatch?: string,
): PlatformSession | null {
  const bytes = readPrivateV3Config(envPath);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(bytes.toString("utf8")) as {
      batch?: unknown;
      session?: Partial<PlatformSession>;
    } | null;
    if (!parsed || !validPlatformSession(parsed.session)) return null;
    if (expectedBatch !== undefined && parsed.batch !== expectedBatch) return null;
    return parsed.session;
  } catch {
    return null;
  }
}

function resolveExperienceFallbackSession(
  batch: string | undefined,
  seatSession: PlatformSession | undefined,
): PlatformSession | null {
  const differentFromSeat = (candidate: PlatformSession | null) =>
    candidate &&
    (!seatSession ||
      candidate.socketPath !== seatSession.socketPath ||
      candidate.path !== seatSession.path ||
      candidate.cookie !== seatSession.cookie)
      ? candidate
      : null;

  if (batch) {
    const managerSession = differentFromSeat(
      readConfiguredPlatformSession(process.env.CLAIM_V3_MANAGER_CONFIG, batch),
    );
    if (managerSession) return managerSession;
  }
  const liveStageSession = differentFromSeat(
    readConfiguredPlatformSession(process.env.CLAIM_V4_LIVE_STAGE_CONFIG),
  );
  if (liveStageSession) return liveStageSession;
  if (seatSession?.path === "/api/auth/claim-demo/identity") {
    return {
      socketPath: seatSession.socketPath,
      path: "/api/auth/me",
      cookie: seatSession.cookie,
    };
  }
  return null;
}

export function mountV3Access(
  router: express.Router,
  bearer: (req: express.Request) => string,
  notifyRoom?: (roomId: string) => void,
) {
  const db = getDb();
  const path = process.env.CLAIM_V3_CONFIG;
  const config = path ? loadConfig(path) : null;
  provision(config);
  activeBatch = config?.batch;
  activeStopAfterIntake = config?.stopAfterIntakeConfirmation ?? false;
  activeSingleCase = Boolean(config?.singleCaseRehearsal);
  notifyRoomHook = notifyRoom;
  initV3Experience(activeBatch);
  const singleSeat = config?.singleCaseRehearsal ? config.seats[0] : undefined;
  activeSingleCasePackId = singleSeat?.packId ?? null;
  const singleCustomer = singleSeat ? seatCustomers(singleSeat)[0] : undefined;
  const singleAdjuster = singleSeat ? seatAdjusters(singleSeat)[0] : undefined;
  const isSingleDedicatedSeat = (subject: string) => subject === singleCustomer || subject === singleAdjuster;
  mountLiveStage(router, activeV3Batch, isSingleDedicatedSeat, () => singleSeat?.packId);

  // 旧群保留原会话。新群的每次访问（含图片和实时票据）同时验证平台身份与角色。
  const identify: express.RequestHandler = asyncHandler(async (req, res, next) => {
    if (!config) return void res.status(503).json({ error: "当前环境未启用分组演练" });
    try {
      const name = singleSeat ? (await resolveProjectIdentity(config.session, req.headers.cookie))?.subject
        : await resolveIdentity(config.session, req.headers.cookie);
      if (!name) return void res.status(401).json({ error: "请登录平台后重试" });
      const singleRole = name === singleCustomer ? "customer" : name === singleAdjuster ? "adjuster" : undefined;
      if (singleSeat && !singleRole) return void res.status(403).json({ error: "尚未分配演练席位" });
      const actor = hash(name);
      const rooms = db.prepare(`SELECT v.room_id AS room_id, v.pack_id AS pack_id, m.role AS role
        FROM group_v3_room_members m JOIN group_v3_rooms v ON v.room_id = m.room_id
        WHERE v.batch=? AND v.active=1 AND m.actor=? ORDER BY v.pack_id, m.role`)
        .all(config.batch, actor) as Membership[];
      if (!rooms.length && !singleRole) return void res.status(403).json({ error: "尚未分配演练席位" });
      res.locals.v3 = { rooms, actor, singleRole };
    } catch (error) {
      if (error instanceof Error && (error as { code?: string }).code === "SEAT_ENDPOINT_NOT_FOUND") {
        return void res.status(403).json({ error: "当前账号未分配本批次演练席位，请使用演练专席账号或前往管理看板" });
      }
      return void res.status(503).json({ error: "平台会话服务不可用" });
    }
    next();
  });
  const memberships = (res: express.Response): Membership[] => res.locals.v3.rooms;
  router.get("/api/v3/rooms", identify, (_req, res) => {
    const rooms = memberships(res).map(m => overview(m, res.locals.v3.actor));
    res.json({
      rooms,
      ...(singleSeat && {
        singleCase: {
          packId: singleSeat.packId,
          role: res.locals.v3.singleRole,
          awaitingReport: !rooms.length,
        },
      }),
    });
  });
  router.post("/api/v3/single-case/report", identify, (req, res) => {
    if (!config || !singleSeat || res.locals.v3.singleRole !== "customer") {
      return void res.status(403).json({ error: "仅限本场次的客户席现场报案" });
    }
    if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
    const result = submitSingleCase(config, req.body);
    res.status(result.reused ? 200 : 201).json(result);
  });
  const evaluateSeatCapability = async (req: express.Request) => {
    if (!config) return { authenticated: false, seat: false, upstreamError: false, seatEndpointNotFound: false };
    try {
      const name = singleSeat
        ? (await resolveProjectIdentity(config.session, req.headers.cookie))?.subject
        : await resolveIdentity(config.session, req.headers.cookie);
      if (!name) return { authenticated: false, seat: false, upstreamError: false, seatEndpointNotFound: false };
      const singleRole = name === singleCustomer ? "customer" : name === singleAdjuster ? "adjuster" : undefined;
      if (singleSeat && !singleRole) return { authenticated: true, seat: false, upstreamError: false, seatEndpointNotFound: false };
      const actor = hash(name);
      const rooms = db.prepare(`SELECT v.room_id AS room_id, v.pack_id AS pack_id, m.role AS role
        FROM group_v3_room_members m JOIN group_v3_rooms v ON v.room_id = m.room_id
        WHERE v.batch=? AND v.active=1 AND m.actor=? ORDER BY v.pack_id, m.role`)
        .all(config.batch, actor) as Membership[];
      return { authenticated: true, seat: Boolean(rooms.length || singleRole), upstreamError: false, seatEndpointNotFound: false };
    } catch (error) {
      if (error instanceof Error && (error as { code?: string }).code === "SEAT_ENDPOINT_NOT_FOUND") {
        return { authenticated: false, seat: false, upstreamError: false, seatEndpointNotFound: true };
      }
      return { authenticated: false, seat: false, upstreamError: true, seatEndpointNotFound: false };
    }
  };
  const capabilitiesQuality = async (req: express.Request, res: express.Response) => {
    if (req.method !== "GET") {
      return void res.set("Allow", "GET").status(405).json({ error: "能力查询仅支持读取" });
    }
    const [managerCaps, liveStageEval, seatCaps] = await Promise.all([
      evaluateManagerCapabilities(req, activeV3Batch),
      evaluateLiveStageRequest(req, isSingleDedicatedSeat),
      evaluateSeatCapability(req),
    ]);
    let authenticated = managerCaps.authenticated || liveStageEval.authenticated || seatCaps.authenticated;
    let upstreamError = managerCaps.upstreamError || (!liveStageEval.ok && liveStageEval.upstreamError) || seatCaps.upstreamError;
    if (
      !authenticated &&
      !upstreamError &&
      seatCaps.seatEndpointNotFound &&
      req.headers["x-claim-platform-mode"] === "experience" &&
      ["127.0.0.1", "::1"].includes(process.env.HOST ?? "127.0.0.1")
    ) {
      const fallbackSession = resolveExperienceFallbackSession(activeV3Batch(), config?.session);
      if (fallbackSession) {
        try {
          const name = singleSeat
            ? (await resolveProjectIdentity(fallbackSession, req.headers.cookie))?.subject
            : await resolveIdentity(fallbackSession, req.headers.cookie, true);
          if (name) authenticated = true;
        } catch {
          upstreamError = true;
        }
      }
    }
    if (!authenticated) {
      if (upstreamError) {
        return void res.status(503).json({ error: "平台会话服务不可用" });
      }
      return void res.status(401).json({ error: "请登录平台后重试" });
    }
    res.json({
      ok: true,
      authenticated: true,
      capabilities: {
        manager: managerCaps.manager,
        observer: managerCaps.observer,
        liveStage: liveStageEval.ok,
        seat: seatCaps.seat,
        singleCaseRehearsal: Boolean(config?.singleCaseRehearsal),
        singleCasePackId: singleSeat?.packId ?? null,
      },
    });
  };
  const qualityManager: express.RequestHandler = asyncHandler((req, res, next) => {
    const query = new URLSearchParams(req.originalUrl.split("?").slice(1).join("?"));
    if (query.getAll("view").some(view => view === "mirror" || view === "recap" || view === "scope")) {
      return observationQuality(req, res, query, activeV3Batch);
    }
    if (query.size === 0 && req.method === "GET") return next();
    if (query.size === 1 && query.get("view") === "capabilities") return capabilitiesQuality(req, res);
    if (query.size === 1 && query.get("view") === "script") return scriptQuality(req, res, activeV3Batch(), config?.session);
    if (query.size !== 1 || query.get("view") !== "manager") {
      return void res.status(400).json({ error: "无效的质量视图参数" });
    }
    return managerQuality(req, res, activeV3Batch);
  });
  router.all("/api/v3/mirror/media/:mediaId", asyncHandler((req, res) => mirrorMediaRoute(req, res, activeV3Batch)));
  router.post("/api/v3/quality", qualityManager);
  router.get("/api/v3/quality", qualityManager, identify, (_req, res) => {
    const mine = memberships(res).filter(m => m.role === "adjuster");
    if (!mine.length) return void res.status(403).json({ error: "仅限理赔顾问" });
    const asOf = Date.now();
    const { qualityReview, proposalStats } = summarizeAdjusterQuality(db, mine.map(m => m.room_id), asOf);
    res.json({
      asOf,
      cases: mine.map(m => journeyQualitySnapshot(m.room_id)),
      qualityReview,
      proposalStats,
    });
  });
  router.all("/api/v3/quality", (_req, res) => res.status(405).set("Allow", "GET, POST").json({ error: "请求方法无效" }));
  // 受控知识检索（ADR 0039）：平台登录态由 identify 校验，岗位限理赔岗。
  router.all("/api/knowledge/search", identify, (req, res) => {
    const query = new URLSearchParams(req.originalUrl.split("?").slice(1).join("?"));
    const adjuster = res.locals.v3.singleRole === "adjuster" || memberships(res).some(m => m.role === "adjuster");
    knowledgeSearchRoute(req, res, query, adjuster);
  });
  router.post("/api/v3/rooms/:roomId/session", identify, (req, res) => {
    if (!req.is("application/json")) return void res.status(415).json({ error: "请使用 JSON 请求" });
    const member = memberships(res).find(m => m.room_id === req.params.roomId);
    if (!member) return void res.status(403).json({ error: "当前账号未分配此案" });
    const { room_id: roomId, role, pack_id: packId } = member;
    const room = getRoom(roomId)!;
    const displayName = role === "customer" ? room.customerName : room.adjusterName;
    const { token, expiresAt } = inGroupTransaction(() => {
      if (getJourney(roomId)?.standIn === role) setStandIn(roomId, null);
      return issueRoleToken(roomId, role, displayName);
    });
    const draftKey = config && messageDraftKey(config.session, req.headers.cookie, res.locals.v3.actor, roomId, role);
    res.json({ roomId, role, token, expiresAt, displayName, packId, draftKey });
  });
  router.use(asyncHandler(async (req, res, next) => {
    const session = authenticateToken(bearer(req));
    if (!session || !isV3Room(session.roomId)) return next();
    const identified = await new Promise<boolean>((resolve, reject) => {
      let settled = false;
      const done = (ok: boolean, err?: unknown) => {
        if (settled) return;
        settled = true;
        res.off("finish", onClosed);
        res.off("close", onClosed);
        if (err !== undefined) reject(err);
        else resolve(ok);
      };
      const onClosed = () => done(false);
      res.once("finish", onClosed);
      res.once("close", onClosed);
      identify(req, res, (err?: unknown) => {
        if (err !== undefined) done(false, err);
        else done(true);
      });
    });
    if (!identified) return;
    const authorized = memberships(res).some(m => m.room_id === session.roomId && m.role === session.role);
    if (!authorized) {
      res.status(403).json({ error: "当前账号无权使用该案件角色" });
      return;
    }
    next();
  }));
}
