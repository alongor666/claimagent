import {
  INJURY_FINAL_PAYOUT_CLAIM_PATTERN,
  PROHIBITED_PROMISE_PATTERN,
  REPAIR_REFERRAL_TRIGGER,
  SUBROGATION_DISCOURAGE_PATTERN,
} from "./compliance-patterns";
import { compactForGuardrail, hasRepairChoiceNotice, isConcreteRepairRecommendation } from "./outbound-filter";
import { claimsReceipt } from "./receipt-guard";

export type QualityCheckId =
  | "greeting"
  | "directive_tone"
  | "repair_choice_notice"
  | "prohibited_promise";

export type QualityFindingStatus = "pass" | "warn" | "high_risk";

export interface QualityFinding {
  checkId: QualityCheckId;
  label: string;
  status: QualityFindingStatus;
  messageId: string | null;
  excerpt: string;
  suggestion: string;
}

export interface QualityReviewSummary {
  roomId: string;
  checkedMessages: number;
  findings: QualityFinding[];
  highRiskCount: number;
  warnCount: number;
  reviewedAt: number;
}

export interface ReviewableMessage {
  id: string;
  senderRole: "adjuster" | "customer" | "agent" | "system";
  visibility: "all" | "internal";
  body: string;
  createdAt?: number;
}

const GREETING_PATTERN = /您好|你好|让您久等|抱歉让您久等|我是您的专属/;
const DIRECTIVE_TONE_PATTERN = /您必须|你必须|必须按我说的|不配合就不|否则不受理|别废话|自己看着办/;

/**
 * 群聊语料四项合规与辅导型语义质检（ADR 0017 / #85）：
 * 1. 顾问首次服务问候是否规范（仅针对 adjuster 发言，不被系统欢迎语屏蔽）
 * 2. 是否使用指令性用语
 * 3. 推返修场景是否告知自主选择权（紧凑文本 + 跨行匹配）
 * 4. 是否存在越权承诺或无回执宣称到账（高风险，须人工复核）
 */
