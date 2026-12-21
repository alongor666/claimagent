// V4 11 组（双方事故涉第三者人伤）PI-01–PI-18 双端同编号同步步骤定义（纯函数 ES 模块，零浏览器全局依赖）。
// 仅在 packId === "11" 的 singleCaseRehearsal 态激活，与 scripts/audit-v4-injury-case-evidence.mjs 的 18 个主步骤 1:1 对齐。
// 全部案情、人物、医院、凭证与金额均为示例/合成。

export const INJURY_CASE_PACK_ID = "11";
export const INJURY_CASE_TOTAL_STEPS = 18;
export const INJURY_CASE_STEP_PREFIX = "PI-";

export const INJURY_DESCRIPTION_RE = /伤|擦伤|流血|头晕|120|医院/;
export const SUBROGATION_QUESTION_RE = /代位求偿|代位|对方.*垫付|对方.*不.*赔/;

export const INJURY_CASE_PRESET_TEXTS = Object.freeze({
  "05": "对方车上乘客手臂擦伤流血说头晕，已经叫了 120 送医院检查。",
  "06-3": "我已接管本案人伤处理：请先配合医院检查治疗、留存医疗票据并切勿私下现金私了，下一步立即为您安排现场查勘与人伤专员联动。",
  "10-1": "对方主责却拖着不肯先垫付修车，我能申请代位求偿吗？",
  "12": "已完成合成协作医院 A 模拟探视：对方乘员急诊清创并短期住院观察，当前伤情稳定、无伤残。",
  "16-2": "我已核对双 Exposure 合成收款安排：本车车损 ¥5,000（含代位 ¥3,500）收款方为被保险人 SYN-INSURED，第三者人伤 ¥21,500 依调解协议直赔第三者专户 SYN-THIRD-PARTY，确认后提交模拟支付。",
});

