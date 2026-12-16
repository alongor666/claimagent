import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDomainEvents, type DomainEvent } from "../src/core/domain-events";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const event: DomainEvent = {
  eventId: "示例事件-1",
  caseId: "示例案件-1",
  roomId: "示例房间-1",
  type: "示例变更",
  source: "合成演练",
  payloadJson: '{"step":1}',
  idempotencyKey: "示例幂等-1",
  occurredAt: 2000,
  traceId: "示例链路-1",
};

let directory: string;
let path: string;
let db: DatabaseSync;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "claimagent-events-"));
  path = join(directory, "events.sqlite");
  db = new DatabaseSync(path);
});

afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

it("增量初始化保留已有记录，重开后按追加位置复算并限制案件和房间", () => {
  db.exec("CREATE TABLE cases(id TEXT PRIMARY KEY); INSERT INTO cases VALUES ('示例旧案件')");
  const store = openDomainEvents(db);
  expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");

  const second = { ...event, eventId: "示例事件-2", idempotencyKey: "示例幂等-2", occurredAt: 1000 };
  store.append(event);
  store.append(second);
  store.append({ ...event, eventId: "示例事件-3", idempotencyKey: "示例幂等-3", roomId: "示例房间-2" });
  store.append({ ...event, eventId: "示例事件-4", idempotencyKey: "示例幂等-4", caseId: "示例案件-2" });

  db.close();
  db = new DatabaseSync(path);
  const reopened = openDomainEvents(db);
  expect(reopened.replay(event.caseId, event.roomId)).toEqual([event, second]);
  expect(db.prepare("SELECT id FROM cases").get()?.id).toBe("示例旧案件");
});

it("重复事件不再写入，并拒绝幂等键内容冲突、事件 ID 冲突和无效载荷", () => {
  const store = openDomainEvents(db);
  expect(store.append(event)).toBe("appended");
  expect(store.append({ ...event })).toBe("duplicate");
  expect(() => store.append({ ...event, caseId: "示例其他案件" })).toThrow("幂等键");
  expect(() => store.append({ ...event, payloadJson: '{"step":2}' })).toThrow("幂等键");
  expect(() => store.append({ ...event, idempotencyKey: "示例冲突键" })).toThrow();
  expect(() => store.append({ ...event, eventId: "示例事件-2", idempotencyKey: "示例幂等-2", payloadJson: "无效" })).toThrow();
  expect(store.replay(event.caseId, event.roomId)).toEqual([event]);
});

it("两个进程提交同一合成事件时只追加一次", async () => {
  const store = openDomainEvents(db);
  const script = `
    import { DatabaseSync } from "node:sqlite";
    import { openDomainEvents } from "./src/core/domain-events.ts";
    const db = new DatabaseSync(process.argv[1]);
    try {
      process.stdout.write(openDomainEvents(db).append(JSON.parse(process.argv[2])));
    } finally { db.close(); }
  `;
  const run = promisify(execFile);
  const retry = () => run(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, path, JSON.stringify(event)]);
  const results = await Promise.all([retry(), retry()]);
  expect(results.map(result => result.stdout).sort()).toEqual(["appended", "duplicate"]);
  expect(store.replay(event.caseId, event.roomId)).toEqual([event]);
});
