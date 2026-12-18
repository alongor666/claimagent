import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDomainEvents } from "../src/core/domain-events";
import { openAgentProposals } from "../src/core/agent-proposals";
import {
  appendMessage, createPendingQuestionResolution, findMessageByTransaction, getMessageFeedback,
  getQuestionResolution, initGroupStore, linkHumanReplyToQuestion, listPendingQuestionResolutions,
  listRoomMessageFeedback, listRoomQuestionResolutions, parseSyntheticMediaVerification,
  sanitizeUserTextForStorage, saveMedia, saveVerifiedSyntheticMedia, settleQuestionResolution, stableJsonSha256,
  submitMessageFeedback, verifyStoredMediaSyntheticIntegrity,
} from "../src/group/store";
import { syntheticVisionPhoto } from "../src/group/vision-samples";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("../src/store", () => ({ getDb: () => db }));

// 房间、消息、图片字节、凭据形状和时间均为合成示例。
const roomId = "示例房间-A";
const otherRoom = "示例房间-B";
const caseId = (room) => `合成案件-${room}`;
const gapBody = "我的知识不足以回答您的问题，已请专属理赔管家为您回复。";
const handoverCard = {
  type: "handover_notice", title: "已发出人工接手请求",
  subtitle: "顾问接手后会在群里回复您，您可以继续留言。", badge: "转人工申请", tone: "info",
  rows: [{ label: "当前阶段", value: "已报案" }],
};
let db;
let files;
let events;
let proposals;

function seedRooms() {
  const insert = db.prepare(`
    INSERT INTO group_rooms (
      id, case_id, title, scenario_key, track, stage, agent_mode, ai_mode, adjuster_name, customer_name,
      expected_eta, customer_wants_onsite, consent_self_service, assessment_approved, loss_assessor_id,
      acceptor_id, finance_items_json, facts_json, decision_json, steps_json, created_at, updated_at
    ) VALUES (?, ?, '合成房间', '示例场景', '示例', 'reported', 'active', 'offline', '示例顾问', '示例客户',
              '', 0, 0, 0, '', '', '[]', '{}', '{}', '[]', 1, 1)
  `);
  for (const room of [roomId, otherRoom]) insert.run(room, caseId(room));
}

function message(senderRole, patch = {}) {
  return appendMessage({
    roomId, senderRole, senderName: "合成示例角色", body: "合成示例消息", createdAt: 1000, ...patch,
  }).message;
}

function pendingInput(customer, { event = {}, ...patch } = {}) {
  const eventId = `合成事件-${customer.id}`;
  events.append({
    eventId, roomId: customer.roomId, caseId: caseId(customer.roomId), type: "customer.message",
    source: "合成示例", payloadJson: JSON.stringify({ messageId: customer.id }),
    idempotencyKey: eventId, occurredAt: customer.createdAt, traceId: "示例链路", ...event,
  });
  return {
    roomId: customer.roomId, customerMessageId: customer.id, domainEventId: eventId,
    referenceMessageId: customer.id, questionExcerpt: " 合成示例问题 ",
    createdAt: customer.createdAt, ...patch,
  };
}

function pending(patch) {
  return createPendingQuestionResolution(pendingInput(message("customer", { senderStandIn: "customer_stand_in" }), patch), db);
}

function proposal(question, category = "takeover_assist", patch = {}) {
  const room = question.roomId;
  const proposalId = `合成提案-${count("agent_proposals") + 1}`;
  proposals.create({
    proposalId, roomId: room, caseId: caseId(room), diagnosis: "合成分析", suggestedBody: "合成建议",
    actionsJson: "[]", evidenceJson: JSON.stringify({ items: [], meta: { category } }),
    intervention: "advisor", expiresOnMessageId: question.customerMessageId, createdAt: 1200, ...patch,
  });
  return proposalId;
}

function settle(question, resolutionType, patch) {
  return settleQuestionResolution({
    roomId: question.roomId, customerMessageId: question.customerMessageId, resolutionType,
    updatedAt: 1300, ...patch,
  }, db);
}

function feedbackInput(target, patch = {}) {
  return {
    roomId, messageId: target.id, requestId: "合成请求-A", actorStandIn: "customer_stand_in",
    sentiment: "up", ...patch,
  };
}

function count(tableName) {
  return db.prepare(`SELECT count(*) AS total FROM ${tableName}`).get().total;
}

beforeEach(() => {
  files = undefined;
  db = new DatabaseSync(":memory:");
  initialize();
});

function initialize() {
  db.exec("PRAGMA foreign_keys = ON");
  initGroupStore(db);
  events = openDomainEvents(db);
  proposals = openAgentProposals(db);
  seedRooms();
}

afterEach(() => {
  db.close();
  if (files) rmSync(files, { recursive: true });
  vi.restoreAllMocks();
});

it("三张增量表重复初始化，SQLite 强制执行外键、唯一键和 CHECK", () => {
  initGroupStore(db);
  initGroupStore(db);
  expect(db.prepare("PRAGMA foreign_keys").get().foreign_keys).toBe(1);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name);
  expect(tables).toEqual(expect.arrayContaining([
    "group_message_feedback", "group_feedback_requests", "group_question_resolutions",
  ]));
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((row) => row.name);
  expect(indexes).toEqual(expect.arrayContaining([
    "idx_group_feedback_room", "idx_group_qres_room", "idx_group_qres_pending",
  ]));

  const target = message("agent");
  const insertFeedback = db.prepare(`
    INSERT INTO group_message_feedback (
      id, room_id, message_id, actor_role, target_sender_role, sentiment, comment,
      version, actor_stand_in, message_stand_in, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
  `);
  const insert = (patch = {}) => {
    const fields = {
      id: "示例评价", room: roomId, messageId: target.id, role: "customer", sender: "agent",
      sentiment: "up", comment: "", version: 1, actor: "unknown", source: "unknown", ...patch,
    };
    insertFeedback.run(...Object.values(fields));
  };
  for (const patch of [{ room: "不存在" }, { messageId: "不存在" }]) {
    expect(() => insert(patch)).toThrow(/FOREIGN KEY/);
  }
  for (const patch of [
    { role: "adjuster" }, { sender: "customer" }, { sentiment: "invalid" }, { sentiment: null, comment: " " },
    { comment: "例".repeat(201) }, { version: 0 }, { actor: "backend_sim" }, { source: "invalid" },
  ]) expect(() => insert(patch)).toThrow(/CHECK/);
  insert();
  expect(() => insert({ id: "示例重复评价" })).toThrow(/UNIQUE/);

  const insertRequest = db.prepare("INSERT INTO group_feedback_requests VALUES (?, ?, 'customer', ?, ?, '{}', 1)");
  expect(() => insertRequest.run(roomId, target.id, "示例请求", null)).toThrow(/NOT NULL/);
  insertRequest.run(roomId, target.id, "示例请求", "示例摘要");
  expect(() => insertRequest.run(roomId, target.id, "示例请求", "不同摘要")).toThrow(/UNIQUE/);

  const question = pending();
  for (const [column, value] of [
    ["resolution_type", "invalid"], ["question_excerpt", "例".repeat(121)], ["knowledge_source", "invalid"],
    ["citation_layer", "invalid"], ["actor_stand_in", "adjuster_stand_in"],
  ]) expect(() => db.prepare(`UPDATE group_question_resolutions SET ${column} = ?`).run(value)).toThrow(/CHECK/);
  expect(() => db.prepare("UPDATE group_question_resolutions SET room_id = ?").run("不存在")).toThrow(/FOREIGN KEY/);
  expect(() => db.prepare("UPDATE group_question_resolutions SET customer_message_id = ?").run("不存在")).toThrow(/FOREIGN KEY/);
  expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
});

