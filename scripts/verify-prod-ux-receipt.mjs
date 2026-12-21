#!/usr/bin/env node
// Validate a sanitized production/staging authenticated browser UX receipt (Schema v1).
// Zero external dependencies. Exit codes: 0 = PASS, 1 = BLOCKED, 2 = usage/IO error.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const ALLOWED_ENVS = new Set(["prod", "staging"]);
export const ALLOWED_ENGINES = new Set([
  "skydive",
  "codex-chrome-cdp",
  "orca-computer",
  "gemini-helium",
  "playwright-authenticated",
]);
export const REJECTED_ENGINES = new Set([
  "curl-only",
  "manual-user",
  "unverified",
  "static-check",
]);

const SHA40_RE = /^[a-f0-9]{40}$/;
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

// Built piecewise so this file never carries literal secret/path patterns.
const LOCAL_PATH_RE = new RegExp("/" + "Users" + "/[A-Za-z0-9._-]+/");
const SECRET_PATTERNS = [
  ["Cookie header", /\b(?:set-)?cookie\s*:/i],
  ["Authorization header", /\bauthorization\s*:/i],
  ["Bearer token", /\bbearer\s+[A-Za-z0-9._-]{8,}/i],
  ["API key", new RegExp("\\b(?:" + "sk" + "-[A-Za-z0-9]{16,}|" + "ghp" + "_[A-Za-z0-9]{16,}|" + "gho" + "_[A-Za-z0-9]{16,})")],
  ["Share token", new RegExp("(?:" + "share_" + "token=|shr-[A-Za-z0-9]{12,})")],
  ["WeCom webhook", new RegExp("qyapi\\.weixin\\.qq\\.com/cgi-bin/webhook/send\\?key=[0-9a-fA-F-]{12,}", "i")],
  ["Mainland mobile", /(?<!\d)1[3-9]\d{9}(?!\d)/],
];

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scanSanitization(rawText, errors) {
  if (LOCAL_PATH_RE.test(rawText)) {
    errors.push("脱敏失败：回执包含本机绝对用户路径");
  }
  for (const [label, pattern] of SECRET_PATTERNS) {
    if (pattern.test(rawText)) {
      errors.push(`脱敏失败：回执疑似包含敏感信息（${label}）`);
    }
  }
}

function validateRoute(route, index, errors) {
  const prefix = `routes[${index}]`;
  if (!isPlainObject(route)) {
    errors.push(`${prefix} 必须是对象`);
    return;
  }
  if (
    typeof route.path !== "string" ||
    !route.path.startsWith("/") ||
    route.path.startsWith("//") ||
    route.path.includes("://") ||
    /\s/.test(route.path)
  ) {
    errors.push(`${prefix}.path 必须是以单斜杠开头的相对路径，严禁包含协议或域名`);
  }
  if (route.httpStatus !== 200) {
    errors.push(`${prefix}.httpStatus 必须为 200（当前：${String(route.httpStatus)}）`);
  }
  if (route.consoleErrors !== 0) {
    errors.push(`${prefix}.consoleErrors 必须为 0（当前：${String(route.consoleErrors)}）`);
  }
  if (route.cspErrors !== 0) {
    errors.push(`${prefix}.cspErrors 必须为 0（当前：${String(route.cspErrors)}）`);
  }
  if (route.horizontalOverflow !== false) {
    errors.push(`${prefix}.horizontalOverflow 必须为 false（当前：${String(route.horizontalOverflow)}）`);
  }
  if (
    !Array.isArray(route.controlsChecked) ||
    route.controlsChecked.length === 0 ||
    route.controlsChecked.some((item) => typeof item !== "string" || item.trim() === "")
  ) {
    errors.push(`${prefix}.controlsChecked 必须为至少包含 1 项非空字符串的数组`);
  }
  if (route.verdict !== "PASS") {
    errors.push(`${prefix}.verdict 必须为 PASS（当前：${String(route.verdict)}）`);
  }
}

export function validateProdUxReceipt(receipt, rawText) {
  const errors = [];
  const textToScan = typeof rawText === "string" ? rawText : JSON.stringify(receipt ?? "");
  scanSanitization(textToScan, errors);

  if (!isPlainObject(receipt)) {
    errors.push("回执根节点必须是 JSON 对象");
    return { ok: false, errors };
  }

  if (receipt.schemaVersion !== 1) {
    errors.push(`schemaVersion 必须为 1（当前：${String(receipt.schemaVersion)}）`);
  }
  if (typeof receipt.commitSha !== "string" || !SHA40_RE.test(receipt.commitSha)) {
    errors.push("commitSha 必须为 40 位小写十六进制提交哈希");
  }
  if (typeof receipt.env !== "string" || !ALLOWED_ENVS.has(receipt.env)) {
    errors.push(`env 必须是 prod 或 staging（当前：${String(receipt.env)}）`);
  }
  if (typeof receipt.engine !== "string" || !ALLOWED_ENGINES.has(receipt.engine)) {
    const hint = typeof receipt.engine === "string" && REJECTED_ENGINES.has(receipt.engine)
      ? "（该引擎被明确禁止）"
      : "";
    errors.push(`engine 不在允许的真浏览器引擎白名单内：${String(receipt.engine)}${hint}`);
  }
  if (typeof receipt.seatRole !== "string" || receipt.seatRole.trim() === "") {
    errors.push("seatRole 必须为非空字符串");
  }
  if (
    typeof receipt.verifiedAt !== "string" ||
    !ISO_DATETIME_RE.test(receipt.verifiedAt) ||
    Number.isNaN(Date.parse(receipt.verifiedAt))
  ) {
    errors.push("verifiedAt 必须是合法的 ISO-8601 时间戳（含时区）");
  }
  if (receipt.userManualHandoff !== false) {
    errors.push("userManualHandoff 必须为 false（禁止把浏览器走查交由用户手工执行）");
  }
  if (receipt.tempTabClosed !== true) {
    errors.push("tempTabClosed 必须为 true（须关闭本次新开的临时验证标签页）");
  }
  if (receipt.noCredentialsRead !== true) {
    errors.push("noCredentialsRead 必须为 true（严禁读取或导出会话凭据/Cookie）");
  }
  if (!Array.isArray(receipt.blockingIssues) || receipt.blockingIssues.length !== 0) {
    errors.push("blockingIssues 必须为空数组 []");
  }
  if (!Array.isArray(receipt.routes) || receipt.routes.length === 0) {
    errors.push("routes 必须为非空数组");
  } else {
    receipt.routes.forEach((route, idx) => validateRoute(route, idx, errors));
  }

  return { ok: errors.length === 0, errors };
}

export function runCli(argv, io = { log: console.log, error: console.error }) {
  if (argv.length !== 1 || !argv[0] || argv[0] === "-h" || argv[0] === "--help") {
    io.error("用法：node scripts/verify-prod-ux-receipt.mjs <receipt.json>");
    return 2;
  }
  let rawText;
  let parsed;
  try {
    rawText = readFileSync(argv[0], "utf8");
  } catch (err) {
    io.error(`BLOCKED 无法读取回执文件：${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    io.error(`BLOCKED 回执 JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  const result = validateProdUxReceipt(parsed, rawText);
  if (result.ok) {
    io.log(`PASS 线上 UX 回执校验通过：env=${parsed.env} engine=${parsed.engine} routes=${parsed.routes.length} sha=${parsed.commitSha}`);
    return 0;
  }
  for (const message of result.errors) {
    io.error(`BLOCKED ${message}`);
  }
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCli(process.argv.slice(2));
}