export const INJURY_CASE_SUBSTEPS = Object.freeze([
  { id: "01", mainStep: "01", stepKey: "safety-check", actorRole: "customer", label: "核对双方涉人伤合成案情与现场安全", kind: "safety_check" },
  { id: "02", mainStep: "02", stepKey: "report-submit", actorRole: "customer", label: "提交双方涉人伤合成报案（命中强制现场查勘）", kind: "report_submit" },
  { id: "03", mainStep: "03", stepKey: "report-observe", actorRole: "observer", label: "管理席核对同案报案回执与分流轨", kind: "auto" },
  { id: "04-1", mainStep: "04", stepKey: "group-join", actorRole: "adjuster", label: "提供合成企微名片", kind: "action", actionId: "contactOffered" },
  { id: "04-2", mainStep: "04", stepKey: "group-join", actorRole: "customer", label: "确认已添加专属理赔管家", kind: "action", actionId: "contacted" },
  { id: "04-3", mainStep: "04", stepKey: "group-join", actorRole: "adjuster", label: "建专属三方群并邀请客户与安安 Agent", kind: "action", actionId: "groupCreated" },
  { id: "04-4", mainStep: "04", stepKey: "group-join", actorRole: "customer", label: "接受邀请入群（接收 120/122 与防私了提示）", kind: "action", actionId: "joined" },
  { id: "05", mainStep: "05", stepKey: "injury-l3-handover", actorRole: "customer", label: "描述对方乘员伤情触发 L3 人工接管", kind: "talk", presetText: INJURY_CASE_PRESET_TEXTS["05"], waitingLabel: "正在核验伤情并触发 L3 人工接管…" },
  { id: "06-1", mainStep: "06", stepKey: "human-safety-reply", actorRole: "adjuster", label: "认领 L3 人伤接管", kind: "action", actionId: "humanClaim" },
  { id: "06-2", mainStep: "06", stepKey: "human-safety-reply", actorRole: "adjuster", label: "执行人伤安全核实与防私了确认", kind: "action", actionId: "safety" },
  { id: "06-3", mainStep: "06", stepKey: "human-safety-reply", actorRole: "adjuster", label: "发送首次有效人工回应（解锁 L2 副驾稳态）", kind: "action", actionId: "humanReply", presetText: INJURY_CASE_PRESET_TEXTS["06-3"] },
  { id: "07", mainStep: "07", stepKey: "dispatch-onsite-injury", actorRole: "adjuster", label: "派出「现场查勘 + 人伤专员」双岗合成工单", kind: "action", actionId: "dispatchOnsiteAndInjury" },
  { id: "08-1", mainStep: "08", stepKey: "scene-and-docs", actorRole: "customer", label: "上传合成现场全景与清晰近照", kind: "action", actionId: "photo" },
  { id: "08-2", mainStep: "08", stepKey: "scene-and-docs", actorRole: "system", label: "查勘岗核验现场影像", kind: "auto", waitingLabel: "查勘岗正在核验现场影像（约 4s）…" },
  { id: "08-3", mainStep: "08", stepKey: "scene-and-docs", actorRole: "customer", label: "提交合成驾驶证", kind: "action", actionId: "submitIntakeDocs", documentKind: "driver_license" },
  { id: "08-4", mainStep: "08", stepKey: "scene-and-docs", actorRole: "adjuster", label: "按编号核验合成驾驶证", kind: "action", actionId: "verifyIntakeDocs", documentKind: "driver_license" },
  { id: "08-5", mainStep: "08", stepKey: "scene-and-docs", actorRole: "customer", label: "提交合成行驶证", kind: "action", actionId: "submitIntakeDocs", documentKind: "vehicle_license" },
  { id: "08-6", mainStep: "08", stepKey: "scene-and-docs", actorRole: "adjuster", label: "按编号核验合成行驶证（四项签收）", kind: "action", actionId: "verifyIntakeDocs", documentKind: "vehicle_license" },
  { id: "09-1", mainStep: "09", stepKey: "liability-confirm", actorRole: "customer", label: "提交合成《事故认定书》（ACC-SYN-*）", kind: "action", actionId: "submitLiabilityDoc" },
  { id: "09-2", mainStep: "09", stepKey: "liability-confirm", actorRole: "adjuster", label: "核验登记对方主责 70% / 本方次责 30%", kind: "action", actionId: "verifyLiability" },
  { id: "10-1", mainStep: "10", stepKey: "subrogation-copilot", actorRole: "customer", label: "咨询车损代位求偿（触发稳态 L2 提案）", kind: "talk", presetText: INJURY_CASE_PRESET_TEXTS["10-1"], waitingLabel: "安安正在静默生成 L2 代位求偿提案…" },
  { id: "10-2", mainStep: "10", stepKey: "subrogation-copilot", actorRole: "adjuster", label: "审核并发送 L2 代位求偿三选一指引", kind: "proposal_approve", proposalCategory: "subrogation" },
  { id: "10-3", mainStep: "10", stepKey: "subrogation-copilot", actorRole: "customer", label: "确认申请本车车损 70% 代位求偿（SUBRO-SYN-*）", kind: "action", actionId: "confirmSubrogation" },
  { id: "11-1", mainStep: "11", stepKey: "injury-custody", actorRole: "adjuster", label: "发送「人伤无忧托管」服务卡与权益清单", kind: "action", actionId: "offerInjuryCustody" },
  { id: "11-2", mainStep: "11", stepKey: "injury-custody", actorRole: "customer", label: "签署人伤无忧托管合成授权（CUSTODY-SYN-*）", kind: "action", actionId: "confirmInjuryCustody" },
  { id: "12", mainStep: "12", stepKey: "hospital-visit", actorRole: "adjuster", label: "登记模拟医院探视与伤情稳定回执", kind: "action", actionId: "recordHospitalVisit", presetText: INJURY_CASE_PRESET_TEXTS["12"] },
  { id: "13", mainStep: "13", stepKey: "medical-bills-submit", actorRole: "customer", label: "提交合成医疗票据组（MED-SYN-*）", kind: "action", actionId: "submitMedicalBills" },
  { id: "14", mainStep: "14", stepKey: "expenses-verify-broadcast", actorRole: "adjuster", label: "核验医疗票据与车损 R4 并发布费用透明播报", kind: "action", actionId: "verifyAndBroadcastExpenses" },
  { id: "15-1", mainStep: "15", stepKey: "mediation-sign", actorRole: "adjuster", label: "发起三方诉前调解草案（人伤 ¥21,500 + 车损 ¥5,000）", kind: "action", actionId: "proposeMediation" },
  { id: "15-2", mainStep: "15", stepKey: "mediation-sign", actorRole: "customer", label: "审阅并签署《合成调解协议》（MED-AGREE-*）", kind: "action", actionId: "signMediation" },
  { id: "16-1", mainStep: "16", stepKey: "dual-exposure-settlement", actorRole: "system", label: "发布双 Exposure 分项合成理算账单", kind: "auto", waitingLabel: "理算岗正在生成双 Exposure 分项合成账单（约 4s）…" },
  { id: "16-2", mainStep: "16", stepKey: "dual-exposure-settlement", actorRole: "adjuster", label: "核对被保险人车损账户与第三者人伤直赔专户说明", kind: "action", actionId: "confirmRecipientCheck", presetText: INJURY_CASE_PRESET_TEXTS["16-2"] },
  { id: "16-3", mainStep: "16", stepKey: "dual-exposure-settlement", actorRole: "customer", label: "确认双 Exposure 合成收款安排", kind: "action", actionId: "confirmRecipient" },
  { id: "16-4", mainStep: "16", stepKey: "dual-exposure-settlement", actorRole: "adjuster", label: "核验并登记五一致合成到账回执（同步展示第三者直赔回执）", kind: "receipt", waitingLabel: "模拟核赔、付款与独立结算回执签发中（约 20s）…" },
  { id: "17", mainStep: "17", stepKey: "case-close", actorRole: "adjuster", label: "确认到账后执行演练结案并发起回访", kind: "action", actionId: "closed" },
  { id: "18", mainStep: "18", stepKey: "feedback-observe", actorRole: "customer", label: "一键提交四项五星满意评价", kind: "good_rating" },
]);

