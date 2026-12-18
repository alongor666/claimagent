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

export interface SingleCaseDetails {
  shopId?: string;
  repairEvidenceId?: string;
  bill?: SingleCaseBillEvidence;
  payment?: SingleCasePayment;
  receipt?: SingleCasePayment & { receiptId: string };
  referral?: { version: string; source: "staff" | "question" | "scheduled"; proposalId: string; messageId: string; shopIds: string[] };
}

export function matchesSingleCaseBill(bill: SingleCaseBillEvidence | undefined, input: Record<string, unknown>): boolean {
  return Boolean(bill && bill.caseId === input.caseId && bill.billVersion === input.billVersion &&
    bill.recipientId === input.recipientId && bill.amount === input.amount);
}
