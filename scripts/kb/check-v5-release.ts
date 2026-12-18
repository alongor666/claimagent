import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 仅接受脚本内固定的合成样本。所有知识文件均在临时目录构造。
assert.equal(process.argv.length, 2, "合成验收不接受外部资料");
const cwd = process.cwd();
const scratch = mkdtempSync(join(tmpdir(), "claim-v5-kb-release-"));
const title = "现场拍照规范";
const version = "synthetic-release-1";
const handbook = { kind: "handbook", ref: "SYN-RELEASE:PHOTO", summary: "示例/合成：拍摄模拟车辆全景并补充车损局部照片。",
  approvedReply: "请先拍模拟车辆全景,再拍受损部位近照。" };
const library = { version, topics: [{ title, terms: ["照片怎么拍"], refs: [handbook] }] };
const rows = [
  { id: "approved", source: library, expected: "deterministic_handbook" },
  { id: "survey-only", source: { ...library, topics: [{ ...library.topics[0],
    refs: [{ ...handbook, kind: "survey" }] }] }, expected: "survey_only" },
  { id: "unapproved-topic", source: library, expected: "policy_restricted" },
  { id: "missing-version", source: { topics: library.topics }, expected: "broken_local" },
  { id: "wrong-source", source: { ...library, topics: [{ ...library.topics[0],
    refs: [{ ...handbook, kind: "unsupported" }] }] }, expected: "broken_local" },
  { id: "unsafe-reply", source: { ...library, topics: [{ ...library.topics[0],
    refs: [{ ...handbook, approvedReply: "保证全赔。" }] }] }, expected: "outbound_blocked" },
];

try {
  const data = join(scratch, "data");
  mkdirSync(data);
  process.chdir(scratch);
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("CLAIM_KNOWLEDGE_")) delete process.env[key];
  }
  process.env.CLAIM_KNOWLEDGE_DETERMINISTIC_AUTO = "1";
  let outboundAttempts = 0;
  globalThis.fetch = async () => {
    outboundAttempts++;
    throw new Error("合成验收禁止联网");
  };
  const { v5KnowledgeEvidence, verifyV5Knowledge } = await import("../../src/group/knowledge-answer");
  const local = join(data, "knowledge.local.json");
  // 本地候选损坏时，即使合成备用库有可答条目也不能放行。
  writeFileSync(join(data, "knowledge.synthetic.json"), JSON.stringify(library));
  for (const row of rows) {
    writeFileSync(local, JSON.stringify(row.source));
    process.env.CLAIM_KNOWLEDGE_AUTO_TOPICS = row.id === "unapproved-topic" ? "" : title;
    const result = v5KnowledgeEvidence("照片怎么拍？");
    const checked = !result.reason && result.evidence && result.kind === "local"
      ? await verifyV5Knowledge(row.id, result.evidence, result.kind)
      : { reason: result.reason };
    assert.equal(checked.reason, row.expected, row.id);
    if (row.id === "approved") {
      assert.deepEqual([result.kind, result.version, result.evidence?.topic, result.evidence?.ref],
        ["local", version, title, handbook.ref]);
      assert.equal("answer" in checked && checked.answer, handbook.approvedReply);
    } else {
      assert.equal("answer" in checked, false, row.id);
    }
    console.log(JSON.stringify({ sample: row.id, source: result.kind, version: result.version ?? null,
      outcome: row.id === "approved" ? "answer" : "handoff_required", reason: checked.reason }));
  }
  assert.equal(outboundAttempts, 0);
  console.log("合成准答裁定 6/6，外发请求 0");
} finally {
  process.chdir(cwd);
  rmSync(scratch, { recursive: true, force: true });
}
