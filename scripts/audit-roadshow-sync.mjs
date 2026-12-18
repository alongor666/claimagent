#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const sections = ["development", "demo", "live", "recap", "bonus", "collateral"];
const roles = ["customer", "staff", "manager", "observer", "presenter", "system"];
const tracks = ["frame", "screenshot", "storyboard", "narration", "subtitle", "audio", "video", "acceptance"];
const checks = ["entry", "permission", "control", "steps", "case", "receipt", "timing", "media", "copy", "release", "usage"];
const verdict = { match: "一致", known: "已知演示差异", update: "待更新", missing: "缺少证据" };
const schema = "claimagent-roadshow-sync-v1";
const maxBytes = 2 * 1024 * 1024;
const maxArchivedBytes = 16 * 1024 * 1024;
const alias = /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/;
const hash = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const hex = (pattern, value) => typeof value === "string" && pattern.test(value);
const whole = value => Number.isSafeInteger(value) && value >= 0;
const list = (value, validate) => Array.isArray(value) && value.every(validate);
const id = value => typeof value === "string" && alias.test(value);
const timestamp = value => typeof value === "string" && iso.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.replace(/(?<!\.\d{3})Z$/, ".000Z");
const scalar = value => id(value) || whole(value) || typeof value === "boolean" ||
  (typeof value === "string" && (hash.test(value) || digest.test(value)));
const fact = value => scalar(value) || list(value, scalar);
const refs = value => list(value, id);
const hasFields = (value, fields) => record(value) && Object.keys(value).every(key => fields.includes(key));

