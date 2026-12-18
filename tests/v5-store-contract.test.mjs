import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDomainEvents } from "../src/core/domain-events";
import { openAgentProposals } from "../src/core/agent-proposals";
import {
  appendMessage, createPendingQuestionResolution, findMessageByTransaction, getMessageFeedback,
  getQuestionResolution, initGroupStore, linkHumanReplyToQuestion, listPendingQuestionResolutions,
  listRoomMessageFeedback, listRoomQuestionResolutions, parseSyntheticMediaVerification,
  sanitizeUserTextForStorage, saveMedia, settleQuestionResolution, stableJsonSha256,
  submitMessageFeedback, verifyStoredMediaSyntheticIntegrity,
} from "../src/group/store";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("../src/store", () => ({ getDb: () => db }));

// 房间、消息、图片字节、凭据形状和时间均为合成示例。
const roomId = "示例房间-A";
const otherRoom = "示例房间-B";
const caseId = (room) => `合成案件-${room}`;
const gapBody = "我的知识不足以回答您的问题，已请专属理赔管家为您回复。";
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
    referenceMessageId: customer.id, actorStandIn: "customer_stand_in", questionExcerpt: " 合成示例问题 ",
    createdAt: customer.createdAt, ...patch,
  };
}

function pending(patch) {
  return createPendingQuestionResolution(pendingInput(message("customer"), patch), db);
}