function openLegacyMessages() {
  db.close();
  db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE group_messages (
      id TEXT PRIMARY KEY, room_id TEXT NOT NULL, client_txn_id TEXT, sender_role TEXT NOT NULL,
      sender_name TEXT NOT NULL, agent_kind TEXT, visibility TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
      card_json TEXT, reply_to_id TEXT, media_ids_json TEXT NOT NULL, recalled_at INTEGER, created_at INTEGER NOT NULL
    );
  `);
  expect(db.prepare("PRAGMA table_info(group_messages)").all().map((column) => column.name)).not.toContain("sender_stand_in");
}

it("迁移旧库保留 NULL，读取历史消息与创建逐问均视为 unknown", () => {
  openLegacyMessages();
  db.prepare(`
    INSERT INTO group_messages VALUES ('合成旧消息', ?, '合成旧事务', 'customer', '示例客户', NULL,
      'all', 'text', '合成旧消息正文', NULL, NULL, '[]', NULL, 900)
  `).run(roomId);
  initialize();
  initGroupStore(db);
  expect(db.prepare("PRAGMA table_info(group_messages)").all().filter((column) => column.name === "sender_stand_in"))
    .toHaveLength(1);
  const historical = findMessageByTransaction(roomId, "customer", "合成旧事务");
  expect(historical)
    .toMatchObject({ senderStandIn: "unknown", body: "合成旧消息正文" });
  expect(createPendingQuestionResolution(pendingInput(historical), db).actorStandIn).toBe("unknown");
  expect(db.prepare("SELECT sender_stand_in FROM group_messages WHERE id = ?").get(historical.id).sender_stand_in).toBeNull();
});

it("新消息固化五类来源，客户只允许真人、客户代演和未知", () => {
  const readColumn = db.prepare("SELECT sender_stand_in FROM group_messages WHERE id = ?");
  for (const role of ["customer", "agent"]) {
    const unspecified = message(role);
    expect(unspecified.senderStandIn).toBe("unknown");
    expect(readColumn.get(unspecified.id).sender_stand_in).toBe("unknown");
  }
  for (const source of ["real", "customer_stand_in", "adjuster_stand_in", "backend_sim", "unknown"]) {
    const written = message("agent", { senderStandIn: source });
    expect(written.senderStandIn).toBe(source);
    expect(readColumn.get(written.id).sender_stand_in).toBe(source);
  }
  expect(() => message("agent", { senderStandIn: "invalid" })).toThrow("消息来源无效");
  for (const source of ["real", "customer_stand_in", "unknown"]) {
    expect(readColumn.get(message("customer", { senderStandIn: source }).id).sender_stand_in).toBe(source);
  }
  for (const source of ["adjuster_stand_in", "backend_sim"]) {
    expect(() => message("customer", { senderStandIn: source })).toThrow("消息来源无效");
  }
  expect(count("group_messages")).toBe(10);
});

it("逐问继承客户固化来源，拒绝矛盾或非法的来源声明", () => {
  const customer = message("customer", { senderStandIn: "real" });
  const input = pendingInput(customer);
  for (const actorStandIn of ["customer_stand_in", "unknown", "adjuster_stand_in", "backend_sim", null]) {
    expect(() => createPendingQuestionResolution({ ...input, actorStandIn }, db)).toThrow("固化来源一致");
  }
  expect(count("group_question_resolutions")).toBe(0);
  expect(createPendingQuestionResolution(input, db).actorStandIn).toBe("real");
  const explicit = pendingInput(message("customer", { senderStandIn: "customer_stand_in" }));
  expect(createPendingQuestionResolution({ ...explicit, actorStandIn: "customer_stand_in" }, db).actorStandIn)
    .toBe("customer_stand_in");
});

it("显式传播 SQLite 列迁移失败，解除故障后可重试", () => {
  openLegacyMessages();
  const exec = db.exec.bind(db);
  const spy = vi.spyOn(db, "exec").mockImplementation((sql) => {
    if (sql.startsWith("ALTER TABLE group_messages")) exec("PRAGMA query_only = ON");
    return exec(sql);
  });
  expect(() => initGroupStore(db)).toThrow(/readonly/i);
  expect(spy).toHaveBeenCalledWith("ALTER TABLE group_messages ADD COLUMN sender_stand_in TEXT");
  spy.mockRestore();
  exec("PRAGMA query_only = OFF");
  expect(() => initGroupStore(db)).not.toThrow();
});

it("JSON 哈希递归按键序稳定，文本清理控制字符、长度及敏感形状", () => {
  expect(stableJsonSha256({ z: [{ b: 2, a: 1 }], a: 0 }))
    .toBe(stableJsonSha256({ a: 0, z: [{ a: 1, b: 2 }] }));
  const expectedCanonicalJson = '{"10":1,"2":2}';
  expect(stableJsonSha256({ 2: 2, 10: 1 }))
    .toBe(createHash("sha256").update(expectedCanonicalJson).digest("hex"));
  expect(stableJsonSha256([1, 2])).not.toBe(stableJsonSha256([2, 1]));
  expect(sanitizeUserTextForStorage(" A\u0000\r\n\tB\u200B ", 4)).toEqual({ ok: true, text: "A\n\tB" });
  expect(sanitizeUserTextForStorage("🚗".repeat(200), 200).ok).toBe(true);
  expect(sanitizeUserTextForStorage("例".repeat(201), 200).ok).toBe(false);
  for (const text of [
    ["13", "9".repeat(9)].join(""), ["share_", "token=示例"].join(""), ["shr", "样例"].join("-"),
    ["", "Users", "sample", "example"].join("/"), ["〔", "2026", "〕", "1", "号"].join(""),
    ["１", "３", "９".repeat(9)].join(""),
  ]) expect(sanitizeUserTextForStorage(text, 200)).toMatchObject({ ok: false });
});

it("R7 敏感文本变体无法落入评价、回执和逐问摘录，正常业务文本保留原文", () => {
  const target = message("agent");
  const phone = ["139", "0".repeat(4), "0".repeat(4)];
  const sensitive = [
    phone.join(" "), phone.join("-"), ["+86", ...phone].join(""), phone.join("  "),
    ["prefixshare_", "token=示例"].join(""),
    ["prefixshr-", "A".repeat(12)].join(""), ["", "Users", "sample"].join("/"),
    ["", "Users", "sample，随后重试"].join("/"), ["", "home", "示例用户"].join("/"),
    ["C:", "Users", "sample", "example"].join("\\"), ["C:", "Users", "示例用户"].join("\\"),
    ...["（测试）", "(test)", "[test]"].flatMap((directory) => [
      ["", "Users", directory, "a"].join("/"),
      ["C:", "Users", directory, "a"].join("\\"),
    ]),
    ...[["〔", "〕"], ["【", "】"], ["[", "]"]].map(([left, right]) => `${left}2026${right}第1号`),
  ];
  const getExcerpt = db.prepare("SELECT question_excerpt FROM group_question_resolutions WHERE customer_message_id = ?");
  for (const text of sensitive) {
    expect(submitMessageFeedback(feedbackInput(target, { comment: text }), db)).toMatchObject({ code: "INVALID_INPUT" });
    const question = pending({ questionExcerpt: text });
    expect(getExcerpt.get(question.customerMessageId).question_excerpt).toBe("");
    expect(count("group_message_feedback")).toBe(0);
    expect(count("group_feedback_requests")).toBe(0);
  }
  const normal = "您好，合成本案 SIM-12345678（测试）在 2026-12-18 已收到 3200元。请查阅 https://example.com/claims/help 。";
  const raw = `  ${normal}\u200B  `;
  expect(submitMessageFeedback(feedbackInput(target, { comment: raw }), db).ok).toBe(true);
  expect(db.prepare("SELECT comment FROM group_message_feedback WHERE message_id = ?").get(target.id).comment).toBe(normal);
  const receipt = db.prepare("SELECT response_json FROM group_feedback_requests WHERE message_id = ?").get(target.id);
  expect(JSON.parse(receipt.response_json).feedback.comment).toBe(normal);
  const question = pending({ questionExcerpt: raw });
  expect(getExcerpt.get(question.customerMessageId).question_excerpt).toBe(normal);
});

it.each([
  "请查阅帮助中心（https://example.com/home/）。",
  "请看 https://example.com/Users/(guide) 说明",
  "https://example.com/Users/(guide)",
  "https://example.com/(guide)/Users/help",
  "https://example.com/(guide,v2)/Users/help",
  "https://example.com/guide;v=2/Users/help",
  "https://example.com/guide's/Users/help",
  "ｈｔｔｐｓ：／／example.com／Users／help",
  "参考(https://example.com/home/)即可",
  "参考(HTTPS://example.com/((guide))/Users/help)和<http://example.com/home/>",
  "https://example.com/docs/v5",
  "目录示例（/home/）。",
])("R4 普通链接或目录标记在评价、回执和逐问摘录中保留原文：%s", (text) => {
  const target = message("agent");
  expect(submitMessageFeedback(feedbackInput(target, { comment: text }), db).ok).toBe(true);
  const feedback = db.prepare("SELECT comment FROM group_message_feedback WHERE message_id = ?").get(target.id);
  expect(feedback.comment).toBe(text);
  const receipt = db.prepare("SELECT response_json FROM group_feedback_requests WHERE message_id = ?").get(target.id);
  expect(JSON.parse(receipt.response_json).feedback.comment).toBe(text);
  const question = pending({ questionExcerpt: text });
  const resolution = db.prepare("SELECT question_excerpt FROM group_question_resolutions WHERE customer_message_id = ?")
    .get(question.customerMessageId);
  expect(resolution.question_excerpt).toBe(text);
});

const sampleUserDirectory = ["/Users", "sample"].join("/");
const sampleUserPath = `${sampleUserDirectory}/report.txt`;
const sampleUserFile = `${sampleUserDirectory}/a.txt`;

it.each([
  ["https://example.com/s?share_", "token=", "shr-", "abcdef123456"].join(""),
  `本机路径：${sampleUserPath}`,
  `path:${sampleUserPath}`,
  "https://example.com/help：/Users/(sample)/a",
  "https://example.com/help,/home/alice/data",
  "参考(https://example.com/(guide))/home/alice/data",
  "/Users/(test)/a",
  "/Users/（测试）/a",
  "/Users/alice，请查收",
  "/home/alice/data",
  String.raw`C:\Users\张三\a`,
  String.raw`C:\Users\(test)\a`,
  "请看 https://example.com/docs/v5。/Users/(test)/a",
  "请看（https://example.com/docs/v5）/home/alice/data",
  `file://${sampleUserFile}`,
  `file://localhost${sampleUserFile}`,
  `file:///C:${sampleUserFile}`,
  "file:///home/sample/a.txt",
  `C:${sampleUserFile}`,
  `[https://example.com/help]${sampleUserFile}`,
  `《https://example.com/help》${sampleUserFile}`,
  `https://${sampleUserFile}`,
  `https://example.com/help,${sampleUserFile}`,
  `https://example.com/a(b ${sampleUserDirectory}/x`,
  "ｈｔｔｐｓ：／／／Users／sample／a.txt",
  "ｆｉｌｅ：／／／Users／sample／a.txt",
])("R4 分享凭据和独立本机路径无法落入评价、回执和逐问摘录：%s", (text) => {
  const target = message("agent");
  const feedback = submitMessageFeedback(feedbackInput(target, { comment: text }), db);
  expect(count("group_message_feedback")).toBe(0);
  expect(count("group_feedback_requests")).toBe(0);
  const question = pending({ questionExcerpt: text });
  const resolution = db.prepare("SELECT question_excerpt FROM group_question_resolutions WHERE customer_message_id = ?")
    .get(question.customerMessageId);
  expect(resolution.question_excerpt).toBe("");
  expect(feedback).toMatchObject({ ok: false, status: 400, code: "INVALID_INPUT" });
});

