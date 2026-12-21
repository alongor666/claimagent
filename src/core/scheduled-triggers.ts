import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { resolveSqliteBusyTimeoutMs } from "../shutdown";

type ClockType = "wall" | "work_order";

interface TriggerScope {
  caseId: string;
  roomId: string;
}

export interface ScheduledTrigger extends TriggerScope {
  triggerId: string;
  kind: string;
  clockType: ClockType;
  dueAt: number;
  dedupeKey: string;
}

type ClaimTime = { wallNow: number; leaseMilliseconds: number } & (
  | { clockType: "wall" }
  | { clockType: "work_order"; workOrderNow: number }
);

interface TriggerLease extends ScheduledTrigger {
  leaseToken: string;
  leaseUntil: number;
}

const projection = `
  trigger_id AS triggerId, case_id AS caseId, room_id AS roomId,
  kind, clock_type AS clockType, due_at AS dueAt, dedupe_key AS dedupeKey
`;

export function openScheduledTriggers(db: DatabaseSync) {
  db.exec(`
    PRAGMA busy_timeout = ${resolveSqliteBusyTimeoutMs()};
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS scheduled_triggers (
      trigger_id TEXT PRIMARY KEY NOT NULL,
      case_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      clock_type TEXT NOT NULL CHECK (clock_type IN ('wall', 'work_order')),
      due_at INTEGER NOT NULL,
      dedupe_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'leased', 'completed')),
      lease_token TEXT,
      lease_until INTEGER,
      completed_at INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_scheduled_triggers_scope_due
      ON scheduled_triggers(case_id, room_id, clock_type, due_at, trigger_id);
    CREATE INDEX IF NOT EXISTS idx_scheduled_triggers_case_lease
      ON scheduled_triggers(case_id, lease_until) WHERE status = 'leased';
  `);

  const insert = db.prepare(`
    INSERT INTO scheduled_triggers (
      trigger_id, case_id, room_id, kind, clock_type, due_at, dedupe_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedupe_key) DO NOTHING
    RETURNING trigger_id
  `);
  const previous = db.prepare(`SELECT ${projection} FROM scheduled_triggers WHERE dedupe_key = ?`);
  const claim = db.prepare(`
    UPDATE scheduled_triggers
    SET status = 'leased', lease_token = :leaseToken, lease_until = :leaseUntil
    WHERE trigger_id = (
      SELECT candidate.trigger_id FROM scheduled_triggers AS candidate
      WHERE candidate.case_id = :caseId AND candidate.room_id = :roomId
        AND candidate.clock_type = :clockType AND candidate.due_at <= :dueNow
        AND (candidate.status = 'pending' OR (candidate.status = 'leased' AND candidate.lease_until <= :wallNow))
        AND NOT EXISTS (
          SELECT 1 FROM scheduled_triggers AS active
          WHERE active.case_id = candidate.case_id AND active.status = 'leased' AND active.lease_until > :wallNow
        )
      ORDER BY candidate.due_at, candidate.trigger_id
      LIMIT 1
    )
    RETURNING ${projection}, lease_token AS leaseToken, lease_until AS leaseUntil
  `);
  const finish = db.prepare(`
    UPDATE scheduled_triggers
    SET status = 'completed', completed_at = ?, lease_token = NULL, lease_until = NULL
    WHERE trigger_id = ? AND case_id = ? AND room_id = ?
      AND status = 'leased' AND lease_token = ? AND lease_until > ?
    RETURNING trigger_id
  `);
  const defer = db.prepare(`
    UPDATE scheduled_triggers
    SET status = 'pending', due_at = ?, lease_token = NULL, lease_until = NULL
    WHERE trigger_id = ? AND case_id = ? AND room_id = ?
      AND status = 'leased' AND lease_token = ? AND lease_until > ?
    RETURNING trigger_id
  `);

  return {
    schedule(trigger: ScheduledTrigger): "scheduled" | "duplicate" {
      const row = insert.get(
        trigger.triggerId, trigger.caseId, trigger.roomId, trigger.kind,
        trigger.clockType, trigger.dueAt, trigger.dedupeKey,
      );
      if (row) return "scheduled";

      const stored = previous.get(trigger.dedupeKey);
      if (stored
          && stored.triggerId === trigger.triggerId
          && stored.caseId === trigger.caseId
          && stored.roomId === trigger.roomId
          && stored.kind === trigger.kind
          && stored.clockType === trigger.clockType
          && stored.dueAt === trigger.dueAt) {
        return "duplicate";
      }
      throw new Error("触发器去重键与已保存任务不一致");
    },

    claimDue(scope: TriggerScope, time: ClaimTime): TriggerLease | undefined {
      // 到期使用对应时钟。认领租期始终按真实时间计算。
      const dueNow = time.clockType === "wall" ? time.wallNow : time.workOrderNow;
      const leaseUntil = time.wallNow + time.leaseMilliseconds;
      if (!Number.isSafeInteger(time.wallNow) || !Number.isSafeInteger(dueNow)
          || !Number.isSafeInteger(leaseUntil) || leaseUntil <= time.wallNow) {
        throw new Error("触发器时钟或认领租期无效");
      }
      return claim.get({
        caseId: scope.caseId, roomId: scope.roomId, clockType: time.clockType,
        dueNow, wallNow: time.wallNow, leaseToken: randomUUID(), leaseUntil,
      }) as unknown as TriggerLease | undefined;
    },

    // 完成可与本地领域事件同事务提交。正式渠道的回执另由发送方处理。
    complete(lease: TriggerLease, wallNow: number): boolean {
      return Boolean(finish.get(wallNow, lease.triggerId, lease.caseId, lease.roomId, lease.leaseToken, wallNow));
    },

    defer(lease: TriggerLease, wallNow: number, dueAt: number): boolean {
      return Boolean(defer.get(dueAt, lease.triggerId, lease.caseId, lease.roomId, lease.leaseToken, wallNow));
    },
  };
}
