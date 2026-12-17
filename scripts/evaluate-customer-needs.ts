import { readFileSync } from "node:fs";
import {
  customerNeeds, identifyCustomerNeeds, projectCustomerNeeds, type CustomerNeed, type NeedObservation,
} from "../src/learning/customer-needs";

type Expected = ReturnType<typeof identifyCustomerNeeds>;
type Fixture = { id: string; text: string; labels: CustomerNeed[]; risks: Expected["risks"] };

const args = process.argv.slice(2);
const diagnostic = args.length === 1 && args[0] === "--diagnostic";
if (args.length > 0 && !diagnostic) {
  throw new Error("用法为 node --import tsx scripts/evaluate-customer-needs.ts [--diagnostic]");
}

// 两套固定样本均为合成数据，报告只返回标识、标签和计数。
const fixture = diagnostic ? "customer-needs-diagnostic.json" : "customer-needs-synthetic.json";
const cases: Fixture[] = JSON.parse(readFileSync(new URL(`./fixtures/${fixture}`, import.meta.url), "utf8"));
const compared = cases.map(expected => ({ expected, got: identifyCustomerNeeds(expected.text) }));
const ratio = (numerator: number, denominator: number) => ({
  numerator, denominator, ratio: denominator ? numerator / denominator : null,
});
const labels = customerNeeds.map(label => {
  const expected = compared.filter(row => row.expected.labels.includes(label)).length;
  const predicted = compared.filter(row => row.got.labels.includes(label));
  const correct = predicted.filter(row => row.expected.labels.includes(label)).length;
  return { label, precision: ratio(correct, predicted.length), recall: ratio(correct, expected) };
});
const riskTotal = compared.reduce((sum, row) => sum + row.expected.risks.length, 0);
const riskMisses = compared.flatMap(({ expected, got }) => expected.risks
  .filter(risk => !got.risks.includes(risk)).map(risk => ({ id: expected.id, risk })));
const falseRiskFlags = compared.flatMap(({ expected, got }) => got.risks
  .filter(risk => !expected.risks.includes(risk)).map(risk => ({ id: expected.id, risk })));
const abstained = compared.filter(row => row.got.labels.length === 0);
const mismatches = compared.filter(({ expected, got }) =>
  expected.labels.length !== got.labels.length || expected.labels.some(label => !got.labels.includes(label)),
).map(({ expected, got }) => ({ id: expected.id, expected: expected.labels, actual: got.labels }));

const sampleScope = { caseId: "合成案件一", eventId: "合成消息一", at: 1, kind: "message" } as const;
const demonstration: NeedObservation[] = [
  { ...sampleScope, text: "进度怎么样，还缺哪些资料？" },
  { ...sampleScope, eventId: "合成追问一", at: 2, text: "还需要哪些资料？" },
  { ...sampleScope, caseId: "合成案件二", text: "知道了，谢谢" },
  { ...sampleScope, eventId: "合成办结一", at: 3, kind: "resolved", label: "materials", openedBy: sampleScope.eventId },
  { ...sampleScope, eventId: "合成重开一", at: 4, kind: "reopened", label: "materials", openedBy: sampleScope.eventId },
];

console.log(JSON.stringify({
  dataset: diagnostic ? "合成口语与否定诊断" : "合成手工标注基线",
  samples: cases.length,
  labels,
  exactMatches: ratio(cases.length - mismatches.length, cases.length),
  riskRecall: ratio(riskTotal - riskMisses.length, riskTotal), riskMisses, falseRiskFlags,
  manualReview: ratio(compared.filter(row => row.got.reviewRequired).length, cases.length),
  abstention: ratio(abstained.length, cases.length), mismatches,
  ...(diagnostic ? {} : { sampleProjection: projectCustomerNeeds(demonstration, 4) }),
}, null, 2));

// 诊断用于定位错误，识别结果由报告中的指标和明细表达。
if (!diagnostic && (cases.length < 20 || riskTotal === 0 || riskMisses.length || falseRiskFlags.length || mismatches.length)) {
  process.exitCode = 1;
}
