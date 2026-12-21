import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { HttpClientError } from "../http-hardening";
import { getDb } from "../store";
import type { CaseFacts, Decision, Track } from "../types";
import { loadV5Library } from "./knowledge";
import { syntheticVisionPhoto } from "./vision-samples";
import type {
  AdjusterRoomSnapshot,
  AgentKind,
  AgentMode,
  AiEngineMode,
  AuditCategory,
  AuthSession,
  ClaimCard,
  CustomerRoomSnapshot,
  CustomerStandInSource,
  CreatePendingQuestionInput,
  DraftCategory,
  DraftStatus,
  FinanceItem,
  GroupAuditLog,
  GroupDraft,
  GroupMediaMeta,
  GroupMessage,
  GroupRole,
  GroupRoomRecord,
  IssuedToken,
  LinkHumanReplyInput,
  MessageFeedbackRecord,
  MessageKind,
  MessageStandInSource,
  MessageVisibility,
  QuestionResolutionRecord,
  RoomSnapshot,
  SaveMediaInput,
  SaveVerifiedSyntheticMediaInput,
  SenderRole,
  SettleQuestionResolutionInput,
  StageKey,
  SubmitMessageFeedbackInput,
  SubmitMessageFeedbackOutcome,
  SyntheticMediaAssetKind,
  SyntheticMediaVerification,
  TokenSummary,
} from "./types";

