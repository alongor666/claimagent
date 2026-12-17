import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "../store";
import type { CaseFacts, Decision, PhotoMeta, Track } from "../types";
import type {
  AdjusterRoomSnapshot,
  AgentKind,
  AgentMode,
  AiEngineMode,
  AuditCategory,
  AuthSession,
  ClaimCard,
  CustomerRoomSnapshot,
  DraftCategory,
  DraftStatus,
  FinanceItem,
  GroupAuditLog,
  GroupDraft,
  GroupMessage,
  GroupRole,
  GroupRoomRecord,
  IssuedToken,
  MessageKind,
  MessageVisibility,
  RoomSnapshot,
  SenderRole,
  StageKey,
  TokenSummary,
} from "./types";

const DEFAULT_TOKEN_TTL_MS = 4 * 60 * 60 * 1000;
const JOIN_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export const CUSTOMER_PRIVACY_BOUNDARY_NOTICE = [
  "未核损预估金额与草稿定损单已屏蔽",
  "内部核价折扣与配件底价已屏蔽",
  "风控标签、反欺诈评分与内部督办已屏蔽",
];

function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function generateJoinCode(): string {
  const bytes = crypto.randomBytes(6);
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += JOIN_CODE_ALPHABET[bytes[i] % JOIN_CODE_ALPHABET.length];
  }
  return code;
}

function generateRoleToken(role: GroupRole): string {
  const prefix = role === "adjuster" ? "grp_adj_" : "grp_cus_";
  return prefix + crypto.randomBytes(24).toString("base64url");
}