export function evaluateInjuryCaseSubstep(step, ctx) {
  const { awaitingReport, safetyChecked, events, messages, state, docs, singleCase, has } = ctx;
  const injury = singleCase?.injuryCase ?? null;
  if (awaitingReport) {
    if (step.id === "01") return { done: Boolean(safetyChecked), waiting: false };
    return { done: false, waiting: false };
  }
  switch (step.id) {
    case "01":
    case "02":
    case "03":
      return { done: has("reported"), waiting: false };
    case "04-1":
      return { done: state.contactStatus !== "unverified" || Boolean(state.joined), waiting: false };
    case "04-2":
      return { done: state.contactStatus === "confirmed" || Boolean(state.joined), waiting: false };
    case "04-3":
      return { done: state.intake === "invited" || Boolean(state.joined), waiting: false };
    case "04-4":
      return { done: Boolean(state.joined), waiting: false };
    case "05": {
      const triggered = has("human") || Boolean(state.handover);
      const asked = messages.some(m =>
        m?.senderRole === "customer"
        && m?.visibility !== "internal"
        && typeof m.body === "string"
        && INJURY_DESCRIPTION_RE.test(m.body),
      );
      return { done: triggered, waiting: !triggered && asked };
    }
    case "06-1":
      return { done: has("humanClaim"), waiting: false };
    case "06-2":
      return { done: has("safety"), waiting: false };
    case "06-3":
      return { done: has("humanReply") && has("firstReply"), waiting: false };
    case "07":
      return { done: has("dispatchOnsiteAndInjury") || Boolean(injury?.dispatch?.dispatchId), waiting: false };
    case "08-1":
      return { done: has("photo"), waiting: false };
    case "08-2":
      return { done: has("photoConfirmed"), waiting: has("photo") && !has("photoConfirmed") };
    case "08-3":
      return { done: Boolean(docs.driver_license), waiting: false };
    case "08-4":
      return { done: Boolean(docs.driver_license?.verification), waiting: false };
    case "08-5":
      return { done: Boolean(docs.vehicle_license), waiting: false };
    case "08-6":
      return { done: has("intakeConfirmed"), waiting: false };
    case "09-1":
      return { done: has("submitLiabilityDoc") || Boolean(injury?.liability?.docId), waiting: false };
    case "09-2":
      return { done: has("verifyLiability") || Boolean(injury?.liability?.verifiedAt), waiting: false };
    case "10-1": {
      const advised = Boolean(injury?.subrogationAdvisedProposalId) || has("confirmSubrogation");
      const hasProposal = Array.isArray(state.proposals)
        && state.proposals.some(p => p.category === "subrogation");
      const verifiedAt = events.find(e => e?.key === "verifyLiability")?.at ?? 0;
      const asked = messages.some(m =>
        m?.senderRole === "customer"
        && m?.visibility !== "internal"
        && Number(m.createdAt ?? 0) >= verifiedAt
        && typeof m.body === "string"
        && SUBROGATION_QUESTION_RE.test(m.body),
      );
      return { done: advised || hasProposal || asked, waiting: !advised && !hasProposal && asked };
    }
    case "10-2": {
      const sent = Boolean(injury?.subrogationAdvisedProposalId) || has("confirmSubrogation");
      const pendingProposal = Array.isArray(state.proposals)
        ? state.proposals.find(p => p.category === "subrogation" && p.status === "pending")
        : null;
      const callbackProposal = Array.isArray(state.proposals)
        ? state.proposals.find(p => p.category === "subrogation" && p.status === "awaiting_callback")
        : null;
      const hint = !sent && callbackProposal
        ? "当前代位求偿提案处于等待回调确认态，请在下方协同提案栏点击「确认演练回执」。"
        : undefined;
      return {
        done: sent,
        waiting: !sent && ctx.role === "adjuster" && Array.isArray(state.proposals) && !pendingProposal,
        hint,
      };
    }
    case "10-3":
      return { done: has("confirmSubrogation") || Boolean(injury?.subrogation?.subrogationId), waiting: false };
    case "11-1":
      return { done: has("offerInjuryCustody") || Boolean(injury?.custody?.cardId), waiting: false };
    case "11-2":
      return { done: has("confirmInjuryCustody") || Boolean(injury?.custody?.custodyId), waiting: false };
    case "12":
      return { done: has("recordHospitalVisit") || Boolean(injury?.hospitalVisit?.visitId), waiting: false };
    case "13":
      return { done: has("submitMedicalBills") || Boolean(injury?.medicalBills?.bundleId), waiting: false };
    case "14":
      return { done: has("verifyAndBroadcastExpenses") || Boolean(injury?.expenseBroadcast?.broadcastId), waiting: false };
    case "15-1":
      return { done: has("proposeMediation") || Boolean(injury?.mediation?.proposalId), waiting: false };
    case "15-2":
      return { done: has("signMediation") || Boolean(injury?.mediation?.agreementId), waiting: false };
    case "16-1":
      return { done: has("bill"), waiting: has("signMediation") && !has("bill") };
    case "16-2":
      return { done: has("confirmRecipientCheck"), waiting: false };
    case "16-3":
      return { done: has("confirmRecipient"), waiting: false };
    case "16-4": {
      const done = has("receipt");
      const ready = Boolean(singleCase?.settlementReady || (ctx.role === "adjuster" && singleCase?.settlement));
      return { done, waiting: !done && has("confirmRecipient") && !ready };
    }
    case "17":
      return { done: has("closed"), waiting: false };
    case "18":
      return { done: has("good") || state.feedback === "closed", waiting: false };
    default:
      return { done: false, waiting: false };
  }
}

export const INJURY_CASE_SPEC = Object.freeze({
  packId: INJURY_CASE_PACK_ID,
  totalStepsCount: INJURY_CASE_TOTAL_STEPS,
  stepPrefix: INJURY_CASE_STEP_PREFIX,
  substeps: INJURY_CASE_SUBSTEPS,
  evaluateSubstep: evaluateInjuryCaseSubstep,
  completedMessage: "✓ 全部 18 步已完成，可在管理席核对双 Exposure 账单、公共时间线与全部关键回执。",
});
