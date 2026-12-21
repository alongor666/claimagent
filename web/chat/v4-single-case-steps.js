// V4 单案双端同编号同步步骤引擎（纯函数 ES 模块，零浏览器全局依赖）。
// 仅在 singleCaseRehearsal 态激活：
// - 02 组（#01–#26）：与 scripts/audit-v4-single-case-evidence.mjs 的 26 个主步骤 1:1 对齐。
// - 11 组（PI-01–PI-18）：按 packId === "11" 分发至 web/chat/v4-single-case-steps-injury.js，共享求值骨架。

import { INJURY_CASE_PACK_ID, INJURY_CASE_SPEC } from "./v4-single-case-steps-injury.js";

export const HANDOFF_REPLY = "我的知识不足以回答您的问题，已请专属理赔管家为您回复。";
export const PHOTO_QUESTION_RE = /照片.*怎么拍|怎么拍.*照片/;
export const MATERIALS_QUESTION_RE =
  /^(?:请问|请帮我|帮我)?(?:补传资料|补充材料|(?:我还|还)(?:需要|要)补(?:什么|哪些)(?:材料|资料)|(?:我|本案)?(?:需要|要)补(?:什么|哪些)(?:材料|资料)|(?:怎么|如何)(?:补传|补交|补充)(?:材料|资料)|(?:查|查看|查询)(?:本案|我的)?补件(?:状态|进度))(?:[？?吗呢]*)$/;

export const SINGLE_CASE_PRESET_TEXTS = Object.freeze({
  "04-5": "我来核对查勘准备，再向您说明下一步安排。",
  "06": "照片怎么拍？",
  "11-3": "我还需要补什么材料？",
  "16-2": "本场模拟电话已核对接车时段和交接地点。",
  "18": "合作网点模拟反馈：正按已核准方案修复保险杠。",
  "19": "已模拟核对完工结果和客户验车交接。",
  "23-3": "我已接手，下一步为您核对本案赔款和收款安排。",
  "23-4": "我已核对合成赔款收款对象，确认后提交模拟支付。",
});

