// 仅供可信侧离线核验。输入由调用方从权威来源取得，影子结论不授予合并权限。

const instructionFiles = new Set([
  "agents.md", "agents.override.md", "claude.md", "claude.local.md", "gemini.md",
  "copilot-instructions.md", ".cursorrules", ".windsurfrules", ".aider.conf.yml",
  "opencode.json", "opencode.jsonc",
]);
const toolDirectories = new Set([
  ".codex", ".claude", ".gemini", ".cursor", ".windsurf", ".opencode", ".agents",
  ".agent", ".continue", ".roo", ".clinerules",
]);
const githubInstructionDirectories = new Set(["agents", "instructions", "prompts", "skills"]);
const fileStatuses = new Set(["added", "removed", "modified", "renamed", "copied", "changed"]);
const isId = value => Number.isSafeInteger(value) && value > 0;
const isSha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const isDigest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const isPath = value => typeof value === "string" && !value.includes("\0") &&
  value.split("/").every(part => part && part !== "." && part !== "..");

function isInstructionPath(path, policy) {
  const normalized = path.toLowerCase();
  const parts = normalized.split("/");
  const name = parts.at(-1);
  return policy.paths.has(normalized) || policy.names.has(name) || instructionFiles.has(name) ||
    policy.directories.some(dir => dir === "." || normalized === dir || normalized.startsWith(dir + "/")) ||
    parts.some(part => toolDirectories.has(part)) || name.endsWith(".instructions.md") ||
    (parts[0] === ".github" && githubInstructionDirectories.has(parts[1]));
}

function validPaths(entries, valid) {
  return Array.isArray(entries) && Array.from(entries).every(valid);
}

function classify(pr, policy) {
  if (policy.inventoryComplete !== true || !isDigest(policy.revision) ||
      !validPaths(policy.paths, isPath) ||
      !validPaths(policy.names, name => isPath(name) && !name.includes("/")) ||
      !validPaths(policy.directories, dir => dir === "." || isPath(dir)) ||
      !Array.isArray(pr.files) || !isId(pr.changedFiles) ||
      pr.files.length !== pr.changedFiles) return "blocked";

  const lower = value => value.toLowerCase();
  const scope = {
    paths: new Set(policy.paths.map(lower)),
    names: new Set(policy.names.map(lower)),
    directories: policy.directories.map(lower),
  };
  const seen = new Set();
  let protectedChange = false;
  for (const file of pr.files) {
    const { filename, previous_filename: previous, status } = file ?? {};
    if (!isPath(filename) || seen.has(filename) || !fileStatuses.has(status)) return "blocked";
    if (status === "renamed" || status === "copied" || previous !== undefined) {
      if (!isPath(previous) || filename === previous) return "blocked";
      protectedChange ||= isInstructionPath(previous, scope);
    }
    seen.add(filename);
    protectedChange ||= isInstructionPath(filename, scope);
  }
  return protectedChange ? "protected" : "ordinary";
}

// receipt 绑定可信侧的当前取证轮次，ownerReview 为完整平台取证中的有效所有者评审。
export function evaluateOwnerHandoff(input) {
  if (!input || typeof input !== "object") return "blocked";
  const { pr, policy, receipt, now, intent } = input;
  if (!pr || !policy || !isId(policy.repositoryId) || pr.repositoryId !== policy.repositoryId ||
      !isId(pr.number) || pr.baseRef !== "main" || !isSha(pr.base) || !isSha(pr.head) ||
      pr.state !== "OPEN" || pr.draft !== false) return "blocked";

  const scope = classify(pr, policy);
  if (scope !== "protected") return scope;
  if (intent !== "owner-web") return "blocked";
  if (!isId(policy.ownerId) || !isId(pr.authorId) || pr.authorId === policy.ownerId ||
      pr.autoMerge !== false || pr.mergeQueued !== false || pr.otherChecksPassed !== true ||
      pr.reviewReadComplete !== true || pr.evidenceCurrent !== true) return "blocked";

  const review = pr.ownerReview;
  if (!review || !isId(review.id) || review.authorId !== policy.ownerId || review.authorType !== "User" ||
      review.state !== "APPROVED" || review.commit !== pr.head) return "blocked";

  // 平台时间相等时无法证明评审晚于本轮取证开始。
  if (!receipt || ![now, receipt.openedAt, receipt.expiresAt, review.submittedAt].every(isId) ||
      review.submittedAt <= receipt.openedAt || review.submittedAt > now || now >= receipt.expiresAt ||
      !isId(pr.generation) || !isDigest(pr.evidenceDigest)) return "blocked";

  const binding = {
    repositoryId: pr.repositoryId,
    number: pr.number,
    baseRef: pr.baseRef,
    base: pr.base,
    head: pr.head,
    evidenceDigest: pr.evidenceDigest,
    policyRevision: policy.revision,
    generation: pr.generation,
    reviewId: review.id,
  };
  return Object.entries(binding).every(([key, value]) => receipt[key] === value)
    ? "shadow-ready" : "blocked";
}
