import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import {
  drainDueProactiveTriggers,
  evaluateWorkOrderSlaTrigger,
  scheduleRepairReferralProposal,
  SUPPRESSED_RETRY_MS,
} from "../src/core/proactive-worker";
import { openCoreStores, type CoreClaimPort } from "../src/core/ports";
import { generateProposal, listRoomProposals } from "../src/core/proposal-engine";
// @ts-expect-error scripts/v3-fixture.mjs has no .d.ts declaration
import { fixture } from "../scripts/v3-fixture.mjs";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const require = createRequire(import.meta.url);
const { DatabaseSync: SqliteDatabase } = require("node:sqlite") as {
  DatabaseSync: new (filename: string) => DatabaseSync;
};

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), "utf8");

function makeCorePort(
  getOverrides: () => { handoverActive: boolean; assessmentApproved: boolean },
): CoreClaimPort {
  return {
    getCaseState: (roomId) => {
      const state = getOverrides();
      return {
        caseId: "C-STARVE",
        roomId,
        stage: state.assessmentApproved ? "approved" : "investigating",
        stageLabel: state.assessmentApproved ? "已核损" : "查勘中",
        assessmentApproved: state.assessmentApproved,
        handoverActive: state.handoverActive,
        handoverWaiting: state.handoverActive,
        payoutReceiptConfirmed: false,
        pendingWorkOrders: [],
        latestCustomerMessageId: "msg-1",
      };
    },
    searchKnowledge: () => [],
    listPartnerRepairShops: () => [
      {
        shopId: "SHOP-SYN-01",
        name: "示例认证钣喷中心（高新区店）",
        district: "高新区",
        distanceKm: 1.8,
        brands: ["新能源通用"],
        warrantyMonths: 24,
        synthetic: true,
      },
    ],
    executeAction: () => ({ ok: true, detail: "ok" }),
  };
}

