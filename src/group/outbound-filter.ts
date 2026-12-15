import type { ClaimCard } from "./types";

export interface OutboundFilterContext {
  assessmentApproved: boolean;
}

export interface OutboundFilterResult {
  allowed: boolean;
  ruleId?: string;
  reason?: string;
  matched?: string;
}

interface DenyRule {
  ruleId: string;
  pattern: RegExp;
  reason: string;
  onlyBeforeApproval?: boolean;
}

/**
 * 独立对客信息边界过滤器（docs/04-touchpoints.md §2.2 & §2.3）。
 * 与 Agent 推理层完全解耦：即使模型发生幻觉、提示注入或人工误输入，
 * 黑名单内容仍会被确定性拦截，不会发送到客户侧。
 */
const OUTBOUND_DENY_RULES: DenyRule[] = [
  {
    ruleId: "OB_INTERNAL_RULE_CODE",
    pattern: /\b(?:D9|R[1-9]|R1[0-2])_[A-Z0-9_]+\b/,
    reason: "禁止向客户暴露内部规则编号或风控代码",
  },
  {
    ruleId: "OB_FRAUD_ACCUSATION",
    pattern: /骗保|涉嫌欺诈|欺诈嫌疑|反欺诈评分|风险评分|高风险标签|风险标签|黑名单客户|委外调查|内部调查方案/,
    reason: "严禁向客户暴露风控评分、反欺诈标签或使用「骗保」等定性措辞",
  },
  {
    ruleId: "OB_INTERNAL_PRICING",
    pattern: /核价折扣|配件直供底价|内部底价|管理费上限|减损金额|控损减损/,
    reason: "禁止向客户泄露内部核价折扣、配件底价或内部减损口径",
  },
  {
    ruleId: "OB_INTERNAL_SUPERVISION",
    pattern: /内部督办|派单权重|SLA\s*扣分|重案专班群|三级熔断|黑色熔断|红色预警抄送/,
    reason: "禁止向客户暴露内部督办、考核扣分或重案专班治理信息",
  },
  {
    ruleId: "OB_UNAPPROVED_AMOUNT",
    pattern: /(?:(?:预估|预计|草稿|初步|暂定|暂估)?(?:估损|定损)(?:金额|单)?|(?:预估|预计|初步|暂定|暂估)?(?:赔付|赔款|赔偿)金额|(?:预估|预计|初步|暂定|暂估)金额)\s*(?:(?:[:：约]|大概|为|是)\s*)*[¥￥]?\s*\d[\d,.]*(?:\s*万)?\s*元?|(?:草稿定损单|未核损金额)/,
    reason: "核损终审通过前，禁止向客户披露未核损预估金额或草稿定损单（R4 边界）",
    onlyBeforeApproval: true,
  },
];

function collectCardText(card?: ClaimCard | null): string {
  if (!card) return "";
  const parts: string[] = [card.title];
  if (card.subtitle) parts.push(card.subtitle);
  if (card.badge) parts.push(card.badge);
  if (card.note) parts.push(card.note);
  if (card.rows) {
    for (const row of card.rows) {
      parts.push(`${row.label}:${row.value}`);
    }
  }
  if (card.actions) parts.push(...card.actions.map((action) => action.label));
  return parts.join("\n");
}

export function filterOutbound(
  input: { body?: string; card?: ClaimCard | null },
  context: OutboundFilterContext,
): OutboundFilterResult {
  if (input.card?.type === "internal_alert") {
    return {
      allowed: false,
      ruleId: "OB_INTERNAL_CARD",
      reason: "内部告警卡片仅理赔岗可见，禁止发送至客户侧",
      matched: "internal_alert",
    };
  }
  if (input.card?.type === "formal_assessment" && !context.assessmentApproved) {
    return {
      allowed: false,
      ruleId: "R4_ASSESSMENT_LOCK",
      reason: "核损终审未通过前，禁止向客户发送正式电子定损单",
      matched: "formal_assessment",
    };
  }

  const combined = [input.body ?? "", collectCardText(input.card)].filter(Boolean).join("\n");
  for (const rule of OUTBOUND_DENY_RULES) {
    if (rule.onlyBeforeApproval && context.assessmentApproved) continue;
    const match = combined.match(rule.pattern);
    if (match) {
      return {
        allowed: false,
        ruleId: rule.ruleId,
        reason: rule.reason,
        matched: match[0],
      };
    }
  }

  return { allowed: true };
}