it.each(["agent", "adjuster"])("公开 %s 支持赞、踩和独立评论，保存双方独立来源", (senderRole) => {
  const first = message(senderRole, { senderStandIn: "backend_sim" });
  const up = submitMessageFeedback(feedbackInput(first), db);
  expect(up).toMatchObject({
    ok: true, idempotentReplay: false, feedback: {
      version: 1, sentiment: "up", targetSenderRole: senderRole,
      actorStandIn: "customer_stand_in", messageStandIn: "backend_sim",
    },
  });
  const down = submitMessageFeedback(feedbackInput(first, {
    requestId: "合成请求-B", expectedVersion: 1, sentiment: "down", actorStandIn: "real",
  }), db);
  expect(down).toMatchObject({ ok: true, feedback: {
    version: 2, sentiment: "down", actorStandIn: "real", messageStandIn: "backend_sim",
  } });
  const second = message(senderRole);
  const comment = submitMessageFeedback(feedbackInput(second, { sentiment: null, comment: " 示例评论 " }), db);
  expect(comment).toMatchObject({ ok: true, feedback: { sentiment: null, comment: "示例评论", messageStandIn: "unknown" } });
  expect(listRoomMessageFeedback(roomId, db)).toHaveLength(2);
  expect(listRoomMessageFeedback(otherRoom, db)).toEqual([]);
});

it("评价拒绝越界、内部、撤回、己方消息及非法输入，且零写入", () => {
  const good = message("agent");
  const targets = [
    [message("customer"), "FORBIDDEN_TARGET", 403],
    [message("agent", { visibility: "internal", kind: "card" }), "FORBIDDEN_TARGET", 403],
    [message("adjuster", { roomId: otherRoom }), "MESSAGE_NOT_FOUND", 404],
    [message("agent"), "FORBIDDEN_TARGET", 403],
  ];
  db.prepare("UPDATE group_messages SET recalled_at = ? WHERE id = ?").run(1100, targets.at(-1)[0].id);
  for (const [target, code, status] of targets) {
    expect(submitMessageFeedback(feedbackInput(target), db)).toMatchObject({ ok: false, status, code });
  }
  expect(submitMessageFeedback(feedbackInput(good, { roomId: "不存在" }), db))
    .toMatchObject({ status: 404, code: "ROOM_NOT_FOUND" });
  for (const patch of [
    { requestId: " " }, { sentiment: null, comment: "\u0000 " }, { sentiment: "invalid" },
    { actorStandIn: "adjuster_stand_in" }, { comment: "例".repeat(201) }, { comment: ["share_", "token=示例"].join("") },
  ]) expect(submitMessageFeedback(feedbackInput(good, patch), db)).toMatchObject({ status: 400, code: "INVALID_INPUT" });
  expect(count("group_message_feedback")).toBe(0);
  expect(count("group_feedback_requests")).toBe(0);
  expect(count("group_audit_logs")).toBe(0);
});

