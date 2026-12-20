import { readFileSync } from "node:fs";
import {
  customerNeeds,
  identifyCustomerNeeds,
  projectCustomerNeeds,
  type CustomerNeed,
  type NeedObservation,
} from "../src/learning/customer-needs";
import {
  SHADOW_CLASSIFIER_ID,
  SHADOW_PROMPT_SHA256,
  assertLoopbackEndpoint,
  classifyRisksWithLocalShadow,
  mergeShadowNeeds,
} from "../src/learning/shadow-risk-classifier";

type Expected = ReturnType<typeof identifyCustomerNeeds>;
type Fixture = { id: string; text: string; labels: CustomerNeed[]; risks: Expected["risks"] };

const USAGE =
  "用法为 node --import tsx scripts/evaluate-customer-needs.ts [--diagnostic] [--shadow-url http://127.0.0.1:PORT [--model-sha256 64位小写hex]]";

function parseArgs(argv: string[]) {
  let diagnostic = false;
  let shadowUrl: string | undefined;
  let modelSha256: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--diagnostic" && !diagnostic) {
      diagnostic = true;
    } else if (arg === "--shadow-url" && shadowUrl === undefined) {
      const value = argv[++i];
      if (!value) throw new Error(USAGE);
      shadowUrl = assertLoopbackEndpoint(value).origin;
    } else if (arg === "--model-sha256" && modelSha256 === undefined) {
      const value = argv[++i];
      if (!value || !/^[0-9a-f]{64}$/.test(value)) {
        throw new Error(`--model-sha256 必须是 64 位小写十六进制；${USAGE}`);
      }
      modelSha256 = value;
    } else {
      throw new Error(USAGE);
    }
  }
  if (modelSha256 && !shadowUrl) {
    throw new Error(`--model-sha256 须配合 --shadow-url 使用；${USAGE}`);
  }
  return { diagnostic, shadowUrl, modelSha256 };
}

const { diagnostic, shadowUrl, modelSha256 } = parseArgs(process.argv.slice(2));

// 两套固定样本均为合成数据，报告只返回标识、标签和计数。
const fixture = diagnostic ? "customer-needs-diagnostic.json" : "customer-needs-synthetic.json";
const cases: Fixture[] = JSON.parse(readFileSync(new URL(`./fixtures/${fixture}`, import.meta.url), "utf8"));
const ratio = (numerator: number, denominator: number) => ({
  numerator, denominator, ratio: denominator ? numerator / denominator : null,
});

async function main() {
  let invalid = 0;
  const compared: Array<{ expected: Fixture; got: Expected; failed?: string }> = [];
  if (shadowUrl) {
    for (const expected of cases) {
      try {
        const shadow = await classifyRisksWithLocalShadow(expected.text, { baseUrl: shadowUrl });
        compared.push({ expected, got: mergeShadowNeeds(expected.text, shadow) });
      } catch (error) {
        invalid++;
        compared.push({
          expected,
          got: { labels: [], risks: [], reviewRequired: true },
          failed: error instanceof Error ? error.name : "Error",
        });
      }
    }
  } else {
    for (const expected of cases) {
      compared.push({ expected, got: identifyCustomerNeeds(expected.text) });
    }
  }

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
  const mismatches = compared.filter(({ expected, got, failed }) =>
    Boolean(failed) ||
    expected.labels.length !== got.labels.length ||
    expected.labels.some(label => !got.labels.includes(label)),
  ).map(({ expected, got, failed }) => ({
    id: expected.id,
    expected: expected.labels,
    actual: failed ? null : got.labels,
    ...(failed ? { error: failed } : {}),
  }));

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
    ...(shadowUrl ? {
      invalid,
      provenance: {
        classifier: SHADOW_CLASSIFIER_ID,
        promptSha256: SHADOW_PROMPT_SHA256,
        ...(modelSha256 ? { modelSha256 } : {}),
      },
    } : {}),
    labels,
    exactMatches: ratio(cases.length - mismatches.length, cases.length),
    riskRecall: ratio(riskTotal - riskMisses.length, riskTotal), riskMisses, falseRiskFlags,
    manualReview: ratio(compared.filter(row => row.got.reviewRequired).length, cases.length),
    abstention: ratio(abstained.length, cases.length), mismatches,
    ...(diagnostic || shadowUrl ? {} : { sampleProjection: projectCustomerNeeds(demonstration, 4) }),
  }, null, 2));

  // 诊断用于定位错误，识别结果由报告中的指标和明细表达。
  if (invalid > 0 || (!diagnostic && (cases.length < 20 || riskTotal === 0 || riskMisses.length || falseRiskFlags.length || mismatches.length))) {
    process.exitCode = 1;
  }
}

await main();
