import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { readScriptPolicy } from "../src/group/v3-script-policy";
import { readPrivateV3Config } from "../src/group/v3-improvement-access";

// 维护端离线生成交付件；实名映射、生成件与发布回执都保存在受控目录。
const [batch, peopleFile, output] = process.argv.slice(2);
const policy = readScriptPolicy(batch);
const privateNames = readPrivateV3Config(peopleFile);
if (!policy || !privateNames || !output || !isAbsolute(output) || !output.endsWith(".md")) {
  throw new Error("请提供已签收的话术配置、受控实名映射和新的公告绝对路径");
}
const names = JSON.parse(privateNames.toString("utf8")) as Record<string, unknown>;
function name(ref: string) {
  const label = Object.hasOwn(names, ref) ? names[ref] : undefined;
  if (typeof label !== "string" || !label.trim() || label.length > 40 || /[|<>\p{Cc}\p{Cf}]/u.test(label)) {
    throw new Error("三岗实名映射不完整");
  }
  return label;
}

const date = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "medium",
});
const content = [
  "# ClaimAgent 合成演练话术工作分工",
  "",
  "配置版本 " + policy.generation + (policy.disabled ? " · 撤权" : ""),
  "范围：现行合成演练第 " + policy.cases.map(item => item.id).sort().join("、") + " 群",
  "配置时段（北京时间）：" + date.format(policy.notBefore) + " 至 " + date.format(policy.expiresAt),
  "权限生效及撤销以运行端核验状态为准。",
  "",
  "| 岗位 | 人员 | 职责 |",
  "| --- | --- | --- |",
  "| 业务审核 | " + name(policy.roles.business) + " | 核对适用情形、服务动作、时效及同案证据。 |",
  "| 合规审核 | " + name(policy.roles.compliance) + " | 复核脱敏、承诺边界及人工交接。 |",
  "| 发布撤回 | " + name(policy.roles.publisher) + " | 双审通过后启用版本，按需撤回或显式恢复。 |",
  "",
].join("\n");
writeFileSync(output, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
console.log(JSON.stringify({ generation: policy.generation, policyDigest: policy.digest,
  announcementDigest: createHash("sha256").update(content).digest("hex") }));
