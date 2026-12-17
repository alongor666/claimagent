import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { syntheticExperience as fixture } from "../scripts/fixtures/customer-experience-synthetic";
import { reconcileCustomerExperience, type ExperienceReceipt } from "../src/learning/customer-experience";
import { renderCustomerExperience } from "../scripts/render-customer-experience";

const report = () => reconcileCustomerExperience(fixture);
const match = (numerator: number, denominator: number) => ({
  numerator, denominator, ratio: denominator ? numerator / denominator : null,
});
const addReceipt = (receipt: ExperienceReceipt) => reconcileCustomerExperience({
  ...fixture, receipts: [...fixture.receipts, receipt],
});

it("将十组合成证据逐案加总为人工预期的七组分子分母", () => {
  const result = report();
  expect(result.synthetic).toBe(true);
  expect(result.cases).toHaveLength(10);
  expect(result.totals).toMatchObject({
    needCoverage: match(8, 10), timelyResponse: match(2, 4), timelyPromise: match(2, 4),
    feedbackRead: match(2, 5), invitationDelivery: match(4, 6), invitedRating: match(2, 4), unsolicitedRatings: 1,
  });
  expect(result.totals.needs.find(row => row.label === "materials")).toMatchObject({
    cases: match(3, 8), demands: 3, followUps: 1, reopens: 1,
  });
  expect(result.totals.dimensions).toEqual([
    { label: "关怀", valid: 3, sum: 12, mean: 4 }, { label: "掌控感", valid: 3, sum: 12, mean: 4 },
    { label: "速度", valid: 3, sum: 10, mean: 10 / 3 }, { label: "便捷", valid: 3, sum: 13, mean: 13 / 3 },
  ]);
  expect(result.cases.filter(row => row.needObservation.length).map(row => row.id))
    .toEqual(["SYN-01", "SYN-02", "SYN-03", "SYN-04", "SYN-05", "SYN-06", "SYN-07", "SYN-08"]);
  expect(result.cases.filter(row => row.feedback.some(proof => proof.read)).map(row => row.id)).toEqual(["SYN-01", "SYN-05"]);
  expect(result.cases.filter(row => row.rating?.invitation).map(row => row.id)).toEqual(["SYN-01", "SYN-04"]);
  expect(result.cases.find(row => row.id === "SYN-04")?.needs).toEqual([]);
  expect(result.cases.find(row => row.id === "SYN-09")?.missing.customerObservation).toBe(true);
});

it("截止后才收到的消息、已读和评分只进入后续快照", () => {
  const before = report();
  const after = reconcileCustomerExperience({ ...fixture, asOf: fixture.asOf + 1 });
  expect(before.cases[6].missing.customerRead).toEqual(["合成发送-07"]);
  expect(before.cases[7].missing.invitedRating).toBe(true);
  expect(after.cases[6].missing.customerRead).toEqual([]);
  expect(after.cases[7].missing.invitedRating).toBe(false);
  expect(after.totals).toMatchObject({ needCoverage: match(9, 10), feedbackRead: match(3, 5), invitedRating: match(3, 4) });
});

it("同一份完整日志可回看早期截止，未来办理和承诺不会回填", () => {
  const early = reconcileCustomerExperience({ ...fixture, asOf: 70_000 });
  expect(early.cases[1].service.firstReplyAt).toBeNull();
  expect(early.cases[1].service.promises[0]).toMatchObject({ dueAt: 70_000, sentAt: null, eligible: true, onTime: false });
  expect(early.cases[3].service.promises).toEqual([]);
  expect(early.cases[6].service.requestedAt).toBeNull();
  const extended = fixture.cases.map(row => row.id === "SYN-07" ? {
    ...row,
    events: [...row.events, { key: "humanClaim", at: 182_000 }, { key: "humanReply", at: 183_000 }],
    escalations: [{ seconds: 30 as const, target: "替班理赔顾问", at: 190_000 }],
  } : row);
  expect(reconcileCustomerExperience({ ...fixture, cases: extended })).toEqual(report());
});

