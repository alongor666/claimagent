import crypto from "node:crypto";
import { singleCaseRecipient } from "./v4-single-case";

// 合成资料（ADR 0042）：11 组双方事故涉第三者人伤独立单案纯逻辑模块。
export const INJURY_SINGLE_CASE_PACK_ID = "11";
export const INJURY_THIRD_PARTY_RECIPIENT = "SYN-THIRD-PARTY";
export const INJURY_ROUTING_CALIBER_NOTE =
  "分流仍沿用单一总估损口径（ADR 0005 待定），不宣称规则引擎已按车物/人伤独立判重案";

export interface PropertyExposureDetails {
  exposureType: "property_own_vehicle";
  subrogationApplicable: true;
  recipientId: typeof singleCaseRecipient;
  approvedAmount: number;
  ownShareRate: number;
  ownShareAmount: number;
  subrogationShareRate: number;
  subrogationAdvanceAmount: number;
  totalPayable: number;
  subrogationRef?: string;
  recoveryDeadlineNote: string;
  r4ApprovedAt?: number;
  basis: string;
}

export interface InjuryDirectPayoutReceipt {
  receiptId: string;
  caseId: string;
  recipientId: typeof INJURY_THIRD_PARTY_RECIPIENT;
  mediationAgreementId: string;
  amount: number;
  settledAt: number;
  synthetic: true;
  note: string;
}

export interface InjuryExposureDetails {
  exposureType: "third_party_personal_injury";
  injuredParty: "third_party_occupant";
  injuredPartyLabel: "对方车辆乘员（第三者）";
  subrogationApplicable: false;
  recipientId: typeof INJURY_THIRD_PARTY_RECIPIENT;
  compulsoryMedicalLimit: number;
  compulsoryDisabilityLimit: number;
  medicalAndNutritionApproved: number;
  compulsoryMedicalPaid: number;
  commercialThirdPartyExcessBase: number;
  commercialThirdPartyLiabilityRate: number;
  commercialThirdPartyMedicalPaid: number;
  lostIncomeNursingTransportApproved: number;
  compulsoryDisabilityPaid: number;
  totalPayable: number;
  mediationAgreementId?: string;
  directPayoutReceipt?: InjuryDirectPayoutReceipt;
  basis: string;
}

export interface InjuryCaseWorkflowDetails {
  injuredParty: "third_party_occupant";
  routingCaliberNote: string;
  subrogationAdvisedProposalId?: string;
  dispatch?: {
    dispatchId: string;
    onsiteSurveyor: string;
    injurySpecialist: string;
    etaSummary: string;
    dispatchedAt: number;
  };
  liability?: {
    docId: string;
    submittedAt: number;
    verifiedAt?: number;
    otherPartyShare?: number;
    insuredShare?: number;
    determination?: string;
  };
  subrogation?: {
    subrogationId: string;
    proposalId?: string;
    confirmedAt: number;
    scope: "property_damage_other_party_70pct";
    advanceAmount: number;
    recoveryReminder: string;
  };
  custody?: {
    offeredAt: number;
    cardId: string;
    custodyId?: string;
    confirmedAt?: number;
    syntheticDisclaimer: string;
  };
  hospitalVisit?: {
    visitId: string;
    hospitalName: string;
    injuryStatus: string;
    recordedAt: number;
    publicSummary: string;
    internalMedicalAuditNote?: string;
  };
  medicalBills?: {
    bundleId: string;
    items: string[];
    submittedAt: number;
    verifiedAt?: number;
    medicareCoverageNote?: string;
  };
  expenseBroadcast?: {
    broadcastId: string;
    broadcastAt: number;
    r4ApprovedAt: number;
    injuryMedicalApproved: number;
    injuryOtherApproved: number;
    propertyApproved: number;
    medicareNote: string;
  };
  mediation?: {
    proposalId: string;
    proposedAt: number;
    agreementId?: string;
    signedAt?: number;
    injuryPayable: number;
    propertyPayable: number;
    subrogationAdvance: number;
  };
}

