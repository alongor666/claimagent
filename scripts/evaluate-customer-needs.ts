import { readFileSync } from "node:fs";
import {
  customerNeeds, identifyCustomerNeeds, projectCustomerNeeds, type CustomerNeed, type NeedObservation,
} from "../src/learning/customer-needs";

type Expected = ReturnType<typeof identifyCustomerNeeds>;
type Fixture = { id: string; text: string; labels: CustomerNeed[]; risks: Expected["risks"] };

// 只读取仓内固定的合成标注集。输出不携带消息文本。
const cases: Fixture[] = JSON.parse(readFileSync(new URL("./fixtures/customer-needs-synthetic.json", import.meta.url), "utf8"));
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
  dataset: "合成手工标注基线",
  samples: cases.length,
  labels,
  exactMatches: ratio(cases.length - mismatches.length, cases.length),
  riskRecall: ratio(riskTotal - riskMisses.length, riskTotal), riskMisses, falseRiskFlags,
  manualReview: ratio(compared.filter(row => row.got.reviewRequired).length, cases.length),
  abstention: ratio(abstained.length, cases.length), mismatches,
  sampleProjection: projectCustomerNeeds(demonstration, 4),
}, null, 2));

if (cases.length < 20 || riskTotal === 0 || riskMisses.length || falseRiskFlags.length || mismatches.length) {
  process.exitCode = 1;
}