it("A→B→A 返回 A 的原回执并保留 B，幂等冲突及版本冲突均为 409", () => {
  const target = message("agent", { senderStandIn: "real" });
  const a = feedbackInput(target, { comment: "示例初评" });
  vi.spyOn(Date, "now").mockReturnValue(1000);
  const first = submitMessageFeedback(a, db);
  for (const expectedVersion of [undefined, 0, 2]) {
    expect(submitMessageFeedback({ ...a, requestId: "合成请求-B", expectedVersion }, db))
      .toMatchObject({ ok: false, status: 409, code: "FEEDBACK_VERSION_CONFLICT" });
  }
  vi.mocked(Date.now).mockReturnValue(2000);
  const second = submitMessageFeedback({
    ...a, requestId: "合成请求-B", expectedVersion: 1, sentiment: "down", comment: "示例改评",
  }, db);
  expect(second).toMatchObject({ ok: true, feedback: { version: 2, createdAt: 1000, updatedAt: 2000 } });
  expect(submitMessageFeedback({ ...a, sentiment: "down" }, db))
    .toMatchObject({ ok: false, status: 409, code: "IDEMPOTENCY_CONFLICT" });
  db.prepare("UPDATE group_messages SET recalled_at = 3000 WHERE id = ?").run(target.id);
  expect(submitMessageFeedback(a, db)).toEqual({ ...first, idempotentReplay: true });
  expect(getMessageFeedback(roomId, target.id, db)).toEqual(second.feedback);
  expect(count("group_feedback_requests")).toBe(2);
  const logs = db.prepare("SELECT rule_id, detail_json FROM group_audit_logs ORDER BY rowid").all();
  expect(logs.map((row) => [row.rule_id, JSON.parse(row.detail_json).version]))
    .toEqual([["MESSAGE_FEEDBACK", 1], ["MESSAGE_FEEDBACK", 2]]);
  expect(logs.map((row) => row.detail_json).join()).not.toContain("示例初评");
});

it("M5 同请求号和评价内容仅改 expectedVersion 返回幂等冲突", () => {
  const target = message("agent");
  expect(submitMessageFeedback(feedbackInput(target), db).ok).toBe(true);
  const update = feedbackInput(target, { requestId: "合成请求-B", expectedVersion: 1, sentiment: "down" });
  const result = submitMessageFeedback(update, db);
  expect(result).toMatchObject({ ok: true, feedback: { version: 2 } });
  expect(submitMessageFeedback({ ...update, expectedVersion: 2 }, db))
    .toMatchObject({ ok: false, status: 409, code: "IDEMPOTENCY_CONFLICT" });
  expect(getMessageFeedback(roomId, target.id, db)).toEqual(result.feedback);
  expect(count("group_feedback_requests")).toBe(2);
  expect(count("group_audit_logs")).toBe(2);
});

it("评价回执拒绝非法 JSON，历史损坏或跨房跨消息的回执重放报完整性错误", () => {
  const target = message("agent");
  const input = feedbackInput(target);
  const outcome = submitMessageFeedback(input, db);
  expect(outcome.ok).toBe(true);
  const replace = db.prepare("UPDATE group_feedback_requests SET response_json = ? WHERE message_id = ?");
  expect(() => replace.run("{", target.id)).toThrow(/CHECK/);
  db.exec("PRAGMA ignore_check_constraints = ON");
  replace.run("{", target.id);
  db.exec("PRAGMA ignore_check_constraints = OFF");
  expect(() => submitMessageFeedback(input, db)).toThrow("评价回执存储完整性错误");
  for (const corrupt of [
    null, { ok: false }, { ...outcome, feedback: { ...outcome.feedback, roomId: otherRoom } },
    { ...outcome, feedback: { ...outcome.feedback, messageId: message("agent").id } },
    { ...outcome, feedback: { ...outcome.feedback, version: "1" } },
  ]) {
    replace.run(JSON.stringify(corrupt), target.id);
    expect(() => submitMessageFeedback(input, db)).toThrow("评价回执存储完整性错误");
  }
  expect(getMessageFeedback(roomId, target.id, db)).toEqual(outcome.feedback);
  expect(count("group_feedback_requests")).toBe(1);
  expect(count("group_audit_logs")).toBe(1);
});

it("pending 绑定同房同案客户消息及领域事件，截断摘录并拒绝重复插入", () => {
  const invalid = [
    pendingInput(message("customer", { roomId: otherRoom }), { roomId }),
    pendingInput(message("adjuster")),
    pendingInput(message("customer"), { domainEventId: "不存在" }),
    pendingInput(message("customer"), { event: { payloadJson: '{"messageId":"不匹配"}' } }),
    pendingInput(message("customer"), { event: { caseId: caseId(otherRoom) } }),
    pendingInput(message("customer"), { event: { roomId: otherRoom } }),
    pendingInput(message("customer"), { event: { type: "adjuster.message" } }),
    pendingInput(message("customer"), { referenceMessageId: message("agent", { roomId: otherRoom }).id }),
  ];
  for (const input of invalid) expect(() => createPendingQuestionResolution(input, db)).toThrow();
  expect(count("group_question_resolutions")).toBe(0);
  const valid = pendingInput(message("customer", { senderStandIn: "customer_stand_in" }), {
    questionExcerpt: " \u0000" + "🚗".repeat(121),
  });
  const created = createPendingQuestionResolution(valid, db);
  expect(created).toMatchObject({
    resolutionType: "pending", questionExcerpt: "🚗".repeat(120), knowledgeSource: "none",
    referenceMessageId: valid.customerMessageId, actorStandIn: "customer_stand_in", humanReplyMessageId: null,
  });
  expect(() => createPendingQuestionResolution(valid, db)).toThrow("逐问裁定记录已经存在");
  const redacted = pending({ questionExcerpt: "例".repeat(117) + ["share_", "token=示例"].join(""), createdAt: 1001 });
  expect(redacted.questionExcerpt).toBe("");
  expect(listPendingQuestionResolutions(15000, 16000, db)).toEqual([created]);
  expect(listRoomQuestionResolutions(roomId, db)).toEqual([created, redacted]);
  expect(listRoomQuestionResolutions(otherRoom, db)).toEqual([]);
});

const terminalCases = [
  ["chitchat", ({ reply }) => [{ reason: "示例寒暄" }, [{ reason: " " }, { replyMessageId: reply }]]],
  ["expired", ({ handoff }) => [{ reason: "recovered_stale" }, [{ reason: null }, { handoffMessageId: handoff }]]],
  ["case_fact", ({ reply, hidden, recalled, foreign, self, customer, handoff }) => [
    { replyMessageId: reply },
    [null, hidden, recalled, foreign, self, customer, handoff].map((replyMessageId) => ({ replyMessageId })),
  ]],
  ["knowledge_auto", ({ reply, foreign, self, customer }) => [
    {
      replyMessageId: reply, knowledgeSource: "synthetic", knowledgeVersion: "Sample-v1.0_2",
      citationTopic: "🚗".repeat(40), citationRef: "Sample:ABC-12", citationLayer: "handbook",
    },
    [{ knowledgeVersion: "!" }, { knowledgeVersion: "A".repeat(33) }, { knowledgeVersion: "A\n" },
      { citationTopic: " " }, { citationTopic: "🚗".repeat(41) }, { citationRef: "!" },
      { citationRef: "A".repeat(61) }, { citationRef: "A\n" }, { citationLayer: "survey" },
      ...[undefined, "none", "broken_local", "invalid"].map((knowledgeSource) => ({ knowledgeSource })),
      ...[null, foreign, self, customer].map((replyMessageId) => ({ replyMessageId }))],
  ]],
  ["knowledge_gap_handoff", ({ gap, reply, hidden, recalled, foreign, customer, systemGap, prop }) => [
    { handoffMessageId: gap, handoffEventAt: 1200, proposalId: prop },
    [...[null, reply, hidden, recalled, foreign, customer, systemGap].map((handoffMessageId) => ({ handoffMessageId })),
      { handoffEventAt: 0 }, { handoffEventAt: 1.5 }, { handoffEventAt: null }, { proposalId: null }],
  ]],
  ["explicit_handover", ({ handoff, foreign, hidden, recalled, self, customer, prop }) => [
    { handoffMessageId: handoff, handoffEventAt: 1200, proposalId: prop },
    [...[null, foreign, hidden, recalled, self, customer].map((handoffMessageId) => ({ handoffMessageId })),
      { handoffEventAt: null }, { proposalId: null }],
  ]],
  ["takeover_assist", ({ prop, reply, handoff }) => [
    { handoffEventAt: 1200, proposalId: prop },
    [{ handoffEventAt: null }, { proposalId: null }, { replyMessageId: reply }, { handoffMessageId: handoff }],
  ]],
  ["repair_inquiry", ({ prop, reply }) => [
    { proposalId: prop }, [{ proposalId: null }, { replyMessageId: reply }, { reason: "case_closed_notice" },
      { proposalId: null, reason: "case_closed_notice", replyMessageId: reply }],
  ]],
];