export const injuryEventLabels = {
  dispatchOnsiteAndInjury: "派出「现场查勘 + 人伤专员」双岗工单",
  submitLiabilityDoc: "客户提交合成《道路交通事故认定书》",
  verifyLiability: "授权岗位核验责任比例（对方主责 70% / 本方次责 30%）",
  confirmSubrogation: "客户确认申请对方 70% 本车车损代位求偿",
  offerInjuryCustody: "发送「人伤无忧托管」服务卡与合成声明",
  confirmInjuryCustody: "客户确认授权开启「人伤无忧托管」",
  recordHospitalVisit: "登记模拟医院探视与伤情稳定回执",
  submitMedicalBills: "客户提交合成医疗票据组",
  verifyAndBroadcastExpenses: "核验医疗票据与车损 R4 核损并发布阶段费用播报",
  proposeMediation: "发起三方诉前调解草案（双 Exposure 分账）",
  signMediation: "客户签署《合成三方诉前调解协议》",
} as const;

export const injuryActionControls = {
  dispatchOnsiteAndInjury: ["adjuster", "派出「现场查勘 + 人伤专员」双岗工单"],
  submitLiabilityDoc: ["customer", "提交合成《道路交通事故认定书》"],
  verifyLiability: ["adjuster", "核验事故认定书与双方责任比例"],
  confirmSubrogation: ["customer", "确认申请车损代位求偿（对方 70%）"],
  offerInjuryCustody: ["adjuster", "发送「人伤无忧托管」服务卡"],
  confirmInjuryCustody: ["customer", "确认授权「人伤无忧托管」"],
  recordHospitalVisit: ["adjuster", "登记模拟医院探视回执"],
  submitMedicalBills: ["customer", "提交合成医疗票据组"],
  verifyAndBroadcastExpenses: ["adjuster", "核验医疗票据并通过车损 R4 核损播报费用"],
  proposeMediation: ["adjuster", "发起三方诉前调解草案"],
  signMediation: ["customer", "签署《合成三方诉前调解协议》"],
} as const;

export type InjuryActionKey = keyof typeof injuryActionControls;

export function isInjurySingleCase(
  run: { singleCaseRehearsal?: boolean; packId?: string } | null | undefined,
): boolean {
  return Boolean(run?.singleCaseRehearsal && run.packId === INJURY_SINGLE_CASE_PACK_ID);
}

export function createInitialInjuryCaseDetails(): InjuryCaseWorkflowDetails {
  return {
    injuredParty: "third_party_occupant",
    routingCaliberNote: INJURY_ROUTING_CALIBER_NOTE,
  };
}

