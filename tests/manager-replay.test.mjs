import { describe, expect, it, vi } from "vitest";
import { cases, demandSummary, measure } from "../web/chat/manager-data.js";
import { measureCases } from "../web/chat/v3-quality.js";

vi.mock("../web/chat/client.js", () => ({ el: vi.fn() }));

describe("管理复盘合成样本", () => {
  it("选中指标能区分达标、超时和未到期", () => {
    const response = measure(cases, "response");
    expect(response.eligible.map(c => c.id)).toEqual(["02", "07"]);
    expect(response.passed.map(c => c.id)).toEqual(["02"]);
    const promise = measure(cases, "promise");
    expect(promise.eligible.map(c => c.id)).toEqual(["02", "07"]);
    expect(promise.passed.map(c => c.id)).toEqual(["02"]);
    expect(measure(cases, "review").passed).toHaveLength(1);
  });

  it("回应和反馈分母与现有顾问端一致", () => {
    const asOf = 200000;
    const view = cases.map(item => {
      const started = asOf - item.age * 1000;
      const events = [{ key: "human", at: started + item.request * 1000 }];
      if (item.claim !== null) events.push({ key: "humanClaim", at: started + item.claim * 1000 });
      if (item.reply !== null) events.push({ key: "humanReply", at: started + item.reply * 1000 });
      const promises = item.promise ? [
        { dueAt: started + item.promise.due * 1000,
          sentAt: item.promise.sent === null ? undefined : started + item.promise.sent * 1000 },
      ] : [];
      return { events, promises, escalations: [], answerStats: {} };
    });
    const metrics = measureCases(view, asOf).metrics;
    expect(metrics.find(([label]) => label.startsWith("60 秒"))?.[1]).toBe("1 / 2 · 50.0%");
    expect(metrics.find(([label]) => label.startsWith("按约"))?.[1]).toBe("1 / 2 · 50.0%");
  });

  it("同案多标签，覆盖案件和追问次数分列", () => {
    const summary = demandSummary(cases);
    const progress = summary.find(g => g.label === "反馈时点");
    expect([...progress.cases]).toEqual(["02", "07"]);
    expect(progress).toMatchObject({ count: 2, repeats: 2, open: 1 });
  });
});