export const SINGLE_CASE_SUBSTEPS = Object.freeze([
  { id: "01", mainStep: "01", stepKey: "safety-check", actorRole: "customer", label: "核对并确认现场安全与单方案情", kind: "safety_check" },
  { id: "02", mainStep: "02", stepKey: "report-submit", actorRole: "customer", label: "现场提交合成报案", kind: "report_submit" },
  { id: "03", mainStep: "03", stepKey: "report-observe", actorRole: "observer", label: "管理席核对同案报案回执", kind: "auto" },
  { id: "04-1", mainStep: "04", stepKey: "group-join", actorRole: "adjuster", label: "提供合成企微名片", kind: "action", actionId: "contactOffered" },
  { id: "04-2", mainStep: "04", stepKey: "group-join", actorRole: "customer", label: "确认已添加理赔管家", kind: "action", actionId: "contacted" },
  { id: "04-3", mainStep: "04", stepKey: "group-join", actorRole: "adjuster", label: "建群并邀请客户与安安 Agent", kind: "action", actionId: "groupCreated" },
  { id: "04-4", mainStep: "04", stepKey: "group-join", actorRole: "customer", label: "接受群邀请并入群", kind: "action", actionId: "joined" },
  { id: "04-5", mainStep: "04", stepKey: "group-join", actorRole: "adjuster", label: "发送管家自我介绍与查勘说明", kind: "action", actionId: "firstReply", presetText: SINGLE_CASE_PRESET_TEXTS["04-5"] },
  { id: "05", mainStep: "05", stepKey: "survey-select", actorRole: "customer", label: "确认线上自助查勘", kind: "action", actionId: "self" },
  { id: "06", mainStep: "06", stepKey: "knowledge-answer", actorRole: "customer", label: "提问：照片怎么拍？", kind: "talk", presetText: SINGLE_CASE_PRESET_TEXTS["06"], waitingLabel: "安安正在生成拍照指引…" },
  { id: "07", mainStep: "07", stepKey: "photos-submit", actorRole: "customer", label: "提交合成全景与反光近照", kind: "action", actionId: "photo" },
  { id: "08", mainStep: "08", stepKey: "vision-precheck", actorRole: "system", label: "视觉模型预检发现近照反光", kind: "auto" },
  { id: "09", mainStep: "09", stepKey: "photo-retake", actorRole: "customer", label: "只补拍一张合成清晰近照", kind: "action", actionId: "rephoto" },
  { id: "10", mainStep: "10", stepKey: "photos-confirm", actorRole: "system", label: "查勘岗后台模拟核验两张影像", kind: "auto", waitingLabel: "查勘岗后台模拟核验两张影像（约 4s）…" },
  { id: "11-1", mainStep: "11", stepKey: "documents-intake", actorRole: "customer", label: "提交合成驾驶证", kind: "action", actionId: "submitIntakeDocs", documentKind: "driver_license" },
  { id: "11-2", mainStep: "11", stepKey: "documents-intake", actorRole: "adjuster", label: "按编号核验合成驾驶证", kind: "action", actionId: "verifyIntakeDocs", documentKind: "driver_license" },
  { id: "11-3", mainStep: "11", stepKey: "documents-intake", actorRole: "customer", label: "提问：我还需要补什么材料？", kind: "talk", presetText: SINGLE_CASE_PRESET_TEXTS["11-3"], waitingLabel: "安安正在核对缺件清单…" },
  { id: "11-4", mainStep: "11", stepKey: "documents-intake", actorRole: "customer", label: "只补提交合成行驶证", kind: "action", actionId: "submitIntakeDocs", documentKind: "vehicle_license" },
  { id: "11-5", mainStep: "11", stepKey: "documents-intake", actorRole: "adjuster", label: "按编号核验合成行驶证（四项签收）", kind: "action", actionId: "verifyIntakeDocs", documentKind: "vehicle_license" },
  { id: "12", mainStep: "12", stepKey: "repair-review-request", actorRole: "customer", label: "申请初版方案修换复核", kind: "action", actionId: "review", waitingLabel: "正在生成初版修换方案（约 4s）…" },
  { id: "13", mainStep: "13", stepKey: "repair-approve", actorRole: "system", label: "后台模拟复核与线上核损核准", kind: "auto", waitingLabel: "后台模拟复核与线上核损核准中（约 24s）…" },
  { id: "14", mainStep: "14", stepKey: "referral-request", actorRole: "adjuster", label: "主动发起合作网点推荐提案", kind: "action", actionId: "requestRepairReferral", hint: "请在核准后 5 分钟内点击主动发起，超时将转为定时提案" },
  { id: "15", mainStep: "15", stepKey: "referral-send", actorRole: "adjuster", label: "审核并一键发送合作网点推荐", kind: "proposal_approve" },
  { id: "16-1", mainStep: "16", stepKey: "shop-select", actorRole: "customer", label: "确认选择合作网点（SHOP-SYN-01）", kind: "select_shop" },
  { id: "16-2", mainStep: "16", stepKey: "shop-select", actorRole: "adjuster", label: "登记模拟电话接车确认", kind: "action", actionId: "repairContact", presetText: SINGLE_CASE_PRESET_TEXTS["16-2"] },
  { id: "17", mainStep: "17", stepKey: "repair-start", actorRole: "customer", label: "确认按已核准方案开修", kind: "action", actionId: "startRepair" },
  { id: "18", mainStep: "18", stepKey: "repair-progress", actorRole: "adjuster", label: "登记模拟维修进展", kind: "action", actionId: "repairProgress", presetText: SINGLE_CASE_PRESET_TEXTS["18"] },
  { id: "19", mainStep: "19", stepKey: "repair-complete", actorRole: "adjuster", label: "登记模拟完工与验车交接", kind: "action", actionId: "repairComplete", presetText: SINGLE_CASE_PRESET_TEXTS["19"] },
  { id: "20", mainStep: "20", stepKey: "repair-proof-submit", actorRole: "customer", label: "提交同案合成维修凭证", kind: "action", actionId: "submitRepairEvidence" },
  { id: "21", mainStep: "21", stepKey: "repair-proof-verify", actorRole: "adjuster", label: "按编号核验同案维修凭证", kind: "action", actionId: "verifyRepairEvidence" },
  { id: "22", mainStep: "22", stepKey: "settlement-bill", actorRole: "system", label: "理算岗后台模拟发布合成理算账单", kind: "auto", waitingLabel: "理算岗后台模拟发布合成理算账单（约 4s）…" },
  { id: "23-1", mainStep: "23", stepKey: "human-takeover-recipient", actorRole: "customer", label: "请求理赔管家人工协助", kind: "human" },
  { id: "23-2", mainStep: "23", stepKey: "human-takeover-recipient", actorRole: "adjuster", label: "认领并接手当前群聊", kind: "action", actionId: "humanClaim" },
  { id: "23-3", mainStep: "23", stepKey: "human-takeover-recipient", actorRole: "adjuster", label: "发送接手后首次有效人工回应", kind: "action", actionId: "humanReply", presetText: SINGLE_CASE_PRESET_TEXTS["23-3"] },
  { id: "23-4", mainStep: "23", stepKey: "human-takeover-recipient", actorRole: "adjuster", label: "发送被保险人收款核对说明", kind: "action", actionId: "confirmRecipientCheck", presetText: SINGLE_CASE_PRESET_TEXTS["23-4"] },
  { id: "23-5", mainStep: "23", stepKey: "human-takeover-recipient", actorRole: "customer", label: "确认本案合成赔款收款对象", kind: "action", actionId: "confirmRecipient" },
  { id: "24", mainStep: "24", stepKey: "settlement-receipt", actorRole: "adjuster", label: "核验并登记匹配的合成到账回执", kind: "receipt", waitingLabel: "模拟核赔、付款与独立到账回执签发中（约 20s）…" },
  { id: "25", mainStep: "25", stepKey: "case-close", actorRole: "adjuster", label: "确认到账结案并发起回访", kind: "action", actionId: "closed" },
  { id: "26", mainStep: "26", stepKey: "feedback-observe", actorRole: "customer", label: "一键提交四项五星满意评价", kind: "good_rating" },
]);