describe("终极版收口 · 管理总控教学回放、严格响应头与 sla_overdue 去饥饿", () => {
  test("sla_overdue 遇人工接管立即释放租约不饿死同案触发器，且持续改期直到接管结束后触发", () => {
    const db = new SqliteDatabase(":memory:");
    try {
      const startMs = Date.UTC(2026, 5, 1, 2, 0, 0);
      const t0 = startMs + 5 * 3_600_000;
      let handoverActive = true;
      const port = makeCorePort(() => ({ handoverActive, assessmentApproved: true }));

      const overdue = evaluateWorkOrderSlaTrigger(db, {
        caseId: "C-STARVE",
        roomId: "room-starve",
        orderKey: "invite",
        node: {
          startEvent: "reported",
          endEvent: "joined",
          warning: { unit: "hour", amount: 1 },
          deadline: { unit: "hour", amount: 2 },
        },
        events: { reported: startMs },
        asOf: t0,
      });
      expect(overdue.scheduledKind).toBe("sla_overdue");

      // 首次巡检命中人工接管：释放租约并按 SUPPRESSED_RETRY_MS 排期 :deferred:1
      expect(
        drainDueProactiveTriggers(db, {
          clockType: "work_order",
          wallNow: t0,
          workOrderNow: t0,
          leaseMilliseconds: 30_000,
          corePort: port,
        }),
      ).toEqual([]);

      const afterFirst = db
        .prepare("SELECT dedupe_key AS dedupeKey, status, due_at AS dueAt FROM scheduled_triggers WHERE room_id = ? ORDER BY due_at")
        .all("room-starve") as Array<{ dedupeKey: string; status: string; dueAt: number }>;
      expect(afterFirst.some((r) => r.status === "leased")).toBe(false);
      expect(afterFirst.at(-1)).toMatchObject({
        status: "pending",
        dueAt: t0 + SUPPRESSED_RETRY_MS,
      });
      expect(afterFirst.at(-1)!.dedupeKey).toMatch(/:deferred:1$/);

      // 仅 1 秒后（原 30s 租约窗口内）同案兄弟触发器可立即执行，无队头阻塞
      handoverActive = false;
      scheduleRepairReferralProposal(db, {
        caseId: "C-STARVE",
        roomId: "room-starve",
        approvedAt: t0 + 1_000,
      });
      const sibling = drainDueProactiveTriggers(db, {
        clockType: "wall",
        wallNow: t0 + 1_000,
        leaseMilliseconds: 30_000,
        corePort: port,
        getLatestCustomerMessageId: () => "msg-1",
      });
      expect(sibling.map((item) => item.trigger.kind)).toEqual(["repair_referral"]);

      // 模拟长人工接管跨 2 个重试周期，确认不会在单次 :deferred 后永久丢弃
      handoverActive = true;
      expect(
        drainDueProactiveTriggers(db, {
          clockType: "work_order",
          wallNow: t0 + SUPPRESSED_RETRY_MS,
          workOrderNow: t0 + SUPPRESSED_RETRY_MS,
          corePort: port,
        }),
      ).toEqual([]);
      expect(
        drainDueProactiveTriggers(db, {
          clockType: "work_order",
          wallNow: t0 + SUPPRESSED_RETRY_MS * 2,
          workOrderNow: t0 + SUPPRESSED_RETRY_MS * 2,
          corePort: port,
        }),
      ).toEqual([]);

      const retryRows = db
        .prepare("SELECT dedupe_key AS dedupeKey, status FROM scheduled_triggers WHERE room_id = ? AND kind = 'sla_overdue' ORDER BY due_at")
        .all("room-starve") as Array<{ dedupeKey: string; status: string }>;
      expect(retryRows.map((r) => r.status)).toEqual(["completed", "pending"]);
      expect(retryRows.at(-1)!.dedupeKey).toMatch(/:deferred:1$/);
      const suppressed = db.prepare("SELECT COUNT(*) AS n FROM domain_events WHERE room_id = ? AND type = ?")
        .get("room-starve", "trigger.sla_overdue.suppressed_by_handover") as { n: number };
      expect(suppressed.n).toBe(1);

      // 接管解除且兄弟提案已处置后，第 3 次重试到期即正常触发 sla_overdue
      handoverActive = false;
      const stores = openCoreStores(db);
      expect(
        stores.agentProposals.review(
          { proposalId: sibling[0].proposal.id, caseId: "C-STARVE", roomId: "room-starve" },
          {
            currentMessageId: "msg-1",
            manualTakeover: false,
            reviewerId: "advisor-1",
            reviewedAt: t0 + SUPPRESSED_RETRY_MS * 2 + 1_000,
            decision: { status: "rejected", rejectReason: "合成测试：已处置兄弟提案" },
          },
        ),
      ).toBe("rejected");

      const fired = drainDueProactiveTriggers(db, {
        clockType: "work_order",
        wallNow: t0 + SUPPRESSED_RETRY_MS * 3,
        workOrderNow: t0 + SUPPRESSED_RETRY_MS * 3,
        corePort: port,
      });
      expect(fired.map((item) => item.trigger.kind)).toEqual(["sla_overdue"]);
      expect(listRoomProposals(db, "room-starve").length).toBe(2);
    } finally {
      db.close();
    }
  });

  test("sla_overdue 遇既有待批提案释放租约且不覆盖待批提案，驳回后到期仍能触发", () => {
    const db = new SqliteDatabase(":memory:");
    try {
      const startMs = Date.UTC(2026, 5, 2, 2, 0, 0);
      const t0 = startMs + 5 * 3_600_000;
      const port = makeCorePort(() => ({ handoverActive: false, assessmentApproved: true }));
      const pending = generateProposal(db, {
        caseId: "C-STARVE",
        roomId: "room-pend-sla",
        triggerEventId: "ev-existing",
        latestCustomerMessageId: "msg-1",
        customerText: "进度怎么样？",
        corePort: port,
        agentMode: "active",
        now: t0 - 10_000,
      });

      evaluateWorkOrderSlaTrigger(db, {
        caseId: "C-STARVE",
        roomId: "room-pend-sla",
        orderKey: "first",
        node: {
          startEvent: "joined",
          endEvent: "firstReply",
          warning: { unit: "hour", amount: 1 },
          deadline: { unit: "hour", amount: 2 },
        },
        events: { joined: startMs },
        asOf: t0,
      });

      expect(
        drainDueProactiveTriggers(db, {
          clockType: "work_order",
          wallNow: t0,
          workOrderNow: t0,
          corePort: port,
        }),
      ).toEqual([]);
      expect(listRoomProposals(db, "room-pend-sla")[0]).toMatchObject({ id: pending.id, status: "pending" });
      const leased = db
        .prepare("SELECT COUNT(*) AS n FROM scheduled_triggers WHERE room_id = ? AND status = 'leased'")
        .get("room-pend-sla") as { n: number };
      expect(leased.n).toBe(0);

      drainDueProactiveTriggers(db, {
        clockType: "work_order",
        wallNow: t0 + SUPPRESSED_RETRY_MS,
        workOrderNow: t0 + SUPPRESSED_RETRY_MS,
        corePort: port,
      });
      const counts = db.prepare(`SELECT
        (SELECT COUNT(*) FROM scheduled_triggers WHERE room_id = ? AND kind = 'sla_overdue') AS triggers,
        (SELECT COUNT(*) FROM domain_events WHERE room_id = ? AND type = 'trigger.sla_overdue.deferred_pending_proposal') AS events`)
        .get("room-pend-sla", "room-pend-sla") as { triggers: number; events: number };
      expect(counts).toEqual({ triggers: 2, events: 1 });

      const stores = openCoreStores(db);
      expect(
        stores.agentProposals.review(
          { proposalId: pending.id, caseId: "C-STARVE", roomId: "room-pend-sla" },
          {
            currentMessageId: "msg-1",
            manualTakeover: false,
            reviewerId: "advisor-1",
            reviewedAt: t0 + SUPPRESSED_RETRY_MS + 1_000,
            decision: { status: "rejected", rejectReason: "合成测试：顾问已驳回" },
          },
        ),
      ).toBe("rejected");

      const fired = drainDueProactiveTriggers(db, {
        clockType: "work_order",
        wallNow: t0 + SUPPRESSED_RETRY_MS * 2,
        workOrderNow: t0 + SUPPRESSED_RETRY_MS * 2,
        corePort: port,
      });
      expect(fired.map((item) => item.trigger.kind)).toEqual(["sla_overdue"]);
    } finally {
      db.close();
    }
  });

  test("4 个加固静态页保持 HTTP 200 并携带严格 CSP 与 Referrer-Policy，门禁页维持 401", async () => {
    const app = await fixture({ liveStage: true, v5: true });
    const expectedCsp =
      "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'self'; form-action 'none'";
    try {
      for (const page of ["manager.html", "manager-workspace.html", "manager-replay.html", "v4-show.html"]) {
        const res = await fetch(app.base + page);
        expect(res.status).toBe(200);
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
        expect(res.headers.get("content-security-policy")).toBe(expectedCsp);
      }
      for (const gated of ["v5-show.html", "v4-live-stage.html"]) {
        const res = await fetch(app.base + gated, { redirect: "manual" });
        expect(res.status).toBe(401);
      }
    } finally {
      await app.stop();
    }
  }, 20_000);

  test("manager-workspace 嵌入三案教学回放、支持暗场皮肤且零内联样式", () => {
    const html = read("web/chat/manager-workspace.html");
    const js = read("web/chat/manager-live.js");
    const css = read("web/chat/manager.css");

    expect(html).toContain('data-ultimate-view="manager"');
    expect(html).toContain('href="core/ultimate-rail.css"');
    expect(html).toContain('src="core/ultimate-rail.js"');
    expect(html).toContain('id="replay-embed"');
    expect(html).toContain("manager-caliber-table");
    expect(html).toContain('href="manager-replay.html"');

    expect(js).toContain('from "./manager-data.js"');
    expect(js).toContain("mountTeachingReplay");
    expect(js).toContain("需求全闭环案件");
    expect(js).toContain("优秀回复候选");
    expect(js).toContain('shortcuts.hidden = activeManagerTab !== "live"');

    expect(css).toContain(":is(.theme-dark .manager-workspace, .manager-workspace.theme-dark)");
    expect(css).toContain(".replay-measures");

    for (const src of [html, js, css]) {
      expect(src).not.toMatch(/style\s*=\s*["']/i);
      expect(src).not.toMatch(/\.style\./);
    }
  });
});