export function computeDualExposureSettlement(options: {
  subrogationRef?: string;
  r4ApprovedAt?: number;
  mediationAgreementId?: string;
  directPayoutReceipt?: InjuryDirectPayoutReceipt;
} = {}): {
  propertyExposure: PropertyExposureDetails;
  injuryExposure: InjuryExposureDetails;
} {
  const compulsoryMedicalLimit = 18_000;
  const compulsoryDisabilityLimit = 180_000;
  const medicalAndNutritionApproved = 23_000;
  const lostIncomeNursingTransportApproved = 2_000;
  const insuredShare = 0.3;
  const otherPartyShare = 0.7;
  const propertyApproved = 5_000;

  const compulsoryMedicalPaid = Math.min(medicalAndNutritionApproved, compulsoryMedicalLimit);
  const commercialThirdPartyExcessBase = Math.max(0, medicalAndNutritionApproved - compulsoryMedicalLimit);
  const commercialThirdPartyMedicalPaid = Math.round(commercialThirdPartyExcessBase * insuredShare);
  const compulsoryDisabilityPaid = Math.min(lostIncomeNursingTransportApproved, compulsoryDisabilityLimit);
  const injuryTotalPayable =
    compulsoryMedicalPaid + commercialThirdPartyMedicalPaid + compulsoryDisabilityPaid;

  const ownShareAmount = Math.round(propertyApproved * insuredShare);
  const subrogationAdvanceAmount = propertyApproved - ownShareAmount;
  const propertyTotalPayable = ownShareAmount + subrogationAdvanceAmount;

  return {
    propertyExposure: {
      exposureType: "property_own_vehicle",
      subrogationApplicable: true,
      recipientId: singleCaseRecipient,
      approvedAmount: propertyApproved,
      ownShareRate: insuredShare,
      ownShareAmount,
      subrogationShareRate: otherPartyShare,
      subrogationAdvanceAmount,
      totalPayable: propertyTotalPayable,
      ...(options.subrogationRef ? { subrogationRef: options.subrogationRef } : {}),
      recoveryDeadlineNote:
        "合成追偿时效提醒：车损代位求偿追偿台账已登记，请保留事故认定书与赔付凭证并跟进追偿时效（示例/合成）。",
      ...(options.r4ApprovedAt !== undefined ? { r4ApprovedAt: options.r4ApprovedAt } : {}),
      basis:
        "本车车损 R4 核损终审 ¥5,000 = 本方 30% 次责商业车损险 ¥1,500 + 对方 70% 主责车损代位先行赔付 ¥3,500，赔付被保险人 SYN-INSURED（示例/合成）。",
    },
    injuryExposure: {
      exposureType: "third_party_personal_injury",
      injuredParty: "third_party_occupant",
      injuredPartyLabel: "对方车辆乘员（第三者）",
      subrogationApplicable: false,
      recipientId: INJURY_THIRD_PARTY_RECIPIENT,
      compulsoryMedicalLimit,
      compulsoryDisabilityLimit,
      medicalAndNutritionApproved,
      compulsoryMedicalPaid,
      commercialThirdPartyExcessBase,
      commercialThirdPartyLiabilityRate: insuredShare,
      commercialThirdPartyMedicalPaid,
      lostIncomeNursingTransportApproved,
      compulsoryDisabilityPaid,
      totalPayable: injuryTotalPayable,
      ...(options.mediationAgreementId ? { mediationAgreementId: options.mediationAgreementId } : {}),
      ...(options.directPayoutReceipt ? { directPayoutReceipt: options.directPayoutReceipt } : {}),
      basis:
        "第三者人伤（非本车乘员，禁止代位求偿）：医保内医疗及营养费 ¥23,000（交强险医疗限额先赔 ¥18,000 + 超额 ¥5,000×30% 三者险 ¥1,500）+ 误工/护理/交通费 ¥2,000（交强险伤残限额 18 万内全赔）= ¥21,500，依三方调解协议直赔第三者专户 SYN-THIRD-PARTY（示例/合成）。",
    },
  };
}

export function buildInjuryDirectPayoutReceipt(
  caseId: string,
  mediationAgreementId: string,
  settledAt: number,
): InjuryDirectPayoutReceipt {
  return {
    receiptId: "DIRECT-RCPT-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
    caseId,
    recipientId: INJURY_THIRD_PARTY_RECIPIENT,
    mediationAgreementId,
    amount: 21_500,
    settledAt,
    synthetic: true,
    note: "依三方调解协议由保险公司直赔第三者专户（示例/合成，绝不打入本车被保险人个人账户）。",
  };
}

export function injuryReportProgressMessages(caseId: string): string[] {
  return [
    `已记录您确认的现场安全情况及双方事故涉对方人员受伤信息（合成演练；${INJURY_ROUTING_CALIBER_NOTE}）。`,
    `已收到您的合成报案，案号 ${caseId}，已命中强制现场查勘并阻断自助快赔，正在为您接入理赔管家。`,
    "双方涉人伤受控报案回执已生成，请留意理赔管家的联系。",
  ];
}

export function injuryWelcomeMessage(boundary: string): string {
  return [
    "您好，我是安安 Agent。您的双方涉人伤合成报案已受理。",
    "安全优先提示：请优先救治伤者并确保现场安全，必要时立即拨打 120 急救与 122 交警报警（本演练仅作文案安全引导，不接入真实急救或报警系统）。",
    "重要防私了提醒：在责任与医疗费用核验完成前，请切勿私下现金私了或先行垫付赔款，以免影响后续理赔与直赔核对。",
    "请先在群里说明对方伤者的具体伤情与当前送医情况，理赔管家核实后会立即接手为您推进后续流程。",
    boundary,
  ].join("\n");
}