export function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  const head6 = buffer.subarray(0, 6).toString("ascii");
  if (head6 === "GIF87a" || head6 === "GIF89a") return "image/gif";
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function initGroupStore(dbInput?: DatabaseSync): void {
  const db = dbInput ?? getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS group_rooms (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      title TEXT NOT NULL,
      scenario_key TEXT NOT NULL,
      track TEXT NOT NULL,
      stage TEXT NOT NULL,
      agent_mode TEXT NOT NULL,
      ai_mode TEXT NOT NULL,
      adjuster_name TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      expected_eta TEXT NOT NULL,
      customer_wants_onsite INTEGER NOT NULL,
      consent_self_service INTEGER NOT NULL,
      assessment_approved INTEGER NOT NULL,
      formal_amount REAL,
      payout_sent INTEGER NOT NULL DEFAULT 0,
      loss_assessor_id TEXT NOT NULL,
      acceptor_id TEXT NOT NULL,
      acceptance_verified INTEGER NOT NULL DEFAULT 0,
      fuse_hours REAL NOT NULL DEFAULT 0,
      fuse_level TEXT NOT NULL DEFAULT 'none',
      prevented_loss REAL NOT NULL DEFAULT 0,
      finance_items_json TEXT NOT NULL,
      facts_json TEXT NOT NULL,
      decision_json TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_journeys (
      room_id TEXT PRIMARY KEY,
      report_id TEXT NOT NULL UNIQUE,
      state_json TEXT NOT NULL,
      FOREIGN KEY (room_id) REFERENCES group_rooms(id)
    );

    CREATE TABLE IF NOT EXISTS group_v3_rooms (
      room_id TEXT PRIMARY KEY REFERENCES group_journeys(room_id),
      batch TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      customer TEXT NOT NULL,
      adjuster TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE (batch, pack_id)
    );

    CREATE TABLE IF NOT EXISTS group_v3_ratings (
      room_id TEXT PRIMARY KEY REFERENCES group_rooms(id),
      scores TEXT NOT NULL,
      recorded_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_v3_seen (
      room_id TEXT NOT NULL REFERENCES group_v3_rooms(room_id),
      actor TEXT NOT NULL,
      position INTEGER NOT NULL,
      PRIMARY KEY (room_id, actor)
    );

    CREATE TABLE IF NOT EXISTS group_tokens (
      token_hash TEXT PRIMARY KEY,
      token_preview TEXT NOT NULL,
      join_code TEXT NOT NULL UNIQUE,
      room_id TEXT NOT NULL,
      role TEXT NOT NULL,
      display_name TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      client_txn_id TEXT,
      sender_role TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      agent_kind TEXT,
      visibility TEXT NOT NULL,
      kind TEXT NOT NULL,
      body TEXT NOT NULL,
      card_json TEXT,
      reply_to_id TEXT,
      media_ids_json TEXT NOT NULL,
      recalled_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_group_messages_txn
      ON group_messages(room_id, sender_role, client_txn_id)
      WHERE client_txn_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_group_messages_room_time
      ON group_messages(room_id, created_at);

    CREATE TABLE IF NOT EXISTS group_reads (
      message_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      role TEXT NOT NULL,
      read_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, role)
    );

    CREATE TABLE IF NOT EXISTS group_media (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      uploader_role TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      data BLOB NOT NULL,
      meta_json TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_drafts (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      category TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      basis TEXT NOT NULL,
      original_body TEXT NOT NULL,
      edited_body TEXT NOT NULL,
      status TEXT NOT NULL,
      sent_message_id TEXT,
      created_at INTEGER NOT NULL,
      resolved_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_group_drafts_room
      ON group_drafts(room_id, created_at);

    CREATE TABLE IF NOT EXISTS group_audit_logs (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      category TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      effect TEXT NOT NULL,
      summary TEXT NOT NULL,
      detail_json TEXT NOT NULL,
      saved_amount REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_group_audit_room
      ON group_audit_logs(room_id, created_at);
  `);
}

function rowToRoom(row: Record<string, unknown>): GroupRoomRecord {
  return {
    id: String(row.id),
    caseId: String(row.case_id),
    title: String(row.title),
    scenarioKey: String(row.scenario_key),
    track: String(row.track) as Track,
    stage: String(row.stage) as StageKey,
    agentMode: String(row.agent_mode) as AgentMode,
    aiMode: String(row.ai_mode) as AiEngineMode,
    adjusterName: String(row.adjuster_name),
    customerName: String(row.customer_name),
    expectedEta: String(row.expected_eta),
    customerWantsOnsite: Boolean(row.customer_wants_onsite),
    consentSelfService: Boolean(row.consent_self_service),
    assessmentApproved: Boolean(row.assessment_approved),
    formalAmount: row.formal_amount === null || row.formal_amount === undefined ? null : Number(row.formal_amount),
    payoutSent: Boolean(row.payout_sent),
    lossAssessorId: String(row.loss_assessor_id),
    acceptorId: String(row.acceptor_id),
    acceptanceVerified: Boolean(row.acceptance_verified),
    fuseHours: Number(row.fuse_hours),
    fuseLevel: String(row.fuse_level) as "none" | "L1" | "L2" | "L3",
    preventedLoss: Number(row.prevented_loss),
    financeItems: JSON.parse(String(row.finance_items_json)) as FinanceItem[],
    facts: JSON.parse(String(row.facts_json)) as CaseFacts,
    decision: JSON.parse(String(row.decision_json)) as Decision,
    steps: JSON.parse(String(row.steps_json)) as string[],
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function createRoom(input: {
  caseId: string;
  title: string;
  scenarioKey: string;
  track: Track;
  stage: StageKey;
  adjusterName?: string;
  customerName?: string;
  expectedEta?: string;
  facts: CaseFacts;
  decision: Decision;
  steps: string[];
  aiMode?: AiEngineMode;
  financeItems?: FinanceItem[];
}): GroupRoomRecord {
  const db = getDb();
  const now = Date.now();
  const id = "RM-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  const financeItems = input.financeItems ?? [];
  const preventedLoss = financeItems.reduce((sum, item) => sum + item.amount, 0);

  db.prepare(`
    INSERT INTO group_rooms (
      id, case_id, title, scenario_key, track, stage, agent_mode, ai_mode,
      adjuster_name, customer_name, expected_eta,
      customer_wants_onsite, consent_self_service, assessment_approved, formal_amount, payout_sent,
      loss_assessor_id, acceptor_id, acceptance_verified,
      fuse_hours, fuse_level, prevented_loss, finance_items_json,
      facts_json, decision_json, steps_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.caseId,
    input.title,
    input.scenarioKey,
    input.track,
    input.stage,
    "active",
    input.aiMode ?? "offline",
    input.adjusterName ?? "李顾问（专属理赔岗）",
    input.customerName ?? "张车主（示例客户）",
    input.expectedEta ?? "预计今日 18:00 前完成当前环节",
    input.facts.customerWantsOnsite ? 1 : 0,
    input.facts.consentSelfService ? 1 : 0,
    0,
    null,
    0,
    "ASSESSOR-01",
    "ACCEPTOR-02",
    0,
    0,
    "none",
    preventedLoss,
    JSON.stringify(financeItems),
    JSON.stringify(input.facts),
    JSON.stringify(input.decision),
    JSON.stringify(input.steps),
    now,
    now,
  );

  return getRoom(id)!;
}

export function getRoom(roomId: string): GroupRoomRecord | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM group_rooms WHERE id = ?").get(roomId) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToRoom(row) : null;
}

export function listRooms(limit = 20): GroupRoomRecord[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM group_rooms WHERE id NOT IN (SELECT room_id FROM group_v3_rooms) ORDER BY updated_at DESC LIMIT ?")
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(rowToRoom);
}

export function updateRoom(
  roomId: string,
  patch: Partial<{
    track: Track;
    stage: StageKey;
    agentMode: AgentMode;
    aiMode: AiEngineMode;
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
    financeItems: FinanceItem[];
    facts: CaseFacts;
    decision: Decision;
    steps: string[];
  }>,
): GroupRoomRecord {
  const current = getRoom(roomId);
  if (!current) throw new Error("room not found");
  const next: GroupRoomRecord = {
    ...current,
    ...patch,
    preventedLoss: patch.financeItems
      ? patch.financeItems.reduce((sum, item) => sum + item.amount, 0)
      : current.preventedLoss,
    updatedAt: Date.now(),
  };

  getDb()
    .prepare(`
      UPDATE group_rooms SET
        track = ?, stage = ?, agent_mode = ?, ai_mode = ?, expected_eta = ?,
        customer_wants_onsite = ?, consent_self_service = ?,
        assessment_approved = ?, formal_amount = ?, payout_sent = ?,
        loss_assessor_id = ?, acceptor_id = ?, acceptance_verified = ?,
        fuse_hours = ?, fuse_level = ?, prevented_loss = ?,
        finance_items_json = ?, facts_json = ?, decision_json = ?, steps_json = ?,
        updated_at = ?
      WHERE id = ?
    `)
    .run(
      next.track,
      next.stage,
      next.agentMode,
      next.aiMode,
      next.expectedEta,
      next.customerWantsOnsite ? 1 : 0,
      next.consentSelfService ? 1 : 0,
      next.assessmentApproved ? 1 : 0,
      next.formalAmount,
      next.payoutSent ? 1 : 0,
      next.lossAssessorId,
      next.acceptorId,
      next.acceptanceVerified ? 1 : 0,
      next.fuseHours,
      next.fuseLevel,
      next.preventedLoss,
      JSON.stringify(next.financeItems),
      JSON.stringify(next.facts),
      JSON.stringify(next.decision),
      JSON.stringify(next.steps),
      next.updatedAt,
      roomId,
    );

  return next;
}

export function issueRoleToken(
  roomId: string,
  role: GroupRole,
  displayName: string,
  ttlMs = DEFAULT_TOKEN_TTL_MS,
): IssuedToken {
  const db = getDb();
  const now = Date.now();
  const token = generateRoleToken(role);
  const tokenHash = hashToken(token);
  const tokenPreview = `${token.slice(0, 12)}…${token.slice(-4)}`;

  let joinCode = generateJoinCode();
  for (let attempt = 0; attempt < 10; attempt++) {
    const exists = db.prepare("SELECT 1 FROM group_tokens WHERE join_code = ?").get(joinCode);
    if (!exists) break;
    joinCode = generateJoinCode();
  }

  const expiresAt = now + ttlMs;
  db.prepare(`
    INSERT INTO group_tokens (
      token_hash, token_preview, join_code, room_id, role, display_name, expires_at, revoked_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(tokenHash, tokenPreview, joinCode, roomId, role, displayName, expiresAt, now);

  return {
    token,
    tokenPreview,
    joinCode,
    role,
    displayName,
    expiresAt,
    revokedAt: null,
    createdAt: now,
  };
}

export function listRoomTokens(roomId: string): TokenSummary[] {
  const rows = getDb()
    .prepare(
      `SELECT token_preview, join_code, role, display_name, expires_at, revoked_at, created_at
       FROM group_tokens WHERE room_id = ? ORDER BY created_at DESC`,
    )
    .all(roomId) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    tokenPreview: String(row.token_preview),
    joinCode: String(row.join_code),
    role: String(row.role) as GroupRole,
    displayName: String(row.display_name),
    expiresAt: Number(row.expires_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    createdAt: Number(row.created_at),
  }));
}

export function revokeRoleTokens(roomId: string, role: GroupRole): number {
  const result = getDb()
    .prepare("UPDATE group_tokens SET revoked_at = ? WHERE room_id = ? AND role = ? AND revoked_at IS NULL")
    .run(Date.now(), roomId, role);
  return Number((result as { changes: number | bigint }).changes);
}

export function authenticateToken(rawToken: string, now = Date.now()): AuthSession | null {
  const cleaned = rawToken.trim();
  if (!cleaned) return null;
  const row = getDb()
    .prepare(
      `SELECT token_hash, room_id, role, display_name, expires_at, revoked_at
       FROM group_tokens WHERE token_hash = ?`,
    )
    .get(hashToken(cleaned)) as Record<string, unknown> | undefined;

  if (!row) return null;
  if (row.revoked_at !== null) return null;
  if (Number(row.expires_at) <= now) return null;

  return {
    roomId: String(row.room_id),
    role: String(row.role) as GroupRole,
    displayName: String(row.display_name),
    tokenHash: String(row.token_hash),
    expiresAt: Number(row.expires_at),
  };
}

export function redeemJoinCode(
  joinCode: string,
  now = Date.now(),
): { roomId: string; role: GroupRole; displayName: string; issued: IssuedToken } | null {
  const code = joinCode.trim().toUpperCase();
  if (!code) return null;
  const row = getDb()
    .prepare(
      `SELECT room_id, role, display_name, expires_at, revoked_at
       FROM group_tokens WHERE join_code = ? AND room_id NOT IN (SELECT room_id FROM group_v3_rooms)`,
    )
    .get(code) as Record<string, unknown> | undefined;

  if (!row || row.revoked_at !== null) return null;
  const remaining = Number(row.expires_at) - now;
  if (remaining <= 0) return null;

  const roomId = String(row.room_id);
  const role = String(row.role) as GroupRole;
  const displayName = String(row.display_name);
  const issued = issueRoleToken(roomId, role, displayName, remaining);
  return { roomId, role, displayName, issued };
}

// 配置演练席位时，创建案件和绑定成员一起提交，任一子操作失败则回滚整批。
let inTransaction = false;
let groupSavepointSeq = 0;
export function inGroupTransaction<T>(work: () => T): T {
  const db = getDb();
  const alreadyInDbTx = Boolean((db as { isTransaction?: boolean }).isTransaction);
  if (inTransaction) return work();
  if (alreadyInDbTx) {
    const sp = `grp_sp_${++groupSavepointSeq}`;
    db.exec(`SAVEPOINT ${sp}`);
    inTransaction = true;
    try {
      const result = work();
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // 已回滚时静默忽略
      }
      throw err;
    } finally {
      inTransaction = false;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  inTransaction = true;
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    inTransaction = false;
  }
}

export function findMessageByTransaction(roomId: string, role: SenderRole, txn?: string | null): GroupMessage | null {
  if (!txn?.trim()) return null;
  const row = getDb().prepare(
    "SELECT * FROM group_messages WHERE room_id = ? AND sender_role = ? AND client_txn_id = ?",
  ).get(roomId, role, txn.trim()) as Record<string, unknown> | undefined;
  return row ? hydrateMessages(roomId, [row], role !== "customer")[0] : null;
}

export function getLatestCustomerMessageId(roomId: string): string | null {
  const row = getDb().prepare(
    `SELECT id FROM group_messages WHERE room_id = ? AND sender_role = 'customer'
      ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).get(roomId) as { id: string } | undefined;
  return row?.id ?? null;
}

export function isLatestMessage(roomId: string, messageId: string): boolean {
  const row = getDb().prepare(
    // 岗位内部计时提醒没有改变客户提问或对客上下文，不能使在途知识回复过期。
    `SELECT id FROM group_messages WHERE room_id = ? AND NOT (sender_role='system' AND visibility='internal')
      ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).get(roomId) as { id: string } | undefined;
  return row?.id === messageId;
}

export function isMessageVisible(roomId: string, messageId: string, role: GroupRole): boolean {
  return Boolean(getDb().prepare(
    `SELECT 1 FROM group_messages WHERE room_id = ? AND id = ? AND recalled_at IS NULL
     AND (? = 'adjuster' OR visibility = 'all')`,
  ).get(roomId, messageId, role));
}

export function ownsMedia(roomId: string, mediaId: string, role: GroupRole): boolean {
  return Boolean(getDb().prepare(
    "SELECT 1 FROM group_media WHERE room_id = ? AND id = ? AND uploader_role = ?",
  ).get(roomId, mediaId, role));
}

export function isMediaVisible(roomId: string, mediaId: string, role: GroupRole): boolean {
  return Boolean(getDb().prepare(
    `SELECT 1 FROM group_messages AS m, json_each(m.media_ids_json) AS media
     WHERE m.room_id = ? AND m.recalled_at IS NULL AND media.value = ?
     AND (? = 'adjuster' OR m.visibility = 'all') LIMIT 1`,
  ).get(roomId, mediaId, role));
}

export function appendMessage(input: {
  roomId: string;
  clientTxnId?: string | null;
  senderRole: SenderRole;
  senderName: string;
  agentKind?: AgentKind | null;
  visibility?: MessageVisibility;
  kind?: MessageKind;
  body?: string;
  card?: ClaimCard | null;
  replyToId?: string | null;
  mediaIds?: string[];
  createdAt?: number;
}): { message: GroupMessage; deduplicated: boolean } {
  const db = getDb();
  const txn = input.clientTxnId?.trim() || null;

  const existing = findMessageByTransaction(input.roomId, input.senderRole, txn);
  if (existing) return { message: existing, deduplicated: true };

  const now = input.createdAt ?? Date.now();
  const id = "MSG-" + crypto.randomUUID();
  const mediaIds = input.mediaIds ?? [];

  db.prepare(`
    INSERT INTO group_messages (
      id, room_id, client_txn_id, sender_role, sender_name, agent_kind,
      visibility, kind, body, card_json, reply_to_id, media_ids_json, recalled_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    id,
    input.roomId,
    txn,
    input.senderRole,
    input.senderName,
    input.agentKind ?? null,
    input.visibility ?? "all",
    input.kind ?? (input.card ? "card" : mediaIds.length ? "image" : "text"),
    input.body ?? "",
    input.card ? JSON.stringify(input.card) : null,
    input.replyToId ?? null,
    JSON.stringify(mediaIds),
    now,
  );

  db.prepare("UPDATE group_rooms SET updated_at = ? WHERE id = ?").run(now, input.roomId);

  const created = db.prepare("SELECT * FROM group_messages WHERE id = ?").get(id) as Record<string, unknown>;
  return { message: hydrateMessages(input.roomId, [created], input.senderRole !== "customer")[0], deduplicated: false };
}

export function recallMessage(roomId: string, messageId: string, role: GroupRole): { ok: boolean; status: number; reason?: string } {
  const db = getDb();
  const row = db
    .prepare("SELECT id, sender_role, recalled_at FROM group_messages WHERE id = ? AND room_id = ?")
    .get(messageId, roomId) as Record<string, unknown> | undefined;

  if (!row) return { ok: false, status: 404, reason: "消息不存在" };
  if (row.sender_role !== role) return { ok: false, status: 403, reason: "只能撤回本人发送的消息" };
  if (row.recalled_at !== null) return { ok: true, status: 200 };

  const now = Date.now();
  db.prepare("UPDATE group_messages SET recalled_at = ?, body = '', card_json = NULL, media_ids_json = '[]' WHERE id = ?")
    .run(now, messageId);
  db.prepare("UPDATE group_rooms SET updated_at = ? WHERE id = ?").run(now, roomId);
  return { ok: true, status: 200 };
}

export function markMessagesRead(roomId: string, role: GroupRole, messageIds: string[]): number {
  if (!messageIds.length) return 0;
  const db = getDb();
  const now = Date.now();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO group_reads (message_id, room_id, role, read_at) VALUES (?, ?, ?, ?)",
  );
  let count = 0;
  for (const id of messageIds.slice(0, 100)) {
    if (!isMessageVisible(roomId, id, role)) continue;
    const res = insert.run(id, roomId, role, now) as { changes?: number | bigint };
    count += Number(res.changes ?? 0);
  }
  return count;
}

export function saveMedia(input: {
  roomId: string;
  uploaderRole: GroupRole;
  buffer: Buffer;
  meta?: PhotoMeta & { decision?: Decision };
}): { id: string; mimeType: string } {
  const mimeType = detectImageMime(input.buffer);
  if (!mimeType) {
    throw Object.assign(new Error("仅支持 JPEG / PNG / WebP / GIF 图片"), { status: 415 });
  }
  if (input.buffer.length > 5 * 1024 * 1024) {
    throw Object.assign(new Error("单张图片大小不得超过 5MB"), { status: 413 });
  }
  const id = "MED-" + crypto.randomUUID();
  getDb()
    .prepare(
      `INSERT INTO group_media (id, room_id, uploader_role, mime_type, data, meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.roomId,
      input.uploaderRole,
      mimeType,
      input.buffer,
      input.meta ? JSON.stringify(input.meta) : null,
      Date.now(),
    );
  return { id, mimeType };
}

export function getMedia(roomId: string, mediaId: string): {
  id: string;
  mimeType: string;
  data: Buffer;
  meta?: PhotoMeta & { decision?: Decision };
} | null {
  const row = getDb()
    .prepare("SELECT id, mime_type, data, meta_json FROM group_media WHERE id = ? AND room_id = ?")
    .get(mediaId, roomId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const rawData = row.data as Uint8Array;
  return {
    id: String(row.id),
    mimeType: String(row.mime_type),
    data: Buffer.from(rawData),
    meta: row.meta_json ? (JSON.parse(String(row.meta_json)) as PhotoMeta & { decision?: Decision }) : undefined,
  };
}

export function createDraft(input: {
  roomId: string;
  category: DraftCategory;
  ruleId: string;
  basis: string;
  body: string;
}): GroupDraft {
  const id = "DRF-" + crypto.randomUUID();
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO group_drafts (
        id, room_id, category, rule_id, basis, original_body, edited_body, status, sent_message_id, created_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`,
    )
    .run(id, input.roomId, input.category, input.ruleId, input.basis, input.body, input.body, now);
  return getDraft(input.roomId, id)!;
}

export function getDraft(roomId: string, draftId: string): GroupDraft | null {
  const row = getDb()
    .prepare("SELECT * FROM group_drafts WHERE id = ? AND room_id = ?")
    .get(draftId, roomId) as Record<string, unknown> | undefined;
  return row ? rowToDraft(row) : null;
}

export function listDrafts(roomId: string): GroupDraft[] {
  const rows = getDb()
    .prepare("SELECT * FROM group_drafts WHERE room_id = ? ORDER BY created_at DESC")
    .all(roomId) as Array<Record<string, unknown>>;
  return rows.map(rowToDraft);
}

export function resolveDraft(
  roomId: string,
  draftId: string,
  patch: { editedBody?: string; status: DraftStatus; sentMessageId?: string | null },
): GroupDraft | null {
  const now = Date.now();
  const existing = getDraft(roomId, draftId);
  if (!existing || existing.status !== "pending") return null;
  const nextBody = patch.editedBody ?? existing.editedBody;
  const resolvedAt = patch.status === "pending" ? null : now;
  const result = getDb()
    .prepare(
      `UPDATE group_drafts SET edited_body = ?, status = ?, sent_message_id = ?, resolved_at = ?
       WHERE id = ? AND room_id = ? AND status = 'pending'`,
    )
    .run(nextBody, patch.status, patch.sentMessageId ?? existing.sentMessageId, resolvedAt, draftId, roomId);
  return (result as { changes: number | bigint }).changes ? getDraft(roomId, draftId) : null;
}

function rowToDraft(row: Record<string, unknown>): GroupDraft {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    category: String(row.category) as DraftCategory,
    ruleId: String(row.rule_id),
    basis: String(row.basis),
    originalBody: String(row.original_body),
    editedBody: String(row.edited_body),
    status: String(row.status) as DraftStatus,
    sentMessageId: row.sent_message_id === null ? null : String(row.sent_message_id),
    createdAt: Number(row.created_at),
    resolvedAt: row.resolved_at === null ? null : Number(row.resolved_at),
  };
}

export function appendAuditLog(input: {
  roomId: string;
  category: AuditCategory;
  ruleId: string;
  effect: string;
  summary: string;
  detail?: Record<string, unknown>;
  savedAmount?: number;
}): GroupAuditLog {
  const id = "AUD-" + crypto.randomUUID();
  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO group_audit_logs (
        id, room_id, category, rule_id, effect, summary, detail_json, saved_amount, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.roomId,
      input.category,
      input.ruleId,
      input.effect,
      input.summary,
      JSON.stringify(input.detail ?? {}),
      input.savedAmount ?? 0,
      now,
    );
  return {
    id,
    roomId: input.roomId,
    category: input.category,
    ruleId: input.ruleId,
    effect: input.effect,
    summary: input.summary,
    detail: input.detail ?? {},
    savedAmount: input.savedAmount ?? 0,
    createdAt: now,
  };
}

export function listAuditLogs(roomId: string): GroupAuditLog[] {
  const rows = getDb()
    .prepare("SELECT * FROM group_audit_logs WHERE room_id = ? ORDER BY created_at DESC LIMIT 100")
    .all(roomId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    roomId: String(row.room_id),
    category: String(row.category) as AuditCategory,
    ruleId: String(row.rule_id),
    effect: String(row.effect),
    summary: String(row.summary),
    detail: JSON.parse(String(row.detail_json)) as Record<string, unknown>,
    savedAmount: Number(row.saved_amount),
    createdAt: Number(row.created_at),
  }));
}

function hydrateMessages(
  roomId: string,
  rows: Array<Record<string, unknown>>,
  includeInternalMediaDecision = true,
): GroupMessage[] {
  const db = getDb();
  const readRows = db
    .prepare("SELECT message_id, role, read_at FROM group_reads WHERE room_id = ?")
    .all(roomId) as Array<Record<string, unknown>>;
  const readsByMsg = new Map<string, Partial<Record<GroupRole, number>>>();
  for (const r of readRows) {
    const id = String(r.message_id);
    const map = readsByMsg.get(id) ?? {};
    map[String(r.role) as GroupRole] = Number(r.read_at);
    readsByMsg.set(id, map);
  }

  const mediaRows = db
    .prepare("SELECT id, mime_type, meta_json FROM group_media WHERE room_id = ?")
    .all(roomId) as Array<Record<string, unknown>>;
  const mediaById = new Map<
    string,
    { id: string; mimeType: string; meta?: PhotoMeta & { decision?: Decision } }
  >();
  for (const m of mediaRows) {
    const parsedMeta = m.meta_json
      ? (JSON.parse(String(m.meta_json)) as PhotoMeta & { decision?: Decision })
      : undefined;
    // 客户侧严禁看到风控决策/偏离原因等内部判定元数据
    const safeMeta = parsedMeta
      ? includeInternalMediaDecision
        ? parsedMeta
        : { source: parsedMeta.source, takenAt: parsedMeta.takenAt }
      : undefined;
    mediaById.set(String(m.id), {
      id: String(m.id),
      mimeType: String(m.mime_type),
      meta: safeMeta,
    });
  }

  return rows.map((row) => {
    const recalledAt = row.recalled_at === null ? null : Number(row.recalled_at);
    const mediaIds = recalledAt ? [] : (JSON.parse(String(row.media_ids_json)) as string[]);
    const mediaMeta = mediaIds
      .map((mid) => mediaById.get(mid))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      clientTxnId: row.client_txn_id === null ? null : String(row.client_txn_id),
      senderRole: String(row.sender_role) as SenderRole,
      senderName: String(row.sender_name),
      agentKind: row.agent_kind === null ? null : (String(row.agent_kind) as AgentKind),
      visibility: String(row.visibility) as MessageVisibility,
      kind: String(row.kind) as MessageKind,
      body: recalledAt ? "" : String(row.body),
      card: recalledAt || !row.card_json ? null : (JSON.parse(String(row.card_json)) as ClaimCard),
      replyToId: row.reply_to_id === null ? null : String(row.reply_to_id),
      mediaIds,
      mediaMeta,
      recalledAt,
      createdAt: Number(row.created_at),
      readBy: readsByMsg.get(String(row.id)) ?? {},
    };
  });
}

