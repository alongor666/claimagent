import { describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

import { PROHIBITED_PROMISE_PATTERN, REPAIR_REFERRAL_TRIGGER } from "../src/core/compliance-patterns.ts";
import { getActiveRoomProposal, getProposalStats, readProposalStatsForRoom, validateProposalOutbound } from "../src/core/proposal-engine.ts";
import { reviewRoomConversation } from "../src/core/quality-judge.ts";
import { photoQuestion, prepareAnswer } from "../src/group/knowledge-answer.ts";
import { loadV5Library } from "../src/group/knowledge.ts";
import { reconcileClaims } from "../src/group/manager-evidence.ts";
import { fixture } from "../scripts/v3-fixture.mjs";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

describe("Stage 0+1 契约、口径与缺陷修复（ADR 0036）", () => {
  test("共享合规正则并集覆盖提案出站门禁与群聊质检", () => {
    expect(REPAIR_REFERRAL_TRIGGER.test("推荐合作修理厂")).toBe(true);
    expect(PROHIBITED_PROMISE_PATTERN.test("直接全额赔付")).toBe(true);
    expect(PROHIBITED_PROMISE_PATTERN.test("绝对给您赔")).toBe(true);

    const out = validateProposalOutbound("我们绝对给您赔", {
      assessmentApproved: true,
      receiptReceived: false,
      category: "progress",
    });
    expect(out.allowed).toBe(false);
    expect(out.ruleIds).toContain("OB_PROHIBITED_PROMISE");

    const review = reviewRoomConversation({
      roomId: "RM-TEST0001",
      receiptReceived: false,
      messages: [
        { id: "m1", senderRole: "adjuster", visibility: "all", body: "您好，我们直接全额赔付。" },
      ],
    });
    expect(review.highRiskCount).toBeGreaterThan(0);
  });

  test("口语正则补齐倒装拍照与准备/资料问法，同时拒绝多意图与超范围提问", () => {
    expect(photoQuestion.test("怎么拍照片")).toBe(true);
    expect(photoQuestion.test("照片怎么拍")).toBe(true);

    const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-key-"));
    const keyFile = path.join(keyDir, "key");
    fs.writeFileSync(keyFile, "synthetic-key");
    const prevKeyFile = process.env.CLAIM_KNOWLEDGE_KEY_FILE;
    const prevBase = process.env.CLAIM_KNOWLEDGE_BASE;
    const prevModel = process.env.CLAIM_KNOWLEDGE_MODEL;
    const prevTopics = process.env.CLAIM_KNOWLEDGE_AUTO_TOPICS;
    process.env.CLAIM_KNOWLEDGE_KEY_FILE = keyFile;
    process.env.CLAIM_KNOWLEDGE_BASE = "https://gateway.example.invalid/v1";
    process.env.CLAIM_KNOWLEDGE_MODEL = "deepseek-flash";
    process.env.CLAIM_KNOWLEDGE_AUTO_TOPICS = "查勘照片|材料清单";
    try {
      const matEvidence = { topic: "材料清单", terms: ["材料"], summary: "需准备双证及现场照", ref: "KB-M1", approvedReply: "请提交双证及清晰现场照。" };
      expect(prepareAnswer("RM-1", "r1", "理赔需要准备什么材料？", matEvidence)?.automatic).toBe(true);
      expect(prepareAnswer("RM-1", "r2", "理赔需要哪些资料？", matEvidence)?.automatic).toBe(true);
      expect(prepareAnswer("RM-1", "r3", "要带什么材料？", matEvidence)?.automatic).toBe(true);
      expect(prepareAnswer("RM-1", "r4", "理赔需要准备什么材料，顺便问下喷漆全额报销吗？", matEvidence)?.automatic).toBe(false);
    } finally {
      fs.rmSync(keyDir, { recursive: true, force: true });
      if (prevKeyFile === undefined) delete process.env.CLAIM_KNOWLEDGE_KEY_FILE; else process.env.CLAIM_KNOWLEDGE_KEY_FILE = prevKeyFile;
      if (prevBase === undefined) delete process.env.CLAIM_KNOWLEDGE_BASE; else process.env.CLAIM_KNOWLEDGE_BASE = prevBase;
      if (prevModel === undefined) delete process.env.CLAIM_KNOWLEDGE_MODEL; else process.env.CLAIM_KNOWLEDGE_MODEL = prevModel;
      if (prevTopics === undefined) delete process.env.CLAIM_KNOWLEDGE_AUTO_TOPICS; else process.env.CLAIM_KNOWLEDGE_AUTO_TOPICS = prevTopics;
    }
  });

  test("loadV5Library 按 mtimeMs+size 缓存并支持热更新与 ENOENT 降级", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-cache-"));
    try {
      const localPath = path.join(dir, "knowledge.local.json");
      const entry = (summary) => JSON.stringify({
        version: "v1",
        topics: [{
          title: "材料清单",
          terms: ["材料"],
          refs: [{ kind: "handbook", ref: "KB-1", summary, approvedReply: "请准备双证。" }],
        }],
      });
      fs.writeFileSync(localPath, entry("版本一"));
      const first = loadV5Library(dir);
      expect(first.kind).toBe("local");
      expect(first.library?.topics[0]?.refs[0]?.summary).toBe("版本一");
      expect(loadV5Library(dir).library).toBe(first.library);
      fs.writeFileSync(localPath, entry("版本二更长内容以改变文件大小"));
      const second = loadV5Library(dir);
      expect(second.library?.topics[0]?.refs[0]?.summary).toBe("版本二更长内容以改变文件大小");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("manager-evidence notReady 收敛过期条目且保留客户已见", () => {
    const r = reconcileClaims({ synthetic: true, batch: "b1", asOf: 10_000, cases: [] });
    expect(r.notReady).toEqual(["责任人", "客户已见"]);
  });

  test("25 条新提案不会遮蔽更早的待批提案，只读统计与标准统计一致", () => {
    const db = new DatabaseSync(":memory:");
    try {
      getProposalStats(db, "RM-MANY");
      const insert = db.prepare(`INSERT INTO agent_proposals (
        proposal_id, case_id, room_id, diagnosis, suggested_body, actions_json, evidence_json,
        intervention, expires_on_message_id, created_at, status, final_body, reject_reason, reviewer_id, reviewed_at
      ) VALUES (?, 'C1', 'RM-MANY', '摘要', '正文', '[]', '[]', 'advisor', NULL, ?, ?, NULL, NULL, NULL, NULL)`);
      insert.run("prop-old-pending", 100, "pending");
      for (let i = 1; i <= 25; i++) {
        insert.run(`prop-new-${i}`, 1000 + i, "expired");
      }
      expect(getActiveRoomProposal(db, "RM-MANY")?.id).toBe("prop-old-pending");
      expect(readProposalStatsForRoom(db, "RM-MANY")).toEqual(getProposalStats(db, "RM-MANY"));
    } finally {
      db.close();
    }
  });

  test("端到端契约：view=scope、batch 字段、v4-live-stage 只读 insights、代演剔除、rewriteDraft、mentionAgent 与安全响应头", async () => {
    const app = await fixture({ liveStage: true, v5: true });
    const admitted = { "x-claim-platform-mode": "regular" };
    const reqJson = async (url, seat, init = {}, expected = 200) => {
      const res = await fetch(url, {
        ...init,
        headers: {
          ...admitted,
          ...(seat ? { cookie: "demoSeat=" + seat } : {}),
          ...init.headers,
        },
      });
      expect(res.status).toBe(expected);
      return res.json();
    };

    try {
      // 1. 静态管理页与路演页安全响应头
      for (const page of ["manager.html", "manager-workspace.html", "manager-replay.html", "v4-show.html"]) {
        const res = await fetch(app.base + page);
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
        expect(res.headers.get("content-security-policy")).toBe(
          "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'self'; form-action 'none'",
        );
      }

      // 2. view=scope 轻量接口
      const scope = await reqJson(app.base + "api/v3/quality?view=scope", "manager");
      expect(scope.batch).toBe("fixture");
      expect(Array.isArray(scope.packs)).toBe(true);
      expect(scope.signature).toContain("fixture:");
      await reqJson(app.base + "api/v3/quality?view=scope&pack=02", "manager", {}, 400);

      // 3. v3-manager 返回不泄密批次摘要 batchToken（不暴露原始内部 batch 字符串）
      const mgr = await reqJson(app.base + "api/v3/quality?view=manager", "manager");
      expect(mgr).not.toHaveProperty("batch");
      expect(mgr.cases.length).toBeGreaterThan(0);
      expect(mgr.cases[0].batchToken).toMatch(/^[a-f0-9]{16}$/);

      // 4. rewriteDraft 与 mentionAgent 角色隔离与内部零泄漏
      const { rooms } = await reqJson(app.base + "api/v3/rooms", "a02");
      const { roomId } = rooms.find((r) => r.packId === "02");
      const staffTok = (await reqJson(app.base + `api/v3/rooms/${roomId}/session`, "a02", {
        method: "POST", body: "{}", headers: { "content-type": "application/json" },
      })).token;
      const custTok = (await reqJson(app.base + `api/v3/rooms/${roomId}/session`, "c02", {
        method: "POST", body: "{}", headers: { "content-type": "application/json" },
      })).token;

      await reqJson(app.base + `api/journeys/${roomId}/actions`, "c02", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + custTok },
        body: JSON.stringify({ action: "rewriteDraft", text: "请补拍近照", style: "warmer" }),
      }, 403);
      const rw = await reqJson(app.base + `api/journeys/${roomId}/actions`, "a02", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + staffTok },
        body: JSON.stringify({ action: "rewriteDraft", text: "请补拍近照", style: "warmer" }),
      });
      expect(rw.ok).toBe(true);
      expect(rw.rewritten).toContain("补拍近照");

      await reqJson(app.base + `api/journeys/${roomId}/actions`, "c02", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + custTok },
        body: JSON.stringify({ action: "mentionAgent", agent: "查勘助手", text: "核对反光" }),
      }, 403);
      const mentioned = await reqJson(app.base + `api/journeys/${roomId}/actions`, "a02", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + staffTok },
        body: JSON.stringify({ action: "mentionAgent", agent: "查勘助手", text: "核对反光秘钥标记" }),
      });
      expect(mentioned.ok).toBe(true);
      expect(mentioned.message.visibility).toBe("internal");

      const custSnap = await reqJson(app.base + `api/journeys/${roomId}`, "c02", {
        headers: { authorization: "Bearer " + custTok },
      });
      expect(JSON.stringify(custSnap)).not.toContain("核对反光秘钥标记");

      // 5. v4-live-stage 只读 insights（不泄漏内部消息）
      const stageSnap = await reqJson(
        app.base + "api/v4/live-stage/snapshot?session=fixture&pack=02",
        app.liveStageLogin,
      );
      expect(stageSnap.insights).toMatchObject({
        proposalStats: expect.objectContaining({ total: expect.any(Number) }),
        auditIntercepts: expect.any(Array),
      });
      expect(JSON.stringify(stageSnap)).not.toContain("核对反光秘钥标记");

      // 6. v5-observation recap 严格剔除代演事件
      const db = new DatabaseSync(app.liveStageDb);
      try {
        const row = db.prepare("SELECT state_json FROM group_journeys WHERE room_id = ?").get(roomId);
        const stateObj = JSON.parse(row.state_json);
        const t = Date.now() - 10_000;
        stateObj.events.push(
          { key: "human", at: t, role: "customer" },
          { key: "humanClaim", at: t + 1000, role: "adjuster", simulatedBy: "顾问代演" },
          { key: "humanReply", at: t + 2000, role: "adjuster", simulatedBy: "顾问代演" },
        );
        db.prepare("UPDATE group_journeys SET state_json = ? WHERE room_id = ?").run(JSON.stringify(stateObj), roomId);
      } finally {
        db.close();
      }
      const recap = await reqJson(app.base + "api/v3/quality?view=recap&pack=02", "manager");
      expect(recap.claimTime.count).toBe(0);
      expect(recap.replyTime.count).toBe(0);
      expect(recap.longestWait.count).toBe(0);
    } finally {
      await app.stop();
    }
  }, 25_000);
});
