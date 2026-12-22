import type { DatabaseSync } from "node:sqlite";
import { resolveSqliteBusyTimeoutMs } from "../shutdown";

export interface DomainEvent {
  eventId: string;
  caseId: string;
  roomId: string;
  type: string;
  source: string;
  payloadJson: string;
  idempotencyKey: string;
  occurredAt: number;
  traceId: string;
}

const projection = `
  event_id AS eventId, case_id AS caseId, room_id AS roomId,
  type, source, payload_json AS payloadJson,
  idempotency_key AS idempotencyKey, occurred_at AS occurredAt, trace_id AS traceId
`;

// 由调用方显式建立演练或影子存储，不接管旧演练的数据库初始化。
export function openDomainEvents(db: DatabaseSync) {
  db.exec(`
    PRAGMA busy_timeout = ${resolveSqliteBusyTimeoutMs()};
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS domain_events (
      position INTEGER PRIMARY KEY,
      event_id TEXT NOT NULL UNIQUE,
      case_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      type TEXT NOT NULL,
      source TEXT NOT NULL,
      payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
      idempotency_key TEXT NOT NULL UNIQUE,
      occurred_at INTEGER NOT NULL,
      trace_id TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_domain_events_case_room_position
      ON domain_events(case_id, room_id, position);
  `);

  const insert = db.prepare(`
    INSERT INTO domain_events (
      event_id, case_id, room_id, type, source, payload_json, idempotency_key, occurred_at, trace_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(idempotency_key) DO NOTHING
    RETURNING event_id
  `);
  const previous = db.prepare(`SELECT ${projection} FROM domain_events WHERE idempotency_key = ?`);
  const replay = db.prepare(`
    SELECT ${projection} FROM domain_events
    WHERE case_id = ? AND room_id = ?
    ORDER BY position
  `);

  return {
    append(event: DomainEvent): "appended" | "duplicate" {
      const row = insert.get(
        event.eventId, event.caseId, event.roomId, event.type, event.source,
        event.payloadJson, event.idempotencyKey, event.occurredAt, event.traceId,
      );
      if (row) return "appended";

      // 重试须复用同一事件及其已序列化载荷。
      const existing = previous.get(event.idempotencyKey);
      if (existing
          && existing.eventId === event.eventId
          && existing.caseId === event.caseId
          && existing.roomId === event.roomId
          && existing.type === event.type
          && existing.source === event.source
          && existing.payloadJson === event.payloadJson
          && existing.occurredAt === event.occurredAt
          && existing.traceId === event.traceId) {
        return "duplicate";
      }
      throw new Error("领域事件幂等键与已保存事件不一致");
    },

    replay(caseId: string, roomId: string): DomainEvent[] {
      return replay.all(caseId, roomId) as unknown as DomainEvent[];
    },
  };
}
