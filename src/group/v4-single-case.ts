import { compactForGuardrail } from "../core/outbound-filter";
import { getDb } from "../store";
import type { InjuryCaseWorkflowDetails, InjuryExposureDetails, PropertyExposureDetails } from "./v4-injury-case";

// The dedicated synthetic scene stores the evidence needed to verify the next action.
export const singleCaseVehicleModel = "常见乘用车（合成示例）";
export const singleCaseRecipient = "SYN-INSURED";
export const independentRepairShop = "independent";

export interface SingleCaseBillEvidence {
  caseId: string;
  billVersion: string;
  recipientId: string;
  amount: number;
}

export interface SingleCasePayment extends SingleCaseBillEvidence {
  payoutId: string;
}

export interface SyntheticSettlementReceipt extends SingleCasePayment {
  receiptId: string;
  source: "synthetic_settlement";
  settledAt: number;
}

export interface SingleCaseDetails {
  shopId?: string;
  repairEvidenceId?: string;
  bill?: SingleCaseBillEvidence;
  payment?: SingleCasePayment;
  // Earlier completed rehearsals may lack the independent settlement source.
  receipt?: SingleCasePayment & { receiptId: string } & Partial<Pick<SyntheticSettlementReceipt, "source" | "settledAt">>;
  referral?: { version: string; source: "staff" | "question" | "scheduled"; proposalId: string; messageId: string; shopIds: string[] };
  propertyExposure?: PropertyExposureDetails;
  injuryExposure?: InjuryExposureDetails;
  injuryCase?: InjuryCaseWorkflowDetails;
}

export function matchesSingleCaseBill(bill: SingleCaseBillEvidence | undefined,
  input: Partial<Record<keyof SingleCaseBillEvidence, unknown>>): boolean {
  return Boolean(bill && bill.caseId === input.caseId && bill.billVersion === input.billVersion &&
    bill.recipientId === input.recipientId && bill.amount === input.amount);
}

export const singleCaseSettlementReplies = {
  assessmentPending: "本案仍在查勘或定损阶段，尚未发起模拟付款。",
  assessmentApproved: "本案线上定损已核准。合成理算以本案维修凭证核验结果为准，目前尚未发起模拟付款。",
  billed: "本案合成理算账单已发布，正在办理核赔，尚未发起模拟付款。",
  paymentApproved: "本案模拟核赔已通过，尚未发起模拟付款，也未收到合成到账回执。",
  paymentSent: "本案已发起模拟付款，正在等待合成到账回执。",
  receiptConfirmed: "本案合成到账回执已核验，您可在群内查看已确认的进展。",
} as const;
export type SingleCaseSettlementStage = keyof typeof singleCaseSettlementReplies;

const settlementOrder = Object.keys(singleCaseSettlementReplies) as SingleCaseSettlementStage[];
const settlementClaims = [
  { requires: "billed", text: /(?:账单|理算结果)(?:已发布|已出具)|已(?:发布|出具)(?:正式|合成)?(?:理算)?账单/ },
  { requires: "paymentApproved", text: /(?:核赔(?:已经?|已成功)(?:通过|完成)|已(?:经)?(?:完成|通过)(?:本案)?(?:模拟|合成)?核赔)/ },
  { requires: "paymentSent", text: /(?:已(?:经)?(?:发起|提交|完成|执行)(?:本案)?(?:模拟|合成|财务)?(?:支付|付款|打款|转账)|已(?:经)?进入(?:模拟|合成|财务)?(?:支付|付款)(?:流程|阶段)?|(?:已|已经)(?:支付|付款|打款|转账)|(?:款项|赔款|理赔款)?(?:模拟|合成)?(?:付款|支付|打款)(?:已发起|已完成|成功))/ },
] satisfies { requires: SingleCaseSettlementStage; text: RegExp }[];
const waitingClaims = [
  { before: "paymentSent", text: /(?:尚未|还未|未曾|没有)(?:发起|提交)?(?:模拟|合成|财务)?(?:支付|付款|打款|转账)/ },
  { before: "receiptConfirmed", text: /(?:尚未|还未|未曾|没有)(?:收到|取得|核验)(?:本案)?(?:模拟|合成)?到账回执/ },
] satisfies { before: SingleCaseSettlementStage; text: RegExp }[];

export function singleCaseSettlementConflict(stage: SingleCaseSettlementStage | undefined, body: string): boolean {
  if (!stage) return false;
  const text = compactForGuardrail(body);
  const reached = settlementOrder.indexOf(stage);
  return settlementClaims.some(claim => reached < settlementOrder.indexOf(claim.requires) && claim.text.test(text)) ||
    waitingClaims.some(claim => reached >= settlementOrder.indexOf(claim.before) && claim.text.test(text));
}

export function settleSyntheticPayment(roomId: string, payment: SingleCasePayment, settledAt: number): boolean {
  const result = getDb().prepare(`INSERT INTO group_synthetic_settlement_receipts
    (room_id, receipt_id, case_id, payout_id, bill_version, recipient_id, amount, settled_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(room_id) DO NOTHING`)
    .run(roomId, "RCPT-" + crypto.randomUUID(), payment.caseId, payment.payoutId, payment.billVersion,
      payment.recipientId, payment.amount, settledAt);
  return Number((result as { changes: number | bigint }).changes) === 1;
}

export function readSyntheticSettlement(roomId: string): SyntheticSettlementReceipt | undefined {
  const result = getDb().prepare(`SELECT receipt_id AS receiptId, case_id AS caseId, payout_id AS payoutId,
    bill_version AS billVersion, recipient_id AS recipientId, amount, settled_at AS settledAt
    FROM group_synthetic_settlement_receipts WHERE room_id = ?`).get(roomId) as
    Omit<SyntheticSettlementReceipt, "source"> | undefined;
  if (result) return { ...result, source: "synthetic_settlement" };
}