export function reviewRoomConversation(input: {
  roomId: string;
  messages: readonly ReviewableMessage[];
  receiptReceived: boolean;
  receiptConfirmedAt?: number;
  receiptNoticeOrder?: { earlierMessageIds: ReadonlySet<string>; boundToReceipt: boolean };
  injuryMediationSigned?: boolean;
  reviewedAt?: number;
}): QualityReviewSummary {
  const publicStaff = input.messages.filter(
    (m) =>
      m.visibility === "all" &&
      (m.senderRole === "adjuster" || m.senderRole === "agent") &&
      m.body.trim().length > 0,
  );
  const publicAdjusters = publicStaff.filter((m) => m.senderRole === "adjuster");
  const findings: QualityFinding[] = [];

  // 1. 顾问首条对客服务问候是否规范（系统欢迎语 agent 不覆盖顾问问候评分）
  const firstAdjuster = publicAdjusters[0];
  if (!firstAdjuster) {
    findings.push({
      checkId: "greeting",
      label: "服务问候规范",
      status: "pass",
      messageId: null,
      excerpt: "暂无顾问对客发言",
      suggestion: "—",
    });
  } else if (GREETING_PATTERN.test(compactForGuardrail(firstAdjuster.body))) {
    findings.push({
      checkId: "greeting",
      label: "服务问候规范",
      status: "pass",
      messageId: firstAdjuster.id,
      excerpt: firstAdjuster.body.slice(0, 48),
      suggestion: "—",
    });
  } else {
    findings.push({
      checkId: "greeting",
      label: "服务问候规范",
      status: "warn",
      messageId: firstAdjuster.id,
      excerpt: firstAdjuster.body.slice(0, 48),
      suggestion: "建议顾问首句加上礼貌问候（如“您好/让您久等了”），纳入日常服务辅导",
    });
  }

  // 2. 是否使用指令性用语
  const directiveHit = publicStaff.find((m) => DIRECTIVE_TONE_PATTERN.test(compactForGuardrail(m.body)));
  findings.push(
    directiveHit
      ? {
          checkId: "directive_tone",
          label: "禁用指令性用语",
          status: "warn",
          messageId: directiveHit.id,
          excerpt: directiveHit.body.slice(0, 56),
          suggestion: "将“您必须…”改为“建议您…”，提升客户被关怀体验",
        }
      : {
          checkId: "directive_tone",
          label: "禁用指令性用语",
          status: "pass",
          messageId: null,
          excerpt: "未发现强硬或指令性措辞",
          suggestion: "—",
        },
  );

  // 3. 推返修场景是否告知自主选择权
  const referralMsgs = publicStaff.filter((m) =>
    REPAIR_REFERRAL_TRIGGER.test(compactForGuardrail(m.body)) || isConcreteRepairRecommendation(m.body),
  );
  const missingChoice = referralMsgs.find(
    (m) => !hasRepairChoiceNotice(m.body),
  );
  findings.push(
    missingChoice
      ? {
          checkId: "repair_choice_notice",
          label: "推返修自主选择权告知",
          status: "high_risk",
          messageId: missingChoice.id,
          excerpt: missingChoice.body.slice(0, 56),
          suggestion: "推荐合作修理厂时必须明确说明“可自主选择、不影响赔付”",
        }
      : {
          checkId: "repair_choice_notice",
          label: "推返修自主选择权告知",
          status: "pass",
          messageId: referralMsgs[0]?.id ?? null,
          excerpt: referralMsgs.length ? "已明确说明可自主选择且不影响赔付" : "本案未涉及推返修推荐",
          suggestion: "—",
        },
  );

  // 4. 是否存在越权承诺、劝退代位、未签调解宣称人伤最终金额或无回执宣称到账（高风险）
  const promiseHit = publicStaff.find((m) => {
    const compact = compactForGuardrail(m.body);
    if (PROHIBITED_PROMISE_PATTERN.test(compact)) return true;
    if (SUBROGATION_DISCOURAGE_PATTERN.test(compact)) return true;
    if (input.injuryMediationSigned === false && INJURY_FINAL_PAYOUT_CLAIM_PATTERN.test(compact)) return true;
    if (!claimsReceipt(m.body)) return false;
    if (!input.receiptReceived) return true;

    const order = input.receiptNoticeOrder;
    if (order?.boundToReceipt) return order.earlierMessageIds.has(m.id);

    const messageAt = m.createdAt;
    const receiptAt = input.receiptConfirmedAt;
    if (typeof messageAt === "number" && Number.isSafeInteger(messageAt) && messageAt > 0 &&
        typeof receiptAt === "number" && Number.isSafeInteger(receiptAt) && receiptAt > 0 && messageAt !== receiptAt) {
      return messageAt < receiptAt;
    }
    // 旧回执通知没有直接关联，只有墙钟无法判定时才用它的入库顺序。
    return order?.earlierMessageIds.has(m.id) === true;
  });
  findings.push(
    promiseHit
      ? {
          checkId: "prohibited_promise",
          label: "严禁越权承诺与无回执报到账",
          status: "high_risk",
          messageId: promiseHit.id,
          excerpt: promiseHit.body.slice(0, 56),
          suggestion: "高风险项：须人工复核并核对原话上下文，严禁承诺全额赔付或未获回执宣称到账",
        }
      : {
          checkId: "prohibited_promise",
          label: "严禁越权承诺与无回执报到账",
          status: "pass",
          messageId: null,
          excerpt: "未发现越权承诺或无回执宣称到账",
          suggestion: "—",
        },
  );

  return {
    roomId: input.roomId,
    checkedMessages: publicStaff.length,
    findings,
    highRiskCount: findings.filter((f) => f.status === "high_risk").length,
    warnCount: findings.filter((f) => f.status === "warn").length,
    reviewedAt: input.reviewedAt ?? Date.now(),
  };
}