export function getRoomSnapshot(
  roomId: string,
  role: GroupRole,
  options: { aiAvailable?: boolean } = {},
): RoomSnapshot | null {
  const room = getRoom(roomId);
  if (!room) return null;
  const db = getDb();

  if (role === "customer") {
    // 客户视角硬过滤：SQL 层面直接剔除 internal 消息，且不返回任何内部草稿、审计、估损或风控字段
    const rows = db
      .prepare("SELECT * FROM group_messages WHERE room_id = ? AND visibility = 'all' ORDER BY created_at ASC")
      .all(roomId) as Array<Record<string, unknown>>;

    const snapshot: CustomerRoomSnapshot = {
      role: "customer",
      roomId: room.id,
      caseId: room.caseId,
      title: room.title,
      stage: room.stage,
      agentMode: room.agentMode,
      adjusterName: room.adjusterName,
      customerName: room.customerName,
      expectedEta: room.expectedEta,
      customerWantsOnsite: room.customerWantsOnsite,
      consentSelfService: room.consentSelfService,
      assessmentApproved: room.assessmentApproved,
      formalAmount: room.assessmentApproved ? room.formalAmount : null,
      payoutSent: room.payoutSent,
      serverNow: Date.now(),
      messages: hydrateMessages(roomId, rows, false),
      privacyBoundaryNotice: CUSTOMER_PRIVACY_BOUNDARY_NOTICE,
    };
    return snapshot;
  }

  const rows = db
    .prepare("SELECT * FROM group_messages WHERE room_id = ? ORDER BY created_at ASC")
    .all(roomId) as Array<Record<string, unknown>>;

  const snapshot: AdjusterRoomSnapshot = {
    role: "adjuster",
    roomId: room.id,
    caseId: room.caseId,
    title: room.title,
    scenarioKey: room.scenarioKey,
    track: room.track,
    stage: room.stage,
    agentMode: room.agentMode,
    aiMode: room.aiMode,
    aiAvailable: Boolean(options.aiAvailable),
    adjusterName: room.adjusterName,
    customerName: room.customerName,
    expectedEta: room.expectedEta,
    customerWantsOnsite: room.customerWantsOnsite,
    consentSelfService: room.consentSelfService,
    assessmentApproved: room.assessmentApproved,
    formalAmount: room.formalAmount,
    payoutSent: room.payoutSent,
    lossAssessorId: room.lossAssessorId,
    acceptorId: room.acceptorId,
    acceptanceVerified: room.acceptanceVerified,
    fuseHours: room.fuseHours,
    fuseLevel: room.fuseLevel,
    preventedLoss: room.preventedLoss,
    financeItems: room.financeItems,
    facts: room.facts,
    decision: room.decision,
    steps: room.steps,
    serverNow: Date.now(),
    messages: hydrateMessages(roomId, rows, true),
    drafts: listDrafts(roomId),
    auditLogs: listAuditLogs(roomId),
    tokens: listRoomTokens(roomId),
  };
  return snapshot;
}