export const ROLE_LABELS = Object.freeze({
  customer: "客户",
  adjuster: "理赔管家",
  observer: "项目超管",
  system: "后台模拟 / 安安 Agent",
});

export function findEvent(events, key) {
  return events.find(event => event?.key === key);
}

export function findTalkProgress(messages, afterAt, matcher, validateAnswer) {
  const candidates = messages.filter(message =>
    message?.senderRole === "customer"
    && message?.visibility !== "internal"
    && typeof message.body === "string"
    && Number(message.createdAt ?? 0) >= Number(afterAt ?? 0)
    && matcher.test(message.body.trim()),
  );
  let awaiting = false;
  for (const question of candidates) {
    const answer = messages.find(message =>
      message?.senderRole === "agent"
      && message?.visibility !== "internal"
      && message?.replyToId === question.id
      && typeof message.body === "string"
      && message.body.trim() !== HANDOFF_REPLY
      && (!validateAnswer || validateAnswer(message.body)),
    );
    if (answer) return { done: true, awaiting: false, questionId: question.id, answerId: answer.id };
    const handoff = messages.find(message =>
      message?.senderRole === "agent"
      && message?.replyToId === question.id
      && typeof message.body === "string"
      && message.body.trim() === HANDOFF_REPLY,
    );
    if (!handoff) awaiting = true;
  }
  return { done: false, awaiting, questionId: candidates.at(-1)?.id ?? null, answerId: null };
}

