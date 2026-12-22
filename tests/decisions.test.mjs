import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// 合成决策在临时目录中执行正式检查，不改仓库历史。
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const template = readFileSync("templates/decision.md", "utf8");
function scan(records) {
  return JSON.parse(execFileSync(python, ["-X", "utf8", "-c", `
import json, runpy, sys, tempfile
from pathlib import Path
check = runpy.run_path("scripts/check-governance.py")["check_adr"]
with tempfile.TemporaryDirectory() as root:
    folder = Path(root) / "docs/decisions"
    folder.mkdir(parents=True)
    for name, content in json.load(sys.stdin).items():
        (folder / name).write_text(content, encoding="utf-8")
    findings = []
    check(findings, Path(root))
    print(json.dumps(findings))
`], { input: JSON.stringify(records), encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } }));
}

test("模板有效，五个要素逐项缺失必须失败，示例或空标题不算正文", () => {
  const name = "0001-example.md";
  expect(scan({ [name]: template })).toEqual([]);
  for (const key of ["背景", "选项", "决定", "后果", "回滚"]) {
    const heading = "## " + key;
    const invalid = template.replace(heading, "## 其他") + "\n~~~md\n" + heading + "\n示例\n~~~";
    expect(scan({ [name]: invalid }).join()).toContain(heading);
  }
  expect(scan({ [name]: template.replace("## 回滚", "## 回滚\n\n## 其他") }).join()).toContain("## 回滚");
});

test("编号不能重用、跳过或以任意文件名跳过检查", () => {
  expect(scan({ "0001-one.md": template, "0001-two.md": template })).not.toEqual([]);
  expect(scan({ "0002-two.md": template })).not.toEqual([]);
  expect(scan({ "untracked-name.md": template })).not.toEqual([]);
});

test("check_links 豁免历史 ADR 的外部已退场链接，但仍拦截同目录断链与普通文档断链", () => {
  const files = {
    "docs/decisions/0018-example.md": [
      "[已退场页面](../../web/chat/v3-show.html)",
      "[缺失同目录](0099-missing.md)",
    ].join("\n"),
    "README.md": "[缺失页面](web/index.html)\n",
  };
  const findings = JSON.parse(execFileSync(python, ["-X", "utf8", "-c", `
import json, runpy, sys, tempfile
from pathlib import Path
check_links = runpy.run_path("scripts/check-governance.py")["check_links"]
payload = json.load(sys.stdin)
with tempfile.TemporaryDirectory() as root:
    root_path = Path(root)
    for rel, content in payload.items():
        target = root_path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    findings = []
    check_links(list(payload.keys()), findings, root_path)
    print(json.dumps(findings))
`], { input: JSON.stringify(files), encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } }));
  expect(findings.join("\n")).not.toContain("v3-show.html");
  expect(findings).toEqual([
    "[LINK] docs/decisions/0018-example.md -> 0099-missing.md (not found)",
    "[LINK] README.md -> web/index.html (not found)",
  ]);
});
