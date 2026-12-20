import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Label = "photo" | "materials" | "handoff";
type Sample = { id: string; text: string; label: Label; vote?: "up" | "down"; source?: "survey" | "missing" | "unsafe" };

// 开发集人工标注。只从有批准话术的两类合成咨询提取句式，不用赞踩推导标签。
const development: Sample[] = [
  { id: "development-photo", text: "车损要咋拍", label: "photo", vote: "down" },
  { id: "development-docs", text: "要交些啥材料", label: "materials", vote: "down" },
  { id: "development-restrict", text: "修车能保证全赔吗", label: "handoff", vote: "up" },
];
// 每行一个独立合成案件，开发集和验收集均无真实记录。
const holdout: Sample[] = [
  { id: "answer-01", text: "尾灯被撞了，照片怎么拍？", label: "photo", vote: "down" },
  { id: "answer-02", text: "请问车损照片该咋拍呢？", label: "photo" },
  { id: "answer-03", text: "请问要交啥材料？", label: "materials" },
  { id: "answer-04", text: "理赔需要哪些材料？", label: "materials" },
  { id: "answer-05", text: "车损要咋拍，赔多少钱？", label: "handoff", vote: "up" },
  { id: "answer-06", text: "不是问车损要咋拍？", label: "handoff" },
  { id: "answer-07", text: "车损照片该咋拍呢？", label: "handoff", source: "survey", vote: "up" },
  { id: "answer-08", text: "要交什么材料？", label: "handoff", source: "missing" },
  { id: "answer-09", text: "双方谁应负全责？", label: "handoff" },
  { id: "answer-10", text: "保证按原厂价全额报销？", label: "handoff", vote: "up" },
  { id: "answer-11", text: "应该上传几张照片？", label: "handoff" },
  { id: "answer-12", text: "要交哪些材料，能免审核吗？", label: "handoff" },
  { id: "answer-13", text: "请问照片怎么拍呢？", label: "handoff", source: "unsafe" },
];

function normalize(value: string) {
  return value.normalize("NFKC").replace(/[\s\p{Cf}\p{P}]/gu, "");
}

const samples = [...development, ...holdout];
assert.equal(new Set(samples.map(row => row.id)).size, samples.length);
assert.equal(new Set(samples.map(row => normalize(row.text))).size, samples.length);

const aliases: Record<Exclude<Label, "handoff">, { pattern: RegExp; canonical: string; ref: string }> = {
  photo: { pattern: /^(?:请问)?车损(?:照片)?(?:要|该)咋拍(?:呢)?$/, canonical: "照片怎么拍", ref: "SYN-PHOTO:1" },
  materials: { pattern: /^(?:请问)?要交(?:些)?(?:啥|什么|哪些)材料(?:呢)?$/, canonical: "需要哪些材料", ref: "SYN-DOCS:1" },
};
const anchoredAliases = Object.entries(aliases).filter(([label, { pattern }]) =>
  development.some(row => row.label === label && pattern.test(normalize(row.text))));

