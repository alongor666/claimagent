import { describe, expect, it } from "vitest";
import { evaluateTimingNode, type TimingNode, type WorkCalendar } from "../src/sla/node-timing";

const at = (time: string): number => Date.parse(time);
const starts = at("2026-03-06T09:00:00-05:00");
const events = { assigned: starts };
const elapsed: TimingNode = {
  startEvent: "assigned", endEvent: "finished",
  warning: { unit: "minute", amount: 5 }, escalation: { unit: "minute", amount: 10 },
  deadline: { unit: "hour", amount: 1 },
};
const business: TimingNode = { ...elapsed, deadline: { unit: "workday", amount: 1 } };
const calendar: WorkCalendar = {
  timeZone: "America/New_York", from: "2026-03-06", through: "2026-03-10",
  workingDates: ["2026-03-08"], nonWorkingDates: ["2026-03-09"],
};

describe("合成示例：时限节点", () => {
  it("缺失或尚未发生的起算事件不启表", () => {
    expect(evaluateTimingNode(elapsed, {}, starts)).toEqual({ state: "awaiting_start" });
    expect(evaluateTimingNode(elapsed, events, starts - 1)).toEqual({ state: "awaiting_start" });
  });

  it("到点触发提醒及升级，超过合成截止点才逾期", () => {
    const result = (minutes: number, extra = {}) => evaluateTimingNode(
      elapsed, { ...events, ...extra }, starts + minutes * 60_000,
    );
    expect([0, 5, 10, 60, 61].map((time) => result(time).state))
      .toEqual(["on_track", "warning", "escalated", "escalated", "overdue"]);
    expect(result(90, { finished: starts + 3_600_000 }).state).toBe("completed_on_time");
    expect(result(90, { finished: starts + 3_600_001 }).state).toBe("completed_late");
    expect(result(5, { finished: starts + 3_600_000 }).state).toBe("warning");
  });

  it("工作日按当地日期和补班调休计算，跨夏令时保持当地截止时点", () => {
    const deadlineAt = at("2026-03-08T23:59:59.999-04:00");
    expect(evaluateTimingNode(business, events, deadlineAt, calendar)).toMatchObject({
      state: "escalated", deadlineAt,
    });
    expect(evaluateTimingNode(business, events, deadlineAt + 1, calendar).state).toBe("overdue");
    expect(evaluateTimingNode(business, events, starts, { ...calendar, workingDates: [] })).toMatchObject({
      deadlineAt: at("2026-03-10T23:59:59.999-04:00"),
    });
  });

  it("缺日历时返回待补，非法时序与配置显式报错", () => {
    expect(evaluateTimingNode(business, events, starts)).toEqual({ state: "calendar_unavailable" });
    expect(evaluateTimingNode(business, events, starts, { ...calendar, through: "2026-03-06",
      workingDates: [], nonWorkingDates: [] })).toEqual({ state: "calendar_unavailable" });
    expect(() => evaluateTimingNode(elapsed, { ...events, finished: starts - 1 }, starts)).toThrow();
    expect(() => evaluateTimingNode({ ...elapsed, warning: { unit: "hour", amount: 2 } }, events, starts)).toThrow();
    expect(() => evaluateTimingNode(business, events, starts, { ...calendar, workingDates: calendar.nonWorkingDates }))
      .toThrow();
  });
});