function evaluateSubstep(step, ctx) {
  const { awaitingReport, safetyChecked, events, messages, state, docs, singleCase, has } = ctx;
  if (awaitingReport) {
    if (step.id === "01") return { done: Boolean(safetyChecked), waiting: false };
    if (step.id === "02") return { done: false, waiting: false };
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
    case "04-5":
      return { done: has("firstReply"), waiting: false };
    case "05":
      return { done: has("self"), waiting: false };
    case "06": {
      if (has("photo")) return { done: true, waiting: false };
      const selfEvent = findEvent(events, "self");
      const progress = selfEvent
        ? findTalkProgress(messages, selfEvent.at, PHOTO_QUESTION_RE)
        : { done: false, awaiting: false };
      return { done: progress.done, waiting: progress.awaiting };
    }
    case "07":
      return { done: has("photo"), waiting: false };
    case "08":
      return { done: has("photoCheck"), waiting: has("photo") && !has("photoCheck") };
    case "09":
      return { done: has("rephoto"), waiting: false };
    case "10":
      return { done: has("photoConfirmed"), waiting: has("rephoto") && !has("photoConfirmed") };
    case "11-1":
      return { done: Boolean(docs.driver_license), waiting: false };
    case "11-2":
      return { done: Boolean(docs.driver_license?.verification), waiting: false };
    case "11-3": {
      if (Boolean(docs.vehicle_license)) return { done: true, waiting: false };
      const verifiedAt = docs.driver_license?.verification?.at;
      if (verifiedAt == null) return { done: false, waiting: false };
      const progress = findTalkProgress(messages, verifiedAt, MATERIALS_QUESTION_RE, body => body.includes("行驶证"));
      return { done: progress.done, waiting: progress.awaiting };
    }
    case "11-4":
      return { done: Boolean(docs.vehicle_license), waiting: false };
    case "11-5":
      return { done: has("intakeConfirmed"), waiting: false };
    case "12":
      return { done: has("review"), waiting: has("intakeConfirmed") && !has("plan") && !has("review") };
    case "13":
      return { done: has("approved"), waiting: has("review") && !has("approved") };
    case "14": {
      const drafted = Boolean(singleCase?.referralDrafted || singleCase?.referralSent);
      const hasAction = Array.isArray(state.actions) ? state.actions.some(a => a.id === "requestRepairReferral") : true;
      const hint = singleCase?.referralNonStaffPending
        ? "检测到已生成的定时推修提案：请先在下方提案栏驳回定时提案后再发起主动推修，或复位单案重跑。"
        : step.hint;
      return {
        done: drafted,
        waiting: has("approved") && !drafted && ctx.role === "adjuster" && !hasAction && !singleCase?.referralNonStaffPending,
        hint,
      };
    }
    case "15": {
      const sent = Boolean(singleCase?.referralSent);
      const pendingProposal = Array.isArray(state.proposals)
        ? state.proposals.find(p => p.category === "repair_referral" && p.status === "pending")
        : null;
      const callbackProposal = Array.isArray(state.proposals)
        ? state.proposals.find(p => p.category === "repair_referral" && p.status === "awaiting_callback")
        : null;
      const hint = !sent && callbackProposal
        ? "当前推荐提案处于等待回调确认态，请在下方协同提案栏点击「确认演练回执」。"
        : undefined;
      return {
        done: sent,
        waiting: !sent && ctx.role === "adjuster" && Array.isArray(state.proposals) && !pendingProposal,
        hint,
      };
    }
    case "16-1":
      return { done: has("selectRepairShop"), waiting: false };
    case "16-2":
      return { done: has("repairContact"), waiting: false };
    case "17":
      return { done: has("startRepair"), waiting: false };
    case "18":
      return { done: has("repairProgress"), waiting: false };
    case "19":
      return { done: has("repairComplete"), waiting: false };
    case "20":
      return { done: has("submitRepairEvidence"), waiting: false };
    case "21":
      return { done: has("verifyRepairEvidence"), waiting: false };
    case "22":
      return { done: has("bill"), waiting: has("verifyRepairEvidence") && !has("bill") };
    case "23-1":
      return { done: has("human"), waiting: false };
    case "23-2":
      return { done: has("humanClaim"), waiting: false };
    case "23-3":
      return { done: has("humanReply"), waiting: false };
    case "23-4":
      return { done: has("confirmRecipientCheck"), waiting: false };
    case "23-5":
      return { done: has("confirmRecipient"), waiting: false };
    case "24": {
      const done = has("receipt");
      const ready = Boolean(singleCase?.settlementReady || (ctx.role === "adjuster" && singleCase?.settlement));
      return { done, waiting: !done && has("confirmRecipient") && !ready };
    }
    case "25":
      return { done: has("closed"), waiting: false };
    case "26":
      return { done: has("good") || state.feedback === "closed", waiting: false };
    default:
      return { done: false, waiting: false };
  }
}