it("重复回执不增加分子，重用编号但内容冲突时拒绝复算", () => {
  const receipt = fixture.receipts[5];
  expect(addReceipt({ ...receipt })).toEqual(report());
  expect(addReceipt({ ...receipt, id: "重复确认-01", at: receipt.at + 1 })).toEqual(report());
  expect(() => addReceipt({ ...receipt, at: receipt.at + 2 })).toThrow("回执重复且内容冲突");
});

it("拒绝串批、跨案关联、先读后发送、无合格触达的评分", () => {
  const valid = fixture.receipts[5];
  expect(() => addReceipt({ ...valid, batch: "其他合成批次", id: "示例串批" })).toThrow("批次或案件错配");
  expect(() => addReceipt({ ...valid, caseId: "SYN-09", id: "示例串案" })).toThrow("没有同案的发送");
  expect(() => addReceipt({ ...valid, at: 59_999, id: "示例提前已读" })).toThrow("没有同案的发送");
  expect(() => addReceipt({ ...valid, kind: "survey_delivered", reference: "无资格", id: "示例提前邀评" }))
    .toThrow("没有同案的邀评资格");
  expect(() => addReceipt({ ...valid, kind: "rating", caseId: "SYN-10", scores: [5, 5, 5, 5], invitation: "合成触达-1", id: "示例提前评分" }))
    .toThrow("没有同案的邀评触达");
  expect(() => addReceipt({ ...valid, kind: "rating", caseId: "SYN-10", scores: [4, 6, 4, 4], id: "示例评分异常" }))
    .toThrow("四项体验评分无效");
  expect(() => reconcileCustomerExperience({ ...fixture, observations: [...fixture.observations, {
    batch: "合成外批", caseId: "SYN-09", eventId: "外批消息", kind: "message", at: 10_000, text: "还要补传哪些资料？",
  }] })).toThrow("需求观测未匹配本批");
});

it("零分母保持空值，离线入口可重复运行并且输出不含消息原文", () => {
  const empty = reconcileCustomerExperience({ ...fixture, cases: [], observations: [], receipts: [] });
  expect(empty.totals).toMatchObject({
    needCoverage: match(0, 0), feedbackRead: match(0, 0), invitationDelivery: match(0, 0), invitedRating: match(0, 0),
  });
  expect(empty.totals.dimensions.every(row => row.valid === 0 && row.mean === null)).toBe(true);
  const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/reconcile-customer-experience.ts"], { encoding: "utf8" });
  expect(JSON.parse(output)).toEqual(report());
  expect(output).not.toContain("进度怎么样，还缺哪些资料？");
});

it("看板复用同一十案报表，展示缺失状态及区分自评和触达后评分", () => {
  const preview = execFileSync(process.execPath, ["--import", "tsx", "scripts/reconcile-customer-experience.ts", "--html"], { encoding: "utf8" });
  expect((preview.match(/<details>/g) ?? []).length).toBe(10);
  expect(preview).toContain("实时经理数据未接入");
  expect(preview).toContain("已触达，暂无关联评分");
  expect(preview).toContain("暂无逐条已读回执");
  expect(preview).toContain("另有 1 份自主评分");
  expect(preview).toContain("补传材料 · 3/8 · 37.5%");
  expect(preview).toContain("合成发送-01 · 60 秒；客户已读 合成已读-01 · 60.001 秒");
  expect(preview).not.toContain("进度怎么样，还缺哪些资料？");
  const empty = reconcileCustomerExperience({ ...fixture, batch: '<img src="https://fixture.invalid">', cases: [], observations: [], receipts: [] });
  const page = renderCustomerExperience(empty);
  expect(page).toContain("0/0 · 暂无分母");
  expect(page).toContain("&lt;img");
  expect(page).not.toContain("<img");
});
