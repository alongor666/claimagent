import { expect, test } from "vitest";
import { checkPolicy, inspect } from "../scripts/pr-policy.mjs";

// 示例/合成变更。仅检查增量规则，独立审批由只读验收工具另核。
const base = { title: "", body: "", messages: "", accepted: ["0001"] };
const marker = "[policy-override]";
const check = (path, before, after, metadata) =>
  checkPolicy({ ...base, ...metadata, changes: [{ path, before, after }] });

test("冻结标记只能来自标题或提交信息，普通修改无需标记", () => {
  for (const path of ["AGENTS.md", "docs/governance/rules.md", "scripts/check-sanitization.py"]) {
    expect(check(path, "old", "new", { body: marker })).toHaveLength(1);
    expect(check(path, "old", "new", { title: marker })).toEqual([]);
    expect(check(path, "old", "new", { messages: marker })).toEqual([]);
  }
  expect(check("web/app.js", "", "example")).toEqual([]);
});

test("决策记录允许新增，禁止修改和删除；索引可插入新条目", () => {
  const path = "docs/decisions/0001-example.md";
  expect(check(path, undefined, "new")).toEqual([]);
  expect(check(path, "old", "new")).toHaveLength(1);
  expect(check(path, "old", undefined)).toHaveLength(1);
  expect(check("docs/decisions/README.md", "a\nb", "a\nnew\nb")).toEqual([]);
  expect(check("docs/decisions/README.md", "a\nb", "b\na")).toHaveLength(1);
});

test("仅逻辑变更不触发阈值校验；实际阈值差异同时要求授权标记和已采纳的决策引用", () => {
  const path = "src/rules/engine.ts";
  const original = "export const THRESHOLDS = { sample: 1 } as const;";
  const next = original.replace("1", "2");
  expect(check(path, original, original + "\n// example")).toEqual([]);
  expect(check(path, original, next)).toHaveLength(2);
  expect(check(path, original, next, { title: marker, body: "ADR 9999" })).toHaveLength(1);
  expect(check(path, original, next, { title: marker, body: "ADR 0001" })).toEqual([]);
  expect(check(path, original, undefined)).toHaveLength(2);
});

test("缺少完整提交时拒绝比较", () => {
  expect(() => inspect({ base: { sha: "abc" }, head: { sha: "abc" } })).toThrow("提交号无效");
});
