import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
let store: typeof import("../src/store");
let journey: typeof import("../src/group/journey");
import { evaluateWorkOrders } from "../src/group/work-orders";

const hour = 3600000;
const scope = { safety: false, rescue: false };

function start() {
  return journey.startJourney({ scenario: "quick", requestId: crypto.randomUUID(), safe: true, injury: false,
    drivable: true, rescue: false }).roomId;
}

function act(roomId: string, role: "customer" | "adjuster", action: string, input: object = {}) {
  return journey.applyJourneyAction(roomId, role, { action, requestId: crypto.randomUUID(), ...input });
}

describe("合成入群与工单督办", () => {
  beforeAll(async () => {
    vi.stubEnv("DB_PATH", ":memory:");
    store = await import("../src/store");
    store.initStore();
    (await import("../src/group/store")).initGroupStore();
    journey = await import("../src/group/journey");
  });
  afterAll(() => vi.unstubAllEnvs());

  it("先确认企业微信，再建群和入群，开放消息与欢迎语", () => {
    const roomId = start();
    expect(journey.journeySnapshot(roomId, "customer")).toMatchObject({ joined: false, messages: [], intake: "contact" });
    expect(() => act(roomId, "customer", "joined")).toThrow();
    expect(() => act(roomId, "adjuster", "groupCreated")).toThrow();
    expect(() => journey.talkInJourney(roomId, "customer", { text: "合成问句", requestId: crypto.randomUUID() })).toThrow();
    act(roomId, "adjuster", "contactOffered");
    expect(journey.journeySnapshot(roomId, "customer").contactStatus).toBe("offered");
    act(roomId, "customer", "contacted");
    expect(journey.journeySnapshot(roomId, "adjuster").intake).toBe("contacted");
    expect(() => act(roomId, "customer", "groupCreated")).toThrow();
    act(roomId, "adjuster", "groupCreated");
    expect(journey.journeySnapshot(roomId, "adjuster")).not.toHaveProperty("customerInviteCode");
    expect(journey.journeySnapshot(roomId, "customer")).not.toHaveProperty("customerInviteCode");
    act(roomId, "customer", "joined");
    expect(journey.journeySnapshot(roomId, "customer")).toMatchObject({ joined: true, intake: "joined", contactStatus: "confirmed" });
    expect(journey.getJourney(roomId)?.events.map(e => e.key)).toEqual(
      ["reported", "contactOffered", "contacted", "groupCreated", "joined", "welcome"]);
  });

  it("旧案原有邀请继续有效，仍可补录联系确认", () => {
    const roomId = start();
    const run = journey.getJourney(roomId)!;
    delete run.stagedContact;
    run.events.push({ key: "groupCreated", label: "专属群已建立", role: "system", public: true,
      at: run.events[0].at, simulatedAt: run.events[0].simulatedAt });
    store.getDb().prepare("UPDATE group_journeys SET state_json = ? WHERE room_id = ?").run(JSON.stringify(run), roomId);
    act(roomId, "customer", "joined");
    act(roomId, "customer", "contacted");
    expect(journey.journeySnapshot(roomId, "customer").contactStatus).toBe("confirmed");
  });

  it("首次岗位响应尚未发生时按既有边界升级，待客户动作不触发岗位升级", () => {
    const events = [{ key: "groupCreated", label: "发邀请", at: 1, simulatedAt: 1 },
      { key: "joined", label: "接受邀请", at: 2, simulatedAt: 2 }];
    const level = (delta: number) => evaluateWorkOrders(events, scope, 2 + delta, true)
      .find(row => row.key === "first")?.level;
    expect([level(3 * hour - 1), level(3 * hour), level(18 * hour), level(24 * hour), level(24 * hour + 1)])
      .toEqual(["none", "L1", "L2", "L2", "L3"]);
    const waiting = evaluateWorkOrders(events.slice(0, 1), scope, 30 * hour, true).find(row => row.key === "join");
    expect(waiting).toMatchObject({ status: "waiting", level: "none", owner: "客户" });
  });

  it("数字客服巡检持久留痕并去重，客户无工单读写权，备注不完成节点", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const roomId = start();
      act(roomId, "customer", "contacted");
      vi.setSystemTime(Date.now() + 3 * hour);
      const notify = vi.fn();
      journey.scanWorkOrders(notify);
      journey.scanWorkOrders(notify);
      const initial = journey.journeySnapshot(roomId, "adjuster");
      expect(notify.mock.calls.filter(([id]) => id === roomId)).toHaveLength(1);
      expect(initial.workNotices?.filter(n => n.key === "invite")).toMatchObject([{ level: "L1", recipient: "责任岗位" }]);
      expect(journey.journeySnapshot(roomId, "customer")).not.toHaveProperty("workNotices");
      expect(() => act(roomId, "customer", "checkWorkOrders")).toThrow();
      act(roomId, "adjuster", "noteWorkOrder", { key: "invite", note: "合成处置：已复核联系人" });
      expect(journey.journeySnapshot(roomId, "adjuster").workOrders?.find(row => row.key === "invite")?.status).toBe("active");
      const requestId = crypto.randomUUID();
      for (let i = 0; i < 22; i++) act(roomId, "adjuster", "checkWorkOrders", { hours: 1 });
      act(roomId, "adjuster", "checkWorkOrders", { hours: 1, requestId });
      act(roomId, "adjuster", "checkWorkOrders", { hours: 1, requestId });
      const updated = journey.journeySnapshot(roomId, "adjuster");
      expect(updated.workHours).toBe(23);
      expect(updated.workNotices?.filter(n => n.key === "invite").map(n => n.level)).toEqual(["L1", "L2", "L3"]);
      act(roomId, "adjuster", "groupCreated");
      expect(journey.journeySnapshot(roomId, "adjuster").workOrders?.find(row => row.key === "invite"))
        .toMatchObject({ status: "completed", level: "none", evidence: "专属群已建立" });
    } finally {
      vi.useRealTimers();
    }
  });
});
