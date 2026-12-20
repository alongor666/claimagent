#!/usr/bin/env node
// WorkBuddy Skill 薄启动器：自动解析软链真实仓根，转发至 scripts/demo-v4-single-case.mjs。
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const selfPath = realpathSync(fileURLToPath(import.meta.url));
const repoRoot = join(dirname(selfPath), "..", "..", "..", "..");
const targetScript = join(repoRoot, "scripts", "demo-v4-single-case.mjs");

const child = spawn(process.execPath, [targetScript, ...process.argv.slice(2)], {
  cwd: repoRoot,
  stdio: "inherit",
});
child.on("exit", code => process.exit(code ?? 1));
child.on("error", error => {
  console.error("启动 V4 单案演示脚本失败：", error.message);
  process.exit(1);
});
