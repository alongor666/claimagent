import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { syntheticExperience } from "../scripts/fixtures/customer-experience-synthetic";
import { improvementScope } from "../scripts/fixtures/manager-improvement-synthetic";
import { reconcileCustomerExperience } from "../src/learning/customer-experience";
import { reviewPromiseImprovement } from "../src/learning/manager-improvement";

const report = reconcileCustomerExperience(syntheticExperience);
const goal = { responsibleRole: "专属理赔顾问", action: "到期前完成进度核对并主动告知", targetBasisPoints: 2500 };
const period = (value: typeof report, scope = improvementScope) => ({ report: value, scope });
const review = (before: typeof report, after: typeof report) => reviewPromiseImprovement(period(before), period(after), goal);

it("离线整改示例用逐案证据证明从 2/4 改善至 3/4，恰好通过门槛", () => {
  const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/review-manager-improvement.ts"], { encoding: "utf8" });
  const result = JSON.parse(output);
  expect(result).toMatchObject({ synthetic: true, outcome: "达标", differencePercentagePoints: 25,
    baseline: { numerator: 2, denominator: 4 }, review: { numerator: 3, denominator: 4 }, reasons: [] });
  expect(result.baseline.evidence.find((item: { caseId: string }) => item.caseId === "SYN-02")).toMatchObject({ dueAt: 70_000, sentAt: 75_000, onTime: false });
  expect(result.review.evidence.find((item: { caseId: string }) => item.caseId === "SYN-02")).toMatchObject({
    dueAt: 70_000, sentAt: 69_000, onTime: true, sendEvidenceId: "合成发送-02", caseType: "资料补充", responsibleRole: "专属理赔顾问",
  });
});

it("合格对照但改善未达到预定值时，保留指标并判未达标", () => {
  const result = review(report, { ...report, batch: "复验合成" });
  expect(result).toMatchObject({ outcome: "未达标", differencePercentagePoints: 0, reasons: [] });
});

it("零分母、错配案件、窗口不同和无独立复验均保持待取证", () => {
  const empty = reconcileCustomerExperience({ ...syntheticExperience, asOf: 0 });
  expect(review(empty, { ...empty, batch: "复验合成" })).toMatchObject({ outcome: "待取证",
    differencePercentagePoints: null, reasons: ["缺少可计算分母"] });
  expect(review(report, report).reasons).toContain("基线与复验应为各自的合成批次");
  expect(review(report, { ...report, batch: "复验合成", asOf: report.asOf - 1 }).reasons)
    .toContain("相对观察窗口不一致");
  const cases = report.cases.map(row => row.id === "SYN-01" ? { ...row, id: "错配合成案" } : row);
  expect(review(report, { ...report, batch: "复验合成", cases })).toMatchObject({ outcome: "待取证",
    differencePercentagePoints: null, reasons: expect.arrayContaining(["案件和承诺时限无法逐项配对"]) });
  const totals = { ...report.totals, timelyPromise: { numerator: 4, denominator: 4, ratio: 1 } };
  expect(review(report, { ...report, batch: "复验合成", totals }).reasons)
    .toContain("汇总与逐案证据不一致");
  const ratioMismatch = { ...report.totals, timelyPromise: { ...report.totals.timelyPromise, ratio: 0.75 } };
  expect(review(report, { ...report, batch: "复验合成", totals: ratioMismatch })).toMatchObject({
    outcome: "待取证", differencePercentagePoints: null, reasons: ["汇总与逐案证据不一致"],
  });
});

it("缺独立发送回执、错误的及时标记和两期岗位变化均不能判达标", () => {
  const update = (map: (row: typeof report.cases[number]) => typeof report.cases[number]) =>
    ({ ...report, batch: "复验合成", cases: report.cases.map(row => row.id === "SYN-02" ? map(row) : row) });
  expect(review(report, update(row => ({ ...row, feedback: [] })))).toMatchObject({ outcome: "待取证",
    reasons: expect.arrayContaining(["承诺状态或独立发送回执无法核实"]) });
  expect(review(report, update(row => ({ ...row, service: { ...row.service,
    promises: row.service.promises.map(item => ({ ...item, onTime: true })) } })))).toMatchObject({ outcome: "待取证",
    reasons: expect.arrayContaining(["承诺状态或独立发送回执无法核实"]) });
  const scope = { ...improvementScope, "SYN-02": { ...improvementScope["SYN-02"], responsibleRole: "其他角色" } };
  expect(reviewPromiseImprovement(period(report), period({ ...report, batch: "复验合成" }, scope), goal))
    .toMatchObject({ outcome: "待取证", reasons: ["两期案型或服务角色不一致"] });
});
