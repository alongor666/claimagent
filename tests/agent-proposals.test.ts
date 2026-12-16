import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openAgentProposals, type NewProposal } from "../src/core/agent-proposals";
import { openDomainEvents } from "../src/core/domain-events";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const proposal: NewProposal = {
  proposalId: "示例提案-1",
  caseId: "示例案件-1",
  roomId: "示例房间-1",
  diagnosis: "合成资料缺项",
  suggestedBody: "示例建议话术",
  actionsJson: '["合成动作"]',
  evidenceJson: '["合成证据"]',
  intervention: "advisor",
  expiresOnMessageId: "示例消息-1",
  createdAt: 1000,
};
const review = {
  currentMessageId: proposal.expiresOnMessageId,
  manualTakeover: false,
  reviewerId: "示例顾问-1",
  reviewedAt: 1100,
  decision: { status: "approved" as const, finalBody: "示例修订话术" },
};

let dir: string;
let path: string;
let db: DatabaseSync;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "claimagent-proposals-"));
  path = join(dir, "proposals.sqlite");
  db = new DatabaseSync(path);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

it("按案件和房间读写，旧草稿保留并记录原话术、审核人及驳回原因", () => {
  db.exec("CREATE TABLE group_drafts(id TEXT PRIMARY KEY); INSERT INTO group_drafts VALUES ('示例旧草稿')");
  const store = openAgentProposals(db);
  store.create(proposal);
  const wrongCase = { ...proposal, caseId: "示例案件-2" };
  expect(store.get(wrongCase)).toBeUndefined();
  expect(store.review({ ...proposal, roomId: "示例房间-2" }, review)).toBeUndefined();
  expect(store.review(proposal, { ...review, decision: {
    status: "rejected", rejectReason: "示例依据不足",
  } })).toBe("rejected");
  db.close();
  db = new DatabaseSync(path);
  const reopened = openAgentProposals(db);
  expect(reopened.get(proposal)).toMatchObject({
    ...proposal, status: "rejected", finalBody: null, reviewerId: review.reviewerId,
    reviewedAt: review.reviewedAt, rejectReason: "示例依据不足",
  });
  expect(reopened.review(proposal, review)).toBeUndefined();
  expect(db.prepare("SELECT id FROM group_drafts").get()?.id).toBe("示例旧草稿");
});

it.each([{ currentMessageId: "示例新消息" }, { manualTakeover: true }])(
  "新消息或人工接管使待批提案过期",
  change => {
    const store = openAgentProposals(db);
    store.create(proposal);
    expect(store.review(proposal, { ...review, ...change })).toBe("expired");
    expect(store.get(proposal)).toMatchObject({ status: "expired", finalBody: null, rejectReason: null });
    expect(store.review(proposal, review)).toBeUndefined();
  },
);

it("只允许在顾问审核入口处置需顾问确认的提案", () => {
  const store = openAgentProposals(db);
  for (const intervention of ["automatic", "human_takeover"] as const) {
    const draft = { ...proposal, proposalId: proposal.proposalId + intervention, intervention };
    store.create(draft);
    expect(store.review(draft, review)).toBeUndefined();
    expect(store.get(draft)?.status).toBe("pending");
  }
});

it("提案采纳和审计领域事件可一起回滚", () => {
  const store = openAgentProposals(db);
  const events = openDomainEvents(db);
  store.create(proposal);
  db.exec("BEGIN IMMEDIATE");
  try {
    expect(store.review(proposal, review)).toBe("approved");
    events.append({
      eventId: "示例审计事件", caseId: proposal.caseId, roomId: proposal.roomId,
      type: "示例提案采纳", source: "合成演练", payloadJson: "{}",
      idempotencyKey: "示例采纳-1", occurredAt: review.reviewedAt, traceId: "示例链路-1",
    });
    expect(store.get(proposal)?.finalBody).toBe(review.decision.finalBody);
    expect(events.replay(proposal.caseId, proposal.roomId)).toHaveLength(1);
  } finally { db.exec("ROLLBACK"); }
  expect(store.get(proposal)?.status).toBe("pending");
  expect(events.replay(proposal.caseId, proposal.roomId)).toEqual([]);
});

it("两个进程处理同一提案只留下一个审核结果", async () => {
  const store = openAgentProposals(db);
  store.create({ ...proposal, expiresOnMessageId: null });
  const script = `
    import { DatabaseSync } from "node:sqlite";
    import { openAgentProposals } from "./src/core/agent-proposals.ts";
    const db = new DatabaseSync(process.argv[1]);
    try {
      process.stdout.write(openAgentProposals(db).review(JSON.parse(process.argv[2]), JSON.parse(process.argv[3])) ?? "unavailable");
    } finally { db.close(); }
  `;
  const run = promisify(execFile);
  const decide = (reviewerId: string) => run(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e", script, path,
    JSON.stringify(proposal), JSON.stringify({ ...review, currentMessageId: null, reviewerId }),
  ]);
  const ids = ["示例顾问-1", "示例顾问-2"];
  const results = await Promise.all(ids.map(decide));
  expect(results.map(result => result.stdout).sort()).toEqual(["approved", "unavailable"]);
  expect(store.get(proposal)).toMatchObject({
    status: "approved", reviewerId: ids[results.findIndex(result => result.stdout === "approved")],
  });
});