it.each(terminalCases)("%s 仅凭必填同房证据终结，重复终结无副作用", (type, evidence) => {
  const question = pending();
  const reply = message("agent").id;
  const gap = message("agent", { body: gapBody }).id;
  const hidden = message("agent", { body: gapBody, visibility: "internal" }).id;
  const recalled = message("agent", { body: gapBody }).id;
  db.prepare("UPDATE group_messages SET recalled_at = 1100 WHERE id = ?").run(recalled);
  const foreign = message("agent", { roomId: otherRoom, body: gapBody }).id;
  const category = { explicit_handover: "handover", repair_inquiry: "repair_guidance",
    knowledge_gap_handoff: "takeover_assist", takeover_assist: "takeover_assist" }[type];
  const [valid, invalid] = evidence({
    reply, gap, hidden, recalled, foreign, handoff: message("system", { card: handoverCard }).id,
    self: question.customerMessageId, customer: message("customer", { body: gapBody }).id,
    systemGap: message("system", { body: gapBody }).id,
    prop: category && proposal(question, category),
  });
  if (category) {
    const otherQuestion = pending();
    for (const proposalId of [
      proposal(otherQuestion, category), proposal(question, category, { expiresOnMessageId: null }),
      proposal({ ...question, roomId: otherRoom }, category), proposal(question, category, { caseId: caseId(otherRoom) }),
      proposal(question, category === "handover" ? "takeover_assist" : "handover"),
      proposal(question, category, { evidenceJson: "[]" }),
    ]) invalid.push({ proposalId });
  }
  for (const patch of invalid) {
    expect(() => settle(question, type, { ...valid, ...patch })).toThrow();
    expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
  }
  const result = settle(question, type, valid);
  expect(result).toMatchObject({ ok: true, resolution: { resolutionType: type, ...valid, updatedAt: 1300 } });
  expect(settle(question, "expired", { reason: "重复提交" }))
    .toEqual({ ok: false, code: "ALREADY_SETTLED_OR_NOT_FOUND" });
  expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(result.resolution);
  expect(listPendingQuestionResolutions(0, 2000, db).map((row) => row.customerMessageId))
    .not.toContain(question.customerMessageId);
});

it("本地知识直答和安安发出的显式交接均可按实据终结", () => {
  const question = pending();
  expect(settle(question, "knowledge_auto", {
    replyMessageId: message("agent").id, knowledgeSource: "local", knowledgeVersion: "v1",
    citationTopic: "合成主题", citationRef: "HB-1", citationLayer: "handbook",
  }).ok).toBe(true);
  const handover = pending();
  expect(settle(handover, "explicit_handover", {
    handoffMessageId: message("agent", { card: handoverCard }).id,
    handoffEventAt: 1200, proposalId: proposal(handover, "handover"),
  }).ok).toBe(true);
});

it("R1 旧回复及明确回复他问的消息不可终结本问", () => {
  const first = pending();
  const oldReply = message("agent", { replyToId: first.customerMessageId });
  const oldUnquoted = message("agent");
  const question = pending();
  const wrongQuote = message("agent", { replyToId: first.customerMessageId });
  const olderClock = message("agent", { createdAt: 999 });
  for (const reply of [oldReply, oldUnquoted, wrongQuote, olderClock]) {
    expect(() => settle(question, "case_fact", { replyMessageId: reply.id })).toThrow("证据不足或不适用");
    expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
  }
  const valid = message("agent", { replyToId: question.customerMessageId });
  expect(settle(question, "case_fact", { replyMessageId: valid.id }).ok).toBe(true);
});

it("R2 显式交接拒绝普通系统消息、旧卡片及引用他问的交接通知", () => {
  const first = pending();
  const old = message("system", { card: handoverCard });
  const question = pending();
  const proposalId = proposal(question, "handover");
  const settleHandover = (handoffMessageId) =>
    settle(question, "explicit_handover", { handoffMessageId, handoffEventAt: 1200, proposalId });
  for (const notice of [
    old, message("system", { body: "示例客户已入群" }),
    message("system", { card: { ...handoverCard, type: "join_notice" } }),
    message("system", { card: handoverCard, replyToId: first.customerMessageId }),
    message("system", { card: handoverCard, kind: "text" }),
  ]) {
    expect(() => settleHandover(notice.id)).toThrow("证据不足或不适用");
    expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
  }
  expect(settleHandover(message("system", { card: handoverCard, replyToId: question.customerMessageId }).id).ok)
    .toBe(true);
});

function closeJourney() {
  db.prepare("UPDATE group_rooms SET stage = 'settled' WHERE id = ?").run(roomId);
  db.prepare("INSERT INTO group_journeys VALUES (?, ?, ?)")
    .run(roomId, "合成报案", JSON.stringify({ events: [{ key: "closed" }] }));
}

const caseClosedCard = { type: "case_closed_notice", title: "合成示例案件已结案" };

it("已结案问修可以绑定同房公开说明；条件更新零行返回失败且保留 pending", () => {
  const question = pending();
  const reply = message("agent", { card: caseClosedCard });
  closeJourney();
  db.exec(`
    CREATE TRIGGER ignore_terminal BEFORE UPDATE ON group_question_resolutions
    BEGIN SELECT RAISE(IGNORE); END;
  `);
  const patch = { reason: "case_closed_notice", replyMessageId: reply.id };
  expect(settle(question, "repair_inquiry", patch)).toEqual({ ok: false, code: "ALREADY_SETTLED_OR_NOT_FOUND" });
  expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
  db.exec("DROP TRIGGER ignore_terminal");
  expect(settle(question, "repair_inquiry", patch)).toMatchObject({ ok: true, resolution: patch });
});

it("旅程结案事件决定问修分支，拒绝旧推修提案及无效结案回复", () => {
  const open = pending();
  expect(settle(open, "repair_inquiry", { proposalId: proposal(open, "repair_referral") }).ok).toBe(true);
  const question = pending();
  closeJourney();
  expect(() => settle(question, "repair_inquiry", { proposalId: proposal(question, "repair_referral") })).toThrow();
  const reply = message("agent", { card: caseClosedCard });
  const recalled = message("agent", { card: caseClosedCard });
  db.prepare("UPDATE group_messages SET recalled_at = 1100 WHERE id = ?").run(recalled.id);
  expect(() => settle(question, "repair_inquiry", { replyMessageId: reply.id })).toThrow();
  for (const replyMessageId of [
    question.customerMessageId, message("customer", { card: caseClosedCard }).id,
    message("agent", { roomId: otherRoom, card: caseClosedCard }).id,
    message("agent", { visibility: "internal", card: caseClosedCard }).id, recalled.id,
    message("agent", { card: { type: "progress", title: "合成示例案件已结案" } }).id,
    message("agent", { body: "欢迎加入理赔群。" }).id,
  ]) {
    expect(() => settle(question, "repair_inquiry", { reason: "case_closed_notice", replyMessageId }))
      .toThrow("证据不足或不适用");
    expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
  }
  expect(settle(question, "repair_inquiry", { reason: "case_closed_notice", replyMessageId: reply.id }).ok).toBe(true);
});

it("R3 已结案且人工接管时拒绝安安结案说明，逐问保留 pending", () => {
  const question = pending();
  closeJourney();
  const reply = message("agent", { replyToId: question.customerMessageId, card: caseClosedCard });
  db.prepare("UPDATE group_rooms SET agent_mode = 'human_takeover' WHERE id = ?").run(roomId);
  const patch = { reason: "case_closed_notice", replyMessageId: reply.id };
  expect(() => settle(question, "repair_inquiry", patch)).toThrow("证据不足或不适用");
  expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
});

