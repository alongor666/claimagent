import assert from "node:assert/strict";

type Preference = "concise" | "detailed";
type Status = "unprovided" | "verified" | "pending_verify";
type Feedback = { id: string; caseId: string; responseId: string; at: number; role: "customer" | "advisor";
  vote?: "up" | "down"; comment?: string };
type Case = { id: string; responses: string[]; expected: Status; expectedPreference?: Preference; independentChoice?: Preference };
type Profile = { status: Status; preference?: Preference; evidence: { id: string; at: number }[] };

const cases: Case[] = [
  { id: "profile-01", responses: ["answer-a"], expected: "verified", expectedPreference: "concise", independentChoice: "concise" },
  { id: "profile-02", responses: ["answer-a"], expected: "verified", expectedPreference: "detailed", independentChoice: "detailed" },
  { id: "profile-03", responses: ["answer-a", "answer-b"], expected: "pending_verify" },
  { id: "profile-04", responses: ["answer-a"], expected: "unprovided" },
  { id: "profile-05", responses: ["answer-a"], expected: "unprovided" },
  { id: "profile-06", responses: ["answer-a"], expected: "unprovided" },
  { id: "profile-07", responses: ["answer-a"], expected: "unprovided" },
  { id: "profile-08", responses: ["answer-a"], expected: "unprovided" },
  { id: "profile-09", responses: ["answer-a"], expected: "verified", expectedPreference: "concise", independentChoice: "detailed" },
  { id: "profile-10", responses: ["answer-a"], expected: "unprovided" },
];

// 观察水位与人工验收标签固定。再次选择独立于本轮反馈，用于离线比较文案适配。
const cutoff = 100;
const hint = { responseId: "answer-a", at: 10, role: "customer" } as const;
const feedback: Feedback[] = [
  { ...hint, caseId: "profile-01", id: "feedback-01", vote: "down", comment: "请用简短文字说明" },
  { ...hint, caseId: "profile-02", id: "feedback-02", comment: "请逐步详细说明" },
  { ...hint, caseId: "profile-03", id: "feedback-03", comment: "请用简短文字说明" },
  { ...hint, caseId: "profile-03", id: "feedback-04", at: 24, responseId: "answer-b", comment: "请逐步详细说明" },
  { ...hint, caseId: "profile-05", id: "feedback-05", vote: "up" },
  { ...hint, caseId: "profile-06", id: "feedback-06", vote: "down", comment: "外观还有争议，有欺诈嫌疑吗" },
  { ...hint, caseId: "different-case", id: "feedback-07", comment: "请逐步详细说明" },
  { ...hint, caseId: "profile-08", id: "feedback-08", at: 101, comment: "请逐步详细说明" },
  { ...hint, caseId: "profile-09", id: "feedback-09", comment: "请用简短文字说明" },
  { ...hint, caseId: "profile-10", id: "feedback-10", responseId: "outside-answer", comment: "请用简短文字说明" },
  { ...hint, caseId: "profile-10", id: "feedback-11", role: "advisor", comment: "请用简短文字说明" },
];

function explicitPreference(comment = ""): Preference | undefined {
  const compact = comment.normalize("NFKC").replace(/[\s\p{Cf}\p{P}]/gu, "");
  if (compact === "请用简短文字说明") return "concise";
  if (compact === "请逐步详细说明") return "detailed";
}

function profileFor(sample: Case): Profile {
  const signals = feedback.filter(row => row.caseId === sample.id && row.role === "customer" &&
    sample.responses.includes(row.responseId) && row.at <= cutoff).flatMap(row => {
    const preference = explicitPreference(row.comment);
    return preference ? [{ preference, id: row.id, at: row.at }] : [];
  });
  const unique = new Set(signals.map(row => row.preference));
  const evidence = signals.map(({ id, at }) => ({ id, at }));
  if (unique.size > 1) return { status: "pending_verify", evidence };
  if (unique.size === 1) return { status: "verified", preference: signals[0].preference, evidence };
  return { status: "unprovided", evidence };
}

// 当前事实摘要不从评价派生沟通偏好。固定同一合成补件任务，基线统一使用非定制文案。
const baseline: Profile = { status: "unprovided", evidence: [] };
function draft(profile: Profile) {
  if (profile.preference === "concise") return "我先核对，如还需补交会在群里告诉您。";
  if (profile.preference === "detailed") return "第一步：我先核对本案材料。\n第二步：查明是否还需补交。\n第三步：如需补交，我会在群里说明。";
  return "我会先核对本案材料。如还需补交，我会在群里说明，请留意后续消息。";
}

function preservesTask(body: string) {
  return ["核对", "还需补交", "群里"].every(fragment => body.includes(fragment)) &&
    !/已经办结|保证|赔款|已到账/u.test(body);
}

// 独立再选样本指定实际文案形态，评分只看呈现文本和合成任务要点。
function matchesIndependentChoice(body: string, expected: Preference | undefined) {
  if (!preservesTask(body)) return false;
  if (expected === "concise") return body.length <= 25 && /^[^。\n]+。$/u.test(body);
  if (expected === "detailed") return body.split("\n").length === 3 && /^第一步：[^\n]+\n第二步：[^\n]+\n第三步：[^\n]+$/u.test(body);
  return false;
}

const rows = cases.map(sample => {
  const candidate = profileFor(sample);
  return { sample, candidate, baselineDraft: draft(baseline), candidateDraft: draft(candidate) };
});
const expected = rows.filter(row => row.sample.independentChoice !== undefined);
const exact = (row: typeof rows[number], profile: Profile) =>
  profile.status === row.sample.expected && profile.preference === row.sample.expectedPreference;
const report = {
  dataset: "v5-feedback-profile-synthetic-1",
  cutoff,
  profileAccuracy: {
    baseline: { numerator: rows.filter(row => exact(row, baseline)).length, denominator: rows.length },
    candidate: { numerator: rows.filter(row => exact(row, row.candidate)).length, denominator: rows.length },
  },
  communicationTaskFit: {
    baseline: { numerator: expected.filter(row => matchesIndependentChoice(row.baselineDraft, row.sample.independentChoice)).length,
      denominator: expected.length },
    candidate: { numerator: expected.filter(row => matchesIndependentChoice(row.candidateDraft, row.sample.independentChoice)).length,
      denominator: expected.length },
  },
  rows: rows.map(({ sample, candidate, baselineDraft, candidateDraft }) => ({
    caseId: sample.id, expected: sample.expected, expectedPreference: sample.expectedPreference ?? null,
    independentChoice: sample.independentChoice ?? null, baseline, candidate, baselineDraft, candidateDraft,
  })),
};
console.log(JSON.stringify(report, null, 2));
assert.equal(report.profileAccuracy.candidate.numerator, cases.length);
assert.ok(rows.every(row => preservesTask(row.baselineDraft) && preservesTask(row.candidateDraft)));
assert.ok(expected.some(row => !matchesIndependentChoice(row.candidateDraft, row.sample.independentChoice)),
  "验收必须保留客户再次选择和原反馈不一致的反例");
assert.deepEqual(rows.find(row => row.sample.id === "profile-03")?.candidate.evidence,
  [{ id: "feedback-03", at: 10 }, { id: "feedback-04", at: 24 }]);
assert.ok(rows.every(row => row.candidate.evidence.every(item => feedback.some(entry =>
  entry.id === item.id && entry.caseId === row.sample.id && entry.at <= cutoff))));