export function injurySafetyPublicMessage(): string {
  return "理赔管家已完成人伤安全核实：已确认对方伤者由 120 送医检查且现场安全，请切勿私下现金私了或先行垫付，后续将按双岗派单与人伤无忧托管规范办理。";
}

export function injurySingleCaseCurrentStage(
  has: (key: string) => boolean,
  feedbackClosed: boolean,
): string | undefined {
  if (feedbackClosed) return "回访已提交";
  const stages: [string, string][] = [
    ["closed", "已结案，等待回访"],
    ["receipt", "双 Exposure 赔付回执已核验（车损五一致 + 人伤直赔）"],
    ["payout", "合成付款已发起，等待到账回执"],
    ["paymentApproved", "模拟核赔通过"],
    ["bill", "双 Exposure 分项账单已发布"],
    ["signMediation", "三方调解协议已签署"],
    ["proposeMediation", "三方诉前调解草案待签署"],
    ["verifyAndBroadcastExpenses", "医疗核验与车损 R4 核准完成，已发布阶段费用播报"],
    ["submitMedicalBills", "合成医疗票据组已提交，待核验"],
    ["recordHospitalVisit", "模拟医院探视已登记（伤情稳定）"],
    ["confirmInjuryCustody", "人伤无忧托管已授权开启"],
    ["offerInjuryCustody", "人伤无忧托管服务卡待客户确认"],
    ["confirmSubrogation", "车损 70% 代位求偿申请已确认"],
    ["verifyLiability", "事故认定书已核验（对方主责 70% / 本方次责 30%）"],
    ["submitLiabilityDoc", "合成事故认定书已提交，待核验"],
    ["intakeConfirmed", "现场影像与双证四项已签收"],
    ["photoConfirmed", "现场影像已核验，等待双证"],
    ["photo", "现场影像已上传，等待查勘核验"],
    ["dispatchOnsiteAndInjury", "已派单现场查勘与人伤专员"],
    ["humanReply", "理赔管家已认领回应（L2 副驾稳态就绪）"],
    ["safety", "人伤安全核实已完成"],
    ["humanClaim", "理赔管家已认领人伤群聊"],
    ["human", "人伤线索已触发 L3 人工接管，待认领"],
    ["joined", "已入群（安安已发 120/122 安全与防私了引导）"],
    ["reported", "双方涉人伤合成报案已受理（强制现场查勘）"],
  ];
  return stages.find(([key]) => has(key))?.[1];
}