const DEFAULT_TOKEN_TTL_MS = 4 * 60 * 60 * 1000;
const JOIN_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const customerStandIns: readonly CustomerStandInSource[] = ["real", "customer_stand_in", "unknown"];
const messageStandIns: readonly MessageStandInSource[] = [...customerStandIns, "adjuster_stand_in", "backend_sim"];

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

    CREATE TABLE IF NOT EXISTS group_synthetic_settlement_receipts (
      room_id TEXT PRIMARY KEY REFERENCES group_journeys(room_id),
      receipt_id TEXT NOT NULL UNIQUE,
      case_id TEXT NOT NULL,
      payout_id TEXT NOT NULL,
      bill_version TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      settled_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_v3_rooms (
      room_id TEXT PRIMARY KEY REFERENCES group_journeys(room_id),
      batch TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      customer TEXT NOT NULL,
      adjuster TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS group_v3_pack_reopens (
      request_id TEXT PRIMARY KEY,
      batch TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      previous_room_id TEXT,
      new_room_id TEXT NOT NULL REFERENCES group_v3_rooms(room_id),
      actor TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_v3_room_members (
      room_id TEXT NOT NULL REFERENCES group_v3_rooms(room_id),
      role TEXT NOT NULL,
      actor TEXT NOT NULL,
      PRIMARY KEY (room_id, role, actor)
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

    CREATE TABLE IF NOT EXISTS group_message_feedback (
      id TEXT PRIMARY KEY NOT NULL,
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      actor_role TEXT NOT NULL CHECK (actor_role = 'customer'),
      target_sender_role TEXT NOT NULL CHECK (target_sender_role IN ('agent', 'adjuster')),
      sentiment TEXT CHECK (sentiment IS NULL OR sentiment IN ('up', 'down')),
      comment TEXT NOT NULL DEFAULT '' CHECK (length(comment) <= 200),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      actor_stand_in TEXT NOT NULL CHECK (actor_stand_in IN ('real', 'customer_stand_in', 'unknown')),
      message_stand_in TEXT NOT NULL
        CHECK (message_stand_in IN ('real', 'customer_stand_in', 'adjuster_stand_in', 'backend_sim', 'unknown')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK (sentiment IS NOT NULL OR length(trim(comment)) > 0),
      UNIQUE (room_id, message_id, actor_role),
      FOREIGN KEY (room_id) REFERENCES group_rooms(id),
      FOREIGN KEY (message_id) REFERENCES group_messages(id)
    );

    CREATE INDEX IF NOT EXISTS idx_group_feedback_room ON group_message_feedback(room_id, updated_at);

    CREATE TABLE IF NOT EXISTS group_feedback_requests (
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      actor_role TEXT NOT NULL CHECK (actor_role = 'customer'),
      request_id TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      response_json TEXT NOT NULL CHECK (json_valid(response_json)),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, message_id, actor_role, request_id)
    );

    CREATE TABLE IF NOT EXISTS group_question_resolutions (
      room_id TEXT NOT NULL,
      customer_message_id TEXT NOT NULL,
      domain_event_id TEXT NOT NULL,
      reference_message_id TEXT NOT NULL,
      resolution_type TEXT NOT NULL CHECK (resolution_type IN (
        'pending', 'chitchat', 'case_fact', 'knowledge_auto', 'knowledge_gap_handoff',
        'repair_inquiry', 'explicit_handover', 'takeover_assist', 'expired'
      )),
      reason TEXT,
      question_excerpt TEXT NOT NULL CHECK (length(question_excerpt) <= 120),
      knowledge_source TEXT NOT NULL DEFAULT 'none' CHECK (knowledge_source IN ('local', 'synthetic', 'broken_local', 'none')),
      knowledge_version TEXT,
      citation_topic TEXT,
      citation_ref TEXT,
      citation_layer TEXT CHECK (citation_layer IN ('handbook', 'survey')),
      reply_message_id TEXT,
      handoff_message_id TEXT,
      handoff_event_at INTEGER,
      proposal_id TEXT,
      human_reply_message_id TEXT,
      actor_stand_in TEXT NOT NULL CHECK (actor_stand_in IN ('real', 'customer_stand_in', 'unknown')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (room_id, customer_message_id),
      FOREIGN KEY (room_id) REFERENCES group_rooms(id),
      FOREIGN KEY (customer_message_id) REFERENCES group_messages(id)
    );

    CREATE INDEX IF NOT EXISTS idx_group_qres_room ON group_question_resolutions(room_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_group_qres_pending ON group_question_resolutions(resolution_type, created_at);
  `);
  const messageColumns = db.prepare("PRAGMA table_info(group_messages)").all();
  if (!messageColumns.some((column) => column.name === "sender_stand_in")) {
    db.exec("ALTER TABLE group_messages ADD COLUMN sender_stand_in TEXT");
  }
  // 幂等迁移：老库表级 UNIQUE (batch, pack_id) 演进为仅约束活跃房的部分唯一索引（ADR 0040）。
  const v3RoomsDef = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name='group_v3_rooms'",
  ).get() as { sql?: string } | undefined;
  if (v3RoomsDef?.sql && /UNIQUE\s*\(\s*batch\s*,\s*pack_id\s*\)/i.test(v3RoomsDef.sql)) {
    const fkRow = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys?: number } | undefined;
    const hadFk = Number(fkRow?.foreign_keys ?? 0) === 1;
    if (hadFk) db.exec("PRAGMA foreign_keys = OFF");
    try {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec(`
          CREATE TABLE group_v3_rooms_new (
            room_id TEXT PRIMARY KEY REFERENCES group_journeys(room_id),
            batch TEXT NOT NULL,
            pack_id TEXT NOT NULL,
            customer TEXT NOT NULL,
            adjuster TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1
          );
          INSERT INTO group_v3_rooms_new (room_id, batch, pack_id, customer, adjuster, active)
          SELECT room_id, batch, pack_id, customer, adjuster, active FROM group_v3_rooms;
          DROP TABLE group_v3_rooms;
          ALTER TABLE group_v3_rooms_new RENAME TO group_v3_rooms;
        `);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      const fkIssues = db.prepare("PRAGMA foreign_key_check").all();
      if (fkIssues.length > 0) {
        throw new Error("group_v3_rooms 迁移外键校验失败");
      }
    } finally {
      if (hadFk) db.exec("PRAGMA foreign_keys = ON");
    }
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_group_v3_rooms_active_batch_pack
      ON group_v3_rooms (batch, pack_id) WHERE active = 1;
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
const groupTransactions = new WeakSet<DatabaseSync>();
let groupSavepointSeq = 0;
export function inGroupTransaction<T>(work: () => T): T {
  const db = getDb();
  return groupTransactions.has(db) ? work() : withGroupWrite(db, work);
}

function withGroupWrite<T>(db: DatabaseSync, work: () => T): T {
  const tracked = groupTransactions.has(db);
  const dbTransaction = (db as { isTransaction?: boolean }).isTransaction;
  // 较早的 Node 22 无法探测调用方事务，SAVEPOINT 同时支持独立写入和嵌套写入。
  const savepoint = tracked || dbTransaction !== false ? `grp_sp_${++groupSavepointSeq}` : null;
  db.exec(savepoint ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
  groupTransactions.add(db);
  try {
    const result = work();
    db.exec(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : "COMMIT");
    return result;
  } catch (error) {
    try {
      if (savepoint) {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      } else {
        db.exec("ROLLBACK");
      }
    } catch {
      // SQLite 可能已自动回滚，保留原始错误。
    }
    throw error;
  } finally {
    if (!tracked) groupTransactions.delete(db);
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
  senderStandIn?: MessageStandInSource;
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
  const senderStandIn = input.senderStandIn ?? "unknown";
  const allowedStandIns: readonly MessageStandInSource[] = input.senderRole === "customer" ? customerStandIns : messageStandIns;
  if (!allowedStandIns.includes(senderStandIn)) {
    throw new Error("消息来源无效");
  }

  const existing = findMessageByTransaction(input.roomId, input.senderRole, txn);
  if (existing) return { message: existing, deduplicated: true };

  const now = input.createdAt ?? Date.now();
  const id = "MSG-" + crypto.randomUUID();
  const mediaIds = input.mediaIds ?? [];

  db.prepare(`
    INSERT INTO group_messages (
      id, room_id, client_txn_id, sender_role, sender_name, agent_kind,
      visibility, kind, body, card_json, reply_to_id, media_ids_json, recalled_at, created_at, sender_stand_in
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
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
    senderStandIn,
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

export function saveMedia(input: SaveMediaInput, dbInput?: DatabaseSync): { id: string; mimeType: string } {
  const metaJson = ordinaryMediaMetaJson(input.meta);
  return insertMedia(input, metaJson, dbInput ?? getDb());
}

function ordinaryMediaMetaJson(meta: SaveMediaInput["meta"]): string | null {
  const metaJson = meta ? JSON.stringify(meta) : null;
  const serialized = metaJson == null ? null : parseStoredJson(metaJson);
  if ((meta && "syntheticVerification" in meta) || (isRecord(serialized) && "syntheticVerification" in serialized)) {
    throw new Error("通用媒体保存不接受合成批准标记");
  }
  return metaJson;
}

const syntheticVisionSampleKeys: Record<SyntheticMediaAssetKind, string> = {
  closeup_clear: "clear",
  closeup_glare: "glare",
  panorama: "panorama",
};

function generatedSampleBytes(sampleId: string, assetKind: SyntheticMediaAssetKind): Buffer | null {
  const sampleKey = syntheticVisionSampleKeys[assetKind];
  if (sampleId !== sampleKey) return null;
  const photo = syntheticVisionPhoto(sampleKey);
  const prefix = "data:image/png;base64,";
  return photo?.startsWith(prefix) ? Buffer.from(photo.slice(prefix.length), "base64") : null;
}

/** 仅保存服务端生成样例或受管清单已批准的字节。 */
export function saveVerifiedSyntheticMedia(
  input: SaveVerifiedSyntheticMediaInput,
  dbInput?: DatabaseSync,
): { id: string; mimeType: string } {
  const meta = parseStoredJson(ordinaryMediaMetaJson(input.meta));
  let buffer: Buffer;
  if (input.source === "server_generated_sample") {
    if ("buffer" in input) throw new Error("服务端生成样例不接受调用方字节");
    const generated = generatedSampleBytes(input.sampleId, input.assetKind);
    if (!generated) throw new Error("合成媒体批准依据无效");
    buffer = generated;
  } else if (input.source === "managed_synthetic_manifest" && Buffer.isBuffer(input.buffer)) {
    buffer = Buffer.from(input.buffer);
  } else {
    throw new Error("合成媒体批准依据无效");
  }
  const contentSha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const syntheticVerification = parseSyntheticMediaVerification({
    syntheticVerification: {
      source: input.source, assetKind: input.assetKind, sampleId: input.sampleId, contentSha256, verifiedByServer: true,
    },
  });
  if (!syntheticVerification || (input.source === "managed_synthetic_manifest" &&
      !input.allowedManifestHashes?.has(contentSha256))) {
    throw new Error("合成媒体批准依据无效");
  }
  return insertMedia(
    { roomId: input.roomId, uploaderRole: input.uploaderRole, buffer },
    JSON.stringify({ ...(isRecord(meta) ? meta : {}), syntheticVerification }),
    dbInput ?? getDb(),
  );
}

function insertMedia(input: SaveMediaInput, metaJson: string | null, db: DatabaseSync): { id: string; mimeType: string } {
  const mimeType = detectImageMime(input.buffer);
  if (!mimeType) {
    throw new HttpClientError(415, "仅支持 JPEG / PNG / WebP / GIF 图片");
  }
  if (input.buffer.length > 5 * 1024 * 1024) {
    throw new HttpClientError(413, "单张图片大小不得超过 5MB");
  }
  const id = "MED-" + crypto.randomUUID();
  db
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
      metaJson,
      Date.now(),
    );
  return { id, mimeType };
}

export function getMedia(roomId: string, mediaId: string): {
  id: string;
  mimeType: string;
  data: Buffer;
  meta?: GroupMediaMeta;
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
    meta: row.meta_json ? (JSON.parse(String(row.meta_json)) as GroupMediaMeta) : undefined,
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
}, dbInput?: DatabaseSync): GroupAuditLog {
  const id = "AUD-" + crypto.randomUUID();
  const now = Date.now();
  const result = (dbInput ?? getDb())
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
  requireSingleWrite(result, "审计写入");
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
    { id: string; mimeType: string; meta?: GroupMediaMeta }
  >();
  for (const m of mediaRows) {
    const parsedMeta = m.meta_json
      ? (JSON.parse(String(m.meta_json)) as GroupMediaMeta)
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
      senderStandIn: (row.sender_stand_in ?? "unknown") as MessageStandInSource,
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

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const entries = Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key]));
  return "{" + entries.join(",") + "}";
}

export function stableJsonSha256(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError("幂等载荷必须可序列化为 JSON");
  return hashToken(canonicalJson(JSON.parse(json) as JsonValue));
}

function stripOrdinaryHttpUrls(rawText: string): string {
  const urlStart = /[hｈ][tｔ][tｔ][pｐ][sｓ]?[:：][/／]{2}/giu;
  const delimiter = /[\s，。；：！？（）【】《》「」『』“”‘’、'"<>\[\]{}]/u;
  const parts: string[] = [];
  let cursor = 0;
  for (let start = urlStart.exec(rawText); start !== null; start = urlStart.exec(rawText)) {
    const authorityStart = urlStart.lastIndex;
    let end = authorityStart;
    let parenDepth = 0;
    for (; end < rawText.length; end += 1) {
      const char = rawText[end];
      if (delimiter.test(char) || (char === "," && parenDepth === 0)) break;
      if (char === "(") parenDepth += 1;
      if (char === ")") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      }
    }
    urlStart.lastIndex = end;
    const candidate = rawText.slice(start.index, end).normalize("NFKC");
    const authority = candidate.slice(authorityStart - start.index).split(/[/?#]/u, 1)[0];
    // 空主机及反斜杠可能被 URL 解析器自动修正，先校验原始主机部分。
    if (!authority || /[\s\p{Cc}\\]/u.test(authority)) continue;
    const parsed = URL.parse(candidate);
    if (!parsed?.hostname || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) continue;
    parts.push(rawText.slice(cursor, start.index), " ");
    cursor = end;
  }
  parts.push(rawText.slice(cursor));
  return parts.join("");
}

export function sanitizeUserTextForStorage(raw: string, maxLen: number):
  { ok: true; text: string } | { ok: false; reason: string } {
  // 保留制表与换行，剔除其余控制字符及不可见格式字符。
  const text = raw.replace(/\r\n?/g, "\n").replace(/[\p{Cc}\p{Cf}]/gu, (char) =>
    char === "\n" || char === "\t" ? char : "",
  ).trim();
  const normalized = text.normalize("NFKC");
  const sensitivePatterns = [
    /(?<!\d)(?:\+?86[\s-]{0,2})?1[3-9]\d(?:[\s-]{1,3}\d{4}[\s-]{1,3}\d{4}|\d{8})(?!\d)/u,
    /share_token\s*=|shr-[A-Za-z0-9]{12,}|\bshr-[\p{L}\p{N}_-]+/iu,
    /[〔【\[]20\d{2}[〕】\]]\s*第?\d+\s*号/u,
  ];
  if (sensitivePatterns.some((pattern) => pattern.test(normalized))) {
    return { ok: false, reason: "内容含敏感特征" };
  }
  // 先按原文切分链接，避免全角分隔符被归一化成 URL 内字符。
  const localPathScanText = stripOrdinaryHttpUrls(text).normalize("NFKC").replace(
    /\b(?:file:\/\/(?:localhost)?(?=[\\/]|[A-Za-z]:[\\/])|https?:\/\/(?=[\\/]))[\\/]*([A-Za-z]:(?=[\\/]))?/giu,
    (_prefix, drive: string | undefined) => drive ? ` ${drive}` : " /",
  );
  const unixPath = /(?<![A-Za-z0-9._/\\-])\/(?:Users|home)\/[^\s/\\,，。；;：:！!？?'"]*[\p{L}\p{N}_]/iu;
  const windowsPath = /[A-Za-z]:[\\/]Users[\\/][^\s/\\,，。；;：:！!？?'"]*[\p{L}\p{N}_]/iu;
  if (unixPath.test(localPathScanText) || windowsPath.test(localPathScanText)) {
    return { ok: false, reason: "内容含敏感特征" };
  }
  if ([...text].length > maxLen) return { ok: false, reason: "内容超过长度上限" };
  return { ok: true, text };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseStoredJson(raw: unknown): unknown {
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

// 复查当前手册与本房历史岗位卡，换知识批次后仍可拦截曾入库的专用摘要。
export function v5PrivateTextCheck(roomId: string, db = getDb()) {
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s\p{Cf}\p{P}]/gu, "");
  const { library, kind } = loadV5Library();
  const fragments = kind === "local" ? library?.topics.flatMap(topic => topic.refs.map(item => item.summary)) ?? [] : [];
  for (const row of db.prepare(`SELECT card_json FROM group_messages
    WHERE room_id = ? AND visibility = 'internal' AND card_json IS NOT NULL
      AND json_valid(card_json) AND json_extract(card_json, '$.title') = '岗位知识参考'`).all(roomId)) {
    const card = parseStoredJson(row.card_json);
    if (!isRecord(card) || !Array.isArray(card.rows)) continue;
    for (const item of card.rows) {
      if (isRecord(item) && typeof item.label === "string" && /^(手册|调研) ·/.test(item.label) &&
          typeof item.value === "string") fragments.push(item.value);
    }
  }
  const blocked = fragments.map(normalize).filter(Boolean);
  return (text: string) => {
    const candidate = normalize(text);
    return blocked.some(fragment => candidate.includes(fragment));
  };
}

export function containsV5PrivateText(roomId: string, text: string): boolean {
  return Boolean(text) && v5PrivateTextCheck(roomId)(text);
}

export function parseSyntheticMediaVerification(meta: unknown): SyntheticMediaVerification | null {
  if (!isRecord(meta) || !isRecord(meta.syntheticVerification)) return null;
  const { source, assetKind, sampleId, contentSha256, verifiedByServer } = meta.syntheticVerification;
  if (verifiedByServer !== true ||
      (source !== "server_generated_sample" && source !== "managed_synthetic_manifest") ||
      (assetKind !== "panorama" && assetKind !== "closeup_glare" && assetKind !== "closeup_clear") ||
      !isNonBlank(sampleId) || [...sampleId].length > 120 || /[\p{Cc}\p{Cf}]/u.test(sampleId) ||
      typeof contentSha256 !== "string" || contentSha256.length !== 64 || !/^[a-f0-9]{64}$/u.test(contentSha256)) {
    return null;
  }
  return { source, assetKind, sampleId, contentSha256, verifiedByServer };
}

export function verifyStoredMediaSyntheticIntegrity(
  roomId: string,
  mediaId: string,
  allowedManifestHashes?: ReadonlySet<string>,
  dbInput?: DatabaseSync,
  postedSince = 0,
): { id: string; mimeType: string; data: Buffer; verification: SyntheticMediaVerification } | null {
  const db = dbInput ?? getDb();
  const row = db.prepare(`
    SELECT media.id, media.mime_type, media.data, media.meta_json
    FROM group_media media
    WHERE media.room_id = ? AND media.id = ? AND EXISTS (
      SELECT 1 FROM group_messages m, json_each(
        CASE WHEN json_valid(m.media_ids_json)
             THEN CASE WHEN json_type(m.media_ids_json) = 'array' THEN m.media_ids_json END END
      ) AS attachment
      WHERE m.room_id = media.room_id AND m.visibility = 'all' AND m.recalled_at IS NULL
        AND m.created_at >= ? AND attachment.value = media.id
    )
  `).get(roomId, mediaId, postedSince);
  if (!row || typeof row.meta_json !== "string" || !(row.data instanceof Uint8Array)) return null;
  const verification = parseSyntheticMediaVerification(parseStoredJson(row.meta_json));
  if (!verification) return null;
  const data = Buffer.from(row.data);
  const mimeType = detectImageMime(data);
  if (!mimeType || mimeType !== row.mime_type) return null;
  const contentSha256 = crypto.createHash("sha256").update(data).digest("hex");
  if (contentSha256 !== verification.contentSha256) return null;
  if (verification.source === "managed_synthetic_manifest" && !allowedManifestHashes?.has(contentSha256)) {
    return null;
  }
  if (verification.source === "server_generated_sample" &&
      !generatedSampleBytes(verification.sampleId, verification.assetKind)?.equals(data)) {
    return null;
  }
  return { id: String(row.id), mimeType, data, verification };
}

const feedbackColumns = `
  id, room_id AS roomId, message_id AS messageId, actor_role AS actorRole,
  target_sender_role AS targetSenderRole, sentiment, comment, version,
  actor_stand_in AS actorStandIn, message_stand_in AS messageStandIn,
  created_at AS createdAt, updated_at AS updatedAt
`;

function requireSingleWrite(result: unknown, operation: string): void {
  if (!isRecord(result) || Number(result.changes) !== 1) throw new Error(`${operation}未影响恰好一行`);
}

function readFeedbackReceipt(raw: unknown, roomId: string, messageId: string): MessageFeedbackRecord {
  const receipt = parseStoredJson(raw);
  const feedback = isRecord(receipt) ? receipt.feedback : null;
  if (!isRecord(receipt) || receipt.ok !== true || receipt.idempotentReplay !== false ||
      !isRecord(feedback) || !isNonBlank(feedback.id) || feedback.roomId !== roomId || feedback.messageId !== messageId ||
      feedback.actorRole !== "customer" || (feedback.targetSenderRole !== "agent" && feedback.targetSenderRole !== "adjuster") ||
      (feedback.sentiment !== null && feedback.sentiment !== "up" && feedback.sentiment !== "down") ||
      typeof feedback.comment !== "string" || [...feedback.comment].length > 200 ||
      (feedback.sentiment === null && !isNonBlank(feedback.comment)) ||
      typeof feedback.version !== "number" || !Number.isSafeInteger(feedback.version) || feedback.version < 1 ||
      !customerStandIns.some((source) => source === feedback.actorStandIn) ||
      !messageStandIns.some((source) => source === feedback.messageStandIn) ||
      !Number.isSafeInteger(feedback.createdAt) || !Number.isSafeInteger(feedback.updatedAt)) {
    throw new Error("评价回执存储完整性错误");
  }
  return feedback as unknown as MessageFeedbackRecord;
}

export function listRoomMessageFeedback(roomId: string, dbInput?: DatabaseSync): MessageFeedbackRecord[] {
  return (dbInput ?? getDb()).prepare(`
    SELECT ${feedbackColumns} FROM group_message_feedback WHERE room_id = ?
    ORDER BY updated_at DESC, rowid DESC
  `).all(roomId) as unknown as MessageFeedbackRecord[];
}

export function getMessageFeedback(
  roomId: string,
  messageId: string,
  dbInput?: DatabaseSync,
): MessageFeedbackRecord | null {
  const row = (dbInput ?? getDb()).prepare(`
    SELECT ${feedbackColumns} FROM group_message_feedback
    WHERE room_id = ? AND message_id = ? AND actor_role = 'customer'
  `).get(roomId, messageId);
  return (row as unknown as MessageFeedbackRecord | undefined) ?? null;
}

export function submitMessageFeedback(
  input: SubmitMessageFeedbackInput,
  dbInput?: DatabaseSync,
): SubmitMessageFeedbackOutcome {
  const db = dbInput ?? getDb();
  return withGroupWrite(db, () => {
    const { roomId, messageId, requestId, actorStandIn, expectedVersion } = input;
    const sentiment = input.sentiment ?? null;
    const rawComment = input.comment === undefined ? "" : input.comment;
    if (!isNonBlank(roomId) || !isNonBlank(messageId) || !isNonBlank(requestId) ||
        !customerStandIns.includes(actorStandIn) || typeof rawComment !== "string" ||
        (sentiment !== null && sentiment !== "up" && sentiment !== "down")) {
      return { ok: false, status: 400, code: "INVALID_INPUT", message: "评价参数无效" };
    }
    const cleaned = sanitizeUserTextForStorage(rawComment, 200);
    if (!cleaned.ok || (sentiment === null && !cleaned.text)) {
      return { ok: false, status: 400, code: "INVALID_INPUT", message: cleaned.ok ? "请填写评价" : cleaned.reason };
    }
    const payloadHash = stableJsonSha256({ sentiment, comment: rawComment, actorStandIn, expectedVersion });
    const receipt = db.prepare(`
      SELECT payload_hash, response_json FROM group_feedback_requests
      WHERE room_id = ? AND message_id = ? AND actor_role = 'customer' AND request_id = ?
    `).get(roomId, messageId, requestId);
    if (receipt) {
      if (receipt.payload_hash !== payloadHash) {
        return { ok: false, status: 409, code: "IDEMPOTENCY_CONFLICT", message: "请求号已用于不同评价" };
      }
      return { ok: true, idempotentReplay: true, feedback: readFeedbackReceipt(receipt.response_json, roomId, messageId) };
    }

    if (!db.prepare("SELECT 1 FROM group_rooms WHERE id = ?").get(roomId)) {
      return { ok: false, status: 404, code: "ROOM_NOT_FOUND", message: "房间不存在" };
    }
    const target = db.prepare(`
      SELECT sender_role, sender_stand_in, visibility, recalled_at FROM group_messages WHERE room_id = ? AND id = ?
    `).get(roomId, messageId);
    if (!target) return { ok: false, status: 404, code: "MESSAGE_NOT_FOUND", message: "本房间没有该消息" };
    if (target.visibility !== "all" || target.recalled_at !== null ||
        (target.sender_role !== "agent" && target.sender_role !== "adjuster")) {
      return { ok: false, status: 403, code: "FORBIDDEN_TARGET", message: "该消息不可评价" };
    }

    const existing = getMessageFeedback(roomId, messageId, db);
    if ((existing && expectedVersion !== existing.version) || (!existing && expectedVersion !== undefined)) {
      return { ok: false, status: 409, code: "FEEDBACK_VERSION_CONFLICT", message: "评价版本已变化" };
    }
    const now = Date.now();
    const version = existing ? existing.version + 1 : 1;
    const comment = cleaned.text;
    if (existing) {
      const result = db.prepare(`
        UPDATE group_message_feedback SET sentiment = ?, comment = ?, version = ?, actor_stand_in = ?, updated_at = ?
        WHERE room_id = ? AND message_id = ? AND actor_role = 'customer' AND version = ?
      `).run(sentiment, comment, version, actorStandIn, now, roomId, messageId, existing.version);
      requireSingleWrite(result, "评价更新");
    } else {
      const result = db.prepare(`
        INSERT INTO group_message_feedback (
          id, room_id, message_id, actor_role, target_sender_role, sentiment, comment, version,
          actor_stand_in, message_stand_in, created_at, updated_at
        ) VALUES (?, ?, ?, 'customer', ?, ?, ?, ?, ?, ?, ?, ?)
      `).run("FDB-" + crypto.randomUUID(), roomId, messageId, target.sender_role, sentiment, comment, version,
        actorStandIn, target.sender_stand_in ?? "unknown", now, now);
      requireSingleWrite(result, "评价新增");
    }

    const feedback = getMessageFeedback(roomId, messageId, db)!;
    const outcome = { ok: true, idempotentReplay: false, feedback } as const;
    const receiptWrite = db.prepare(`
      INSERT INTO group_feedback_requests (room_id, message_id, actor_role, request_id, payload_hash, response_json, created_at)
      VALUES (?, ?, 'customer', ?, ?, ?, ?)
    `).run(roomId, messageId, requestId, payloadHash, JSON.stringify(outcome), now);
    requireSingleWrite(receiptWrite, "评价回执写入");
    appendAuditLog({
      roomId, category: "hitl", ruleId: "MESSAGE_FEEDBACK",
      effect: existing ? "updated" : "created", summary: "客户逐条评价",
      detail: { feedbackId: feedback.id, messageId, version },
    }, db);
    return outcome;
  });
}

const questionColumns = `
  room_id AS roomId, customer_message_id AS customerMessageId, domain_event_id AS domainEventId,
  reference_message_id AS referenceMessageId, resolution_type AS resolutionType, reason,
  question_excerpt AS questionExcerpt, knowledge_source AS knowledgeSource, knowledge_version AS knowledgeVersion,
  citation_topic AS citationTopic, citation_ref AS citationRef, citation_layer AS citationLayer,
  reply_message_id AS replyMessageId, handoff_message_id AS handoffMessageId,
  handoff_event_at AS handoffEventAt, proposal_id AS proposalId, human_reply_message_id AS humanReplyMessageId,
  actor_stand_in AS actorStandIn, created_at AS createdAt, updated_at AS updatedAt
`;

export function getQuestionResolution(
  roomId: string,
  customerMessageId: string,
  dbInput?: DatabaseSync,
): QuestionResolutionRecord | null {
  const row = (dbInput ?? getDb()).prepare(`
    SELECT ${questionColumns} FROM group_question_resolutions WHERE room_id = ? AND customer_message_id = ?
  `).get(roomId, customerMessageId);
  return (row as unknown as QuestionResolutionRecord | undefined) ?? null;
}

export function listRoomQuestionResolutions(roomId: string, dbInput?: DatabaseSync): QuestionResolutionRecord[] {
  return (dbInput ?? getDb()).prepare(`
    SELECT ${questionColumns} FROM group_question_resolutions WHERE room_id = ? ORDER BY created_at, rowid
  `).all(roomId) as unknown as QuestionResolutionRecord[];
}

export function listPendingQuestionResolutions(
  olderThanMs: number,
  now: number,
  dbInput?: DatabaseSync,
): QuestionResolutionRecord[] {
  return (dbInput ?? getDb()).prepare(`
    SELECT ${questionColumns} FROM group_question_resolutions
    WHERE resolution_type = 'pending' AND created_at <= ? ORDER BY created_at, rowid
  `).all(now - olderThanMs) as unknown as QuestionResolutionRecord[];
}

export function createPendingQuestionResolution(
  input: CreatePendingQuestionInput,
  dbInput?: DatabaseSync,
): QuestionResolutionRecord {
  const db = dbInput ?? getDb();
  return withGroupWrite(db, () => {
    const { roomId, customerMessageId, domainEventId } = input;
    const referenceMessageId = input.referenceMessageId ?? customerMessageId;
    const customer = db.prepare(`
      SELECT r.case_id, m.sender_stand_in FROM group_messages m JOIN group_rooms r ON r.id = m.room_id
      WHERE m.id = ? AND m.room_id = ? AND m.sender_role = 'customer'
    `).get(customerMessageId, roomId);
    if (!customer) throw new Error("本房间没有该客户消息");
    const actorStandIn = customer.sender_stand_in ?? "unknown";
    if (!customerStandIns.some((source) => source === actorStandIn) ||
        (input.actorStandIn !== undefined && input.actorStandIn !== actorStandIn)) {
      throw new Error("逐问来源须与客户消息的固化来源一致");
    }
    const event = db.prepare(`
      SELECT payload_json FROM domain_events
      WHERE event_id = ? AND room_id = ? AND case_id = ? AND type = 'customer.message'
    `).get(domainEventId, roomId, customer.case_id);
    const payload: unknown = event && JSON.parse(String(event.payload_json));
    if (!isRecord(payload) || payload.messageId !== customerMessageId) {
      throw new Error("缺少与该客户消息一致的同案领域事件");
    }
    if (referenceMessageId !== customerMessageId && !db.prepare(`
      SELECT 1 FROM group_messages WHERE room_id = ? AND id = ?
    `).get(roomId, referenceMessageId)) {
      throw new Error("参考消息须属于本房间");
    }

    const cleaned = sanitizeUserTextForStorage(input.questionExcerpt, Infinity);
    // 过滤整段后再截断，敏感特征跨越截断边界时同样屏蔽。
    const excerpt = cleaned.ok ? [...cleaned.text].slice(0, 120).join("") : "";
    const now = input.createdAt ?? Date.now();
    const result = db.prepare(`
      INSERT INTO group_question_resolutions (
        room_id, customer_message_id, domain_event_id, reference_message_id, resolution_type,
        question_excerpt, actor_stand_in, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)
      ON CONFLICT(room_id, customer_message_id) DO NOTHING
    `).run(roomId, customerMessageId, domainEventId, referenceMessageId, excerpt, actorStandIn, now, now) as { changes: number | bigint };
    if (Number(result.changes) !== 1) throw new Error("逐问裁定记录已经存在");
    return getQuestionResolution(roomId, customerMessageId, db)!;
  });
}

function getQuestionRoomRepairState(roomId: string, db: DatabaseSync): { closed: boolean; humanTakeover: boolean } {
  const room = db.prepare(`
    SELECT r.stage, r.agent_mode, j.state_json FROM group_rooms r LEFT JOIN group_journeys j ON j.room_id = r.id
    WHERE r.id = ?
  `).get(roomId);
  const humanTakeover = room?.agent_mode === "human_takeover";
  if (room?.stage === "closed") return { closed: true, humanTakeover };
  if (room?.state_json == null) return { closed: false, humanTakeover };
  const state = parseStoredJson(room.state_json);
  if (!isRecord(state) || !Array.isArray(state.events)) throw new Error("旅程状态存储完整性错误");
  return { closed: state.events.some((event) => isRecord(event) && event.key === "closed"), humanTakeover };
}

function validateQuestionEvidence(input: SettleQuestionResolutionInput, db: DatabaseSync): void {
  const { roomId, customerMessageId, resolutionType, reason, replyMessageId, handoffMessageId, handoffEventAt, proposalId } = input;
  const publicMessage = db.prepare(`
    SELECT m.body, m.sender_role, m.kind, m.card_json
    FROM group_messages m JOIN group_messages q ON q.room_id = m.room_id
    WHERE m.room_id = ? AND m.id = ? AND q.id = ? AND q.sender_role = 'customer'
      AND m.visibility = 'all' AND m.recalled_at IS NULL
      AND (m.created_at > q.created_at OR (m.created_at = q.created_at AND m.rowid > q.rowid))
      AND (m.reply_to_id IS NULL OR m.reply_to_id = q.id)
  `);
  const reply = isNonBlank(replyMessageId) ? publicMessage.get(roomId, replyMessageId, customerMessageId) : undefined;
  const hasAgentReply = reply?.sender_role === "agent";
  const handoff = isNonBlank(handoffMessageId) ? publicMessage.get(roomId, handoffMessageId, customerMessageId) : undefined;
  const proposal = isNonBlank(proposalId) ? db.prepare(`
    SELECT p.evidence_json FROM agent_proposals p JOIN group_rooms r ON p.room_id = r.id AND p.case_id = r.case_id
    WHERE p.room_id = ? AND p.proposal_id = ? AND p.expires_on_message_id = ?
  `).get(roomId, proposalId, customerMessageId) : undefined;
  const evidence = parseStoredJson(proposal?.evidence_json);
  const category = isRecord(evidence) && isRecord(evidence.meta) ? evidence.meta.category : null;
  if (handoffEventAt != null && (!Number.isSafeInteger(handoffEventAt) || handoffEventAt <= 0)) {
    throw new Error("交接时间须为正整数");
  }

  const noHandoff = handoffMessageId == null && handoffEventAt == null;
  let valid: boolean;
  switch (resolutionType) {
    case "chitchat":
    case "expired":
      valid = isNonBlank(reason) && replyMessageId == null && noHandoff && proposalId == null;
      break;
    case "case_fact":
      valid = hasAgentReply && noHandoff && proposalId == null;
      break;
    case "knowledge_auto":
      valid = hasAgentReply && noHandoff && proposalId == null &&
        (input.knowledgeSource === "local" || input.knowledgeSource === "synthetic") &&
        typeof input.knowledgeVersion === "string" && /^[a-z0-9._-]{1,32}$/i.test(input.knowledgeVersion) &&
        isNonBlank(input.citationTopic) && [...input.citationTopic].length <= 40 &&
        typeof input.citationRef === "string" && /^[A-Za-z0-9:-]{1,60}$/.test(input.citationRef) &&
        input.citationLayer === "handbook";
      break;
    case "knowledge_gap_handoff":
      valid = replyMessageId == null && handoffEventAt != null && category === "takeover_assist" &&
        handoff?.sender_role === "agent" && handoff.body === "我的知识不足以回答您的问题，已请专属理赔管家为您回复。";
      break;
    case "explicit_handover": {
      const card = parseStoredJson(handoff?.card_json);
      valid = replyMessageId == null && handoffEventAt != null && category === "handover" &&
        (handoff?.sender_role === "system" || handoff?.sender_role === "agent") &&
        handoff.kind === "card" && isRecord(card) && card.type === "handover_notice";
      break;
    }
    case "takeover_assist":
      valid = handoffEventAt != null && (category === "takeover_assist" || category === "subrogation") && replyMessageId == null && handoffMessageId == null;
      break;
    case "repair_inquiry": {
      const { closed, humanTakeover } = getQuestionRoomRepairState(roomId, db);
      const card = parseStoredJson(reply?.card_json);
      valid = noHandoff && (closed
        ? !humanTakeover && reason === "case_closed_notice" && hasAgentReply &&
          isRecord(card) && card.type === "case_closed_notice" && proposalId == null
        : reason !== "case_closed_notice" && replyMessageId == null &&
          (category === "repair_guidance" || category === "repair_referral"));
      break;
    }
    default:
      throw new Error("逐问裁定终态无效");
  }
  if (!valid) throw new Error(`逐问裁定证据不足或不适用：${resolutionType}`);
}

export function settleQuestionResolution(
  input: SettleQuestionResolutionInput,
  dbInput?: DatabaseSync,
): { ok: true; resolution: QuestionResolutionRecord } | { ok: false; code: "ALREADY_SETTLED_OR_NOT_FOUND" } {
  const db = dbInput ?? getDb();
  return withGroupWrite(db, () => {
    const { roomId, customerMessageId } = input;
    const unavailable = { ok: false, code: "ALREADY_SETTLED_OR_NOT_FOUND" } as const;
    if (getQuestionResolution(roomId, customerMessageId, db)?.resolutionType !== "pending") return unavailable;

    validateQuestionEvidence(input, db);
    const result = db.prepare(`
      UPDATE group_question_resolutions SET resolution_type = ?, reason = ?, knowledge_source = ?,
        knowledge_version = ?, citation_topic = ?, citation_ref = ?, citation_layer = ?,
        reply_message_id = ?, handoff_message_id = ?, handoff_event_at = ?, proposal_id = ?, updated_at = ?
      WHERE room_id = ? AND customer_message_id = ? AND resolution_type = 'pending'
    `).run(
      input.resolutionType, input.reason ?? null, input.knowledgeSource ?? "none",
      input.knowledgeVersion ?? null, input.citationTopic ?? null, input.citationRef ?? null,
      input.citationLayer ?? null, input.replyMessageId ?? null, input.handoffMessageId ?? null,
      input.handoffEventAt ?? null, input.proposalId ?? null, input.updatedAt ?? Date.now(), roomId, customerMessageId,
    ) as { changes: number | bigint };
    if (Number(result.changes) !== 1) return unavailable;
    return { ok: true, resolution: getQuestionResolution(roomId, customerMessageId, db)! };
  });
}

export function linkHumanReplyToQuestion(
  input: LinkHumanReplyInput,
  dbInput?: DatabaseSync,
): QuestionResolutionRecord | null {
  const db = dbInput ?? getDb();
  return withGroupWrite(db, () => {
    const { roomId, humanReplyMessageId, replyAt } = input;
    const reply = db.prepare(`
      SELECT id, room_id, sender_role, visibility, recalled_at, created_at, rowid, reply_to_id
      FROM group_messages WHERE id = ? AND room_id = ?
    `).get(humanReplyMessageId, roomId);
    if (!reply || reply.sender_role !== "adjuster" || reply.visibility !== "all" || reply.recalled_at !== null) {
      throw new Error("人工回应须为同房公开未撤回的顾问消息");
    }
    const replyCreatedAt = Number(reply.created_at);
    if (replyAt !== undefined && (!Number.isSafeInteger(replyAt) || replyCreatedAt > replyAt)) {
      throw new Error("人工回应实际时间晚于所声明时间或时间无效");
    }

    // 同一回应重试时不可转绑较早的待回填问题。
    if (db.prepare(`
      SELECT 1 FROM group_question_resolutions WHERE room_id = ? AND human_reply_message_id = ?
    `).get(roomId, humanReplyMessageId)) return null;

    const explicitTarget = input.targetCustomerMessageId ?? undefined;
    const quotedTarget = reply.reply_to_id;
    if (quotedTarget !== null && explicitTarget !== undefined && explicitTarget !== quotedTarget) return null;

    // 已有引用时固定目标；查不到有效目标或竞争失败都不转填其他问题。
    const targetCustomerMessageId = explicitTarget ?? quotedTarget;
    const target = db.prepare(`
      SELECT q.customer_message_id
      FROM group_question_resolutions q
      JOIN group_messages m ON m.id = q.customer_message_id AND m.room_id = q.room_id
      WHERE q.room_id = ? AND m.sender_role = 'customer' AND m.recalled_at IS NULL
        AND (m.created_at < ? OR (m.created_at = ? AND m.rowid < ?))
        AND q.human_reply_message_id IS NULL
        ${targetCustomerMessageId === null ? "" : "AND m.id = ?"}
        ${explicitTarget === undefined ? "AND q.resolution_type IN ('knowledge_gap_handoff', 'explicit_handover', 'takeover_assist')" : ""}
      ORDER BY m.created_at DESC, m.rowid DESC
      LIMIT 1
    `).get(roomId, replyCreatedAt, replyCreatedAt, reply.rowid,
      ...(targetCustomerMessageId === null ? [] : [targetCustomerMessageId]));
    if (!target) return null;

    const customerMessageId = String(target.customer_message_id);
    const result = db.prepare(`
      UPDATE group_question_resolutions SET human_reply_message_id = ?, updated_at = MAX(updated_at, ?)
      WHERE room_id = ? AND customer_message_id = ? AND human_reply_message_id IS NULL
    `).run(humanReplyMessageId, replyCreatedAt, roomId, customerMessageId) as { changes: number | bigint };
    return Number(result.changes) === 1 ? getQuestionResolution(roomId, customerMessageId, db) : null;
  });
}