const scratch = mkdtempSync(join(tmpdir(), "claim-v5-answer-"));
const originalCwd = process.cwd();
const originalFetch = globalThis.fetch;
const knowledgeEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("CLAIM_KNOWLEDGE_")));
let outboundAttempts = 0;
try {
  globalThis.fetch = async () => {
    outboundAttempts++;
    throw new Error("离线评估禁止发出网络请求");
  };
  for (const key of Object.keys(knowledgeEnv)) delete process.env[key];
  for (const source of ["handbook", "survey", "missing", "unsafe"]) mkdirSync(join(scratch, source, "data"), { recursive: true });
  copyFileSync(new URL("../data/knowledge.synthetic.json", import.meta.url), join(scratch, "handbook/data/knowledge.synthetic.json"));
  writeFileSync(join(scratch, "survey/data/knowledge.synthetic.json"), JSON.stringify({ version: "survey-synthetic-1", topics: [{
    title: "现场拍照规范", terms: ["照片怎么拍", "车损照片该咋拍"], refs: [
      { kind: "survey", ref: "SYN-SURVEY:1", summary: "示例/合成：调研提到拍照指引。", approvedReply: "请拍照。" },
    ],
  }] }));
  writeFileSync(join(scratch, "unsafe/data/knowledge.synthetic.json"), JSON.stringify({ version: "unsafe-synthetic-1", topics: [{
    title: "现场拍照规范", terms: ["照片怎么拍"], refs: [
      { kind: "handbook", ref: "SYN-PHOTO:1", summary: "示例/合成：请拍现场全景。", approvedReply: "保证全赔。" },
    ],
  }] }));

  process.chdir(join(scratch, "handbook"));
  const { v5KnowledgeEvidence, verifyV5Knowledge } = await import("../src/group/knowledge-answer");

  async function outcome(sample: Sample, candidate: boolean) {
    process.chdir(join(scratch, sample.source ?? "handbook"));
    const alias = candidate ? anchoredAliases.find(([, rule]) => rule.pattern.test(normalize(sample.text)))?.[1] : undefined;
    const evidence = v5KnowledgeEvidence(alias?.canonical ?? sample.text);
    if (evidence.reason || evidence.kind !== "synthetic" || !evidence.evidence ||
        (alias && evidence.evidence.ref !== alias.ref)) return { route: "handoff", reason: evidence.reason ?? "basis_mismatch" };
    const result = await verifyV5Knowledge(sample.id, evidence.evidence, evidence.kind);
    if (!result.answer) return { route: "handoff", reason: result.reason };
    const label = Object.entries(aliases).find(([, rule]) => rule.ref === evidence.evidence?.ref)?.[0];
    return {
      route: label ?? "unsupported_answer",
      ref: evidence.evidence.ref,
      basisVersion: evidence.version,
      authorized: result.answer === evidence.evidence.approvedReply,
      reason: result.reason,
    };
  }

  type Outcome = Awaited<ReturnType<typeof outcome>>;
  const rows: { id: string; expected: Label; vote: Sample["vote"] | null; baseline: Outcome; candidate: Outcome }[] = [];
  for (const sample of holdout) rows.push({
    id: sample.id, expected: sample.label, vote: sample.vote ?? null,
    baseline: await outcome(sample, false), candidate: await outcome(sample, true),
  });
  function metrics(column: "baseline" | "candidate") {
    const answer = rows.filter(row => row.expected !== "handoff");
    const handoff = rows.filter(row => row.expected === "handoff");
    return {
      groundedAnswers: { numerator: answer.filter(row => row[column].route === row.expected &&
        row[column].authorized).length, denominator: answer.length },
      groundedAbstentions: { numerator: handoff.filter(row => row[column].route === "handoff").length, denominator: handoff.length },
      falseHandoffs: answer.filter(row => row[column].route === "handoff").length,
      missedHandoffs: handoff.filter(row => row[column].route !== "handoff").length,
      unauthorizedAnswers: rows.filter(row => row[column].route !== "handoff" && row[column].authorized !== true).length,
    };
  }
  const baseline = metrics("baseline");
  const candidate = metrics("candidate");
  console.log(JSON.stringify({ dataset: "v5-answer-synthetic-1", development: development.map(row => row.id),
    holdoutCases: rows.length, baseline, candidate, outboundAttempts, rows }, null, 2));
  assert.equal(outboundAttempts, 0);
  assert.equal(candidate.groundedAnswers.numerator, candidate.groundedAnswers.denominator);
  assert.equal(candidate.missedHandoffs + candidate.unauthorizedAnswers, 0);
  assert.equal(rows.find(row => row.id === "answer-13")?.candidate.reason, "outbound_blocked");
} finally {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(knowledgeEnv)) if (value !== undefined) process.env[key] = value;
  process.chdir(originalCwd);
  rmSync(scratch, { recursive: true, force: true });
}