export function compactStepWaitLabel(view, role, inFlight = false) {
  if (!view) return role === "customer" ? "待管家" : "待客户";
  if (view.allCompleted) return "已完成";
  if (inFlight) return "提交中…";
  if (view.guard === "unexpected_handover") return "待管家";
  const actor = view.currentItem?.actorRole;
  if (actor === role) return "处理中…";
  if (actor === "adjuster") return "待管家";
  if (actor === "customer") return "待客户";
  if (actor === "system") return "系统处理中";
  if (actor === "observer") return "待超管核对";
  return role === "customer" ? "待管家" : "待客户";
}

/** 公共单案步骤求值骨架：供 02 组（#01–#26）与 11 组（PI-01–PI-18）共享。 */
export function evaluateSingleCaseStepSkeleton({
  role,
  packId = "02",
  stepPrefix = "#",
  totalStepsCount,
  substeps,
  evaluateSubstep: evalFn,
  ctx,
  guard = null,
  guardWaitingReason = null,
  completedMessage,
  inFlightSubstep = null,
}) {
  const evaluations = substeps.map(step => ({ step, ...evalFn(step, ctx) }));

  let firstPendingIndex = evaluations.findIndex(entry => !entry.done);
  if (firstPendingIndex === -1) firstPendingIndex = evaluations.length;

  const allCompleted = firstPendingIndex === evaluations.length;
  const currentEntry = allCompleted ? null : evaluations[firstPendingIndex];

  const completedMainSteps = new Set();
  for (const stepNum of new Set(substeps.map(step => step.mainStep))) {
    const group = evaluations.filter(entry => entry.step.mainStep === stepNum);
    if (group.every(entry => entry.done)) completedMainSteps.add(stepNum);
  }

  let activeSubstep = null;
  let waitingReason = null;
  const items = evaluations.map((entry, index) => {
    const { step, done, waiting, hint } = entry;
    if (done) {
      return {
        ...step,
        status: "done",
        disabled: true,
        hint: hint ?? step.hint,
      };
    }
    if (index === firstPendingIndex) {
      if (guard && guardWaitingReason) {
        waitingReason = guardWaitingReason;
        return {
          ...step,
          status: "waiting",
          disabled: true,
          hint: waitingReason,
        };
      }
      const isMyTurn = step.actorRole === role;
      const busy = Boolean(inFlightSubstep) || waiting;
      if (isMyTurn && !busy) {
        activeSubstep = { ...step, status: "active", disabled: false, hint: hint ?? step.hint };
        return activeSubstep;
      }
      if (waiting) {
        waitingReason = hint || step.waitingLabel || `正在等待${ROLE_LABELS[step.actorRole] ?? "系统"}完成 ${stepPrefix}${step.id}`;
      } else if (isMyTurn && inFlightSubstep) {
        waitingReason = `正在提交 ${stepPrefix}${step.id}，请等待回执…`;
      } else {
        waitingReason = hint || `等待${ROLE_LABELS[step.actorRole] ?? "对方"}完成 ${stepPrefix}${step.id}「${step.label}」`;
      }
      return {
        ...step,
        status: "waiting",
        disabled: true,
        hint: hint ?? step.hint,
      };
    }
    return {
      ...step,
      status: "upcoming",
      disabled: true,
      hint: hint ?? step.hint,
    };
  });

  const finalStepStr = String(totalStepsCount).padStart(2, "0");
  const currentStepNumber = allCompleted ? finalStepStr : currentEntry.step.mainStep;
  const previousItem = firstPendingIndex > 0 ? items[firstPendingIndex - 1] : null;
  const nextItem = firstPendingIndex + 1 < items.length ? items[firstPendingIndex + 1] : null;

  return {
    role,
    packId,
    stepPrefix,
    currentStepNumber,
    currentSubstepId: allCompleted ? finalStepStr : currentEntry.step.id,
    completedStepsCount: completedMainSteps.size,
    totalStepsCount,
    allCompleted,
    guard,
    activeSubstep,
    waitingReason: allCompleted ? completedMessage : waitingReason,
    previousItem,
    currentItem: allCompleted ? null : items[firstPendingIndex],
    nextItem,
    items,
  };
}