it("M4 预读后先终结的裁定由 UPDATE 的 pending 条件保护", () => {
  const question = pending();
  const prepare = db.prepare.bind(db);
  const competing = prepare(`
    UPDATE group_question_resolutions SET resolution_type = 'expired', reason = 'recovered_stale', updated_at = 1250
    WHERE room_id = ? AND customer_message_id = ?
  `);
  vi.spyOn(db, "prepare").mockImplementationOnce((sql) => {
    const statement = prepare(sql);
    const get = statement.get.bind(statement);
    vi.spyOn(statement, "get").mockImplementationOnce((...params) => {
      const before = get(...params);
      expect(competing.run(roomId, question.customerMessageId).changes).toBe(1);
      return before;
    });
    return statement;
  });
  expect(settle(question, "chitchat", { reason: "合成寒暄" }))
    .toEqual({ ok: false, code: "ALREADY_SETTLED_OR_NOT_FOUND" });
  expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual({
    ...question, resolutionType: "expired", reason: "recovered_stale", updatedAt: 1250,
  });
});

it("上游事务失败可一起回滚客户消息、领域事件、回复与裁定", () => {
  db.exec("BEGIN IMMEDIATE");
  const input = pendingInput(message("customer"));
  const question = createPendingQuestionResolution(input, db);
  expect(settle(question, "case_fact", { replyMessageId: message("agent").id }).ok).toBe(true);
  db.exec("ROLLBACK");
  expect(count("group_messages")).toBe(0);
  expect(count("domain_events")).toBe(0);
  expect(getQuestionResolution(roomId, input.customerMessageId, db)).toBeNull();
});

function linkPair() {
  const q1 = message("customer");
  const q2 = message("customer");
  // 原消息先 Q1 后 Q2，裁定记录故意逆序写入，时间完全相同。
  for (const customer of [q2, q1]) {
    const question = createPendingQuestionResolution(pendingInput(customer), db);
    settle(question, "takeover_assist", {
      handoffEventAt: 1000, proposalId: proposal(question),
    });
  }
  return { q1, q2 };
}

function link(reply, patch = {}) {
  return linkHumanReplyToQuestion({ roomId, humanReplyMessageId: reply.id, replyAt: reply.createdAt, ...patch }, db);
}

it("同毫秒且裁定逆序时默认只回填 Q2，重复同一回复不会误填 Q1", () => {
  const { q1, q2 } = linkPair();
  const reply = message("adjuster", { createdAt: 1500 });
  expect(link(reply)?.customerMessageId).toBe(q2.id);
  expect(link(reply)).toBeNull();
  expect(getQuestionResolution(roomId, q1.id, db).humanReplyMessageId).toBeNull();
  expect(getQuestionResolution(roomId, q2.id, db).humanReplyMessageId).toBe(reply.id);
});

it("回复先写时两种关联都拒绝同毫秒后写的问题，只按实际回复时间记账", () => {
  const earlyReply = message("adjuster");
  const { q1, q2 } = linkPair();
  expect(link(earlyReply)).toBeNull();
  expect(link(earlyReply, { targetCustomerMessageId: q1.id, replyAt: 2000 })).toBeNull();
  const sameMillisecond = message("adjuster");
  expect(link(sameMillisecond, { replyAt: undefined })?.customerMessageId).toBe(q2.id);
  const later = message("adjuster", { createdAt: 1500 });
  expect(() => link(later, { replyAt: 1499 })).toThrow("人工回应实际时间");
  expect(getQuestionResolution(roomId, q1.id, db).humanReplyMessageId).toBeNull();
  expect(link(later, { replyAt: 3000 })).toMatchObject({ customerMessageId: q1.id, updatedAt: 1500 });
});

it("提案锚点精准回填 Q1，拒绝覆盖、未来锚点、跨房以及无效人工消息", () => {
  const { q1, q2 } = linkPair();
  const reply = message("adjuster", { createdAt: 1500 });
  const duplicate = message("adjuster", { createdAt: 1600 });
  expect(link(reply, { targetCustomerMessageId: q1.id })?.customerMessageId).toBe(q1.id);
  expect(link(duplicate, { targetCustomerMessageId: q1.id })).toBeNull();
  expect(link(message("adjuster", { createdAt: 900 }), { targetCustomerMessageId: q2.id, replyAt: 2000 })).toBeNull();
  expect(link(duplicate, { targetCustomerMessageId: message("customer", { roomId: otherRoom }).id })).toBeNull();
  const recalled = message("adjuster");
  db.prepare("UPDATE group_messages SET recalled_at = 1100 WHERE id = ?").run(recalled.id);
  for (const bad of [
    message("agent"), recalled, message("adjuster", { visibility: "internal" }),
    message("adjuster", { roomId: otherRoom }),
  ]) expect(() => link(bad, { targetCustomerMessageId: q2.id })).toThrow("顾问消息");
  expect(getQuestionResolution(roomId, q1.id, db).humanReplyMessageId).toBe(reply.id);
  expect(getQuestionResolution(roomId, q2.id, db).humanReplyMessageId).toBeNull();
});

it("默认回填跳过较新且不符合裁定、时间或房间条件的消息", () => {
  const { q1, q2 } = linkPair();
  const ordinary = createPendingQuestionResolution(pendingInput(message("customer", { createdAt: 1100 })), db);
  settle(ordinary, "chitchat", { reason: "合成寒暄" });
  const future = createPendingQuestionResolution(pendingInput(message("customer", { createdAt: 1700 })), db);
  settle(future, "takeover_assist", { handoffEventAt: 1700, proposalId: proposal(future) });
  createPendingQuestionResolution(pendingInput(message("customer", { createdAt: 1300, roomId: otherRoom })), db);
  const reply = message("adjuster", { createdAt: 1500 });
  expect(link(reply)?.customerMessageId).toBe(q2.id);
  for (const id of [q1.id, ordinary.customerMessageId, future.customerMessageId]) {
    expect(getQuestionResolution(roomId, id, db).humanReplyMessageId).toBeNull();
  }
});

it("引用或显式选择已撤回的 Q2 均不回填，无引用时才可默认回填 Q1", () => {
  const { q1, q2 } = linkPair();
  db.prepare("UPDATE group_messages SET recalled_at = 1100 WHERE id = ?").run(q2.id);
  const quotedReply = message("adjuster", { createdAt: 1500, replyToId: q2.id });
  expect(link(quotedReply)).toBeNull();

  const unquotedReply = message("adjuster", { createdAt: 1600 });
  expect(link(unquotedReply, { targetCustomerMessageId: q2.id })).toBeNull();
  for (const customer of [q1, q2]) {
    expect(getQuestionResolution(roomId, customer.id, db).humanReplyMessageId).toBeNull();
  }

  expect(link(unquotedReply)?.customerMessageId).toBe(q1.id);
  expect(getQuestionResolution(roomId, q2.id, db).humanReplyMessageId).toBeNull();
});

it("R4 显式目标与顾问回复的持久化引用冲突时，两问都不回填", () => {
  const { q1, q2 } = linkPair();
  const reply = message("adjuster", { replyToId: q2.id });
  expect(link(reply, { targetCustomerMessageId: q1.id })).toBeNull();
  for (const customer of [q1, q2]) {
    expect(getQuestionResolution(roomId, customer.id, db).humanReplyMessageId).toBeNull();
  }
  expect(link(reply, { targetCustomerMessageId: q2.id })?.customerMessageId).toBe(q2.id);
});