export function allowedInjurySingleCaseActions(input: {
  done: (key: string) => boolean;
  hasMissingIntakeDocs: boolean;
  hasUnverifiedIntakeDocs: boolean;
  subrogationAdvised: boolean;
  hasClaim: boolean;
}): string[] {
  const { done, hasMissingIntakeDocs, hasUnverifiedIntakeDocs, subrogationAdvised, hasClaim } = input;
  if (!done("dispatchOnsiteAndInjury")) return ["dispatchOnsiteAndInjury"];
  if (!done("photo")) return ["photo"];
  if (!done("photoConfirmed")) return ["photoConfirmed"];
  if (!done("intakeConfirmed")) {
    const out: string[] = [];
    if (hasMissingIntakeDocs) out.push("submitIntakeDocs");
    if (hasUnverifiedIntakeDocs) out.push("verifyIntakeDocs");
    return out;
  }
  if (!done("submitLiabilityDoc")) return ["submitLiabilityDoc"];
  if (!done("verifyLiability")) return ["verifyLiability"];
  if (!done("confirmSubrogation")) {
    return subrogationAdvised ? ["confirmSubrogation"] : [];
  }
  if (!done("offerInjuryCustody")) return ["offerInjuryCustody"];
  if (!done("confirmInjuryCustody")) return ["confirmInjuryCustody"];
  if (!done("recordHospitalVisit")) return ["recordHospitalVisit"];
  if (!done("submitMedicalBills")) return ["submitMedicalBills"];
  if (!done("verifyAndBroadcastExpenses")) return ["verifyAndBroadcastExpenses"];
  if (!done("proposeMediation")) return ["proposeMediation"];
  if (!done("signMediation")) return ["signMediation"];
  if (!done("bill")) return ["bill"];
  if (!done("confirmRecipient")) {
    if (!done("billReview") || done("billReviewDone")) {
      if (done("confirmRecipientCheck")) return ["confirmRecipient"];
      if (done("humanReply") && hasClaim) return ["confirmRecipientCheck"];
    }
    return [];
  }
  if (!done("payout")) {
    if (!done("billReview") || done("billReviewDone")) {
      return [!done("paymentApproved") ? "paymentApproved" : "payout"];
    }
    return [];
  }
  if (!done("receipt")) return ["receipt"];
  if (!done("closed")) return ["closed"];
  if (!done("good") && !done("low")) return ["good", "low"];
  if (done("low") && !done("feedback") && !done("supervisorFeedback")) {
    if (done("escalated")) {
      if (!done("supervisor")) return ["supervisor"];
      if (!done("supervisorPending")) return ["supervisorFeedback", "supervisorPending"];
      if (!done("supervisorAgain")) return ["supervisorAgain"];
      return ["supervisorFeedback"];
    }
    const out: string[] = [];
    if (!done("followup")) out.push("followup");
    else out.push("feedback", "dissatisfied");
    out.push("escalated");
    return out;
  }
  return [];
}

export function makeInjuryDualExposureBill(details?: {
  propertyExposure?: PropertyExposureDetails;
  injuryExposure?: InjuryExposureDetails;
  injuryCase?: InjuryCaseWorkflowDetails;
}) {
  const fallback = computeDualExposureSettlement({
    subrogationRef: details?.injuryCase?.subrogation?.subrogationId,
    r4ApprovedAt: details?.injuryCase?.expenseBroadcast?.r4ApprovedAt,
    mediationAgreementId: details?.injuryCase?.mediation?.agreementId,
  });
  const propertyExposure = details?.propertyExposure ?? fallback.propertyExposure;
  const injuryExposure = details?.injuryExposure ?? fallback.injuryExposure;
  const items = [
    {
      coverage: "示例商业车损险（本方 30% 次责）",
      label: "本车车损本方次责赔付",
      amount: propertyExposure.ownShareAmount,
      deduction: 0,
      basis: "R4 核损终审 ¥5,000 × 本方次责 30%，收款方 SYN-INSURED（示例/合成）",
    },
    {
      coverage: "示例车损代位求偿（对方 70% 主责）",
      label: "本车车损代位先行赔付",
      amount: propertyExposure.subrogationAdvanceAmount,
      deduction: 0,
      basis: `R4 核损终审 ¥5,000 × 对方主责 70%（代位台账 ${propertyExposure.subrogationRef ?? "SUBRO-SYN"}），收款方 SYN-INSURED（示例/合成）`,
    },
  ];
  return {
    items,
    total: propertyExposure.totalPayable,
    recipientId: propertyExposure.recipientId,
    dualExposure: {
      propertyExposure,
      injuryExposure,
    },
  };
}

export function sanitizeInjuryCaseForRole(
  injuryCase: InjuryCaseWorkflowDetails | undefined,
  includeInternal: boolean,
): InjuryCaseWorkflowDetails | undefined {
  if (!injuryCase) return undefined;
  if (includeInternal || !injuryCase.hospitalVisit) return injuryCase;
  const { internalMedicalAuditNote: _omit, ...publicVisit } = injuryCase.hospitalVisit;
  return {
    ...injuryCase,
    hospitalVisit: publicVisit,
  };
}

