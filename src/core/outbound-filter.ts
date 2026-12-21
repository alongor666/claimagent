import { INJURY_FINAL_PAYOUT_CLAIM_PATTERN, SUBROGATION_DISCOURAGE_PATTERN } from "./compliance-patterns";

export interface OutboundFilterContext {
  assessmentApproved: boolean;
  injuryMediationSigned?: boolean;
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
  onlyBeforeInjuryMediationSigned?: boolean;
}

/**
 * 统一对客文本边界过滤器（下沉至 src/core，供内核提案引擎与专项群共同复用，消除反向依赖）。
 * 同时在规范化文本与去除空白/零宽字符的紧凑文本上校验，防止插空或零宽字符绕过。
 */
const OUTBOUND_DENY_RULES: DenyRule[] = [
  {
    ruleId: "OB_INTERNAL_RULE_CODE",
    pattern: /\b(?:D9|R[1-9]|R1[0-2])_[A-Z0-9_]+\b/,
    reason: "禁止向客户暴露内部规则编号或风控代码",
  },
  {
    ruleId: "OB_FRAUD_ACCUSATION",
    pattern: /骗保|涉嫌欺诈|欺诈嫌疑|反欺诈评分|风险评分|高风险标签|风险标签|黑名单客户|黑名单|委外调查|内部调查方案/,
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
    pattern:
      /(?:(?:预估|预计|草稿|初步|暂定|暂估)?(?:估损|定损)(?:金额|单)?|(?:预估|预计|初步|暂定|暂估)?(?:赔付|赔款|赔偿)金额|(?:预估|预计|初步|暂定|暂估)金额)\s*(?:(?:[:：约]|大概|为|是)\s*)*[¥￥]?\s*\d[\d,.]*(?:\s*万)?\s*元?|(?:草稿定损单|未核损金额)/,
    reason: "核损终审通过前，禁止向客户披露未核损预估金额或草稿定损单（R4 边界）",
    onlyBeforeApproval: true,
  },
  {
    ruleId: "OB_SUBROGATION_DISCOURAGE",
    pattern: SUBROGATION_DISCOURAGE_PATTERN,
    reason: "严禁劝退或拒绝客户依法申请车损代位求偿（零拒绝红线）",
  },
  {
    ruleId: "OB_UNSIGNED_INJURY_FINAL_PAYOUT",
    pattern: INJURY_FINAL_PAYOUT_CLAIM_PATTERN,
    reason: "三方调解协议签署前，禁止向客户宣称人伤最终赔付金额已确定",
    onlyBeforeInjuryMediationSigned: true,
  },
];

export function compactForGuardrail(text: string): string {
  return text.normalize("NFKC").replace(/[\s\p{Cf}]/gu, "");
}

export function isConcreteRepairRecommendation(body: string): boolean {
  return /(?:推荐|建议|可前往|可以去|可以到|就近去|指定)[^。！？]{0,35}(?:修理厂|维修点|维修厂|维修中心|服务中心|钣喷|4s店)|(?:合作|认证|授权)(?:修理厂|维修点|维修厂|维修中心|服务中心|钣喷中心)/i
    .test(compactForGuardrail(body));
}

const REPAIR_CHOICE = /自主选择|自由选择|自行选择|可自择/;
const REPAIR_PAYOUT_UNAFFECTED = /不影响(?:您|您的)?(?:正常)?(?:理赔)?赔付/;
const REPAIR_CHOICE_DENIED = /(?:不能|不可(?:以)?|不得|不允许|无权)(?:自主选择|自由选择|自行选择|自择)/;
const REPAIR_PAYOUT_NOTICE_DENIED = new RegExp(`(?:并非|不是)${REPAIR_PAYOUT_UNAFFECTED.source}`);

export function hasRepairChoiceNotice(body: string): boolean {
  const text = compactForGuardrail(body);
  return REPAIR_CHOICE.test(text) && REPAIR_PAYOUT_UNAFFECTED.test(text)
    && !REPAIR_CHOICE_DENIED.test(text) && !REPAIR_PAYOUT_NOTICE_DENIED.test(text);
}

export function filterOutboundText(
  text: string,
  context: OutboundFilterContext,
): OutboundFilterResult {
  const normalized = text.normalize("NFKC");
  const compact = compactForGuardrail(normalized);
  for (const rule of OUTBOUND_DENY_RULES) {
    if (rule.onlyBeforeApproval && context.assessmentApproved) continue;
    if (rule.onlyBeforeInjuryMediationSigned && context.injuryMediationSigned !== false) continue;
    const match = normalized.match(rule.pattern) ?? compact.match(rule.pattern);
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