it("R5 跨房、缺失、非客户及晚于顾问回复的引用均不回退", () => {
  const { q1, q2 } = linkPair();
  const missingId = "不存在的合成消息";
  const futureReply = message("adjuster", { createdAt: 999, replyToId: q1.id });
  // 另有合格的早期问题，错误引用若回退就会误填它。
  const early = createPendingQuestionResolution(pendingInput(message("customer", { createdAt: 900 })), db);
  settle(early, "takeover_assist", { handoffEventAt: 950, proposalId: proposal(early) });
  const sameTimeReply = message("adjuster");
  // 让客户消息在同一毫秒晚于顾问，验证 rowid 约束。
  const laterCustomer = pending();
  settle(laterCustomer, "takeover_assist", { handoffEventAt: 1200, proposalId: proposal(laterCustomer) });
  db.prepare("UPDATE group_messages SET reply_to_id = ? WHERE id = ?").run(laterCustomer.customerMessageId, sameTimeReply.id);
  for (const reply of [
    message("adjuster", { replyToId: message("customer", { roomId: otherRoom }).id }),
    message("adjuster", { replyToId: missingId }),
    message("adjuster", { replyToId: message("agent").id }),
    futureReply, sameTimeReply,
  ]) expect(link(reply)).toBeNull();
  for (const id of [q1.id, q2.id, early.customerMessageId, laterCustomer.customerMessageId]) {
    expect(getQuestionResolution(roomId, id, db).humanReplyMessageId).toBeNull();
  }
});

it.each(["pending", "expired", "chitchat"])("仅凭引用不能回填 %s 的问题", (type) => {
  const { q2 } = linkPair();
  const question = pending();
  if (type !== "pending") settle(question, type, { reason: "示例原因" });
  const reply = message("adjuster", { replyToId: question.customerMessageId });
  expect(link(reply)).toBeNull();
  expect(link(reply, { targetCustomerMessageId: null })).toBeNull();
  expect(getQuestionResolution(roomId, question.customerMessageId, db)).toMatchObject({
    resolutionType: type, humanReplyMessageId: null,
  });
  expect(getQuestionResolution(roomId, q2.id, db).humanReplyMessageId).toBeNull();
  expect(link(reply, { targetCustomerMessageId: question.customerMessageId })?.customerMessageId)
    .toBe(question.customerMessageId);
});

it("手动默认引用与提案显式锚点竞争同一问，未引用的独立回复才可回填上一问", async () => {
  db.close();
  files = mkdtempSync(join(tmpdir(), "claimagent-v5-synthetic-"));
  const path = join(files, "store.sqlite");
  db = new DatabaseSync(path);
  initialize();
  const { q1, q2 } = linkPair();
  const first = message("adjuster", { createdAt: 1500, replyToId: q2.id });
  const second = message("adjuster", { createdAt: 1500 });
  const script = `
    import { DatabaseSync } from "node:sqlite";
    import { linkHumanReplyToQuestion } from "./src/group/store.ts";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA busy_timeout = 5000");
    try {
      const result = linkHumanReplyToQuestion(JSON.parse(process.argv[2]), db);
      process.stdout.write(result?.humanReplyMessageId ?? "合成竞争未命中");
    } finally { db.close(); }
  `;
  const run = promisify(execFile);
  const results = await Promise.all([first, second].map((reply, index) => run(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e", script, path,
    JSON.stringify({ roomId, humanReplyMessageId: reply.id, targetCustomerMessageId: index ? q2.id : undefined, replyAt: 1500 }),
  ])));
  const winner = getQuestionResolution(roomId, q2.id, db).humanReplyMessageId;
  expect([first.id, second.id]).toContain(winner);
  expect(results.map(({ stdout }) => stdout)).toEqual(expect.arrayContaining([winner, "合成竞争未命中"]));
  expect(link(first)).toBeNull();
  expect(getQuestionResolution(roomId, q1.id, db).humanReplyMessageId).toBeNull();
  const independent = message("adjuster", { createdAt: 1500 });
  expect(link(independent)).toMatchObject({ customerMessageId: q1.id, humanReplyMessageId: independent.id });
});

const samplePng = (sampleId) => Buffer.from(syntheticVisionPhoto(sampleId).split(",")[1], "base64");
const image = samplePng("clear");
const sha256 = createHash("sha256").update(image).digest("hex");
const marker = {
  source: "server_generated_sample", assetKind: "closeup_clear", sampleId: "clear",
  contentSha256: sha256, verifiedByServer: true,
};

function media(patch = {}) {
  return saveVerifiedSyntheticMedia({
    roomId, uploaderRole: "customer", meta: { source: "camera" },
    source: marker.source, assetKind: marker.assetKind, sampleId: marker.sampleId, ...patch,
  }, db).id;
}

it("严格解析媒体批准元数据，历史缺失与非法字段均拒绝", () => {
  expect(parseSyntheticMediaVerification({ syntheticVerification: marker })).toEqual(marker);
  for (const meta of [null, {}, marker, "示例", { syntheticVerification: [] }]) {
    expect(parseSyntheticMediaVerification(meta)).toBeNull();
  }
  for (const patch of [
    { verifiedByServer: false }, { verifiedByServer: 1 }, { source: "client" }, { assetKind: "unapproved" },
    { sampleId: " " }, { sampleId: "例".repeat(121) }, { sampleId: "A\u0000B" },
    { contentSha256: sha256.slice(1) }, { contentSha256: sha256.toUpperCase() }, { contentSha256: "a".repeat(63) + "\n" },
  ]) expect(parseSyntheticMediaVerification({ syntheticVerification: { ...marker, ...patch } })).toBeNull();
});

it("R6 服务端样例拒绝外部 PNG、未知样例及类别错配，读回核验生成字节", () => {
  // 在 IEND 前加入含正确长度及 CRC 的合成 tEXt 块，保留有效 PNG 结构。
  const chunkBody = Buffer.from("tEXtComment\0Synthetic example");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(chunkBody.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(chunkBody));
  const modified = Buffer.concat([image.subarray(0, -12), length, chunkBody, crc, image.subarray(-12)]);
  expect(() => media({ buffer: modified })).toThrow("不接受调用方字节");
  for (const patch of [
    { sampleId: "not-generated" }, { assetKind: "closeup_glare" }, { sampleId: "clear", assetKind: "panorama" },
  ]) expect(() => media(patch)).toThrow("批准依据无效");
  expect(count("group_media")).toBe(0);

  const id = media({ sampleId: "glare", assetKind: "closeup_glare" });
  message("customer", { mediaIds: [id] });
  const verify = () => verifyStoredMediaSyntheticIntegrity(roomId, id, undefined, db);
  const verified = verify();
  expect(verified?.data).toEqual(samplePng("glare"));
  for (const patch of [
    { sampleId: "not-generated" }, { assetKind: "closeup_clear" },
    { sampleId: "clear", assetKind: "closeup_clear", contentSha256: createHash("sha256").update(modified).digest("hex") },
  ]) {
    const data = patch.contentSha256 ? modified : verified.data;
    db.prepare("UPDATE group_media SET data = ?, meta_json = ? WHERE id = ?")
      .run(data, JSON.stringify({ syntheticVerification: { ...verified.verification, ...patch } }), id);
    expect(verify()).toBeNull();
  }
});

it("现场全景独立保存并核验，不能复用清晰或反光近照的字节", () => {
  const panorama = media({ sampleId: "panorama", assetKind: "panorama" });
  const closeup = media();
  message("customer", { mediaIds: [panorama, closeup] });
  const verified = verifyStoredMediaSyntheticIntegrity(roomId, panorama, undefined, db);
  expect(verified?.verification).toMatchObject({ assetKind: "panorama", sampleId: "panorama" });
  expect(verified?.data).toEqual(samplePng("panorama"));
  expect(verified?.data.equals(samplePng("clear"))).toBe(false);
  expect(verified?.data.equals(samplePng("glare"))).toBe(false);
});