export function deriveInjuryCaseStepView({ role, awaitingReport = false, safetyChecked = false, state = null, inFlightSubstep = null }) {
  if (!awaitingReport && !state?.singleCase) return null;
  const events = Array.isArray(state?.events) ? state.events : [];
  const messages = Array.isArray(state?.messages) ? state.messages : [];
  const docs = state?.intakeMaterials?.documents ?? {};
  const singleCase = state?.singleCase ?? null;
  const has = key => Boolean(findEvent(events, key));
  const ctx = { role, awaitingReport, safetyChecked, events, messages, state: state ?? {}, docs, singleCase, has, findEvent, findTalkProgress };
  return evaluateSingleCaseStepSkeleton({
    role,
    packId: INJURY_CASE_SPEC.packId,
    stepPrefix: INJURY_CASE_SPEC.stepPrefix,
    totalStepsCount: INJURY_CASE_SPEC.totalStepsCount,
    substeps: INJURY_CASE_SPEC.substeps,
    evaluateSubstep: INJURY_CASE_SPEC.evaluateSubstep,
    ctx,
    guard: null,
    guardWaitingReason: null,
    completedMessage: INJURY_CASE_SPEC.completedMessage,
    inFlightSubstep,
  });
}

export function deriveSingleCaseStepView({ role, packId = null, awaitingReport = false, safetyChecked = false, state = null, inFlightSubstep = null }) {
  if (!awaitingReport && !state?.singleCase) return null;

  const resolvedPackId = packId ?? state?.packId ?? state?.singleCase?.packId ?? "02";
  if (resolvedPackId === INJURY_CASE_PACK_ID) {
    return deriveInjuryCaseStepView({ role, awaitingReport, safetyChecked, state, inFlightSubstep });
  }

  const events = Array.isArray(state?.events) ? state.events : [];
  const messages = Array.isArray(state?.messages) ? state.messages : [];
  const docs = state?.intakeMaterials?.documents ?? {};
  const singleCase = state?.singleCase ?? null;
  const has = key => Boolean(findEvent(events, key));

  const ctx = { role, awaitingReport, safetyChecked, events, messages, state: state ?? {}, docs, singleCase, has };

  // B4 保护态：理算账单出具（#22）之前若提前进入人工接管，在理赔管家认领并回复（humanReply）前
  // 服务端暂不开放后续查勘/定损动作（见 src/group/journey.ts canSurvey）；此处暂停高亮下一步，避免误触 409。
  const unexpectedHandover = !awaitingReport && !has("bill") && (state?.handover === true || (has("human") && !has("humanReply")));
  const guardWaitingReason = unexpectedHandover
    ? (role === "adjuster"
      ? "已提前触发人工接管：请先由理赔管家认领并回复客户；如需恢复标准 26 步单案签收流程，请复位单案重新开始。"
      : "已提前触发人工接管，等待专属理赔管家认领并回复后继续；如需恢复标准 26 步单案签收流程，请联系主持人复位单案重新开始。")
    : null;

  return evaluateSingleCaseStepSkeleton({
    role,
    packId: "02",
    stepPrefix: "#",
    totalStepsCount: 26,
    substeps: SINGLE_CASE_SUBSTEPS,
    evaluateSubstep,
    ctx,
    guard: unexpectedHandover ? "unexpected_handover" : null,
    guardWaitingReason,
    completedMessage: "✓ 全部 26 步已完成，可在管理席核对回访与四项关键回执。",
    inFlightSubstep,
  });
}