function proposal(room = roomId) {
  const proposalId = `合成提案-${room}`;
  proposals.create({
    proposalId, roomId: room, caseId: caseId(room), diagnosis: "合成分析", suggestedBody: "合成建议",
    actionsJson: "[]", evidenceJson: "[]", intervention: "advisor", expiresOnMessageId: null, createdAt: 1200,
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

it("迁移旧库保留原行及空值，读取历史来源为 unknown，新消息固化五类来源", () => {
  openLegacyMessages();
  db.prepare(`
    INSERT INTO group_messages VALUES ('合成旧消息', ?, '合成旧事务', 'agent', '示例安安', NULL,
      'all', 'text', '合成旧消息正文', NULL, NULL, '[]', NULL, 900)
  `).run(roomId);
  initGroupStore(db);
  initGroupStore(db);
  expect(db.prepare("PRAGMA table_info(group_messages)").all().filter((column) => column.name === "sender_stand_in"))
    .toHaveLength(1);
  expect(findMessageByTransaction(roomId, "agent", "合成旧事务"))
    .toMatchObject({ senderStandIn: "unknown", body: "合成旧消息正文" });
  const unspecified = message("agent");
  const readColumn = db.prepare("SELECT sender_stand_in FROM group_messages WHERE id = ?");
  expect(readColumn.get("合成旧消息").sender_stand_in).toBeNull();
  expect(readColumn.get(unspecified.id).sender_stand_in).toBeNull();
  for (const source of ["real", "customer_stand_in", "adjuster_stand_in", "backend_sim", "unknown"]) {
    const written = message("agent", { senderStandIn: source });
    expect(written.senderStandIn).toBe(source);
    expect(readColumn.get(written.id).sender_stand_in).toBe(source);
  }
  expect(() => message("agent", { senderStandIn: "invalid" })).toThrow("消息来源无效");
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
  const valid = pendingInput(message("customer"), { questionExcerpt: " \u0000" + "🚗".repeat(121) });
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
  ["case_fact", ({ reply, hidden, recalled, foreign }) => [
    { replyMessageId: reply },
    [null, hidden, recalled, foreign].map((replyMessageId) => ({ replyMessageId })),
  ]],
  ["knowledge_auto", ({ reply, foreign }) => [
    {
      replyMessageId: reply, knowledgeSource: "synthetic", knowledgeVersion: "示例版",
      citationTopic: "示例主题", citationRef: "示例引用", citationLayer: "handbook",
    },
    [{ knowledgeVersion: "" }, { citationTopic: null }, { citationRef: null }, { citationLayer: "survey" },
      { replyMessageId: null }, { replyMessageId: foreign }],
  ]],
  ["knowledge_gap_handoff", ({ gap, reply, hidden, recalled, foreign, prop, foreignProp }) => [
    { handoffMessageId: gap, handoffEventAt: 1200, proposalId: prop },
    [...[null, reply, hidden, recalled, foreign].map((handoffMessageId) => ({ handoffMessageId })),
      { handoffEventAt: 0 }, { handoffEventAt: 1.5 }, { handoffEventAt: null },
      { proposalId: null }, { proposalId: foreignProp }],
  ]],
  ["explicit_handover", ({ handoff, foreign, prop, foreignProp }) => [
    { handoffMessageId: handoff, handoffEventAt: 1200, proposalId: prop },
    [{ handoffMessageId: null }, { handoffMessageId: foreign }, { handoffEventAt: null },
      { proposalId: null }, { proposalId: foreignProp }],
  ]],
  ["takeover_assist", ({ prop, foreignProp, reply }) => [
    { handoffEventAt: 1200, proposalId: prop },
    [{ handoffEventAt: null }, { proposalId: null }, { proposalId: foreignProp }, { replyMessageId: reply }],
  ]],
  ["repair_inquiry", ({ prop, foreignProp, reply, foreign }) => [
    { proposalId: prop }, [{ proposalId: null }, { proposalId: foreignProp }, { proposalId: null, replyMessageId: reply },
      { proposalId: null, reason: "case_closed_notice", replyMessageId: foreign }],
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
  const [valid, invalid] = evidence({
    reply, gap, hidden, recalled, foreign, handoff: message("system").id,
    prop: proposal(), foreignProp: proposal(otherRoom),
  });
  for (const patch of invalid) {
    expect(() => settle(question, type, { ...valid, ...patch })).toThrow();
    expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(question);
  }
  const result = settle(question, type, valid);
  expect(result).toMatchObject({ ok: true, resolution: { resolutionType: type, ...valid, updatedAt: 1300 } });
  expect(settle(question, "expired", { reason: "重复提交" }))
    .toEqual({ ok: false, code: "ALREADY_SETTLED_OR_NOT_FOUND" });
  expect(getQuestionResolution(roomId, question.customerMessageId, db)).toEqual(result.resolution);
  expect(listPendingQuestionResolutions(0, 2000, db)).toEqual([]);
});

it("已结案问修可以绑定同房公开说明；条件更新零行返回失败且保留 pending", () => {
  const question = pending();
  const reply = message("agent");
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
  const prop = proposal();
  // 原消息先 Q1 后 Q2，裁定记录故意逆序写入，时间完全相同。
  for (const question of [q2, q1]) {
    settle(createPendingQuestionResolution(pendingInput(question), db), "takeover_assist", {
      handoffEventAt: 1000, proposalId: prop,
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
  settle(future, "takeover_assist", { handoffEventAt: 1700, proposalId: `合成提案-${roomId}` });
  createPendingQuestionResolution(pendingInput(message("customer", { createdAt: 1300, roomId: otherRoom })), db);
  const reply = message("adjuster", { createdAt: 1500 });
  expect(link(reply)?.customerMessageId).toBe(q2.id);
  for (const id of [q1.id, ordinary.customerMessageId, future.customerMessageId]) {
    expect(getQuestionResolution(roomId, id, db).humanReplyMessageId).toBeNull();
  }
});

it("独立 SQLite 连接竞争同一提案锚点，只允许一个人工回应落盘", async () => {
  db.close();
  files = mkdtempSync(join(tmpdir(), "claimagent-v5-synthetic-"));
  const path = join(files, "store.sqlite");
  db = new DatabaseSync(path);
  initialize();
  const { q1, q2 } = linkPair();
  const first = message("adjuster", { createdAt: 1500 });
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
  const results = await Promise.all([first, second].map((reply) => run(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e", script, path,
    JSON.stringify({ roomId, humanReplyMessageId: reply.id, targetCustomerMessageId: q2.id, replyAt: 1500 }),
  ])));
  const winner = getQuestionResolution(roomId, q2.id, db).humanReplyMessageId;
  expect([first.id, second.id]).toContain(winner);
  expect(results.map(({ stdout }) => stdout)).toEqual(expect.arrayContaining([winner, "合成竞争未命中"]));
  expect(getQuestionResolution(roomId, q1.id, db).humanReplyMessageId).toBeNull();
});

const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const sha256 = createHash("sha256").update(image).digest("hex");
const marker = {
  source: "server_generated_sample", assetKind: "panorama", sampleId: "合成样例-A",
  contentSha256: sha256, verifiedByServer: true,
};

function media(verification = marker) {
  return saveMedia({
    roomId, uploaderRole: "customer", buffer: image,
    meta: verification === null ? undefined : { source: "upload", syntheticVerification: verification },
  }).id;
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
  const managed = media({ ...marker, source: "managed_synthetic_manifest", assetKind: "closeup_clear" });
  const normal = media(null);
  const forged = media({ ...marker, verifiedByServer: "true" });
  message("customer", { mediaIds: [managed, normal, forged] });
  const allowed = new Set([sha256]);
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, allowed, db)?.verification.source)
    .toBe("managed_synthetic_manifest");
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, new Set(), db)).toBeNull();
  expect(verifyStoredMediaSyntheticIntegrity(roomId, managed, undefined, db)).toBeNull();
  expect(verifyStoredMediaSyntheticIntegrity(roomId, normal, allowed, db)).toBeNull();
  expect(verifyStoredMediaSyntheticIntegrity(roomId, forged, allowed, db)).toBeNull();
  db.prepare("UPDATE group_media SET meta_json = ? WHERE id = ?").run("{", forged);
  expect(verifyStoredMediaSyntheticIntegrity(roomId, forged, allowed, db)).toBeNull();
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