it("服务器合成媒体须同房公开绑定且字节完整，篡改后拒绝", () => {
  const id = media();
  const verify = (room = roomId) => verifyStoredMediaSyntheticIntegrity(room, id, undefined, db);
  expect(verify()).toBeNull();
  message("customer", { roomId: otherRoom, mediaIds: [id] });
  message("customer", { visibility: "internal", mediaIds: [id] });
  expect(verify()).toBeNull();
  const visible = message("customer", { mediaIds: [id] });
  expect(verify()).toEqual({ id, mimeType: "image/png", data: image, verification: marker });
  expect(verify(otherRoom)).toBeNull();
  db.prepare("UPDATE group_messages SET recalled_at = 1100 WHERE id = ?").run(visible.id);
  expect(verify()).toBeNull();
  message("customer", { mediaIds: [id] });
  const changed = Buffer.from(image);
  changed[changed.length - 1] ^= 1;
  db.prepare("UPDATE group_media SET data = ? WHERE id = ?").run(changed, id);
  expect(verify()).toBeNull();
});

it("受管清单须命中当前集合，普通及伪造上传、损坏元数据不可披露", () => {
  const allowed = new Set([sha256]);
  const manifest = { source: "managed_synthetic_manifest", assetKind: "closeup_clear", buffer: image };
  expect(() => media({ ...manifest, allowedManifestHashes: new Set() })).toThrow("批准依据无效");
  const managed = media({ ...manifest, allowedManifestHashes: allowed });
  const upload = { roomId, uploaderRole: "customer", buffer: image };
  expect(() => saveMedia({ ...upload, meta: { source: "camera", syntheticVerification: marker } }, db))
    .toThrow("不接受合成批准标记");
  const normal = saveMedia({ ...upload, meta: { source: "gallery", sampleId: marker.sampleId } }, db).id;
  expect(count("group_media")).toBe(2);
  message("customer", { mediaIds: [managed, normal] });
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, allowed, db)?.verification.source)
    .toBe("managed_synthetic_manifest");
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, new Set(), db)).toBeNull();
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, undefined, db)).toBeNull();
  expect(verifyStoredMediaSyntheticIntegrity(roomId, normal, allowed, db)).toBeNull();
  const anotherSample = samplePng("glare");
  const anotherAllowed = new Set([...allowed, createHash("sha256").update(anotherSample).digest("hex")]);
  db.prepare("UPDATE group_media SET data = ? WHERE id = ?").run(anotherSample, managed);
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, anotherAllowed, db)).toBeNull();
  db.prepare("UPDATE group_media SET meta_json = ? WHERE id = ?").run("{", managed);
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, allowed, db)).toBeNull();
});

it("合成媒体的存储 MIME 必须在图片白名单内且与字节签名一致", () => {
  const id = media();
  message("customer", { mediaIds: [id] });
  expect(verifyStoredMediaSyntheticIntegrity(roomId, id, undefined, db)?.mimeType).toBe("image/png");
  const changeMime = db.prepare("UPDATE group_media SET mime_type = ? WHERE id = ?");
  for (const mime of ["text/html", "image/gif"]) {
    changeMime.run(mime, id);
    expect(verifyStoredMediaSyntheticIntegrity(roomId, id, undefined, db)).toBeNull();
  }
});

it("M3 公开消息仅引用 MED-10 时不得披露 MED-1", () => {
  db.prepare("UPDATE group_media SET id = 'MED-1' WHERE id = ?").run(media());
  message("customer", { mediaIds: ["MED-10"] });
  expect(verifyStoredMediaSyntheticIntegrity(roomId, "MED-1", undefined, db)).toBeNull();
  message("customer", { mediaIds: ["MED-1"] });
  expect(verifyStoredMediaSyntheticIntegrity(roomId, "MED-1", undefined, db)?.id).toBe("MED-1");
});

it("审计故障使评价与回执一起回滚，嵌套事务只撤销当前操作", () => {
  const target = message("agent");
  const a = feedbackInput(target);
  db.exec(`
    CREATE TRIGGER fail_feedback_audit BEFORE INSERT ON group_audit_logs
    WHEN NEW.rule_id = 'MESSAGE_FEEDBACK' BEGIN SELECT RAISE(ABORT, '合成审计故障'); END;
  `);
  expect(() => submitMessageFeedback(a, db)).toThrow("合成审计故障");
  for (const table of ["group_message_feedback", "group_feedback_requests", "group_audit_logs"]) {
    expect(count(table)).toBe(0);
  }
  db.exec("DROP TRIGGER fail_feedback_audit");
  const first = submitMessageFeedback(a, db);
  db.exec("BEGIN IMMEDIATE");
  db.exec(`
    CREATE TRIGGER fail_feedback_receipt BEFORE INSERT ON group_feedback_requests
    BEGIN SELECT RAISE(ABORT, '合成回执故障'); END;
  `);
  const b = { ...a, requestId: "合成请求-B", sentiment: "down", expectedVersion: 1 };
  expect(() => submitMessageFeedback(b, db)).toThrow("合成回执故障");
  expect(getMessageFeedback(roomId, target.id, db)).toEqual(first.feedback);
  db.exec("DROP TRIGGER fail_feedback_receipt");
  expect(submitMessageFeedback(b, db)).toMatchObject({ ok: true, feedback: { version: 2 } });
  db.exec("ROLLBACK");
  expect(getMessageFeedback(roomId, target.id, db)).toEqual(first.feedback);
  expect(count("group_feedback_requests")).toBe(1);
  expect(count("group_audit_logs")).toBe(1);
});

it.each([
  ["评价新增", "INSERT ON group_message_feedback"],
  ["评价更新", "UPDATE ON group_message_feedback"],
  ["评价回执写入", "INSERT ON group_feedback_requests"],
  ["审计写入", "INSERT ON group_audit_logs"],
])("%s 被 RAISE(IGNORE) 跳过时评价主表、回执与审计全回滚", (name, operation) => {
  const target = message("agent");
  const input = feedbackInput(target);
  const updating = operation.startsWith("UPDATE");
  const baseline = updating ? submitMessageFeedback(input, db).feedback : null;
  const change = updating ? { ...input, requestId: "合成请求-B", expectedVersion: 1, sentiment: "down" } : input;
  db.exec(`CREATE TRIGGER ignore_feedback BEFORE ${operation} BEGIN SELECT RAISE(IGNORE); END`);
  expect(() => submitMessageFeedback(change, db)).toThrow(`${name}未影响恰好一行`);
  expect(getMessageFeedback(roomId, target.id, db)).toEqual(baseline);
  expect(count("group_message_feedback")).toBe(updating ? 1 : 0);
  expect(count("group_feedback_requests")).toBe(updating ? 1 : 0);
  expect(count("group_audit_logs")).toBe(updating ? 1 : 0);
  db.exec("DROP TRIGGER ignore_feedback");
  expect(submitMessageFeedback(change, db)).toMatchObject({ ok: true, feedback: { version: updating ? 2 : 1 } });
});

it("评价更新的版本条件防止覆盖预读后变更的版本", () => {
  const target = message("agent");
  const input = feedbackInput(target);
  const baseline = submitMessageFeedback(input, db).feedback;
  vi.spyOn(Date, "now").mockImplementationOnce(() => {
    db.prepare("UPDATE group_message_feedback SET version = 2 WHERE id = ?").run(baseline.id);
    return baseline.updatedAt + 1;
  });
  expect(() => submitMessageFeedback({ ...input, requestId: "合成请求-B", sentiment: "down", expectedVersion: 1 }, db))
    .toThrow("评价更新未影响恰好一行");
  expect(getMessageFeedback(roomId, target.id, db)).toEqual(baseline);
  expect(count("group_feedback_requests")).toBe(1);
  expect(count("group_audit_logs")).toBe(1);
});
