import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const engine = "src/rules/engine.ts";
const decisions = "docs/decisions/";
const marker = "[policy-override]";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const lines = (value) => value.split("\0").filter(Boolean);

export function isFrozen(path) {
  return path === "AGENTS.md" || path.startsWith("docs/governance/") ||
    path === "scripts/check-sanitization.py" || path === engine;
}

export function thresholds(text) {
  return text?.match(/export\s+const\s+THRESHOLDS\s*=\s*\{[^}]*\}\s*as\s+const/)?.[0];
}

export function checkPolicy({ changes, title, messages, body, accepted }) {
  const problems = [];
  const marked = title.includes(marker) || messages.includes(marker);
  for (const { path, before, after } of changes) {
    if (path.startsWith(decisions) && before !== undefined) {
      if (path === decisions + "README.md") {
        let cursor = 0;
        const rows = after?.split("\n") ?? [];
        for (const row of before.split("\n")) {
          cursor = rows.indexOf(row, cursor) + 1;
          if (!cursor) {
            problems.push("决策索引只可新增条目");
            break;
          }
        }
      } else {
        problems.push("历史决策不可改写、改名或删除：" + path);
      }
    }
    if (!isFrozen(path)) continue;
    if (path === engine) {
      const previous = thresholds(before);
      if (previous && previous === thresholds(after)) continue;
      if (!accepted.some(id => new RegExp("\\bADR[ -]?" + id + "\\b", "i").test(body))) {
        problems.push("阈值变更须在 PR 引用主干已采纳的 ADR 编号，相关性由人工核实");
      }
    }
    if (!marked) problems.push(path + " 缺少 " + marker);
  }
  return problems;
}

export function inspect(pr) {
  const base = pr.base.sha;
  const head = pr.head.sha;
  if (![base, head].every(value => /^[a-f0-9]{40}$/.test(value))) throw Error("提交号无效");
  const start = git("merge-base", base, head).trim();
  const paths = lines(git("diff", "--no-renames", "--name-only", "-z", start, head));
  const files = (sha) => new Set(lines(git("ls-tree", "-rz", "--name-only", sha, "--", decisions, engine)));
  const previous = files(start);
  const current = files(head);
  const changes = paths.map(path => ({
    path,
    before: previous.has(path) ? git("show", start + ":" + path) : undefined,
    after: current.has(path) ? git("show", head + ":" + path) : undefined,
  }));
  const accepted = [];
  if (paths.includes(engine)) {
    for (const path of files(base)) {
      const id = path.match(/^docs\/decisions\/(\d{4})-.*\.md$/)?.[1];
      if (id && /^status:\s*accepted\s*$/m.test(git("show", base + ":" + path))) accepted.push(id);
    }
  }
  return checkPolicy({ changes, title: pr.title, body: pr.body ?? "", accepted,
    messages: git("log", "--format=%B", base + ".." + head) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const problems = inspect(event.pull_request);
  if (problems.length) {
    for (const message of problems) console.error(JSON.stringify(message));
    process.exitCode = 1;
  } else {
    console.log("增量检查通过。冻结文件的授权和任务验收仍需独立核实。");
  }
}
