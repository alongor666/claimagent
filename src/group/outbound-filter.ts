import {
  filterOutboundText,
  type OutboundFilterContext,
  type OutboundFilterResult,
} from "../core/outbound-filter";
import type { ClaimCard } from "./types";

export type { OutboundFilterContext, OutboundFilterResult };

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

/**
 * 独立对客信息边界过滤器（docs/04-touchpoints.md §2.2 & §2.3）。
 * 卡片类型门禁在本层判定，文本黑名单规则统一复用 `src/core/outbound-filter.ts`。
 */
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
  return filterOutboundText(combined, context);
}
