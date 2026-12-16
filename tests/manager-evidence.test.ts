import { describe, expect, it } from "vitest";
import { reconcileClaims } from "../src/group/manager-evidence";

const batch = "synthetic-review";
type Sample = Parameters<typeof reconcileClaims>[0]["cases"][number];
const request = { key: "human", at: 1000 };
const sample = (fields: Partial<Sample> = {}): Sample => ({
  id: "A", batch, events: [request], escalations: [], promises: [], ...fields,
});
const run = (asOf: number, ...cases: Sample[]) => reconcileClaims({ synthetic: true, batch, asOf, cases });

describe("合成质量证据对账", () => {
  it.each([
    [29999, 0], [30000, 1], [59999, 1], [60000, 2], [119999, 2], [120000, 3],
  ])("首次请求后 %i 毫秒应出现 %i 条升级", (elapsed, expected) => {
    const result = run(1000 + elapsed, sample());
    expect(result.totals.escalation).toEqual({ eligible: expected, passed: 0 });
  });
  it.each([30, 60, 120] as const)("精确达到 %i 秒时完成可抑制该级提醒", seconds => {
    const at = 1000 + seconds * 1000;
    const key = seconds === 30 ? "humanClaim" : "humanReply";
    const events = seconds === 30 ? [request, { key, at }] : [request, { key: "humanClaim", at: 18000 }, { key, at }];
    expect(run(at, sample({ events })).cases[0].escalation.some(e => e.seconds === seconds)).toBe(false);
  });
  it.each([0, 1000, 1001])("提醒延迟 %i 毫秒的判定", delay => {
    const result = run(33000, sample({ escalations: [{ seconds: 30, at: 31000 + delay, target: "替班理赔顾问" }] }));
    expect(result.totals.escalation.passed).toBe(Number(delay <= 1000));
  });
  it.each([null, 62000, 63000])("承诺应反馈时刻与实发 %s", sentAt => {
    const value = run(65000, sample({ promises: [{ dueAt: 62000, sentAt }] }));
    expect(value.totals.promise).toEqual({ eligible: 1, passed: Number(sentAt === 62000) });
  });
  it("反馈尚未到期，未评分保持空值", () => {
    const r = run(65000, sample({ promises: [{ dueAt: 65001 }] }));
    expect(r.totals.promise.eligible).toBe(0);
    expect(r.cases[0].ratings).toBeNull();
    expect(r.notReady).toContain("客户已见");
  });
  it("重复转人工与认领不重置有效回应时钟", () => {
    const r = run(63000, sample({ events: [request, { key: "human", at: 10000 }, { key: "humanClaim", at: 18000 }] }));
    expect(r.cases[0].requestedAt).toBe(1000);
    expect(r.totals.response).toEqual({ passed: 0, eligible: 1 });
    expect(r.cases[0].escalation.map(e => e.seconds)).toEqual([60]);
  });
  it("同一毫秒先认领再回复可计及时回应", () => {
    const r = run(61000, sample({ events: [request, { key: "humanClaim", at: 2000 }, { key: "humanReply", at: 2000 }] }));
    expect(r.totals.response).toEqual({ passed: 1, eligible: 1 });
  });
  it("代演单列，不计真人有效回应", () => {
    const r = run(61000, sample({ events: [request, { key: "humanClaim", at: 2000 }, { key: "humanReply", at: 4000, simulatedBy: "顾问代演" }] }));
    expect(r.cases[0].simulated).toBe(true);
    expect(r.totals.response).toEqual({ passed: 0, eligible: 0 });
  });
  it.each([
    sample({ batch: "other" }),
    sample({ events: [request, { key: "humanClaim", at: 123000 }] }),
    sample({ events: [request, { key: "human", at: 1500 }, { key: "humanReply", at: 1200 }] }),
    sample({ escalations: [{ seconds: 30, at: 30999, target: "替班理赔顾问" }] }),
    sample({ events: [{ key: "humanClaim", at: 1000 }, request, { key: "humanReply", at: 1000 }] }),
    sample({ events: [request, { key: "humanReply", at: 1500 }] }),
    sample({ events: [request, { key: "humanReply", at: 1500 }, { key: "humanClaim", at: 1500 }] }),
    sample({ events: [request, { key: "humanClaim", at: 2000 }],
      escalations: [{ seconds: 30, at: 31000, target: "替班理赔顾问" }] }),
    sample({ escalations: [{ seconds: 30, at: 31000, target: "上级值守岗" }] }),
    sample({ promises: [{ dueAt: 300, sentAt: 150000 }] }),
    sample({ ratings: [5, 0, 5, 5] }),
  ])("拒绝串批次、无效时钟和越界评分", invalid => {
    expect(() => run(122000, invalid)).toThrow("待核对");
  });
  it("十案快照重复复算保持一致并拒绝批内重复案件", () => {
    const items = Array.from({ length: 10 }, (_, i) => sample({
      id: "合成" + (i + 1),
      events: i < 4 ? [request, { key: "humanClaim", at: 20000 }, { key: "humanReply", at: 61000 }] : [request],
      ratings: i < 3 ? [4, 4, 4, 4] : null,
    }));
    const first = run(122000, ...items);
    const repeat = run(122000, ...items);
    expect(repeat).toEqual(first);
    expect(first.totals.response).toEqual({ eligible: 10, passed: 4 });
    expect(first.totals.ratings).toBe(3);
    expect(first.cases.reduce((total, each) => total + each.escalation.length, 0)).toBe(first.totals.escalation.eligible);
    expect(() => run(122000, ...items, items[0])).toThrow("重复案件");
  });
});
