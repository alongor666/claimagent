#!/usr/bin/env node
// WorkBuddy Skill 薄启动器：按显式环境变量、软链仓根或当前工作目录解析 scripts/demo-v4-single-case.mjs。
import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TARGET_RELATIVE = join("scripts", "demo-v4-single-case.mjs");

/**
 * 解析 V4 单案演示脚本入口，支持显式仓库根目录、软链/仓内相对路径与当前工作目录回退。
 * 找不到可执行入口时 fail-closed 返回诊断信息，不猜测无关目录。
 */
export function resolveDemoEntry({
  selfPath = realpathSync(fileURLToPath(import.meta.url)),
  env = process.env,
  cwd = process.cwd(),
  hasFile = existsSync,
} = {}) {
  const checked = [];
  const envRoot = env?.CLAIMAGENT_REPO_ROOT?.trim();
  if (envRoot) {
    const repoRoot = resolve(envRoot);
    const targetScript = join(repoRoot, TARGET_RELATIVE);
    checked.push(targetScript);
    if (hasFile(targetScript)) {
      return { ok: true, source: "env", repoRoot, targetScript, checked };
    }
    return {
      ok: false,
      reason: `CLAIMAGENT_REPO_ROOT 指向的目录缺少 ${TARGET_RELATIVE}：${targetScript}`,
      checked,
      fallbackHint: "请将 CLAIMAGENT_REPO_ROOT 设为有效 ClaimAgent 仓库根目录，或直接在仓库根目录运行 node scripts/demo-v4-single-case.mjs --help。",
    };
  }

  const symlinkRoot = resolve(dirname(selfPath), "..", "..", "..", "..");
  const symlinkTarget = join(symlinkRoot, TARGET_RELATIVE);
  checked.push(symlinkTarget);
  if (hasFile(symlinkTarget)) {
    return { ok: true, source: "skill-repo", repoRoot: symlinkRoot, targetScript: symlinkTarget, checked };
  }

  const cwdRoot = resolve(cwd);
  const cwdTarget = join(cwdRoot, TARGET_RELATIVE);
  if (cwdTarget !== symlinkTarget) {
    checked.push(cwdTarget);
    if (hasFile(cwdTarget)) {
      return { ok: true, source: "cwd", repoRoot: cwdRoot, targetScript: cwdTarget, checked };
    }
  }

  return {
    ok: false,
    reason: `未找到 V4 单案演示主脚本（${TARGET_RELATIVE}），可能因技能目录未软链至仓库或当前目录不在 ClaimAgent 仓库内。`,
    checked,
    fallbackHint: "替代路径：设置 CLAIMAGENT_REPO_ROOT=<仓库路径> 后重跑，或在仓库根目录直接运行 node scripts/demo-v4-single-case.mjs --help。",
  };
}

function isCliEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isCliEntry()) {
  const resolved = resolveDemoEntry();
  if (!resolved.ok) {
    console.error(`[入口缺失] ${resolved.reason}`);
    console.error(`已检查路径：${resolved.checked.join(" | ")}`);
    console.error(resolved.fallbackHint);
    process.exit(2);
  }
  const child = spawn(process.execPath, [resolved.targetScript, ...process.argv.slice(2)], {
    cwd: resolved.repoRoot,
    stdio: "inherit",
  });
  child.on("exit", code => process.exit(code ?? 1));
  child.on("error", error => {
    console.error("启动 V4 单案演示脚本失败：", error.message);
    process.exit(1);
  });
}
