import { describe, expect, it } from "vitest";
import { rehearseApprovedScript, type RehearsalGrant, type ReviewRole } from "../scripts/fixtures/manager-script-rehearsal";

const scope = { organization: "合成机构甲", batch: "合成批一", caseId: "SYN-02" };
const roles: Record<string, readonly ReviewRole[]> = {
  maker: ["经理整改", "业务审核"], biz: ["业务审核", "合规审核"], review: ["合规审核"],
  release: ["发布撤回"], visitor: [], outsider: ["业务审核"], otherBatch: ["业务审核"], otherCase: ["业务审核"],
};
function setup() {
  const grants = new Map<string, RehearsalGrant>(Object.entries(roles).map(([actorId, roles]) => [actorId, {
    ...scope, actorId, roles, expiresAt: 100,
    ...(actorId === "outsider" ? { organization: "合成机构乙" } : {}),
    ...(actorId === "otherBatch" ? { batch: "合成批二" } : {}),
    ...(actorId === "otherCase" ? { caseId: "SYN-03" } : {}),
  }]));
  const scenario = rehearseApprovedScript(scope, ["V1", "V2"].map(version => ({
    ...scope, version, condition: "已核对查勘安排", wording: "本次查勘安排已核对，下一步由顾问跟进。",
    serviceAction: "核实查勘安排并发跟进反馈", evidenceId: "合成发送-02",
  })), actorId => grants.get(actorId));
  let cursor = 0;
  const send = (actorId: string, action: Parameters<typeof scenario.apply>[0]["action"], version: string, id?: string) => {
    cursor++;
    return scenario.apply({ actorId, action, version, id: id ?? String(cursor), at: cursor, reason: "合成验收依据" });
  };
  return { scenario, send, grants };
}

describe("合成话术版本流转验收", () => {
  it("未经两人复核的候选不可用，发布、撤回与恢复旧版分别留痕", () => {
    const { scenario, send } = setup();
    for (const version of ["V1", "V2"]) {
      expect(send("maker", "候选登记", version)).toBe("通过");
      expect(scenario.suggestion()?.version).toBe(version === "V1" ? undefined : "V1");
      expect(send("release", "发布", version)).toBe("拒绝");
      expect(send("biz", "业务通过", version)).toBe("通过");
      expect(send("biz", "合规通过", version)).toBe("拒绝");
      expect(send("review", "合规通过", version)).toBe("通过");
      expect(send("release", "发布", version, "发布-" + version)).toBe("通过");
    }
    expect(send("release", "撤回", "V2")).toBe("通过");
    expect(send("release", "发布", "V2", "发布-V2")).toBe("重复");
    expect(scenario.suggestion()).toBeNull();
    expect(send("release", "恢复", "V2")).toBe("拒绝");
    expect(send("release", "恢复", "V1")).toBe("通过");
    expect(scenario.suggestion()?.version).toBe("V1");
    expect(scenario.history().map(({ version, action }) => [version, action])).toEqual([
      ["V1", "候选登记"], ["V1", "业务通过"], ["V1", "合规通过"], ["V1", "发布"],
      ["V2", "候选登记"], ["V2", "业务通过"], ["V2", "合规通过"], ["V2", "发布"],
      ["V2", "撤回"], ["V1", "恢复"],
    ]);
  });

  it("跨组织、跨批次、跨案、无授权、撤权和过期均拒绝，重复操作不重复记账", () => {
    const { scenario, send, grants } = setup();
    expect(send("maker", "候选登记", "V1")).toBe("通过");
    for (const actor of ["visitor", "outsider", "otherBatch", "otherCase", "maker"]) {
      expect(send(actor, "业务通过", "V1")).toBe("拒绝");
    }
    expect(send("biz", "业务通过", "V1", "业务审批请求")).toBe("通过");
    expect(send("biz", "业务通过", "V1", "业务审批请求")).toBe("重复");
    expect(send("biz", "合规通过", "V1", "业务审批请求")).toBe("拒绝");
    const reviewer = grants.get("review")!;
    grants.set("review", { ...reviewer, expiresAt: 5 });
    expect(send("review", "合规通过", "V1")).toBe("拒绝");
    grants.set("review", { ...reviewer, revokedAt: 8 });
    expect(send("review", "合规通过", "V1")).toBe("拒绝");
    expect(send("release", "发布", "V1")).toBe("拒绝");
    expect(scenario.suggestion()).toBeNull();
    expect(scenario.history().map(row => row.action)).toEqual(["候选登记", "业务通过"]);
  });

  it("撤回已有替代版本的旧话术不会中断当前版，旧版随后也不能恢复", () => {
    const { scenario, send } = setup();
    for (const version of ["V1", "V2"]) {
      expect(send("maker", "候选登记", version)).toBe("通过");
      expect(send("biz", "业务通过", version)).toBe("通过");
      expect(send("review", "合规通过", version)).toBe("通过");
      expect(send("release", "发布", version)).toBe("通过");
    }
    expect(send("release", "撤回", "V1")).toBe("通过");
    expect(scenario.suggestion()?.version).toBe("V2");
    expect(send("release", "撤回", "V2")).toBe("通过");
    expect(send("release", "恢复", "V1")).toBe("拒绝");
    expect(scenario.suggestion()).toBeNull();
    expect(scenario.history().filter(row => row.action === "撤回").map(row => row.version)).toEqual(["V1", "V2"]);
  });
});