export function makeSyntheticId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export interface InjuryActionContext {
  action: InjuryActionKey;
  single: {
    propertyExposure?: PropertyExposureDetails;
    injuryExposure?: InjuryExposureDetails;
    injuryCase?: InjuryCaseWorkflowDetails;
  } | undefined;
  input: Record<string, unknown>;
  note: string;
  requestId: string;
  reject: (status: number, message: string) => never;
  postPublic: (role: "customer" | "system", body: string, txnId: string) => void;
  appendInternalAuditCard: (visitId: string, hospitalName: string, injuryStatus: string, auditNote: string) => void;
  markSurveyDispatched: () => void;
  markR4Approved: (formalAmount: number) => void;
}

export function executeInjurySingleCaseAction(ctx: InjuryActionContext): void {
  const { action, single, input, note, requestId, postPublic } = ctx;
  const reject: (status: number, message: string) => never = ctx.reject;
  switch (action) {
    case "dispatchOnsiteAndInjury": {
      if (!single) reject(409, "当前案件不支持双岗人伤派单");
      const injuryCase = single.injuryCase ??= createInitialInjuryCaseDetails();
      const dispatchId = makeSyntheticId("DISP-SYN");
      injuryCase.dispatch = {
        dispatchId,
        onsiteSurveyor: "合成现场查勘员 A",
        injurySpecialist: "合成人伤专员 B",
        etaSummary: "预计 20 分钟内到场查勘并跟进医院人伤核实（示例/合成时间轴）",
        dispatchedAt: Date.now(),
      };
      ctx.markSurveyDispatched();
      postPublic(
        "system",
        `已派出「现场查勘员 + 人伤专员」双岗合成工单（${dispatchId}）：合成现场查勘员 A、合成人伤专员 B 已接单，${injuryCase.dispatch.etaSummary}。`,
        requestId,
      );
      return;
    }
    case "submitLiabilityDoc": {
      if (!single) reject(409, "当前案件不支持提交合成事故认定书");
      const injuryCase = single.injuryCase ??= createInitialInjuryCaseDetails();
      const docId = makeSyntheticId("ACC-SYN");
      injuryCase.liability = { docId, submittedAt: Date.now() };
      postPublic(
        "customer",
        `已提交合成《道路交通事故认定书》（凭证编号：${docId}），请理赔管家核验责任比例。`,
        requestId,
      );
      return;
    }
    case "verifyLiability": {
      const injuryCase = single?.injuryCase;
      if (!injuryCase?.liability || input.docId !== injuryCase.liability.docId) {
        reject(409, "事故认定书编号与本案提交记录不匹配");
      }
      injuryCase.liability.verifiedAt = Date.now();
      injuryCase.liability.otherPartyShare = 70;
      injuryCase.liability.insuredShare = 30;
      injuryCase.liability.determination = "对方主责（70%）/ 本方次责（30%）";
      postPublic(
        "system",
        `授权理赔岗位已核验《道路交通事故认定书》（${injuryCase.liability.docId}）：认定对方主责（70%）/ 本方次责（30%），伤者为对方车辆乘员（第三者）。车损与第三者人伤将按双 Exposure 规则分账处理（示例/合成）。`,
        requestId,
      );
      return;
    }
    case "confirmSubrogation": {
      const injuryCase = single?.injuryCase;
      if (!injuryCase?.subrogationAdvisedProposalId) {
        reject(409, "请先完成理赔管家代位求偿合规告知后再确认申请");
      }
      if (input.proposalId !== undefined && input.proposalId !== injuryCase.subrogationAdvisedProposalId) {
        reject(409, "代位求偿提案编号与本案记录不匹配");
      }
      const subrogationId = makeSyntheticId("SUBRO-SYN");
      injuryCase.subrogation = {
        subrogationId,
        proposalId: injuryCase.subrogationAdvisedProposalId,
        confirmedAt: Date.now(),
        scope: "property_damage_other_party_70pct",
        advanceAmount: 3500,
        recoveryReminder:
          "合成追偿时效提醒：代位追偿权自赔偿之日起依法适用诉讼时效管理，请保留事故认定书与赔付凭证（示例/合成）。",
      };
      postPublic(
        "customer",
        `我确认就本车车损中对方主责 70% 部分申请车损代位求偿先行赔付（合成申请回执：${subrogationId}，不涉及第三者人伤）。`,
        requestId,
      );
      return;
    }
    case "offerInjuryCustody": {
      if (!single) reject(409, "当前案件不支持人伤无忧托管");
      const injuryCase = single.injuryCase ??= createInitialInjuryCaseDetails();
      const cardId = makeSyntheticId("CARD-CUSTODY");
      injuryCase.custody = {
        offeredAt: Date.now(),
        cardId,
        syntheticDisclaimer: "本项为合成演练「人伤无忧托管」服务说明，不承诺真实医疗垫付或外部医院直连结算。",
      };
      postPublic(
        "system",
        `已发送「人伤无忧托管」合成服务卡与权益清单（${cardId}）：涵盖模拟医院探视跟进、医疗票据清单指引与三方诉前调解协助。声明：全程合成演练，不承诺真实垫付或外部医院直连。`,
        requestId,
      );
      return;
    }
    case "confirmInjuryCustody": {
      const injuryCase = single?.injuryCase;
      if (!injuryCase?.custody) reject(409, "尚未发送人伤无忧托管服务卡");
      if (input.cardId !== undefined && input.cardId !== injuryCase.custody.cardId) {
        reject(409, "人伤无忧托管服务卡编号与本案记录不匹配");
      }
      const custodyId = makeSyntheticId("CUSTODY-SYN");
      injuryCase.custody.custodyId = custodyId;
      injuryCase.custody.confirmedAt = Date.now();
      postPublic(
        "customer",
        `我已阅知合成声明并确认授权开启「人伤无忧托管」服务（授权回执：${custodyId}）。`,
        requestId,
      );
      return;
    }
    case "recordHospitalVisit": {
      if (!single) reject(409, "当前案件不支持登记医院探视");
      const injuryCase = single.injuryCase ??= createInitialInjuryCaseDetails();
      const visitId = makeSyntheticId("VISIT-SYN");
      const hospitalName = "合成协作医院 A";
      const injuryStatus = "急诊清创并短期住院观察，伤情稳定、无伤残";
      const internalNote =
        "内部医疗审核提示（仅员工页可见）：已核对急诊清创与短期住院观察记录，无伤残评定指征，待收齐医保目录内发票与费用清单后复核。";
      const publicSummary = note
        ? `已登记模拟医院探视回执（${visitId}）：${note}`
        : `已登记模拟医院探视回执（${visitId}）：人伤专员已赴${hospitalName}探视对方伤者，伤情为${injuryStatus}（示例/合成）。`;
      injuryCase.hospitalVisit = {
        visitId,
        hospitalName,
        injuryStatus,
        recordedAt: Date.now(),
        publicSummary,
        internalMedicalAuditNote: internalNote,
      };
      postPublic("system", publicSummary, requestId);
      ctx.appendInternalAuditCard(visitId, hospitalName, injuryStatus, internalNote);
      return;
    }
    case "submitMedicalBills": {
      if (!single) reject(409, "当前案件不支持提交合成医疗票据组");
      const injuryCase = single.injuryCase ??= createInitialInjuryCaseDetails();
      const bundleId = makeSyntheticId("MED-SYN");
      injuryCase.medicalBills = {
        bundleId,
        items: ["门诊/住院发票（合成）", "医疗费用清单（合成）", "诊断证明（合成）"],
        submittedAt: Date.now(),
      };
      postPublic(
        "customer",
        `已提交合成医疗票据组（凭证编号：${bundleId}，含门诊/住院发票、医疗费用清单与诊断证明）。`,
        requestId,
      );
      return;
    }
    case "verifyAndBroadcastExpenses": {
      const injuryCase = single?.injuryCase;
      if (!single || !injuryCase?.medicalBills || input.bundleId !== injuryCase.medicalBills.bundleId) {
        reject(409, "医疗票据组编号与本案提交记录不匹配");
      }
      const now = Date.now();
      const { propertyExposure, injuryExposure } = computeDualExposureSettlement({
        subrogationRef: injuryCase.subrogation?.subrogationId,
        r4ApprovedAt: now,
      });
      single.propertyExposure = propertyExposure;
      single.injuryExposure = injuryExposure;
      injuryCase.medicalBills.verifiedAt = now;
      injuryCase.medicalBills.medicareCoverageNote =
        "医保目录内合理医疗费与营养费核验 ¥23,000，误工/护理/交通费核验 ¥2,000（示例/合成）。";
      injuryCase.expenseBroadcast = {
        broadcastId: makeSyntheticId("EXP-SYN"),
        broadcastAt: now,
        r4ApprovedAt: now,
        injuryMedicalApproved: injuryExposure.medicalAndNutritionApproved,
        injuryOtherApproved: injuryExposure.lostIncomeNursingTransportApproved,
        propertyApproved: propertyExposure.approvedAmount,
        medicareNote: injuryCase.medicalBills.medicareCoverageNote,
      };
      ctx.markR4Approved(propertyExposure.totalPayable);
      postPublic(
        "system",
        `已完成医疗票据核验（${injuryCase.medicalBills.bundleId}）及本车车损 R4 核损终审通过，现发布阶段费用透明播报（示例/合成）：① 第三者人伤核验项：医保内医疗费及营养费 ¥23,000、误工/护理/交通费 ¥2,000（具体赔付须待三方调解协议签署后按交强险分项限额与商业三者险 30% 次责核定）；② 本车车损 R4 核准：¥5,000（本方 30% 次责 ¥1,500 + 对方 70% 代位先行 ¥3,500）。`,
        requestId,
      );
      return;
    }
    case "proposeMediation": {
      const injuryCase = single?.injuryCase;
      if (!single || !injuryCase || !single.injuryExposure || !single.propertyExposure) {
        reject(409, "须先完成医疗票据核验与车损 R4 核损终审");
      }
      const proposalId = makeSyntheticId("MED-PROP");
      injuryCase.mediation = {
        proposalId,
        proposedAt: Date.now(),
        injuryPayable: single.injuryExposure.totalPayable,
        propertyPayable: single.propertyExposure.totalPayable,
        subrogationAdvance: single.propertyExposure.subrogationAdvanceAmount,
      };
      postPublic(
        "system",
        `授权理赔岗位已发起三方诉前调解草案（${proposalId}，合成待签署）：① 第三者人伤调解拟定方案：交强险医疗限额 ¥18,000 + 商业三者险超额 30% 分摊 ¥1,500 + 交强险伤残限额内误工护理交通 ¥2,000，合计拟定 ¥21,500，签署后由我司直赔第三者专户 SYN-THIRD-PARTY（绝不打入被保险人个人账户）；② 本车车损拟定方案：¥5,000（本方 30% ¥1,500 + 对方 70% 代位先行 ¥3,500）付给被保险人 SYN-INSURED。请审阅并签署调解协议。`,
        requestId,
      );
      return;
    }
    case "signMediation": {
      const injuryCase = single?.injuryCase;
      if (!single || !injuryCase?.mediation || input.proposalId !== injuryCase.mediation.proposalId) {
        reject(409, "调解草案编号与本案记录不匹配");
      }
      const agreementId = makeSyntheticId("MED-AGREE");
      injuryCase.mediation.agreementId = agreementId;
      injuryCase.mediation.signedAt = Date.now();
      if (single.injuryExposure) {
        single.injuryExposure.mediationAgreementId = agreementId;
      }
      postPublic(
        "customer",
        `我已审阅并签署《合成三方诉前调解协议》（协议编号：${agreementId}），确认第三者人伤赔款 ¥21,500 直赔第三者专户 SYN-THIRD-PARTY，本车车损 ¥5,000（含 70% 代位先行 ¥3,500）赔付至被保险人 SYN-INSURED。`,
        requestId,
      );
      return;
    }
  }
}
