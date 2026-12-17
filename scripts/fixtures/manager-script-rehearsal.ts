// 仅在合成验收中复算话术流转。岗位为固定验收输入，从应用加载、鉴权与话术消费中隔离。
export type ReviewRole = "经理整改" | "业务审核" | "合规审核" | "发布撤回";
type Action = "候选登记" | "业务通过" | "合规通过" | "发布" | "撤回" | "恢复";
type Transition = { id: string; version: string; actorId: string; action: Action; at: number; reason: string };
type CaseScope = { organization: string; batch: string; caseId: string };
export type RehearsalGrant = CaseScope & { actorId: string; roles: readonly ReviewRole[]; expiresAt: number; revokedAt?: number };
type Candidate = CaseScope & {
  version: string; condition: string; wording: string; serviceAction: string; evidenceId: string;
};
type Version = {
  candidate: Candidate; author: string; business?: string; compliance?: string; published: boolean; withdrawn: boolean;
};

const required: Record<Action, ReviewRole> = {
  候选登记: "经理整改", 业务通过: "业务审核", 合规通过: "合规审核", 发布: "发布撤回", 撤回: "发布撤回", 恢复: "发布撤回",
};
const sameScope = (left: CaseScope, right: CaseScope) => left.organization === right.organization &&
  left.batch === right.batch && left.caseId === right.caseId;

export function rehearseApprovedScript(scope: CaseScope, candidates: readonly Candidate[],
  lookup: (actorId: string) => RehearsalGrant | undefined) {
  const authored = new Map<string, Version>();
  const audit: Transition[] = [];
  let active: string | undefined;
  for (const candidate of candidates) {
    if (!sameScope(scope, candidate) || authored.has(candidate.version) ||
        ![candidate.version, candidate.condition, candidate.wording, candidate.serviceAction, candidate.evidenceId].every(text => text.trim())) {
      throw new Error("合成候选范围、版本或依据无效");
    }
    authored.set(candidate.version, { candidate: { ...candidate }, author: "", published: false, withdrawn: false });
  }

  function apply(input: Transition): "通过" | "重复" | "拒绝" {
    const grant = lookup(input.actorId);
    const row = authored.get(input.version);
    if (!row || !grant || grant.actorId !== input.actorId || !sameScope(scope, grant) ||
        !grant.roles.includes(required[input.action]) || !Number.isSafeInteger(input.at) || input.at >= grant.expiresAt ||
        (grant.revokedAt !== undefined && input.at >= grant.revokedAt) || !input.reason.trim()) return "拒绝";
    const prior = audit.find(entry => entry.id === input.id);
    if (prior) {
      return prior.version === input.version && prior.actorId === input.actorId &&
        prior.action === input.action && prior.reason === input.reason ? "重复" : "拒绝";
    }
    if (!input.id || input.at < (audit.at(-1)?.at ?? 0) || row.withdrawn) return "拒绝";
    if (input.action === "候选登记") {
      if (row.author) return "拒绝";
      row.author = input.actorId;
    } else {
      if (!row.author || row.author === input.actorId) return "拒绝";
      switch (input.action) {
        case "业务通过":
          if (row.business || row.compliance === input.actorId) return "拒绝";
          row.business = input.actorId;
          break;
        case "合规通过":
          if (row.compliance || row.business === input.actorId) return "拒绝";
          row.compliance = input.actorId;
          break;
        case "发布":
        case "恢复":
          if (!row.business || !row.compliance || row.business === input.actorId || row.compliance === input.actorId ||
              row.published !== (input.action === "恢复") || active === input.version) return "拒绝";
          active = input.version;
          row.published = true;
          break;
        case "撤回":
          if (!row.published) return "拒绝";
          if (active === input.version) active = undefined;
          row.withdrawn = true;
          break;
      }
    }
    audit.push({ ...input });
    return "通过";
  }

  return {
    apply,
    suggestion() {
      return active ? { ...authored.get(active)!.candidate } : null;
    },
    history() {
      return audit.map(entry => ({ ...entry }));
    },
  };
}