function must(valid, field) {
  if (!valid) throw new Error(field + " 不符合脱敏证据格式");
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!record(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

const canonical = value => JSON.stringify(stable(value));
const same = (left, right) => canonical(left) === canonical(right);
const sha256 = value => createHash("sha256").update(canonical(value)).digest("hex");

function fromJson(text, limit = maxBytes) {
  must(Buffer.byteLength(text) <= limit, "输入大小");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("输入不是有效的证据 JSON");
  }
}

function validateMaterials(materials) {
  must(hasFields(materials, ["synthetic", "revision", "targetRevision", "media", "rows"]) &&
    materials.synthetic === true && hex(hash, materials.revision) && hex(hash, materials.targetRevision) &&
    list(materials.media, item => hasFields(item, ["id", "sha256"]) && id(item.id) && hex(digest, item.sha256)) &&
    Array.isArray(materials.rows) && materials.rows.length > 0, "候选材料");
  must(new Set(materials.media.map(item => item.id)).size === materials.media.length, "候选媒体编号唯一性");
  must(list(materials.rows, row => hasFields(row, ["id", "section", "screen", "path", "role", "caseId", "check",
    "feature", "kind", "expected", "assets", "refs", "exception"]) && id(row.id) && sections.includes(row.section) &&
    id(row.screen) && id(row.path) && roles.includes(row.role) && id(row.caseId) && checks.includes(row.check) &&
    (row.feature === undefined || id(row.feature)) &&
    ["runtime", "illustration", "snapshot"].includes(row.kind) && fact(row.expected) && refs(row.refs) && row.refs.length > 0 &&
    list(row.assets, item => hasFields(item, ["id", "track"]) && id(item.id) && tracks.includes(item.track)) &&
    (row.exception === undefined ||
      (hasFields(row.exception, ["actual", "until", "ref"]) && fact(row.exception.actual) &&
        timestamp(row.exception.until) && id(row.exception.ref)))), "逐屏材料");
  must(new Set(materials.rows.map(row => row.id)).size === materials.rows.length, "逐屏材料编号唯一性");
  must(materials.rows.every(row => row.check === "usage" ? row.kind === "snapshot" : row.kind !== "snapshot"), "统计材料口径");
  must(materials.rows.every(row => row.check !== "timing" || whole(row.expected)), "时长验收上限");
  must(materials.rows.filter(row => row.check === "media").every(row => hex(digest, row.expected)), "媒体预期摘要");
}

function validateUsage(usage) {
  must(hasFields(usage, ["start", "end", "devices", "sessions", "refs"]) && timestamp(usage.start) &&
    timestamp(usage.end) && Date.parse(usage.start) < Date.parse(usage.end) &&
    refs(usage.devices) && usage.devices.length > 0 && new Set(usage.devices).size === usage.devices.length &&
    refs(usage.refs) && usage.refs.length > 0 && list(usage.sessions, row =>
      hasFields(row, ["device", "tool", "session", "total", "cached", "observedAt"]) &&
      usage.devices.includes(row.device) && id(row.tool) && id(row.session) && whole(row.total) && whole(row.cached) &&
      row.cached <= row.total && timestamp(row.observedAt) && Date.parse(usage.start) <= Date.parse(row.observedAt) &&
      Date.parse(row.observedAt) < Date.parse(usage.end)), "去标识用量快照");
}

function validateDeployment(deployment) {
  const fields = ["synthetic", "environment", "status", "revisionStart", "revisionEnd", "observedAt",
    "refs", "features", "media", "rows", "usage", "stateStable"];
  must(hasFields(deployment, fields) && deployment.synthetic === true &&
    ["local-demo", "candidate-demo", "online-demo"].includes(deployment.environment) &&
    ["observed", "unavailable", "denied"].includes(deployment.status), "部署证据");
  if (deployment.status !== "observed") {
    must(hasFields(deployment, ["synthetic", "environment", "status"]), "缺失部署证据");
    return;
  }
  must(hex(hash, deployment.revisionStart) && hex(hash, deployment.revisionEnd) &&
    (deployment.stateStable === undefined || typeof deployment.stateStable === "boolean") &&
    timestamp(deployment.observedAt) && refs(deployment.refs) && deployment.refs.length > 0 &&
    record(deployment.features) && Object.entries(deployment.features).every(([key, value]) =>
      id(key) && (typeof value === "boolean" || value === null)) &&
    list(deployment.media, item => hasFields(item, ["id", "sha256", "refs"]) && id(item.id) &&
      hex(digest, item.sha256) && refs(item.refs) && item.refs.length > 0) &&
    list(deployment.rows, row => hasFields(row, ["id", "role", "caseId", "status", "value", "refs"]) &&
      id(row.id) && roles.includes(row.role) && id(row.caseId) &&
      ["observed", "denied", "unavailable"].includes(row.status) &&
      refs(row.refs) && (row.status === "observed" ? fact(row.value) && row.refs.length > 0 : row.value === undefined)),
  "部署版本、功能开关与逐路径回执");
  must(new Set(deployment.rows.map(row => row.id)).size === deployment.rows.length, "逐路径证据编号唯一性");
  must(new Set(deployment.media.map(item => item.id)).size === deployment.media.length, "部署媒体编号唯一性");
  if (deployment.usage !== undefined) validateUsage(deployment.usage);
}

function usageSummary(usage) {
  if (!usage) return { problem: "缺少去标识的来源快照" };
  const unique = new Map();
  for (const row of usage.sessions) {
    const key = JSON.stringify([row.device, row.tool, row.session]);
    if (unique.has(key) && !same(unique.get(key), row)) return { problem: "同设备、工具和会话记录冲突" };
    unique.set(key, row);
  }
  const rows = [...unique.values()];
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const cached = rows.reduce((sum, row) => sum + row.cached, 0);
  if (![total, cached].every(whole)) return { problem: "用量超出可复算精度" };
  return { start: usage.start, end: usage.end, total, cached, distinctSessions: rows.length,
    devices: usage.devices.filter(device => rows.some(row => row.device === device)).sort(),
    missingDevices: usage.devices.filter(device => !rows.some(row => row.device === device)).sort(),
    refs: usage.refs };
}

const result = (status, reason, observation, refs = []) => ({ status: verdict[status], reason, observation, refs });

function compare(row, deployment, versionValid, usage, installed, materials) {
  if (row.kind === "illustration") {
    return result("known", "材料已明确标注静态示意", null, row.refs);
  }
  if (row.kind === "snapshot") {
    if (usage.problem || usage.missingDevices.length) {
      return result("missing", usage.problem ?? "设备统计有覆盖缺口", usage, usage.refs);
    }
    const stamp = value => "t" + value.replace(/[-:.TZ]/g, "").slice(0, 14);
    const value = [stamp(usage.start), stamp(usage.end),
      ...usage.devices, usage.total, usage.cached];
    return result(same(row.expected, value) ? "match" : "update", "材料比对的是历史用量快照", usage, usage.refs);
  }
  if (!versionValid) {
    return result("missing", deployment.status === "denied" ? "部署证据无访问权限" : "部署版本缺失或核验期间版本、配置发生变化", null);
  }
  if (row.check === "release") {
    return result(same(row.expected, deployment.revisionStart) ? "match" : "update", "核对实际部署提交",
      deployment.revisionStart, deployment.refs);
  }
  if (row.feature !== undefined) {
    if (!Object.hasOwn(deployment.features, row.feature) || deployment.features[row.feature] === null) return result("missing", "功能开关未取证", null, deployment.refs);
    if (!deployment.features[row.feature]) return result("update", "功能未启用", false, deployment.refs);
  }
  if (row.check === "media") {
    const media = materials.media.filter(item => row.assets.some(asset => asset.id === item.id));
    const file = installed.get(media[0]?.id);
    if (media.length !== 1 || row.expected !== media[0].sha256 || !file) return result("missing", "未取得配套媒体摘要", null);
    return result(file.sha256 === media[0].sha256 ? "match" : "update", "核对媒体摘要", file.sha256, file.refs);
  }
  const observed = deployment.rows.find(item => item.id === row.id);
  if (!observed) return result("missing", "缺少本屏或本路径的独立观测", null);
  if (observed.status !== "observed") {
    return result("missing", observed.status === "denied" ? "该路径无访问权限" : "现场未取得回执", null, observed.refs);
  }
  if (observed.role !== row.role || observed.caseId !== row.caseId) {
    return result("missing", "角色或合成案不一致", null, observed.refs);
  }
  const timingMatch = row.check === "timing" && whole(row.expected) && whole(observed.value) && observed.value <= row.expected;
  if (timingMatch || same(row.expected, observed.value)) return result("match", "本次观测吻合", observed.value, observed.refs);
  if (row.exception && Date.parse(deployment.observedAt) <= Date.parse(row.exception.until) &&
    same(row.exception.actual, observed.value)) {
    return result("known", "与已登记差异吻合且仍在有效期", observed.value, [...observed.refs, row.exception.ref]);
  }
  return result("update", "材料与实际观测有差异", observed.value, observed.refs);
}

export function auditRoadshow(input) {
  must(hasFields(input, ["schema", "materials", "deployment"]) && input.schema === schema, "证据包");
  const { materials, deployment } = input;
  validateMaterials(materials);
  validateDeployment(deployment);
  // 缺权限或切版的证据也可重放，但它们不构成有效运行事实。
  const versionValid = deployment.status === "observed" && deployment.revisionStart === deployment.revisionEnd && deployment.stateStable !== false;
  const usage = usageSummary(deployment.usage);
  const installed = new Map((deployment.media ?? []).map(file => [file.id, file]));
  const rows = materials.rows.map(row => ({
    id: row.id, section: row.section, screen: row.screen, path: row.path, role: row.role, caseId: row.caseId,
    expected: row.expected, assets: row.assets, materialRefs: row.refs,
    ...compare(row, deployment, versionValid, usage, installed, materials),
  }));
  const version = !versionValid ? result("missing", deployment.status === "denied" ? "无部署读取权限" : "缺少稳定部署版本及配置", null)
    : result(materials.targetRevision === deployment.revisionStart ? "match" : "update", "候选材料对应的运行版本", deployment.revisionStart, deployment.refs);
  const updates = rows.filter(row => row.status === verdict.update || row.status === verdict.missing).map(row => ({
    id: row.id, screen: row.screen, path: row.path, assets: row.assets, expected: row.expected, observed: row.observation,
    action: row.status === verdict.update ? "复核差异后逐轨更新候选材料" : "补齐独立证据后再裁定",
    evidence: row.refs,
  }));
  if (version.status !== verdict.match) updates.unshift({
    id: "deployment-version", assets: [], action: "核对候选材料目标版本与实际部署", evidence: version.refs,
  });
  return { bundle: stable(input), sha256: sha256(input), report: {
    version, observedAt: deployment.observedAt ?? null, usage, rows, updates,
  } };
}

function loadFile(path, limit = maxBytes) {
  const info = statSync(path);
  must(info.isFile() && info.size <= limit, "证据文件");
  return fromJson(readFileSync(path, "utf8"), limit);
}

export async function collectDeployment(url) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("部署摘要入口必须是无凭据、参数及片段的获准 HTTPS 地址");
  }
  const missing = status => ({ synthetic: true, environment: "online-demo", status });
  const probe = async () => {
    try {
      const response = await fetch(endpoint, { method: "GET", credentials: "omit", redirect: "error",
        signal: AbortSignal.timeout(6000), headers: { accept: "application/json" } });
      if (response.status === 401 || response.status === 403) return missing("denied");
      if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/json") return missing("unavailable");
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      let chunk;
      while (!(chunk = await reader.read()).done) {
        size += chunk.value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          return missing("unavailable");
        }
        chunks.push(chunk.value);
      }
      const evidence = fromJson(Buffer.concat(chunks).toString("utf8"));
      validateDeployment(evidence);
      return evidence;
    } catch {
      return missing("unavailable");
    }
  };
  const first = await probe();
  if (first.status !== "observed") return first;
  const last = await probe();
  if (last.status !== "observed") return last;
  if (first.revisionStart !== first.revisionEnd) return first;
  if (last.revisionStart !== first.revisionStart) return { ...first, revisionEnd: last.revisionStart };
  const normalizeMedia = files => Object.fromEntries(files.map(({ id, sha256 }) => [id, sha256]));
  const stateStable = first.stateStable !== false && last.stateStable !== false && first.environment === last.environment &&
    same(first.features, last.features) && same(normalizeMedia(first.media), normalizeMedia(last.media));
  return { ...first, revisionEnd: last.revisionEnd, stateStable };
}

async function main(args) {
  const { values } = parseArgs({ args, options: {
    materials: { type: "string" }, deployment: { type: "string" }, "deployment-url": { type: "string" },
    replay: { type: "string" },
  } });
  if (values.replay && Object.keys(values).length === 1) {
    const saved = loadFile(values.replay, maxArchivedBytes);
    const audit = auditRoadshow(saved.bundle);
    if (saved.sha256 !== audit.sha256) throw new Error("留存证据摘要不一致");
    return audit;
  }
  const selectors = [values.deployment, values["deployment-url"]].filter(Boolean);
  if (!values.materials || selectors.length !== 1 || values.replay) {
    throw new Error("用法：--materials <候选材料> --deployment <留存证据> 或 --deployment-url <获准的只读摘要>，也可 --replay <留存报告>");
  }
  return auditRoadshow({ schema, materials: loadFile(values.materials),
    deployment: values.deployment ? loadFile(values.deployment) : await collectDeployment(values["deployment-url"]) });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(JSON.stringify(await main(process.argv.slice(2)), null, 2) + "\n");
  } catch {
    process.stderr.write("路演同步核验失败。请检查参数、脱敏格式或留存摘要。\n");
    process.exitCode = 1;
  }
}
