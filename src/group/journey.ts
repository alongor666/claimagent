import { evaluateWorkOrders, noticeTargets, type WorkNotice } from "./work-orders";
import { orchestrate } from "../agents/orchestrator";
import {
  expirePendingProposalsForRoom,
  generateProposal,
  getProposalStats,
  listRoomProposals,
  senseCustomerMessage,
  WELCOME_CAPABILITY_BOUNDARY,
} from "../core/proposal-engine";
import { createDemoCoreClaimPort, DEMO_PARTNER_SHOP_VERSION } from "../adapters/demo/demo-ports";
import { openCoreStores } from "../core/ports";
import { PROHIBITED_PROMISE_PATTERN } from "../core/compliance-patterns";
import { compactForGuardrail, filterOutboundText, isConcreteRepairRecommendation } from "../core/outbound-filter";
import { reviewRoomConversation } from "../core/quality-judge";
import { classifyCustomerInjury } from "../core/customer-injury";
import { ALLOWED_CLIENT_ERROR_STATUSES, HttpClientError, type HttpClientErrorStatus } from "../http-hardening";
import { getCase, getDb } from "../store";
import { sendCustomerSafeMessage, triggerHumanTakeover } from "./agent";
import { lookup } from "./knowledge";
import { readRatings, saveRatings } from "./v3-quality";
import { concreteUpdate, dueTime, remindOverdue, type ServicePromise } from "./v3-service-promises";
import { getScenarioPack, hasScenarioPack } from "./v3-packs";
import { buildV5Profile } from "./v5-profile";
import {
  allowedInjurySingleCaseActions,
  buildInjuryDirectPayoutReceipt,
  createInitialInjuryCaseDetails,
  executeInjurySingleCaseAction,
  INJURY_SINGLE_CASE_PACK_ID,
  injuryActionControls,
  injuryEventLabels,
  injuryReportProgressMessages,
  injurySafetyPublicMessage,
  injurySingleCaseCurrentStage,
  injuryWelcomeMessage,
  isInjurySingleCase,
  makeInjuryDualExposureBill,
  sanitizeInjuryCaseForRole,
  type InjuryActionKey,
} from "./v4-injury-case";
import {
  independentRepairShop, matchesSingleCaseBill, readSyntheticSettlement, settleSyntheticPayment,
  singleCaseRecipient, singleCaseSettlementConflict,
  singleCaseSettlementReplies, singleCaseVehicleModel, type SingleCaseDetails, type SingleCaseSettlementStage,
} from "./v4-single-case";
import {
  adjusterExperienceMaterials,
  customerExperienceTargets,
  experienceObservation,
  experienceRating,
  experienceTarget,
  verifyIntakeConfirmationStructure,
} from "./v3-experience-evidence";
import { FORBIDDEN_AFTER_INTAKE, claimsReceipt, dueEscalations, hasArrangement, isBackend, simulatedStep, type Simulation, type Escalation } from "./v3-service";
import { answerStats, mentionsPhoto, photoQuestion, prepareAnswer, reviewHint, v5KnowledgeEvidence, verifyV5Knowledge } from "./knowledge-answer";
import { reviewSyntheticPhoto, visionPrecheckEnabled, type VisionPrecheck } from "./vision-precheck";
import { syntheticVisionPhoto } from "./vision-samples";
import {
  appendAuditLog,
  appendMessage,
  containsV5PrivateText,
  sanitizeUserTextForStorage,
  createPendingQuestionResolution,
  createRoom,
  findMessageByTransaction,
  getLatestCustomerMessageId,
  getQuestionResolution,
  getRoom,
  getRoomSnapshot,
  inGroupTransaction,
  isLatestMessage,
  isMessageVisible,
  issueRoleToken,
  listRoomTokens,
  listPendingQuestionResolutions,
  linkHumanReplyToQuestion,
  redeemJoinCode,
  saveMedia,
  saveVerifiedSyntheticMedia,
  settleQuestionResolution,
  updateRoom,
  verifyStoredMediaSyntheticIntegrity,
} from "./store";
import type { GroupMessage, GroupRole, GroupRoomRecord, IssuedToken, QuestionResolutionRecord } from "./types";

export const repairPreparationRuleId = "V5_REPAIR_PREPARATION";

export const journeyScenarios = {
  quick: { title: "小额自助快赔", summary: "日间轻微刮擦 · 自助拍照与透明赔款", seed: "C-DAY-001" },
  onsite: { title: "常规车损现场查勘", summary: "现场查勘 · 修换复核与核损补件", seed: "C-SLA-003" },
  night: { title: "夜间重案人工跟进", summary: "车辆无法行驶 · 救援与人工接管", seed: "C-NIGHT-002" },
} as const;

type Scenario = keyof typeof journeyScenarios;
type Report = { safe: boolean; injury: boolean; drivable: boolean; rescue: boolean; collision: "single" | "multiple" | null };
type Actor = GroupRole | "agent" | "system";
type Event = {
  key: string;
  simulatedBy?: Simulation;
  label: string;
  role: Actor;
  at: number;
  simulatedAt: number;
  public: boolean;
  requestId?: string;
  mediaId?: string;
  workOffset?: number;
  round?: number;
};

type IntakeDocKind = "driver_license" | "vehicle_license";
const intakeDocKinds = ["driver_license", "vehicle_license"] as const;
type IntakePhoto = { mediaId: string; submittedAt: number; standIn?: Simulation; confirmedAt?: number };
type IntakeDocument = { id: string; submittedAt: number; standIn?: Simulation;
  verification?: { at: number; role: "adjuster"; standIn?: Simulation } };
interface IntakeMaterials {
  panorama?: IntakePhoto;
  closeup?: IntakePhoto & { clear: boolean };
  documents: Partial<Record<IntakeDocKind, IntakeDocument>>;
  confirmation?: { version: "v5-intake-1"; at: number; evidence: [string, string, string, string] };
}

interface Journey {
  packId?: string;
  stopAfterIntakeConfirmation?: boolean;
  singleCaseRehearsal?: true;
  singleCaseDetails?: SingleCaseDetails;
  intakeMaterials?: IntakeMaterials;
  claimedAdjuster?: string;
  visionPrecheck?: VisionPrecheck;
  standIn?: GroupRole | null;
  escalations?: Escalation[];
  promises?: ServicePromise[];
  scenario: Scenario;
  report: Report;
  selfServiceEligible: boolean;
  events: Event[];
  clockOffset: number;
  round: number;
  stagedContact?: boolean;
  workClock?: number;
  workNotices?: WorkNotice[];
  workChecks?: string[];
  workNotes?: { key: string; note: string; at: number; requestId: string }[];
}

const events = {
  reported: "报案受理",
  contactOffered: "理赔顾问已提供企微名片",
  contacted: "客户已联系专属顾问",
  groupCreated: "专属群已建立",
  joined: "客户首次入群",
  welcome: "AI 首次接待",
  clarified: "客户补充事故方数",
  firstReply: "工作人员首次有效响应",
  safety: "现场安全已由工作人员确认",
  rescueClaim: "工作人员接收救援任务",
  rescueDone: "演练救援安排已确认",
  self: "客户确认线上自助",
  requestOnsite: "客户选择现场查勘",
  onsite: "工作人员确认现场查勘",
  photo: "首次照片提交",
  photoCheck: "AI 影像预检",
  rephoto: "客户提交所缺照片",
  photoConfirmed: "查勘员确认材料",
  submitIntakeDocs: "客户提交合成证件",
  verifyIntakeDocs: "理赔管家核验合成证件",
  intakeConfirmed: "收单确认（材料齐备待定损）",
  planConfirmed: "客户确认初版维修方案",
  repairRecommended: "理赔管家已发送核准后网点推荐",
  selectRepairShop: "客户确认自选维修机构",
  repairContact: "登记模拟电话接车确认",
  startRepair: "客户确认按核准方案开修",
  repairProgress: "登记模拟维修进展",
  repairComplete: "登记模拟完工及交车",
  submitRepairEvidence: "提交同案合成维修凭证",
  verifyRepairEvidence: "核验同案合成维修凭证",
  confirmRecipientCheck: "理赔管家核对被保险人收款",
  confirmRecipient: "客户确认本案收款对象",
  plan: "定损员确认修换依据",
  review: "客户提出修换复核",
  reviewClaim: "定损员接收修换复核",
  reviewDone: "定损员正式答复",
  assessment: "提交核损",
  returned: "核损退回补件",
  reviewReturned: "复审后再次退回",
  clientClaim: "客户收到补件清单",
  staffClaim: "工作人员收到补件清单",
  clientSupply: "客户提交对应材料",
  staffSupply: "工作人员提交对应材料",
  supplied: "本轮材料补齐",
  approved: "核损复审或终审通过",
  bill: "已确认理算账单发布",
  billReview: "客户提交账单异议",
  billReviewClaim: "理算岗接收账单异议",
  billReviewDone: "理算岗正式答复账单异议",
  quickConfirm: "客户确认快赔",
  paymentApproved: "核赔岗确认模拟支付授权",
  payout: "发起模拟付款",
  receipt: "收到合成到账回执",
  closed: "案件已结案",
  good: "回访确认满意",
  low: "回访反馈低分",
  followup: "原经办人回访并记录结果",
  feedback: "客户确认问题解决",
  dissatisfied: "客户反馈仍未解决",
  escalated: "低分问题移交主管",
  supervisor: "主管接手并答复",
  supervisorFeedback: "客户确认主管已解决问题",
  supervisorPending: "客户反馈主管处置后仍未解决",
  supervisorAgain: "主管继续处理并回复",
  human: "请求人工接管",
  humanClaim: "工作人员接手",
  humanReply: "接手后首次人工回应",
  ...injuryEventLabels,
} as const;

type EventKey = keyof typeof events;

const controls = {
  contactOffered: ["adjuster", "记录已向客户提供企微名片"],
  contacted: ["customer", "确认已添加理赔顾问"],
  groupCreated: ["adjuster", "建群并邀请客户和数字客服"],
  joined: ["customer", "接受群邀请并入群"],
  firstReply: ["adjuster", "发送首次人工回应", "本次要做什么，或下一步由谁处理"],
  safety: ["adjuster", "确认现场已安全"],
  rescueClaim: ["adjuster", "接收救援任务"],
  rescueDone: ["adjuster", "确认模拟救援安排"],
  self: ["customer", "同意自助查勘"],
  requestOnsite: ["customer", "要求现场查勘"],
  onsite: ["adjuster", "确认完成现场查勘"],
  photo: ["customer", "发送合成反光照片"],
  rephoto: ["customer", "补拍合成清晰近照"],
  photoConfirmed: ["adjuster", "确认照片材料齐全"],
  submitIntakeDocs: ["customer", "提交合成驾驶证与行驶证"],
  verifyIntakeDocs: ["adjuster", "按提交编号核验合成证件"],
  planConfirmed: ["customer", "确认初版维修方案"],
  selectRepairShop: ["customer", "确认选择的维修机构"],
  repairContact: ["adjuster", "登记模拟电话接车确认", "填写模拟接车安排"],
  startRepair: ["customer", "确认按核准方案开修"],
  repairProgress: ["adjuster", "登记模拟维修进展", "填写模拟维修进度"],
  repairComplete: ["adjuster", "登记模拟完工及交车", "填写模拟完工和验车结果"],
  submitRepairEvidence: ["customer", "提交合成维修凭证"],
  verifyRepairEvidence: ["adjuster", "核验同案维修凭证"],
  confirmRecipientCheck: ["adjuster", "核对被保险人收款", "填写实际核对事项及下一步"],
  confirmRecipient: ["customer", "确认本案合成收款对象"],
  plan: ["adjuster", "确认并说明修换方案"],
  review: ["customer", "申请修换复核"],
  reviewClaim: ["adjuster", "接收修换复核"],
  reviewDone: ["adjuster", "发送定损复核答复", "填写核对结果和依据"],
  assessment: ["adjuster", "提交核损"],
  returned: ["adjuster", "退回并分派补件"],
  clientClaim: ["customer", "接收客户补件清单"],
  staffClaim: ["adjuster", "接收岗位补件清单"],
  clientSupply: ["customer", "提交合成现场照片"],
  staffSupply: ["adjuster", "提交合成定损复核说明"],
  approved: ["adjuster", "确认核损通过"],
  bill: ["adjuster", "发布合成理算账单"],
  billReview: ["customer", "对账单有异议", "填写需要核对的金额、项目或依据"],
  billReviewClaim: ["adjuster", "接收账单异议"],
  billReviewDone: ["adjuster", "发送账单异议答复", "填写核对结果和依据"],
  quickConfirm: ["customer", "确认小额快赔"],
  paymentApproved: ["adjuster", "确认模拟核赔通过"],
  payout: ["adjuster", "发起模拟付款"],
  receipt: ["adjuster", "录入合成到账回执"],
  closed: ["adjuster", "确认结案并发起回访"],
  good: ["customer", "满意"],
  low: ["customer", "打低分并提交问题", "还有什么问题需要处理"],
  followup: ["adjuster", "记录原经办人回访", "填写已处理的问题及结果"],
  feedback: ["customer", "确认已解决"],
  dissatisfied: ["customer", "仍未解决，转主管"],
  escalated: ["adjuster", "模拟等待超时，交主管"],
  supervisor: ["adjuster", "主管接单并答复", "填写主管的处理结果"],
  supervisorFeedback: ["customer", "确认主管已解决问题"],
  supervisorPending: ["customer", "主管处置后仍未解决"],
  supervisorAgain: ["adjuster", "主管继续处理并回复", "填写进一步处理结果"],
  human: ["customer", "找真人"],
  humanClaim: ["adjuster", "接手群聊"],
  humanReply: ["adjuster", "发送人工接管回应", "告诉客户已接手及下一步"],
  ...injuryActionControls,
} satisfies Partial<Record<EventKey, readonly [GroupRole, string, string?]>>;

type Action = keyof typeof controls;
const ROUND_EVENTS = new Set<EventKey>([
  "returned", "reviewReturned", "clientClaim", "staffClaim", "clientSupply", "staffSupply", "supplied",
]);
const INTERNAL_EVENTS: EventKey[] = ["contacted", "reviewClaim", "staffClaim", "staffSupply"];
const DEFAULT_OFFSET = 2 * 60 * 60 * 1000;

const ALLOWED_REJECT_STATUS_SET = new Set<number>(ALLOWED_CLIENT_ERROR_STATUSES);

function reject(status: number, message: string): never {
  if (!ALLOWED_REJECT_STATUS_SET.has(status)) {
    throw new Error(message);
  }
  throw new HttpClientError(status as HttpClientErrorStatus, message);
}

function has(run: Journey, key: EventKey): boolean {
  return run.events.some(event => event.key === key && (!ROUND_EVENTS.has(key) || event.round === run.round));
}

function record(run: Journey, key: EventKey, role: Actor, requestId?: string) {
  const at = Date.now();
  const round = ROUND_EVENTS.has(key) ? run.round : undefined;
  run.events.push({ key, label: round ? `第 ${round} 轮 · ${events[key]}` : events[key], role, at,
    simulatedAt: at + run.clockOffset, workOffset: run.workClock, public: !INTERNAL_EVENTS.includes(key), requestId, round });
}

function mustRescue(run: Journey): boolean {
  return run.report.rescue || !run.report.drivable;
}

function backendAction(run: Journey, action: Action) {
  return isBackend(action) && !(run.singleCaseRehearsal && action === "receipt");
}

function allowed(run: Journey, role: GroupRole): Action[] {
  const done = (key: EventKey) => has(run, key);
  const single = run.singleCaseRehearsal;
  const injurySingle = isInjurySingleCase(run);
  if (!done("joined")) {
    if (role === "customer") {
      if (done("groupCreated")) return ["joined"];
      return done("contacted") || (single && !done("contactOffered")) ? [] : ["contacted"];
    }
    const intake: Action[] = [];
    if (!injurySingle && (!run.report.safe || run.report.injury) && !done("safety")) intake.push("safety");
    if (mustRescue(run) && !done("rescueDone")) intake.push(done("rescueClaim") ? "rescueDone" : "rescueClaim");
    if (!done("contacted") && !done("contactOffered")) intake.push("contactOffered");
    if (done("contacted") && !done("groupCreated")) intake.push("groupCreated");
    return intake;
  }
  const options: Action[] = [];
  if (!done("contacted")) {
    options.push("contacted");
    if (!done("contactOffered")) options.push("contactOffered");
  }
  if (!done("human")) options.push("human");
  const v5 = run.stopAfterIntakeConfirmation !== undefined;
  const currentClaim = v5 ? Boolean(run.claimedAdjuster) : done("humanClaim");
  if (done("human") && !currentClaim) options.push("humanClaim");
  if (currentClaim && (!done("humanReply") || v5)) options.push("humanReply");
  if (!injurySingle && !done("firstReply") && (!done("human") || done("humanReply"))) options.push("firstReply");
  if ((!run.report.safe || run.report.injury) && !done("safety") && (!injurySingle || currentClaim)) options.push("safety");
  if (mustRescue(run)) {
    if (!done("rescueClaim")) options.push("rescueClaim");
    else if (!done("rescueDone")) options.push("rescueDone");
  }

  if (done("bill") && !(run.packId && done("paymentApproved"))) {
    if (!done("billReview")) options.push("billReview");
    else if (!done("billReviewClaim")) options.push("billReviewClaim");
    else if (!done("billReviewDone") && (!done("human") || done("humanReply"))) options.push("billReviewDone");
  }

  const canSurvey = (done("firstReply") || (injurySingle && done("humanReply")))
    && ((run.report.safe && !run.report.injury) || done("safety"))
    && (!mustRescue(run) || done("rescueDone")) && (!done("human") || done("humanReply"));

  if (canSurvey) {
    if (injurySingle) {
      options.push(...(allowedInjurySingleCaseActions({
        done: key => done(key as EventKey),
        hasMissingIntakeDocs: intakeDocKinds.some(kind => !run.intakeMaterials?.documents[kind]),
        hasUnverifiedIntakeDocs: intakeDocKinds.some(kind =>
          Boolean(run.intakeMaterials?.documents[kind] && !run.intakeMaterials.documents[kind]?.verification)),
        subrogationAdvised: Boolean(run.singleCaseDetails?.injuryCase?.subrogationAdvisedProposalId),
        hasClaim: currentClaim,
      }) as Action[]));
    } else if (!done("self") && !done("onsite")) {
      if (run.selfServiceEligible && !done("requestOnsite")) options.push("self", "requestOnsite");
      else options.push("onsite");
    } else if (!done("photo")) options.push("photo");
    else if (needsRephoto(run) && !done("rephoto")) options.push("rephoto");
    else if (!done("photoConfirmed")) options.push("photoConfirmed");
    else if (run.stopAfterIntakeConfirmation === true || (single && !done("intakeConfirmed"))) {
      if (intakeDocKinds.some(kind => !run.intakeMaterials?.documents[kind])) options.push("submitIntakeDocs");
      if (intakeDocKinds.some(kind => run.intakeMaterials?.documents[kind] && !run.intakeMaterials.documents[kind]?.verification)) {
        options.push("verifyIntakeDocs");
      }
    }
    else if (!done("plan")) options.push("plan");
    else if (!done("assessment")) {
      if (!done("review")) {
        if (single && !done("planConfirmed")) options.push("review", "planConfirmed");
        else if (single) options.push("assessment");
        else options.push("review", "assessment");
      }
      else if (!done("reviewClaim")) options.push("reviewClaim");
      else if (!done("reviewDone")) options.push("reviewDone");
      else options.push("assessment");
    } else if (!done("approved")) {
      if (!done("returned")) options.push(run.scenario === "onsite" ? "returned" : "approved");
      else if (done("supplied")) options.push("approved", "returned");
      else {
        if (!done("clientSupply")) options.push(done("clientClaim") ? "clientSupply" : "clientClaim");
        if (!done("staffSupply")) options.push(done("staffClaim") ? "staffSupply" : "staffClaim");
      }
    } else if (single && !done("verifyRepairEvidence")) {
      if (!done("selectRepairShop")) options.push("selectRepairShop");
      else if (!done("repairContact")) options.push("repairContact");
      else if (!done("startRepair")) options.push("startRepair");
      else if (!done("repairProgress")) options.push("repairProgress");
      else if (!done("repairComplete")) options.push("repairComplete");
      else if (!done("submitRepairEvidence")) options.push("submitRepairEvidence");
      else options.push("verifyRepairEvidence");
    } else if (!done("bill")) options.push("bill");
    else if (single && !done("confirmRecipient")) {
      if (!done("billReview") || done("billReviewDone")) {
        if (done("confirmRecipientCheck")) options.push("confirmRecipient");
        else if (done("humanReply") && currentClaim) options.push("confirmRecipientCheck");
      }
    }
    else if (!single && done("self") && !done("quickConfirm")) options.push("quickConfirm");
    else if (!done("payout")) {
      if (!done("billReview") || done("billReviewDone")) options.push(run.packId && !done("paymentApproved") ? "paymentApproved" : "payout");
    }
    else if (!done("receipt")) options.push("receipt");
    else if (!done("closed")) options.push("closed");
    else if (!done("good") && !done("low")) options.push("good", "low");
    else if (done("low") && !done("feedback") && !done("supervisorFeedback")) {
      if (done("escalated")) {
        if (!done("supervisor")) options.push("supervisor");
        else if (!done("supervisorPending")) options.push("supervisorFeedback", "supervisorPending");
        else if (!done("supervisorAgain")) options.push("supervisorAgain");
        else options.push("supervisorFeedback");
      }
      else {
        if (!done("followup")) options.push("followup");
        else options.push("feedback", "dissatisfied");
        options.push("escalated");
      }
    }
  }
  return options.filter(action => controls[action][0] === role &&
    (!run.stopAfterIntakeConfirmation || !FORBIDDEN_AFTER_INTAKE.has(action)));
}

export function getJourney(roomId: string): Journey | null {
  const row = getDb().prepare("SELECT state_json FROM group_journeys WHERE room_id = ?").get(roomId) as
    { state_json: string } | undefined;
  return row ? JSON.parse(row.state_json) as Journey : null;
}

export function singleCaseReferralPolicy(roomId: string) {
  const run = getJourney(roomId);
  if (!run?.singleCaseRehearsal) return undefined;
  if (isInjurySingleCase(run)) return { version: null, allowed: false };
  const room = getRoom(roomId);
  const version = run.events.find(event => event.key === "approved")?.requestId ?? null;
  return { version, allowed: Boolean(version && activeV5Room(roomId) && room?.assessmentApproved &&
    room.agentMode === "active" && has(run, "joined") && !has(run, "closed") && !run.singleCaseDetails?.shopId) };
}

export function recordSingleCaseReferral(roomId: string, referral: NonNullable<SingleCaseDetails["referral"]>) {
  const run = getJourney(roomId);
  if (!run?.singleCaseDetails || run.singleCaseDetails.referral) reject(409, "本案正式推修已登记");
  run.singleCaseDetails.referral = referral;
  record(run, "repairRecommended", "adjuster", referral.messageId.replace(/^MSG-/, ""));
  save(roomId, run);
}

function save(roomId: string, run: Journey) {
  getDb().prepare("UPDATE group_journeys SET state_json = ? WHERE room_id = ?").run(JSON.stringify(run), roomId);
}

export function setStandIn(roomId: string, role: GroupRole | null) {
  const run = getJourney(roomId);
  if (!run?.packId) return reject(404, "未找到指定的多群演练");
  run.standIn = role;
  save(roomId, run);
}

function needsRephoto(run: Journey) {
  if (run.stopAfterIntakeConfirmation !== undefined && run.intakeMaterials?.closeup) {
    return !run.intakeMaterials.closeup.clear;
  }
  if (run.visionPrecheck) return run.visionPrecheck.result === "glare";
  return run.packId ? (getScenarioPack(run.packId)?.rephoto ?? true) : true;
}

function issueAgain(room: GroupRoomRecord, role: GroupRole): IssuedToken {
  const current = listRoomTokens(room.id).find(token => token.role === role && !token.revokedAt && token.expiresAt > Date.now());
  const redeemed = current && redeemJoinCode(current.joinCode);
  if (!redeemed) return reject(409, "本次演练邀请已失效，请返回案件选择重新开始");
  return redeemed.issued;
}

export function startJourney(input: Record<string, unknown>, stopAfterIntakeConfirmation?: boolean,
  policy?: { singleCaseRehearsal: true }) {
  const packId = input.packId;
  if (packId !== undefined && !hasScenarioPack(packId)) {
    return reject(400, "请选择有效的合成资料包");
  }
  const pack = packId ? getScenarioPack(packId) : undefined;
  const v5Pack = stopAfterIntakeConfirmation === undefined ? undefined : pack?.v5;
  const key = v5Pack?.scenario ?? pack?.scenario ?? input.scenario;
  if (typeof key !== "string" || !Object.hasOwn(journeyScenarios, key)) return reject(400, "请选择演练案件");
  const scenario = key as Scenario;
  const reportId = input.requestId;
  if (typeof reportId !== "string" || !/^[a-f0-9-]{36}$/i.test(reportId)) return reject(400, "报案请求无效");
  const { safe, injury, drivable, rescue } = input;
  if (typeof safe !== "boolean" || typeof injury !== "boolean" ||
      typeof drivable !== "boolean" || typeof rescue !== "boolean") {
    return reject(400, "请确认现场安全、人伤、车辆和救援情况");
  }

  return inGroupTransaction(() => {
    const prior = getDb().prepare("SELECT room_id FROM group_journeys WHERE report_id = ?").get(reportId) as
      { room_id: string } | undefined;
    if (prior) {
      const room = getRoom(prior.room_id)!;
      return { roomId: room.id, customer: issueAgain(room, "customer"), adjuster: issueAgain(room, "adjuster") };
    }

    const fixture = journeyScenarios[scenario];
    const seed = getCase(fixture.seed);
    if (!seed) return reject(503, "演练剧本暂不可用");
    const facts = { ...seed.facts, id: "SIM-" + (policy ? reportId : reportId.slice(0, 8)).toUpperCase(), hasInjury: injury,
      customerWantsOnsite: !(scenario === "quick" && safe && !injury && drivable && !rescue),
      ...(v5Pack ? { reportedAt: v5Pack.packFacts.reportedAt, estimatedAmount: v5Pack.packFacts.estimatedAmount,
        riskFlags: [] } : {}),
      consentSelfService: false, assessmentApproved: false, photos: [] };
    const collision = input.collision === "single" || input.collision === "multiple" ? input.collision : null;
    const result = orchestrate(facts);
    const selfServiceEligible = !facts.customerWantsOnsite &&
      orchestrate({ ...facts, consentSelfService: true }).decision.track === "self_service";
    const run: Journey = { packId, stopAfterIntakeConfirmation, ...policy,
      ...(policy && { singleCaseDetails: packId === INJURY_SINGLE_CASE_PACK_ID
        ? { injuryCase: createInitialInjuryCaseDetails() } : {} }),
      scenario, report: { safe, injury, drivable, rescue, collision },
      selfServiceEligible, events: [], clockOffset: 0, round: 1, stagedContact: true };
    record(run, "reported", policy ? "customer" : "system", policy ? reportId : undefined);
    const room = createRoom({ caseId: facts.id, scenarioKey: scenario, title: v5Pack?.title ?? pack?.title ?? fixture.title, track: result.decision.track ?? "handover",
      stage: "reported", facts, decision: result.decision, steps: result.steps,
      adjusterName: policy ? "安心@华安保险" : "专属理赔顾问", customerName: "客户" });
    getDb().prepare("INSERT INTO group_journeys (room_id, report_id, state_json) VALUES (?, ?, ?)")
      .run(room.id, reportId, JSON.stringify(run));
    if (policy?.singleCaseRehearsal) {
      // 单案演练报案阶段客户可见进展播报：安全勾选与观察席核对均无独立服务端写入点，
      // 在建案时一并落三条 system 消息（visibility=all，双端共用同一 timeline）。
      // txnId 由 reportId 派生，重放/复用报案时由 appendMessage 幂等去重。
      const progressLines = isInjurySingleCase(run)
        ? injuryReportProgressMessages(room.caseId)
        : [
            "已记录您确认的现场安全情况和单方事故信息。",
            `已收到您的合成报案，案号 ${room.caseId}，正在为您接入理赔管家。`,
            "报案回执已生成，请留意理赔管家的联系。",
          ];
      progressLines.forEach((body, index) => post(room, "system", body, `single-case-report-progress:${reportId}:${index + 1}`));
    }
    return { roomId: room.id, customer: issueRoleToken(room.id, "customer", room.customerName),
      adjuster: issueRoleToken(room.id, "adjuster", room.adjusterName) };
  });
}

function describeReport(report: Report, showMissing = true): string {
  const collision = report.collision === "single" ? "单方事故" : report.collision === "multiple" ? "多方事故" : null;
  return [
    report.safe ? "现场已确认安全" : "现场仍需安全协助",
    report.injury ? "有人伤" : "已反馈无人伤",
    report.drivable ? "车辆可行驶" : "车辆不可行驶",
    report.rescue ? "需要救援" : "未主动请求救援",
    collision ?? (showMissing ? "事故方数待补充" : ""),
  ].filter(Boolean).join("，");
}

function welcomeMessage(run: Journey, needsHandover: boolean): string {
  const { report } = run;
  const needsSafety = !report.safe || report.injury;
  const lines = [
    run.singleCaseRehearsal ? "您好，我是安安 Agent。您的合成报案已受理。" :
      "您好，我是本群的理赔服务助理。您的报案已受理，接下来的事我们一起处理。",
    `已记录：${describeReport(report, false)}。`,
    needsSafety ? "请优先处理现场安全和人伤，理赔顾问接手后会在群里回复。"
      : mustRescue(run) ? "接下来由理赔顾问核对救援安排，确认后会在群里更新。"
        : needsHandover ? "接下来由理赔顾问接手核对案情，并在群里说明查勘安排。"
          : "理赔顾问会在群里联系您，安排查勘。定损、核损和赔款进度也会在这里更新。",
  ];
  if (!report.collision) lines.push(needsSafety ? "事故方数尚未记录，等现场安全后再补充。"
    : "事故方数尚未记录，方便时请回复“单方事故”或“多方事故”。");
  if (!needsHandover) lines.push("有问题直接发在群里。下方可查案件、补传资料，也能转人工。");
  lines.push(WELCOME_CAPABILITY_BOUNDARY);
  return lines.join("\n");
}

interface OutboundAuditEntry {
  roomId: string;
  ruleId: string;
  summary: string;
  detail: Record<string, unknown>;
}

function checkAdjusterOutboundSafe(
  room: GroupRoomRecord,
  run: Journey | null,
  body: string,
): { ok: true } | { ok: false; reason: string; audit?: OutboundAuditEntry } {
  if (run?.stopAfterIntakeConfirmation !== undefined && isConcreteRepairRecommendation(body)) {
    return { ok: false, reason: "具体维修网点推荐须经核准并由正式推修提案发送" };
  }
  if (singleCaseSettlementConflict(singleCaseSettlementStage(run), body)) {
    return { ok: false, reason: "对客说明与本案当前理算、核赔或付款回执不一致，请先核对办理进度。" };
  }
  if (claimsReceipt(body) && run?.packId && !has(run, "receipt")) {
    return { ok: false, reason: "尚未收到到账回执，请先核实后再告知客户已到账。" };
  }
  const injuryMediationSigned = (room.facts.hasInjury || run?.report.injury)
    ? Boolean(run && has(run, "signMediation"))
    : undefined;
  const verdict = filterOutboundText(body, {
    assessmentApproved: room.assessmentApproved,
    injuryMediationSigned,
  });
  if (!verdict.allowed) {
    return {
      ok: false,
      reason: verdict.reason ?? "命中对客信息黑名单",
      audit: {
        roomId: room.id,
        ruleId: verdict.ruleId ?? "OB_BLOCKED",
        summary: `对客出站过滤器拦截外发：${verdict.reason}`,
        detail: { senderRole: "adjuster", matched: verdict.matched ?? null, preview: body.slice(0, 80) },
      },
    };
  }
  if (run?.singleCaseRehearsal && PROHIBITED_PROMISE_PATTERN.test(compactForGuardrail(body))) {
    return {
      ok: false,
      reason: "禁止使用“肯定全额赔/免审核/保证赔付”等越权承诺表述",
      audit: {
        roomId: room.id,
        ruleId: "OB_PROHIBITED_PROMISE",
        summary: "禁止使用“肯定全额赔/免审核/保证赔付”等越权承诺表述",
        detail: { senderRole: "adjuster", preview: body.slice(0, 80) },
      },
    };
  }
  return { ok: true };
}

function assertAdjusterOutboundSafe(
  room: GroupRoomRecord,
  run: Journey | null,
  body: string,
  auditSink?: { value: OutboundAuditEntry | null },
): void {
  const checked = checkAdjusterOutboundSafe(room, run, body);
  if (checked.ok) return;
  if (checked.audit) {
    if (auditSink) auditSink.value = checked.audit;
    else appendAuditLog({ ...checked.audit, category: "outbound_filter", effect: "deny" });
  }
  reject(422, checked.reason);
}

function post(room: GroupRoomRecord, role: Actor, body: string, requestId?: string, mediaIds?: string[],
  source?: Simulation): { ok: boolean; messageId?: string } {
  const run = getJourney(room.id);
  if (role === "customer") {
    const { message } = appendMessage({ roomId: room.id, senderRole: role, senderName: room.customerName,
      body, clientTxnId: requestId, mediaIds,
      senderStandIn: source === "客户代演" || run?.standIn === "customer" ? "customer_stand_in" : "real" });
    return { ok: true, messageId: message.id };
  }
  if (role === "adjuster") {
    assertAdjusterOutboundSafe(room, run, body);
  } else {
    const injuryMediationSigned = (room.facts.hasInjury || run?.report.injury)
      ? Boolean(run && has(run, "signMediation"))
      : undefined;
    const verdict = filterOutboundText(body, {
      assessmentApproved: room.assessmentApproved,
      injuryMediationSigned,
    });
    if (!verdict.allowed) {
      appendAuditLog({
        roomId: room.id,
        category: "outbound_filter",
        ruleId: verdict.ruleId ?? "OB_BLOCKED",
        effect: "deny",
        summary: `对客出站过滤器拦截外发：${verdict.reason}`,
        detail: { senderRole: role, matched: verdict.matched ?? null, preview: body.slice(0, 80) },
      });
      if (role !== "agent") return reject(422, verdict.reason ?? "命中对客信息黑名单");
      return { ok: false };
    }
  }
  const sent = sendCustomerSafeMessage(room, { senderRole: role,
    senderName: role === "agent" ? run?.singleCaseRehearsal ? "安安 Agent"
      : run?.stopAfterIntakeConfirmation === undefined ? "AI 理赔管家" : "AI Agent 安安"
      : role === "adjuster" ? room.adjusterName : "理赔进度",
    body, clientTxnId: requestId, mediaIds, senderStandIn: run?.stopAfterIntakeConfirmation === undefined ? undefined
      : source === "顾问代演" ? "adjuster_stand_in" : source === "后台模拟" ? "backend_sim" : "real" });
  if (!sent.ok && role !== "agent") reject(422, sent.reason);
  return sent.ok ? { ok: true, messageId: sent.message.id } : { ok: false };
}

/**
 * 单案演练：向客户可见消息流补一条 system 进展播报。
 * 走 post() 同一路径，visibility 恒为 all（双端共用同一 timeline），txnId 保证重放幂等。
 * 非单案演练或无 room 时静默跳过。
 */
export function postSingleCaseProgress(roomId: string, body: string, txnId: string): boolean {
  const room = getRoom(roomId);
  if (!room || !getJourney(roomId)?.singleCaseRehearsal) return false;
  return post(room, "system", body, txnId).ok;
}

function recordRule(roomId: string, rule: string, reason: string, action: string) {
  appendMessage({ roomId, senderRole: "agent", senderName: "理赔流程助手", visibility: "internal",
    kind: "card", card: { type: "internal_alert", title: "群内规则执行", badge: "仅理赔岗可见",
      rows: [
        { label: "规则", value: rule },
        { label: "触发原因", value: reason },
        { label: "执行动作", value: action },
      ],
    },
  });
}

function requestHumanTakeover(room: GroupRoomRecord, reason: string, replyToId?: string) {
  if (room.agentMode === "human_takeover") return;
  triggerHumanTakeover(room.id, reason, replyToId);
  recordRule(room.id, "人工协助", reason, "已发出人工接手请求，等待理赔顾问认领。");
}

function handover(room: GroupRoomRecord, run: Journey, reason: string, replyToId?: string) {
  if (has(run, "human")) return;
  record(run, "human", "system");
  requestHumanTakeover(room, reason, replyToId);
}

function makeBill(scenario: Scenario) {
  const items = scenario === "quick"
    ? [
        { coverage: "示例车损险", label: "保险杠修复", amount: 1200, deduction: 200, basis: "合成核损清单第 1 项，示例扣减 200 元" },
        { coverage: "示例车损险", label: "漆面修复", amount: 800, deduction: 0, basis: "合成核损清单第 2 项" },
      ]
    : [
        { coverage: "示例车损险", label: "受损部件与维修工时", amount: scenario === "onsite" ? 7800 : 26500,
          deduction: scenario === "onsite" ? 300 : 500, basis: "经演练核准的定损及理算清单，合成扣减" },
      ];
  return { items, total: items.reduce((sum, item) => sum + item.amount - item.deduction, 0) };
}

function addPhoto(room: GroupRoomRecord, data: unknown, label: string, source?: Simulation): string | undefined {
  // 代演只记合成资料提交事件，不伪造用户媒体或外部上传回执。
  if (source === "客户代演") {
    post(room, "customer", label + "（合成资料示意）", undefined, undefined, source);
    return undefined;
  }
  if (typeof data !== "string" || data.length > 850_000 || !data.startsWith("data:image/")) {
    return reject(400, "请在演练页面生成并发送合成照片");
  }
  const image = saveMedia({ roomId: room.id, uploaderRole: "customer", buffer: Buffer.from(data.split(",")[1] ?? "", "base64") });
  post(room, "customer", label, undefined, [image.id], source);
  return image.id;
}

function attachEventMedia(run: Journey, key: EventKey, requestId: string | undefined, mediaId: string | undefined) {
  if (!mediaId) return;
  for (let i = run.events.length - 1; i >= 0; i--) {
    const entry = run.events[i];
    if (entry.key === key && (!requestId || entry.requestId === requestId)) {
      entry.mediaId = mediaId;
      break;
    }
  }
}

function saveIntakePhoto(room: GroupRoomRecord, sampleId: "panorama" | "clear" | "glare", source?: Simulation): IntakePhoto {
  const assetKind = sampleId === "panorama" ? "panorama" : sampleId === "clear" ? "closeup_clear" : "closeup_glare";
  const { id: mediaId } = saveVerifiedSyntheticMedia({ roomId: room.id, uploaderRole: "customer",
    source: "server_generated_sample", sampleId, assetKind });
  const submittedAt = Date.now();
  appendMessage({ roomId: room.id, senderRole: "customer", senderName: room.customerName, mediaIds: [mediaId],
    createdAt: submittedAt, senderStandIn: source === "客户代演" ? "customer_stand_in" : "real",
    body: sampleId === "panorama" ? "合成现场全景" : sampleId === "clear" ? "合成清晰受损近照" : "合成反光受损近照" });
  return { mediaId, submittedAt, standIn: source };
}

function applyIntakeDocuments(room: GroupRoomRecord, run: Journey, action: "submitIntakeDocs" | "verifyIntakeDocs",
  input: Record<string, unknown>, source?: Simulation) {
  const materials = run.intakeMaterials;
  const kind = input.documentKind;
  if (!materials || (kind !== "driver_license" && kind !== "vehicle_license")) reject(400, "请选择待办理的合成证件");
  const at = Date.now();
  const existing = materials.documents[kind];
  if (action === "submitIntakeDocs") {
    if (existing) reject(409, "证件已提交");
    materials.documents[kind] = { id: "DOC-" + crypto.randomUUID(), submittedAt: at, standIn: source };
    return;
  }
  if (!existing || input.documentId !== existing.id || existing.verification) reject(409, "证件编号无效或已经核验");
  existing.verification = { role: "adjuster", at, standIn: source };
  const { panorama, closeup, documents } = materials;
  const driver = documents.driver_license;
  const vehicle = documents.vehicle_license;
  if (materials.confirmation || !panorama?.confirmedAt || !closeup?.confirmedAt ||
      !driver?.verification || !vehicle?.verification) return;
  const evidence = [panorama.mediaId, closeup.mediaId, driver.id, vehicle.id] as const;
  if (new Set(evidence).size !== 4 ||
      verifyStoredMediaSyntheticIntegrity(room.id, panorama.mediaId)?.verification.assetKind !== "panorama" ||
      verifyStoredMediaSyntheticIntegrity(room.id, closeup.mediaId)?.verification.assetKind !== "closeup_clear") {
    reject(409, "收单资料证据不完整");
  }
  materials.confirmation = { version: "v5-intake-1", at, evidence: [...evidence] };
  record(run, "intakeConfirmed", "system");
  post(room, "system", run.singleCaseRehearsal ? "已核验全景、清晰近照及两项合成证件，可以进入定损。"
    : events.intakeConfirmed);
}

const receiptNotice = "已收到本次演练的合成到账回执。";

function receiptNoticeTxnId(requestId: string): string {
  return `journey-receipt:${requestId}`;
}

const publicMessages: Partial<Record<Action, string>> = {
  safety: "工作人员已确认现场安全，后续按查勘安排办理。",
  rescueDone: "已确认合成救援安排，工作人员会继续跟进现场。",
  self: "我确认选择线上自助查勘。",
  requestOnsite: "我希望工作人员到现场查勘。",
  onsite: "工作人员已完成本次合成现场查勘。",
  photoConfirmed: "查勘员已确认材料齐全，进入定损。",
  plan: "已核对本次合成维修方案。示例前杠可修复，依据是裂纹范围和合成修复工艺清单。",
  review: "维修方建议换件，我想请定损员复核一下。",
  assessment: "材料已提交核损，核对通过后会发布正式结果。",
  returned: "核损需要补充材料。客户请补充合成现场照片，工作人员负责补齐定损复核说明。",
  approved: "核损已通过，正在准备正式理算结果。",
  bill: "本次合成赔款账单已发布，可在账单中核对项目和依据。",
  quickConfirm: "我已核对合成账单，确认办理快赔。",
  paymentApproved: "本案已完成模拟核赔，等待支付岗处理。",
  payout: "已发起模拟付款，到账回执仍在等待中。",
  receipt: receiptNotice,
  closed: "本次演练案件已结案，可填写服务回访。",
  good: "回访反馈满意。",
  feedback: "我确认这个问题已解决。",
  dissatisfied: "这个问题还没有解决，请主管继续处理。",
  escalated: "已将回访问题交主管跟进。",
  supervisorFeedback: "我已确认主管解决了这个问题。",
  supervisorPending: "我收到主管说明了，但问题仍未解决。",
  humanClaim: "专属理赔顾问已接手群聊。",
};

export function applyJourneyAction(roomId: string, role: GroupRole, input: Record<string, unknown>) {
  if (input.action === "promise" || input.action === "fulfillPromise") return applyPromise(roomId, role, input);
  return performAction(roomId, role, input);
}

const visionInFlight = new Set<string>();

export async function applyJourneyHttpAction(roomId: string, role: GroupRole, input: Record<string, unknown>) {
  if (role !== "customer" || input.action !== "photo" ||
      typeof input.requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(input.requestId)) {
    return applyJourneyAction(roomId, role, input);
  }

  const run = getJourney(roomId);
  if (!run || !visionPrecheckEnabled(run.packId) || !allowed(run, role).includes("photo")) {
    return applyJourneyAction(roomId, role, input);
  }
  if (visionInFlight.has(roomId)) return reject(409, "首张照片正在预检，请稍后刷新");
  visionInFlight.add(roomId);
  try {
    const active = run.standIn !== "customer" && getRoom(roomId)?.agentMode === "active";
    const sample = run.stopAfterIntakeConfirmation !== undefined
      ? needsRephoto(run) ? "glare" : "clear"
      : input.photo === undefined ? input.visionSample : undefined;
    const photo = syntheticVisionPhoto(sample);
    const review = await reviewSyntheticPhoto(active ? sample : undefined);
    return performAction(roomId, role, photo ? { ...input, photo } : input, undefined, review);
  } finally {
    visionInFlight.delete(roomId);
  }
}

export function registerAdapterPromise(roomId: string, requestId: string, seconds: 60 | 120 | 300, fingerprint: string) {
  return applyPromise(roomId, "adjuster", { action: "promise", requestId, seconds }, fingerprint);
}

// 主动反馈独立于流程节点，不能代替首回、推进后台或重置交接计时。
function applyPromise(roomId: string, role: GroupRole, input: Record<string, unknown>, adapterFingerprint?: string) {
  if (role !== "adjuster") return reject(403, "仅顾问可办理主动反馈");
  const requestId = input.requestId;
  if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId)) return reject(400, "反馈请求无效");
  return inGroupTransaction(() => {
    const run = getJourney(roomId);
    const room = getRoom(roomId);
    if (!room || !run?.packId) return reject(403, "仅适用于多群演练");
    const recorded = adapterFingerprint === undefined ? undefined :
      run.promises?.find(promise => promise.adapterRequest?.id === requestId);
    const existing = findMessageByTransaction(roomId, role, requestId);
    if (existing) {
      if (adapterFingerprint === undefined) return;
      if (recorded?.adapterRequest?.fingerprint === adapterFingerprint) return recorded.dueAt;
      return reject(409, "请求编号已用于其他操作或参数");
    }
    if (adapterFingerprint !== undefined && (recorded || run.events.some(event => event.requestId === requestId))) {
      return reject(409, "请求编号已用于其他操作");
    }
    if (!has(run, "joined") || !has(run, "firstReply") || (has(run, "human") && !has(run, "humanReply"))) {
      return reject(409, "请先完成入群和首次有效回复");
    }
    const promises = run.promises ??= [];
    const pending = promises.find(item => item.sentAt === undefined);
    const now = Date.now();
    if (input.action === "promise") {
      if (has(run, "closed")) return reject(409, "结案后不能新增反馈约定");
      if (pending) return reject(409, "请先向客户兑现上次约定");
      const seconds = input.seconds;
      if (seconds !== 60 && seconds !== 120 && seconds !== 300) return reject(400, "请选择演练反馈时间");
      const dueAt = now + seconds * 1000;
      const sent = post(room, role, `我会在北京时间 ${dueTime(dueAt)} 前主动向您反馈进展，您不用反复询问。`, requestId);
      promises.push({
        dueAt,
        promisedAt: now,
        promiseMessageId: sent.messageId,
        ...(adapterFingerprint === undefined ? {} : { adapterRequest: { id: requestId, fingerprint: adapterFingerprint } }),
      });
      save(roomId, run);
      if (adapterFingerprint !== undefined &&
          (!findMessageByTransaction(roomId, role, requestId) || !getJourney(roomId)?.promises?.some(promise =>
            promise.adapterRequest?.id === requestId && promise.adapterRequest.fingerprint === adapterFingerprint &&
            promise.dueAt === dueAt))) {
        return reject(503, "主动反馈约定缺少落库回执");
      }
      return dueAt;
    } else {
      if (!pending || pending.dueAt !== input.dueAt) return reject(409, "反馈约定已变化，请刷新");
      const message = typeof input.message === "string" ? input.message.trim() : "";
      if (message.length > 500 || !concreteUpdate(message)) return reject(400, "请写明具体跟进事项和当前进度，最多 500 字");
      post(room, role, "跟进反馈：" + message, requestId);
      const sent = findMessageByTransaction(roomId, role, requestId);
      if (sent) experienceTarget(roomId, "feedback", sent.id,
        pending.promisedAt !== undefined && run.standIn !== "adjuster"
          ? { promisedAt: pending.promisedAt, dueAt: pending.dueAt, sentAt: now } : undefined);
      pending.sentAt = now;
      pending.feedbackMessageId = sent?.id;
      remindOverdue(roomId, promises, now);
    }
    save(roomId, run);
  });
}

// 代演身份由服务端挑选，任何客户端字段均不可指定。
function performAction(roomId: string, role: GroupRole, input: Record<string, unknown>, source?: Simulation, review?: VisionPrecheck) {
  if (input.action === "checkWorkOrders" || input.action === "noteWorkOrder") return applyWorkOrderAction(roomId, role, input);
  const action = input.action as Action;
  const requestId = input.requestId;
  if (typeof action !== "string" || !Object.hasOwn(controls, action) || typeof requestId !== "string" ||
      !/^[a-f0-9-]{36}$/i.test(requestId)) return reject(400, "流程操作无效");
  if (controls[action][0] !== role) return reject(403, "当前角色不能办理此任务");

  const blockedAudit: { value: OutboundAuditEntry | null } = { value: null };
  try {
    return inGroupTransaction(() => {
    const run = getJourney(roomId);
    const room = getRoom(roomId);
    if (!run || !room) return reject(404, "演练案件不存在");
    if (run.packId && backendAction(run, action) && source !== "后台模拟") return reject(403, "由模拟后台岗位办理");
    if (run.events.some(event => event.requestId === requestId && event.key === action && event.role === role)) {
      const prior = run.singleCaseDetails?.receipt;
      if (action === "receipt" && prior && prior.receiptId !== input.receiptId) {
        reject(409, "重试内容与已登记的本案合成到账回执不一致");
      }
      return;
    }
    if (!allowed(run, role).includes(action)) return reject(409, "当前阶段无法办理，请刷新群内进度");
    if ((ROUND_EVENTS.has(action) || action === "approved") && input.round !== run.round) {
      return reject(409, "补件轮次已更新，请查看当前任务");
    }
    const note = typeof input.note === "string" ? input.note.trim() : "";
    if (controls[action].length === 3 && (!note || note.length > 500)) return reject(400, "请填写本次处理记录，最多 500 字");

    if (run.stopAfterIntakeConfirmation !== undefined && note) {
      const clean = sanitizeUserTextForStorage(note, 800);
      if (!clean.ok || clean.text !== note || containsV5PrivateText(roomId, note)) {
        return reject(400, "正文含不可披露的内容");
      }
    }
    if (run.packId && (action === "humanReply" || action === "firstReply") && !hasArrangement(note)) {
      return reject(400, "请写明具体事项和处理安排，例如“我来核对查勘安排”。");
    }
    if (run.packId && (action === "good" || action === "low") && input.ratings !== undefined) {
      saveRatings(roomId, input.ratings, action);
      if (!source) experienceRating(roomId, requestId, input.invitationId);
    }

    const initial = run.events.length;
    const mark = source ? `【${source}】` : "";
    dispatchWorkOrders(run);
    if (action === "escalated") run.clockOffset += DEFAULT_OFFSET;
    if (action === "returned" && has(run, "returned")) {
      record(run, "reviewReturned", role);
      run.round++;
    }
    if (action !== "humanReply") record(run, action, role, requestId);
    const injurySingle = isInjurySingleCase(run);
    const body = injurySingle && action === "safety"
      ? injurySafetyPublicMessage()
      : injurySingle && action === "bill"
        ? undefined
        : run.singleCaseRehearsal && action === "approved"
          ? "线上核准已完成，可以选择维修机构。"
          : publicMessages[action];
    if (body && !(action === "photoConfirmed" && (run.stopAfterIntakeConfirmation || run.singleCaseRehearsal))) {
      const messageTxnId = action === "receipt" ? receiptNoticeTxnId(requestId) : action === "closed" ? requestId : undefined;
      post(room, role === "customer" ? role : "system", mark + body, messageTxnId, undefined, source);
    }

    const single = run.singleCaseDetails;
    switch (action) {
      case "joined": {
        updateRoom(roomId, { stage: "routed" });
        if (injurySingle) {
          // 11 组入群先由安安发 120/122 与防私了引导并保持 active，待 PI-05 伤情描述真实触发 L3 接管（ADR 0042）。
          if (post(room, "agent", injuryWelcomeMessage(WELCOME_CAPABILITY_BOUNDARY)).ok) {
            record(run, "welcome", "agent");
            recordRule(roomId, "首次入群接待", describeReport(run.report), "已发 120/122 安全与防私了引导，保持助理在线等待客户说明伤情。");
          }
          break;
        }
        const needsHandover = run.scenario === "night" || run.report.injury || !run.report.safe;
        if (post(room, "agent", welcomeMessage(run, needsHandover)).ok) {
          record(run, "welcome", "agent");
          const next = !run.report.safe || run.report.injury ? "提示优先处理现场安全和人伤。"
            : mustRescue(run) ? "提示由顾问核对救援安排。" : "说明后续查勘安排。";
          recordRule(roomId, "首次入群接待", describeReport(run.report), next);
        }
        if (needsHandover) handover(getRoom(roomId)!, run, "合成案件需要人工安全或重案处理");
        break;
      }
      case "recordHospitalVisit":
        if (note) assertAdjusterOutboundSafe(room, run, note, blockedAudit);
        // fall through to unified injury single-case executor
      case "dispatchOnsiteAndInjury":
      case "submitLiabilityDoc":
      case "verifyLiability":
      case "confirmSubrogation":
      case "offerInjuryCustody":
      case "confirmInjuryCustody":
      case "submitMedicalBills":
      case "verifyAndBroadcastExpenses":
      case "proposeMediation":
      case "signMediation":
        executeInjurySingleCaseAction({
          action: action as InjuryActionKey,
          single,
          input,
          note,
          requestId,
          reject,
          postPublic: (senderRole, textBody, txnId) => {
            post(getRoom(roomId)!, senderRole, textBody, txnId, undefined, source);
          },
          appendInternalAuditCard: (visitId, hospitalName, injuryStatus, auditNote) => {
            appendMessage({
              roomId,
              senderRole: "agent",
              senderName: "人伤医疗审核助手",
              visibility: "internal",
              kind: "card",
              card: {
                type: "internal_alert",
                title: "人伤内部医疗审核记录（仅理赔岗可见）",
                badge: visitId,
                rows: [
                  { label: "协作医院", value: hospitalName },
                  { label: "伤情评估", value: injuryStatus },
                  { label: "内部审核提示", value: auditNote },
                ],
                note: "内部医疗审核意见仅留员工页，客户侧仅播报脱敏探视进展。",
              },
            });
          },
          markSurveyDispatched: () => {
            const facts = { ...room.facts, customerWantsOnsite: true, consentSelfService: false };
            const result = orchestrate(facts);
            updateRoom(roomId, {
              stage: "survey",
              track: result.decision.track ?? "onsite",
              customerWantsOnsite: true,
              consentSelfService: false,
              facts,
              decision: result.decision,
              steps: result.steps,
            });
          },
          markR4Approved: (formalAmount) => {
            updateRoom(roomId, { stage: "assessment", assessmentApproved: true, formalAmount });
            record(run, "approved", role);
          },
        });
        break;
      case "firstReply":
      case "reviewDone":
      case "billReview":
      case "billReviewDone":
      case "supervisorAgain":
      case "followup":
      case "supervisor":
      case "low":
        post(room, source === "后台模拟" ? "system" : role, mark +
          (single && action === "firstReply" ? "您好，我是本案的理赔管家安心。" : "") + note, undefined, undefined, source);
        break;
      case "humanClaim":
        if (run.stopAfterIntakeConfirmation !== undefined) run.claimedAdjuster = currentV5Adjuster(roomId);
        break;
      case "humanReply": {
        const { messageId } = post(room, "adjuster", mark + note, requestId, undefined, source);
        if (!messageId) throw new Error("人工回应未入库");
        if (!has(run, "humanReply")) record(run, "humanReply", role, requestId);
        if (!has(run, "firstReply")) record(run, "firstReply", role);
        if (run.stopAfterIntakeConfirmation !== undefined) {
          const target = input.targetCustomerMessageId;
          if (target !== undefined && (typeof target !== "string" || !getQuestionResolution(roomId, target))) {
            reject(400, "目标问题编号不属于本案");
          }
          linkHumanReplyToQuestion({ roomId, humanReplyMessageId: messageId,
            targetCustomerMessageId: typeof target === "string" ? target : undefined });
        }
        break;
      }
      case "self": {
        const facts = { ...room.facts, consentSelfService: true };
        const result = orchestrate(facts);
        if (result.decision.track !== "self_service") reject(409, "该合成案件需走现场查勘");
        updateRoom(roomId, { stage: "survey", track: "self_service", consentSelfService: true,
          facts, decision: result.decision, steps: result.steps });
        break;
      }
      case "onsite": {
        const facts = { ...room.facts, customerWantsOnsite: true, consentSelfService: false };
        const result = orchestrate(facts);
        updateRoom(roomId, { stage: "survey", track: result.decision.track ?? "onsite",
          customerWantsOnsite: true, consentSelfService: false, facts, decision: result.decision, steps: result.steps });
        break;
      }
      case "assessment":
        updateRoom(roomId, { stage: "assessment" });
        break;
      case "photo":
        if (run.stopAfterIntakeConfirmation !== undefined) {
          const materials = run.intakeMaterials ??= { documents: {} };
          const closeupSample = needsRephoto(run) ? "glare" : "clear";
          materials.panorama = saveIntakePhoto(room, "panorama", source);
          materials.closeup = { ...saveIntakePhoto(room, closeupSample, source), clear: closeupSample === "clear" };
          if (review) run.visionPrecheck = review;
          appendAuditLog({ roomId, category: "route", ruleId: "DEMO_VISION_PRECHECK",
            effect: review?.result ?? (closeupSample === "glare" ? "glare" : "clear"), summary: "合成近照视觉预检",
            detail: { source: review?.source ?? "preset", elapsedMs: review?.elapsedMs ?? 0 } });
          if (closeupSample === "glare" && room.agentMode === "active" &&
              post(room, "agent", "已收到现场全景，受损近照有反光，请只补拍一张清晰近照。").ok) record(run, "photoCheck", "agent");
          break;
        }
        if (review) {
          const active = room.agentMode === "active";
          const outcome = active ? review : { ...review, result: "manual" as const };
          run.visionPrecheck = outcome;
          addPhoto(room, input.photo, "上传了合成车损照", source);
          appendAuditLog({
            roomId, category: "route", ruleId: "DEMO_VISION_PRECHECK", effect: outcome.result,
            summary: "合成照片视觉预检", detail: { source: review.source, elapsedMs: review.elapsedMs, handover: !active },
          });
          if (!active) break;
          if (review.result === "glare") {
            if (post(room, "agent", "DeepSeek Flash 预检发现受损近照有明显反光。请只补一张清晰近照，原照会保留。").ok) {
              record(run, "photoCheck", "agent");
            }
          } else if (review.result === "clear") {
            post(room, "agent", "DeepSeek Flash 预检未发现明显反光，照片已交查勘员核对。");
          } else {
            post(room, "system", "照片已收集，视觉预检暂无明确结果，请等待查勘员核对。");
          }
          break;
        }
        if (!needsRephoto(run)) {
          addPhoto(room, input.photo, mark + "上传了合成车损照（清晰）", source);
          post(room, "system", "已收到合成照片，等待查勘员核对，暂不需要补拍。");
          break;
        }
        addPhoto(room, input.photo, mark + "上传了合成车损照（演练反光）", source);
        if (room.agentMode === "active") {
          if (post(room, "agent", "示例预检发现这张车损照片反光，受损近照看不清。只需补一张清晰近照，已提交的材料会保留。").ok) {
            record(run, "photoCheck", "agent");
            recordRule(roomId, "合成照片预检", "演练设定为首张近照反光。", "提示仅补拍一张清晰近照。");
          }
        } else {
          post(room, "system", "已收到合成照片。近照任务尚未完成，请按任务卡补拍。");
        }
        break;
      case "clientSupply":
        attachEventMedia(run, "clientSupply", requestId, addPhoto(room, input.photo, mark + "已提交合成现场补充照片", source));
        break;
      case "photoConfirmed":
        if (run.stopAfterIntakeConfirmation !== undefined) {
          const { panorama, closeup } = run.intakeMaterials ?? {};
          if (!panorama || !closeup?.clear || panorama.mediaId === closeup.mediaId ||
              verifyStoredMediaSyntheticIntegrity(roomId, panorama.mediaId)?.verification.assetKind !== "panorama" ||
              verifyStoredMediaSyntheticIntegrity(roomId, closeup.mediaId)?.verification.assetKind !== "closeup_clear") {
            reject(409, "须核实同案现场全景及一张清晰受损近照");
          }
          panorama.confirmedAt = closeup.confirmedAt = Date.now();
          const shopIds = createDemoCoreClaimPort().listPartnerRepairShops(roomId).map(shop => shop.shopId);
          appendAuditLog({ roomId, category: "route", ruleId: repairPreparationRuleId,
            effect: shopIds.length ? "ready" : "pending_manual_verify", summary: "合成维修网点备料",
            detail: { surveyRequestId: requestId, catalogVersion: DEMO_PARTNER_SHOP_VERSION, shopIds } });
          if (run.stopAfterIntakeConfirmation || single) {
            post(room, "system", "现场全景和受损近照已核实，请提交两项合成证件。", undefined, undefined, source);
          }
        }
        break;
      case "submitIntakeDocs":
      case "verifyIntakeDocs":
        applyIntakeDocuments(room, run, action, input, source);
        break;
      case "rephoto":
        if (run.stopAfterIntakeConfirmation !== undefined && run.intakeMaterials) {
          const intakePhoto = saveIntakePhoto(room, "clear", source);
          run.intakeMaterials.closeup = { ...intakePhoto, clear: true };
          attachEventMedia(run, "rephoto", requestId, intakePhoto.mediaId);
          if (room.agentMode === "active") post(room, "agent", "已收到清晰近照，原现场全景会保留。");
          break;
        }
        attachEventMedia(run, "rephoto", requestId, addPhoto(room, input.photo, mark + "已补一张合成清晰近照", source));
        if (room.agentMode === "active") post(room, "agent", "已收到这张补拍近照，交查勘员核对。");
        break;
      case "human":
        requestHumanTakeover(room, "客户点击了转人工。");
        break;
      case "dissatisfied":
        record(run, "escalated", "system");
        break;
      case "plan":
        post(room, "agent", "定损员确认了示例前杠的修复依据。修复可恢复它的使用状态。如需再次核对，可以申请修换复核。");
        break;
      case "selectRepairShop": {
        const shop = createDemoCoreClaimPort().listPartnerRepairShops(roomId).find(candidate => candidate.shopId === input.shopId);
        if (!single || (input.shopId !== independentRepairShop && (!shop || !single.referral?.shopIds.includes(shop.shopId)))) {
          reject(409, "请选择安心已发送的本案适配网点，或自主安排维修");
        }
        single.shopId = shop?.shopId ?? independentRepairShop;
        post(room, "customer", shop ? "我确认选择" + shop.name + "。" : "我选择自主安排维修机构。", requestId);
        break;
      }
      case "repairContact":
      case "repairProgress":
      case "repairComplete":
        post(room, role, "模拟电话登记：" + note, requestId);
        break;
      case "startRepair":
        post(room, role, "我确认按本案已核准方案安排维修。", requestId);
        break;
      case "submitRepairEvidence":
        if (!single) reject(409, "当前案件无此合成凭证任务");
        single.repairEvidenceId = "REPAIR-" + crypto.randomUUID();
        post(room, role, "已提交本案合成维修清单和取车确认。", requestId);
        break;
      case "verifyRepairEvidence":
        if (!single?.repairEvidenceId || single.repairEvidenceId !== input.repairEvidenceId) {
          reject(409, "维修凭证与本案提交记录不匹配");
        }
        post(room, "system", "已核验本案合成维修凭证，开始正式理算。", requestId);
        break;
      case "confirmRecipientCheck":
        if (!hasArrangement(note) || !/收款|被保险人|受款/.test(note)) reject(400, "请写明本案收款核对事项及下一步");
        post(room, role, (injurySingle
          ? "本案车损赔款 ¥5,000 付给被保险人 SYN-INSURED，第三者人伤赔款 ¥21,500 依调解协议直赔第三者专户 SYN-THIRD-PARTY（合成）。"
          : "本案赔款付给被保险人（合成）。") + note, requestId);
        break;
      case "confirmRecipient":
        if (!matchesSingleCaseBill(single?.bill, input)) reject(409, "收款确认与本案账单不匹配");
        post(room, role, injurySingle
          ? "我确认本案本车车损 ¥5,000 赔付给被保险人 SYN-INSURED，并知悉第三者人伤 ¥21,500 直赔第三者专户 SYN-THIRD-PARTY。"
          : "我确认本案合成赔款付给被保险人。", requestId);
        break;
      case "returned":
        post(room, "agent", "您只需要补一张现场补充照片。定损复核说明由工作人员补齐，补齐后由核损岗继续复审。");
        break;
      case "bill":
        if (injurySingle) {
          if (!has(run, "verifyLiability") || !has(run, "signMediation")) {
            reject(409, "须完成责任核验并签署三方调解协议后方可发布理算账单");
          }
          const dualBill = makeInjuryDualExposureBill(single);
          if (single) {
            single.propertyExposure = dualBill.dualExposure.propertyExposure;
            single.injuryExposure = dualBill.dualExposure.injuryExposure;
            single.bill = {
              caseId: room.caseId,
              billVersion: requestId,
              recipientId: singleCaseRecipient,
              amount: dualBill.total,
            };
          }
          const agreementId = single?.injuryCase?.mediation?.agreementId ?? "MED-AGREE";
          post(room, "system",
            `${mark}双 Exposure 分项合成理算账单已发布：① 本车车损线 ¥5,000（本方 30% 次责车损 ¥1,500 + 对方 70% 代位先行 ¥3,500），收款方为被保险人 SYN-INSURED；② 第三者人伤线 ¥21,500（交强险医疗 ¥18,000 + 商业三者险超额 30% ¥1,500 + 交强险伤残项 ¥2,000），依协议 ${agreementId} 直赔第三者专户 SYN-THIRD-PARTY，不打入被保险人个人账户。`,
            requestId, undefined, source);
          break;
        }
        if (single) single.bill = { caseId: room.caseId, billVersion: requestId,
          recipientId: singleCaseRecipient, amount: makeBill(run.scenario).total };
        post(room, "agent", "理算结果已经确认。您可点开账单查看核定项目和扣减依据，有疑问可以请工作人员核实。");
        break;
      case "approved":
        updateRoom(roomId, { assessmentApproved: true, formalAmount: makeBill(run.scenario).total });
        break;
      case "payout":
        if (single) {
          if (injurySingle && !has(run, "signMediation")) {
            reject(409, "三方调解协议未签署前禁止发起付款");
          }
          if (!single.bill || !has(run, "paymentApproved") || !has(run, "confirmRecipient")) {
            reject(409, "本案尚缺核赔或收款确认");
          }
          single.payment = { ...single.bill, payoutId: "PAY-" + crypto.randomUUID() };
        }
        break;
      case "receipt":
        if (single) {
          const receipt = readSyntheticSettlement(roomId);
          if (!receipt || receipt.receiptId !== input.receiptId || receipt.caseId !== room.caseId) {
            reject(409, "未找到本案对应的合成结算回执");
          }
          const payment = single.payment;
          if (!payment || !matchesSingleCaseBill(payment, receipt) || !matchesSingleCaseBill(single.bill, receipt) ||
              payment.payoutId !== receipt.payoutId) {
            reject(409, "合成到账回执与本案付款流水、账单、收款方或金额不匹配");
          }
          single.receipt = receipt;
          if (injurySingle && single.injuryExposure && single.injuryCase?.mediation?.agreementId) {
            const directReceipt = buildInjuryDirectPayoutReceipt(
              room.caseId,
              single.injuryCase.mediation.agreementId,
              receipt.settledAt ?? Date.now(),
            );
            single.injuryExposure.directPayoutReceipt = directReceipt;
            post(room, "system",
              `已核验本车车损 ¥5,000 被保险人（SYN-INSURED）合成到账回执（五一致通过），并同步登记第三者人伤 ¥21,500 专户（SYN-THIRD-PARTY）合成直赔回执（${directReceipt.receiptId}）。`,
              `injury-direct-receipt:${requestId}`, undefined, source);
          }
        }
        break;
      case "closed":
        updateRoom(roomId, { stage: "settled", payoutSent: true });
        if (run.packId && !source) {
          const invitation = findMessageByTransaction(roomId, "system", requestId);
          if (invitation) experienceTarget(roomId, "invitation", invitation.id);
        }
        break;
    }

    if (has(run, "clientSupply") && has(run, "staffSupply") && !has(run, "supplied")) record(run, "supplied", "system");
    if (source) {
      for (const event of run.events.slice(initial)) {
        if (event.role === "agent") continue;
        event.simulatedBy = source;
        event.label = mark + event.label;
      }
    }
    dispatchWorkOrders(run);
    save(roomId, run);
    });
  } finally {
    if (blockedAudit.value) {
      appendAuditLog({ ...blockedAudit.value, category: "outbound_filter", effect: "deny" });
    }
  }
}

export function projectWorkOrders(run: Journey, observedAt = Date.now()) {
  // 督办演练推进独立时钟，原有节点业务时间不因演练被篡改。
  const clockOffset = run.workClock ?? 0;
  const times = run.events.map(event => ({ ...event, simulatedAt: event.simulatedAt + (event.workOffset ?? 0) }));
  return evaluateWorkOrders(times, {
    safety: !run.report.safe || run.report.injury,
    rescue: mustRescue(run),
    rephoto: needsRephoto(run),
    paymentApproval: !!run.packId,
    injuryCase: isInjurySingleCase(run),
  }, observedAt + run.clockOffset + clockOffset, run.stagedContact === true);
}

function dispatchWorkOrders(run: Journey) {
  const notices = run.workNotices ??= [];
  const count = notices.length;
  const at = Date.now();
  for (const item of projectWorkOrders(run)) {
    if (item.level === "none") continue;
    const levels = ["L1", "L2", "L3"] as const;
    const targets = levels.slice(0, levels.indexOf(item.level) + 1);
    for (const level of targets) {
      if (!notices.some(n => n.key === item.key && n.level === level)) {
        notices.push({ key: item.key, level, at, simulatedAt: at + run.clockOffset + (run.workClock ?? 0) });
      }
    }
  }
  return notices.length > count;
}

/** 演练数字客服巡检仍有有效岗位会话的工单，超时演练结束后停止自动督办。 */
export function scanWorkOrders(notify: (roomId: string) => void) {
  const active = getDb().prepare(`
    SELECT DISTINCT room_id FROM group_tokens
    WHERE role = 'adjuster' AND revoked_at IS NULL AND expires_at > ?
  `).all(Date.now()) as { room_id: string }[];
  for (const { room_id } of active) {
    const changed = inGroupTransaction(() => {
      const run = getJourney(room_id);
      if (!run || run.packId || !run.stagedContact || !dispatchWorkOrders(run)) return false;
      save(room_id, run);
      return true;
    });
    if (changed) notify(room_id);
  }
}

// 当前批次独立于登录状态。秒级交接只用实际时间，重启后按完成事件补发漏掉的提醒。
export function scanV3Services(notify: (roomId: string) => void, batch: string) {
  const rooms = getDb().prepare("SELECT room_id FROM group_v3_rooms WHERE batch=? AND active=1").all(batch);
  for (const row of rooms) {
    const roomId = String(row.room_id);
    try {
      const changed = inGroupTransaction(() => {
        const run = getJourney(roomId);
        if (!run?.packId) return false;
        const now = Date.now();
        const payment = run.singleCaseDetails?.payment;
        const payout = payment && run.events.find(event => event.key === "payout");
        // 合成结算独立于付款提交和顾问核验。付款记录先落库，结算凭证由后续巡检签发。
        const settled = Boolean(payment && payout && !has(run, "receipt") && now - payout.at >= 4_000 &&
          !readSyntheticSettlement(roomId) && settleSyntheticPayment(roomId, payment, now));
        const due = dueEscalations(run.events, run.escalations ?? [], now, run.stopAfterIntakeConfirmation !== undefined);
        for (const notice of due) {
          (run.escalations ??= []).push(notice);
          appendMessage({ roomId, senderRole: "system", senderName: "交接提醒", kind: "card", visibility: "internal",
            card: { type: "internal_alert", title: `演练交接 · ${notice.seconds} 秒`,
              subtitle: `已在本案提醒${notice.target}（模拟），请确认是否需要协助。`, badge: "仅顾问可见" } });
        }
        const reminded = remindOverdue(roomId, run.promises ?? [], now);
        const updated = dispatchWorkOrders(run) || due.length > 0 || reminded;
        if (updated) save(roomId, run);
        const customer = run.standIn === "customer" ? allowed(run, "customer") : [];
        const staff = allowed(run, "adjuster").filter(action => run.standIn === "adjuster" || backendAction(run, action));
        const step = simulatedStep(run.packId, customer, staff, now - run.events.at(-1)!.at, run.stopAfterIntakeConfirmation);
        if (!step) return updated || settled;
        performAction(roomId, step.role, {
          action: step.action, requestId: crypto.randomUUID(), note: step.note, round: run.round,
        }, step.source);
        return true;
      });
      if (changed) notify(roomId);
    } catch {
      console.error("演练群巡检失败，本轮继续处理其他群");
    }
  }
}

function applyWorkOrderAction(roomId: string, role: GroupRole, input: Record<string, unknown>) {
  if (role !== "adjuster") return reject(403, "只有同案理赔岗可操作工单");
  const id = input.requestId;
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) return reject(400, "工单操作无效");
  return inGroupTransaction(() => {
    const run = getJourney(roomId);
    if (!run) return reject(404, "演练案件不存在");
    const checks = run.workChecks ??= [];
    const notes = run.workNotes ??= [];
    if (checks.includes(id) || notes.some(note => note.requestId === id)) return;
    if (input.action === "noteWorkOrder") {
      const note = typeof input.note === "string" ? input.note.trim() : "";
      const item = projectWorkOrders(run).find(node => node.key === input.key && node.status === "active");
      if (!item) return reject(409, "工单已变化，请刷新后再处理");
      if (!note || note.length > 500) return reject(400, "请输入 1 至 500 字的处置记录");
      notes.push({ key: item.key, at: Date.now(), note, requestId: id });
    } else {
      const hours = input.hours ?? 0;
      if (hours !== 0 && hours !== 1) return reject(400, "可按当前时间检查或推进一小时演练时间");
      if (hours && (run.workClock ?? 0) >= 72 * 3600000) return reject(409, "演练时钟已达到 72 小时");
      run.workClock = (run.workClock ?? 0) + hours * 3600000;
      checks.push(id);
    }
    dispatchWorkOrders(run);
    save(roomId, run);
  });
}

const caseProgressQuestion = /^(?:请问|请帮我|帮我)?(?:(?:查|查看|查询)(?:一下)?(?:我的|这个|这单的)?(?:案件(?:进度)?|理赔进度)|(?:我的案件|本案|这单|案件|理赔)(?:现在|目前)?(?:到哪一步了?|进度(?:怎么样|如何)?|怎么样了))(?:吗|呢)?$/;
const serviceQuestion = /^(?:请问)?(?:我的案件|本案|这单|案件|理赔|赔款)?(?:现在|目前)?(?:(?:还)?(?:要|需要)?(?:再)?(?:等)?多久(?:能到账|到账|能办完|有进展)?(?:谁在跟进)?|谁(?:来|在)?(?:跟进|办理|核实责任)|何时到账|什么时候到账|下一步要做什么)(?:呢|吗)?$/;
const materialsQuestion = /^(?:请问|请帮我|帮我)?(?:补传资料|补充材料|(?:我还|还)(?:需要|要)补(?:什么|哪些)(?:材料|资料)?|(?:我|本案)?(?:需要|要)补(?:什么|哪些)(?:材料|资料)?|(?:怎么|如何)(?:补传|补交|补充)(?:材料|资料)|(?:查|查看|查询)(?:本案|我的)?补件(?:状态|进度)?)(?:吗|呢)?$/;
const photoCountQuestion = /^(?:请问)?(?:照片(?:需要|要)?拍|(?:本案|我)?(?:还)?(?:需要|要)?(?:再|补)?拍)(?:几|多少)张(?:照片|近照|车损照)?(?:吗|呢)?$/;
const photoUploadQuestion = /^(?:请问)?(?:照片(?:要)?(?:怎么|如何|在哪里?)(?:上传|提交|补传)|(?:怎么|如何|在哪里?)(?:上传|提交|补传)(?:照片|近照|车损照))(?:吗|呢)?$/;

const photoTaskCount: Partial<Record<Action, string>> = {
  photo: "当前任务是先提交一张合成车损近照，查勘员会核对是否需要补拍。",
  rephoto: "当前任务只需补拍一张清晰的受损部位近照，之前提交的照片会保留。",
  clientSupply: "本轮补件清单要求提交一张合成现场照片。",
};

function photoTaskReply(run: Journey, asksCount: boolean): string {
  const actions = allowed(run, "customer");
  const upload = actions.find(action => Object.hasOwn(photoTaskCount, action));
  if (asksCount) {
    if (upload === "photo" && run.stopAfterIntakeConfirmation !== undefined) return "首拍演练会分别提交现场全景和受损近照。";
    return (upload && photoTaskCount[upload]) ?? "当前没有已开放的照片任务，具体张数请由理赔顾问核实。";
  }
  const entry = "打开群底部的「补传资料」，";
  if (upload) return entry + "按当前任务提交合成照片。";
  if (actions.includes("clientClaim")) return entry + "先接收本轮补件清单，再按任务提示上传。";
  return entry + "查看本案材料状态。当前暂未开放上传，开放后可在这里提交。";
}

function materialsReply(run: Journey): string {
  if (run.singleCaseRehearsal && has(run, "photoConfirmed")) {
    if (has(run, "submitRepairEvidence")) return has(run, "verifyRepairEvidence")
      ? "本案影像、证件与维修凭证已核验，已收到的材料不需要再次提交。"
      : "本案的合成维修凭证已收到，等待核验，之前的影像和证件不用重交。";
    if (has(run, "repairComplete")) return "本案还需提交合成维修凭证，已签收的影像和证件不用重交。";
    if (has(run, "intakeConfirmed")) return "全景、清晰近照及两项证件已经签收，无需重复提交。";
    const missing = intakeDocKinds.filter(kind => !run.intakeMaterials?.documents[kind])
      .map(kind => kind === "driver_license" ? "驾驶证" : "行驶证");
    return missing.length ? "影像已核实，目前只需补交合成" + missing.join("和") + "，已交材料无需再交。"
      : "两项合成证件已收到，等待理赔管家核验。";
  }
  if (run.stopAfterIntakeConfirmation) {
    if (has(run, "intakeConfirmed")) return "本次材料已经签收，等待后续定损安排。";
    if (has(run, "photoConfirmed")) return "照片已核实，合成驾驶证和行驶证提交后由理赔管家核验。";
    if (run.intakeMaterials?.closeup && !run.intakeMaterials.closeup.clear) return "还需一张清晰受损近照，现场全景会保留。";
    if (run.intakeMaterials?.closeup) return "已收到现场全景和清晰受损近照，等待查勘核对。";
  }
  if (has(run, "returned") && !has(run, "approved")) {
    if (has(run, "supplied")) return "本轮补件已齐，等待核损岗复审。";
    if (has(run, "clientSupply")) return "您已提交本轮补充照片，等待其余材料齐备后由核损岗复审。";
    return "本轮核损需要您补一张现场照片。您可以在群内任务中查看补件清单并上传。";
  }
  if (has(run, "photo") && !has(run, "photoConfirmed")) {
    if (run.visionPrecheck?.result === "manual") return "已收到照片，视觉预检暂无明确结果，请等待查勘员核对。";
    if (!needsRephoto(run)) return "已收到照片，等待查勘员核对，暂不需要补拍。";
    return has(run, "rephoto") ? "已收到您补拍的近照，等待查勘员核对。"
      : "还需要补一张清晰的受损部位近照，请按群内任务补拍。";
  }
  if (!has(run, "photo") && (has(run, "self") || has(run, "onsite"))) {
    return "请按群内任务提交首张车损照片，查勘员会核对是否还需要补拍。";
  }
  return "当前没有需要您补交的材料。后续如需补件，群里会更新清单。";
}

const progressReplies: [EventKey, string][] = [
  ["closed", "本次理赔演练已结案。"],
  ["receipt", "群里已收到本次演练的模拟到账回执，等待确认结案。"],
  ["payout", "本次演练已发起模拟付款，正在等待到账回执。"],
  ["paymentApproved", "已完成模拟核赔，等待支付岗处理。"],
  ["bill", "理算结果已确认，您可以在群里打开账单核对。"],
  ["approved", "核损已通过，接下来准备理算结果。"],
  ["assessment", "材料已提交核损，群里会更新核对结果。"],
  ["plan", "定损员已说明修换方案，接下来可办理核损。"],
  ["photoConfirmed", "查勘员已确认材料齐全，接下来核对定损方案。"],
  ["rephoto", "已收到补拍近照，等待查勘员核对。"],
  ["photo", "已提交首张车损照片，还有一张近照待补。"],
  ["onsite", "工作人员已确认完成现场查勘，接下来可提交照片。"],
  ["self", "您已确认线上自助查勘，接下来可按群内任务提交照片。"],
  ["requestOnsite", "您已选择现场查勘，等待工作人员确认安排。"],
  ["firstReply", "理赔顾问已在群里回复，接下来办理查勘。"],
  ["rescueDone", "工作人员已确认本次演练的救援安排，接下来在群里说明查勘安排。"],
];

function caseProgressReply(run: Journey): string {
  if (run.stopAfterIntakeConfirmation && has(run, "photo")) return materialsReply(run);
  if (has(run, "billReview") && !has(run, "billReviewDone") && !has(run, "payout")) {
    return has(run, "billReviewClaim") ? "工作人员已接收账单异议，核对后会在群里回复。"
      : "已收到您的账单异议，等待工作人员接收。";
  }
  if (has(run, "returned") && !has(run, "approved")) return materialsReply(run);
  if (has(run, "review") && !has(run, "reviewDone")) {
    return has(run, "reviewClaim") ? "定损员已接收修换复核申请，核对后会在群里回复。"
      : "已收到您的修换复核申请，等待定损员接收。";
  }
  if (run.singleCaseRehearsal) return "本次合成案当前进展：" + singleCaseCurrentStage(run) + "。";
  if (mustRescue(run) && !has(run, "rescueDone")) {
    return has(run, "rescueClaim")
      ? "工作人员已接收救援任务，救援安排待确认。"
      : "报案已受理，救援安排待理赔顾问核对。";
  }
  if (has(run, "photo") && !has(run, "photoConfirmed") && !needsRephoto(run)) return materialsReply(run);
  return progressReplies.find(([event]) => has(run, event))?.[1]
    ?? "您的报案已受理，当前等待理赔顾问在群里回复并说明下一步。";
}

export function talkInJourney(roomId: string, role: GroupRole, input: Record<string, unknown>) {
  let body = typeof input.text === "string" ? input.text.trim() : "";
  const txn = input.requestId;
  if (!body || body.length > 800 || typeof txn !== "string" || !/^[a-f0-9-]{36}$/i.test(txn)) return reject(400, "请输入要发送的消息，最多 800 字");
  return inGroupTransaction(() => {
    const run = getJourney(roomId);
    const room = getRoom(roomId);
    if (!run || !room || !has(run, "joined")) return reject(409, "请先接受入群邀请");
    if (findMessageByTransaction(roomId, role, txn)) return;
    if (role === "adjuster" && has(run, "human") &&
        (run.stopAfterIntakeConfirmation !== undefined ? !run.claimedAdjuster : !has(run, "humanClaim"))) {
      return reject(409, "请先接手群聊，再回复客户");
    }
    if (run.stopAfterIntakeConfirmation !== undefined) {
      const clean = sanitizeUserTextForStorage(body, 800);
      if (!clean.ok || !clean.text || containsV5PrivateText(roomId, clean.text)) return reject(400, "正文含不可披露的内容");
      body = clean.text;
    }
    dispatchWorkOrders(run);
    if (role === "customer" && run.stopAfterIntakeConfirmation !== undefined) {
      const { message } = appendMessage({ roomId, senderRole: role, senderName: room.customerName, body,
        clientTxnId: txn, senderStandIn: run.standIn === "customer" ? "customer_stand_in" : "real" });
      if (run.standIn !== "customer") experienceObservation(roomId, txn, body);
      registerV5Question(message, room);
      save(roomId, run);
      return;
    }
    post(room, role, body, txn);
    if (role === "customer" && run.standIn !== "customer") experienceObservation(roomId, txn, body);
    save(roomId, run);
    // 普通聊天不计入有效回应。顾问通过 humanReply 明确记录处理安排。
    if (role !== "customer") return;

    // 沿用内部消息投影。即使人工已接手，岗位仍可查证，客户侧保持静默。
    const { card, evidence } = lookup(body);
    const reference = appendMessage({ roomId, senderRole: "agent", senderName: "岗位知识助手",
      visibility: "internal", kind: "card", card }).message;
    const declared = !run.report.collision &&
      /^(?:是|这次是)?\s*(单方|多方)事故(?:[，。！!\s]|$)/.exec(body);
    if (declared) {
      run.report.collision = declared[1] === "单方" ? "single" : "multiple";
      record(run, "clarified", role);
      save(roomId, run);
    }
    const text = body.normalize("NFKC").replace(/[\s\p{Cf}\p{P}]/gu, "");
    if (room.agentMode !== "active") return;
    const injury = classifyCustomerInjury(body);
    const signal = senseCustomerMessage(body);
    if (injury !== "none") {
      handover(
        room,
        run,
        run.packId
          ? "客户消息出现伤情线索，请顾问按涉及人员核实现场情况。"
          : "客户提出人工协助请求或需要人工安全核实。",
      );
      save(roomId, run);
      return;
    }
    if (signal.forceTakeover) {
      handover(room, run, `客户消息请求人工或出现投诉线索。已收案情：${describeReport(run.report)}`);
      save(roomId, run);
      return;
    }
    if (declared) {
      post(room, "agent", `已补录${declared[1]}事故，工作人员可在同一案情摘要查看。`);
      return;
    }
    if (run.packId && serviceQuestion.test(text)) {
      const next = text.includes("核实责任")
        ? "责任需由工作人员核实，不能仅凭事故描述确定。"
        : caseProgressReply(run);
      const timing = !has(run, "closed") && !has(run, "receipt") && /多久|何时|什么时候/.test(text)
        ? "具体时间尚待核实，请以群里的进度更新为准。" : "";
      if (post(room, "agent", "本案由群内的专属理赔顾问跟进。" + next + timing).ok) {
        recordRule(roomId, "服务进度", "客户询问跟进人或完成时间。", "依据本案记录说明下一步，未核实的时限不作承诺。");
      }
      return;
    }
    if (caseProgressQuestion.test(text)) {
      if (post(room, "agent", caseProgressReply(run)).ok) {
        recordRule(roomId, "本案进度查询", "客户询问当前案件进度。", "已按本案已记录的节点回复当前进展。");
      }
      return;
    }
    if (materialsQuestion.test(text)) {
      if (post(room, "agent", materialsReply(run)).ok) {
        recordRule(roomId, "本案补件查询", "客户询问当前案件的补件要求或进展。", "已按本案影像和补件记录答复。");
      }
      return;
    }
    const asksPhotoCount = photoCountQuestion.test(text);
    if (asksPhotoCount || photoUploadQuestion.test(text)) {
      if (post(room, "agent", photoTaskReply(run, asksPhotoCount)).ok) {
        recordRule(roomId, "本案照片任务查询", "客户询问照片张数或上传方式。", "已按本案当前可办理的照片任务答复。");
      }
      return;
    }
    const job = prepareAnswer(roomId, reference.id, text, evidence);
    if (job) return { ...job, showReviewHint: Boolean(run.packId) };
    if (photoQuestion.test(text)) {
      const guidance = has(run, "photo") && !has(run, "photoConfirmed")
        ? materialsReply(run)
        : "有拍照任务时，可以按群内任务的指引拍摄和上传。如需确认本案要拍哪些照片，请联系群内理赔顾问核实。";
      if (post(room, "agent", guidance).ok) {
        recordRule(roomId, "拍照指引", "客户询问拍摄方法，当前没有可用的知识问答。", "已提示查看群内拍照任务或向顾问核实。");
      }
      return;
    }
    if (!mentionsPhoto.test(text) && /修复|换件|只给修|修换/.test(text)) {
      const explanation = has(run, "plan")
        ? "定损员已核实示例前杠可修复，依据是裂纹范围与合成修复工艺清单。仍有异议可以点「申请修换复核」。"
        : "定损员还在核对修换依据，有正式结论后会在群里说明。";
      post(room, "agent", explanation);
      return;
    }
    if ((run.packId || mentionsPhoto.test(text)) && !/^(谢谢(您)?|好的?|知道了|明白了|嗯+|收到)$/.test(text)) {
      if (post(room, "agent", reviewHint).ok) {
        recordRule(roomId, "待顾问核实", "当前问题未获得可自动发送的依据。", "已提示客户可以补充情况或请求人工，请顾问核实。");
      }
    }
  });
}

function registerV5Question(message: GroupMessage, room: GroupRoomRecord): QuestionResolutionRecord {
  const db = getDb();
  const stores = openCoreStores(db);
  const domainEventId = `ev_${crypto.randomUUID()}`;
  stores.domainEvents.append({
    eventId: domainEventId, caseId: room.caseId, roomId: room.id, type: "customer.message",
    source: "customer", payloadJson: JSON.stringify({ messageId: message.id }), occurredAt: message.createdAt,
    idempotencyKey: `customer-msg:${room.id}:${message.id}`, traceId: crypto.randomUUID(),
  });
  expirePendingProposalsForRoom(db, stores, room.id);
  const reference = appendMessage({ roomId: room.id, senderRole: "agent", senderName: "岗位知识助手",
    visibility: "internal", card: v5KnowledgeEvidence(message.body).card }).message;
  return createPendingQuestionResolution({ roomId: room.id, customerMessageId: message.id,
    domainEventId, referenceMessageId: reference.id, questionExcerpt: message.body, createdAt: message.createdAt });
}

const activeQuestionTasks = new Set<string>();

function activeV5Room(roomId: string) {
  return Boolean(getDb().prepare("SELECT 1 FROM group_v3_rooms WHERE room_id = ? AND active = 1").get(roomId));
}

function v5QuestionSnapshot(question: QuestionResolutionRecord, recovery: boolean) {
  if (getQuestionResolution(question.roomId, question.customerMessageId)?.resolutionType !== "pending") return null;
  const room = getRoom(question.roomId);
  const run = getJourney(question.roomId);
  const active = room && run && activeV5Room(question.roomId);
  const stale = !active || getLatestCustomerMessageId(question.roomId) !== question.customerMessageId ||
    !isLatestMessage(question.roomId, question.referenceMessageId) ||
    !isMessageVisible(question.roomId, question.customerMessageId, "customer");
  if (stale || (recovery && room?.agentMode !== "active")) {
    settleQuestionResolution({ roomId: question.roomId, customerMessageId: question.customerMessageId,
      resolutionType: "expired", reason: !active ? "batch_deactivated" : recovery ? "recovered_stale" : "stale_context" });
    return null;
  }
  const text = getDb().prepare("SELECT body FROM group_messages WHERE room_id = ? AND id = ?")
    .get(question.roomId, question.customerMessageId)?.body;
  return typeof text === "string" && room && run ? { room, run, text } : null;
}

const handoffReply = "我的知识不足以回答您的问题，已请专属理赔管家为您回复。";

function settleV5Question(question: QuestionResolutionRecord, recovered: boolean,
  verification?: { answer?: string; reason: string }, originalKnowledge?: ReturnType<typeof v5KnowledgeEvidence>): boolean {
  return inGroupTransaction(() => {
    const context = v5QuestionSnapshot(question, recovered);
    if (!context) return true;
    const { room, run, text } = context;
    const { roomId, customerMessageId, domainEventId } = question;
    const identity = { roomId, customerMessageId };
    const compact = text.normalize("NFKC").replace(/[\s\p{Cf}\p{P}]/gu, "");
    const reply = (body: string) => sendCustomerSafeMessage(room, { senderRole: "agent",
      senderName: run.singleCaseRehearsal ? "安安 Agent" : "AI Agent 安安",
      body, agentKind: "care", replyToId: customerMessageId, senderStandIn: "real" });
    const makeProposal = (category: "handover" | "takeover_assist" | "repair_guidance" | "repair_referral" | "subrogation", handoffEventAt?: number) =>
      generateProposal(getDb(), { caseId: room.caseId, roomId, triggerEventId: domainEventId,
        latestCustomerMessageId: customerMessageId, customerText: text, corePort: createDemoCoreClaimPort(),
        agentMode: room.agentMode, overrideCategory: category, supersedePending: false,
        v5: { handoffEventAt, handoffOperator: currentV5Adjuster(roomId) } }).id;
    const gap = (reason: string, knowledgeSource = originalKnowledge?.kind ?? "none") => {
      const weak = reply(handoffReply);
      if (!weak.ok) throw new Error("固定交接话术发送失败");
      handover(room, run, "安安将无充分知识依据的问题交由理赔管家核实。", customerMessageId);
      const at = run.events.find(event => event.key === "human")!.at;
      save(roomId, run);
      settleQuestionResolution({ ...identity, resolutionType: "knowledge_gap_handoff", reason,
        knowledgeSource, knowledgeVersion: originalKnowledge?.version, handoffMessageId: weak.message.id,
        handoffEventAt: at, proposalId: makeProposal("takeover_assist", at) });
    };

    if (/^(谢谢(您)?|好的?|知道了|明白了|嗯+|收到|您好|你好)$/.test(compact)) {
      settleQuestionResolution({ ...identity, resolutionType: "chitchat", reason: "greeting" });
      return true;
    }
    if (room.agentMode === "human_takeover") {
      const at = run.events.find(event => event.key === "human")?.at;
      if (!at) settleQuestionResolution({ ...identity, resolutionType: "expired", reason: "missing_handoff" });
      else {
        const takeoverSignal = senseCustomerMessage(text);
        const steadyCopilot = Boolean(
          run.claimedAdjuster &&
          has(run, "humanReply") &&
          ((run.report.safe && !run.report.injury) || has(run, "safety")) &&
          !has(run, "closed"),
        );
        const proposalCategory = steadyCopilot && !takeoverSignal.forceTakeover && takeoverSignal.category === "subrogation"
          ? "subrogation"
          : "takeover_assist";
        settleQuestionResolution({ ...identity, resolutionType: "takeover_assist", handoffEventAt: at,
          proposalId: makeProposal(proposalCategory, at) });
      }
      return true;
    }
    const signal = senseCustomerMessage(text);
    if (signal.forceTakeover) {
      const injuryHit = classifyCustomerInjury(text) !== "none";
      handover(
        room,
        run,
        injuryHit
          ? "客户描述第三方伤情线索，触发人伤 L3 人工接管与安全核实。"
          : "客户提出人工协助请求或需要人工安全核实。",
        customerMessageId,
      );
      const at = run.events.find(event => event.key === "human")!.at;
      const notice = getDb().prepare(`SELECT id FROM group_messages
        WHERE room_id=? AND reply_to_id=? AND sender_role='system' AND visibility='all' AND recalled_at IS NULL
          AND json_extract(card_json, '$.type')='handover_notice' ORDER BY rowid DESC LIMIT 1`).get(roomId, customerMessageId);
      if (!notice) throw new Error("人工交接通知未入库");
      save(roomId, run);
      settleQuestionResolution({ ...identity, resolutionType: "explicit_handover", handoffEventAt: at,
        handoffMessageId: String(notice.id), proposalId: makeProposal("handover", at) });
      return true;
    }
    if (signal.category === "repair_referral" && !signal.promptInjectionSuspected && !/报销|赔付|金额|责任|定损价/.test(compact)) {
      if (has(run, "closed")) {
        const closed = sendCustomerSafeMessage(room, { senderRole: "agent", senderName: "AI Agent 安安",
          card: { type: "case_closed_notice", title: "本次理赔演练已结案", subtitle: "如有后续疑问，可联系理赔管家核实。" },
          replyToId: customerMessageId, senderStandIn: "real" });
        if (!closed.ok) throw new Error("结案通知未入库");
        settleQuestionResolution({ ...identity, resolutionType: "repair_inquiry", reason: "case_closed_notice",
          replyMessageId: closed.message.id });
      } else {
        const category = room.assessmentApproved ? "repair_referral" : "repair_guidance";
        settleQuestionResolution({ ...identity, resolutionType: "repair_inquiry", proposalId: makeProposal(category) });
      }
      return true;
    }

    const serviceInquiry = serviceQuestion.test(compact);
    const settlementStage = serviceInquiry && /到账|赔款/.test(compact) ? singleCaseSettlementStage(run) : undefined;
    const fact = settlementStage ? singleCaseSettlementReplies[settlementStage]
      : serviceInquiry || caseProgressQuestion.test(compact) ? caseProgressReply(run)
      : /^(?:请问)?(?:这起事故|本案|这单)?(?:是谁|怎么划分|怎么认定|怎么定)?责任(?:怎么判|怎么划分|怎么认定|是谁的|吗|呢)?$/.test(compact)
        ? "事故责任需由授权岗位核实，当前不能仅凭事故描述认定。"
        : materialsQuestion.test(compact) ? materialsReply(run)
          : photoCountQuestion.test(compact) || photoUploadQuestion.test(compact) ? photoTaskReply(run, photoCountQuestion.test(compact))
            : undefined;
    if (fact && !signal.promptInjectionSuspected) {
      const sent = reply(fact);
      if (sent.ok) settleQuestionResolution({ ...identity, resolutionType: "case_fact", replyMessageId: sent.message.id });
      else gap("outbound_blocked");
      return true;
    }

    const knowledge = originalKnowledge ?? v5KnowledgeEvidence(text);
    if (!knowledge.evidence || !knowledge.version || (knowledge.kind !== "local" && knowledge.kind !== "synthetic") || knowledge.reason) {
      gap(knowledge.reason ?? "no_match", knowledge.kind);
      return true;
    }
    if (!verification) return false;
    if (verification.answer) {
      const current = v5KnowledgeEvidence(text);
      if (current.reason || current.kind !== knowledge.kind || current.version !== knowledge.version ||
        JSON.stringify(current.evidence) !== JSON.stringify(knowledge.evidence)) {
        gap(current.reason ?? "policy_restricted", knowledge.kind);
        return true;
      }
      const sent = reply(verification.answer);
      if (sent.ok) {
        settleQuestionResolution({ ...identity, resolutionType: "knowledge_auto", knowledgeSource: knowledge.kind,
          knowledgeVersion: knowledge.version, citationTopic: knowledge.evidence.topic, citationRef: knowledge.evidence.ref,
          citationLayer: "handbook", reason: verification.reason, replyMessageId: sent.message.id });
        return true;
      }
    }
    gap(verification.answer ? "outbound_blocked" : verification.reason, knowledge.kind);
    return true;
  });
}

export function currentV5Adjuster(roomId: string) {
  const actor = getDb().prepare("SELECT adjuster FROM group_v3_rooms WHERE room_id=? AND active=1").get(roomId)?.adjuster;
  return typeof actor === "string" ? actor : undefined;
}

export function isV5AdjusterMember(roomId: string, actor: string | undefined): boolean {
  if (!actor) return false;
  return Boolean(getDb().prepare(`SELECT 1 FROM group_v3_rooms v
    WHERE v.room_id=? AND v.active=1 AND (v.adjuster=?
      OR EXISTS (SELECT 1 FROM group_v3_room_members m
        WHERE m.room_id=v.room_id AND m.role='adjuster' AND m.actor=?))`)
    .get(roomId, actor, actor));
}

export async function finishV5Question(question: QuestionResolutionRecord, recovered = false): Promise<boolean> {
  if (question.resolutionType !== "pending" || activeQuestionTasks.has(question.customerMessageId)) return false;
  activeQuestionTasks.add(question.customerMessageId);
  try {
    const context = inGroupTransaction(() => v5QuestionSnapshot(question, recovered));
    if (!context) return true;
    const knowledge = v5KnowledgeEvidence(context.text);
    if (settleV5Question(question, recovered, undefined, knowledge)) return true;
    if (!knowledge.evidence || (knowledge.kind !== "local" && knowledge.kind !== "synthetic")) return false;
    const verification = await verifyV5Knowledge(question.roomId, knowledge.evidence, knowledge.kind);
    return settleV5Question(question, true, verification, knowledge);
  } finally {
    activeQuestionTasks.delete(question.customerMessageId);
  }
}

export async function recoverV5Questions(notify: (roomId: string) => void, now = Date.now()) {
  await Promise.all(listPendingQuestionResolutions(15_000, now).map(async question => {
    try {
      if (await finishV5Question(question, true)) notify(question.roomId);
    } catch {
      console.error("逐问裁定恢复失败，本轮保留待核验");
    }
  }));
}

export function releaseV5Claim(roomId: string) {
  const run = getJourney(roomId);
  if (run?.stopAfterIntakeConfirmation === undefined || !run.claimedAdjuster) return;
  delete run.claimedAdjuster;
  save(roomId, run);
}

export function recordProposalReplyInTx(
  roomId: string,
  body: string,
  messageId: string,
  targetCustomerMessageId: string | null,
  proposal?: { id: string; category: string },
) {
  const run = getJourney(roomId);
  if (!run || run.stopAfterIntakeConfirmation === undefined) return;
  const firstHandoff = run.events.find(event => event.key === "human");
  if (firstHandoff && !has(run, "humanReply")) record(run, "humanReply", "adjuster");
  if (!has(run, "firstReply") && (hasArrangement(body) || (isInjurySingleCase(run) && has(run, "humanReply")))) {
    record(run, "firstReply", "adjuster");
  }
  if (proposal?.category === "subrogation" && isInjurySingleCase(run)) {
    const single = run.singleCaseDetails ??= {};
    single.injuryCase = {
      ...(single.injuryCase ?? createInitialInjuryCaseDetails()),
      subrogationAdvisedProposalId: proposal.id,
    };
  }
  if (targetCustomerMessageId) linkHumanReplyToQuestion({ roomId, humanReplyMessageId: messageId, targetCustomerMessageId });
  save(roomId, run);
}

const durations: [string, EventKey, EventKey][] = [
  ["建群", "reported", "groupCreated"],
  ["入群", "reported", "joined"],
  ["AI 首次接待", "reported", "welcome"],
  ["工作人员首次有效响应", "reported", "firstReply"],
  ["救援接收", "reported", "rescueClaim"],
  ["救援安排", "rescueClaim", "rescueDone"],
  ["补拍到查勘确认", "rephoto", "photoConfirmed"],
  ["修换复核", "review", "reviewDone"],
  ["账单异议到答复", "billReview", "billReviewDone"],
  ["付款到到账", "payout", "receipt"],
  ["报案到结案", "reported", "closed"],
  ["低分到首次回访", "low", "followup"],
  ["转人工到接手", "human", "humanClaim"],
  ["接手到首次回应", "humanClaim", "humanReply"],
];

const roundDurations: [string, EventKey, EventKey | "reviewResult"][] = [
  ["退回到客户接收", "returned", "clientClaim"],
  ["退回到工作人员接收", "returned", "staffClaim"],
  ["客户补件", "clientClaim", "clientSupply"],
  ["内部补件", "staffClaim", "staffSupply"],
  ["补齐到复审结果", "supplied", "reviewResult"],
  ["退回到复审结果", "returned", "reviewResult"],
];

function measure(label: string, start?: Event, end?: Event) {
  return start ? [{ label, actualMs: end ? end.at - start.at : null,
    simulatedMs: end ? end.simulatedAt - start.simulatedAt : null }] : [];
}

function feedbackStatus(run: Journey) {
  return has(run, "supervisorFeedback") || has(run, "feedback") || has(run, "good") ? "closed"
    : has(run, "supervisor") ? "supervisor" : has(run, "escalated") ? "escalated" : has(run, "low") ? "open" : null;
}

export function singleCaseCurrentStage(run: Journey) {
  if (!run.singleCaseRehearsal) return undefined;
  if (isInjurySingleCase(run)) {
    return injurySingleCaseCurrentStage(key => has(run, key as EventKey), feedbackStatus(run) === "closed");
  }
  if (feedbackStatus(run) === "closed") return "回访已提交";
  const stages: [EventKey, string][] = [
    ["closed", "已结案，等待回访"], ["receipt", "合成到账回执已核验"], ["payout", "合成付款已发起，等待到账回执"],
    ["paymentApproved", "模拟核赔通过"], ["bill", "合成理算账单已发布"], ["verifyRepairEvidence", "维修凭证已核验"],
    ["repairComplete", "模拟维修完工，等待凭证核验"], ["startRepair", "模拟维修中"], ["selectRepairShop", "客户已确认维修机构"],
    ["repairRecommended", "已发送合作网点推荐"], ["approved", "线上定损已核准"], ["assessment", "已提交核损"],
    ["plan", "初版维修方案待客户确认或复核"], ["intakeConfirmed", "四项合成资料已签收"],
    ["photoConfirmed", "影像已核验，等待证件"], ["rephoto", "已补拍，等待查勘确认"], ["photoCheck", "等待补拍一张近照"],
    ["self", "已选择线上查勘"], ["firstReply", "理赔管家已回应"], ["joined", "已进群"], ["reported", "合成报案已受理"],
  ];
  return stages.find(([key]) => has(run, key))?.[1];
}

export function singleCaseSettlementStage(run: Journey | null): SingleCaseSettlementStage | undefined {
  if (!run?.singleCaseRehearsal) return undefined;
  if (run.singleCaseDetails?.receipt && has(run, "receipt")) return "receiptConfirmed";
  if (run.singleCaseDetails?.payment && has(run, "payout")) return "paymentSent";
  if (run.singleCaseDetails?.bill && has(run, "bill")) {
    return has(run, "paymentApproved") ? "paymentApproved" : "billed";
  }
  return has(run, "approved") ? "assessmentApproved" : "assessmentPending";
}

export function reviewJourneyConversation(roomId: string, messages: readonly GroupMessage[], run: Journey | null) {
  const receipt = run?.events.find((event) => event.key === "receipt");
  const injuryMediationSigned = run?.report.injury ? has(run, "signMediation") : undefined;
  return reviewRoomConversation({
    roomId,
    messages,
    receiptReceived: Boolean(receipt),
    receiptConfirmedAt: receipt?.at,
    receiptNoticeOrder: receipt?.public ? readReceiptNoticeOrder(roomId, receipt) : undefined,
    ...(injuryMediationSigned !== undefined ? { injuryMediationSigned } : {}),
  });
}

function readReceiptNoticeOrder(roomId: string, receipt: Event) {
  // 通知随回执动作在同一事务入库。较早记录只有唯一且完全一致的本案系统通知可作锚点。
  const txnId = receipt.requestId ? receiptNoticeTxnId(receipt.requestId) : null;
  const body = receipt.simulatedBy ? `【${receipt.simulatedBy}】${receiptNotice}` : receiptNotice;
  const db = getDb();
  const anchor = db.prepare(`
    SELECT MAX(rowid) FILTER (WHERE client_txn_id = ?) AS bound_rowid,
      CASE WHEN COUNT(*) FILTER (WHERE client_txn_id IS NULL) = 1
        THEN MAX(rowid) FILTER (WHERE client_txn_id IS NULL) END AS legacy_rowid
    FROM group_messages
    WHERE room_id = ? AND sender_role = 'system' AND visibility = 'all'
      AND kind = 'text' AND recalled_at IS NULL AND body = ?
  `).get(txnId, roomId, body);
  const rowId = anchor?.bound_rowid ?? anchor?.legacy_rowid;
  if (rowId == null) return undefined;

  const rows = db.prepare(`
    SELECT id FROM group_messages
    WHERE room_id = ? AND sender_role IN ('adjuster', 'agent') AND visibility = 'all'
      AND rowid < ?
  `).all(roomId, rowId);
  return { earlierMessageIds: new Set(rows.map(row => String(row.id))), boundToReceipt: anchor?.bound_rowid != null };
}

export function journeySnapshot(roomId: string, role: GroupRole, summary = false) {
  const run = getJourney(roomId);
  const room = summary ? getRoom(roomId) : getRoomSnapshot(roomId, role);
  if (!run || !room) return reject(404, "演练案件不存在");
  const visible = run.events.filter(event => role === "adjuster" || event.public);
  const v5Adjuster = run.stopAfterIntakeConfirmation !== undefined && role === "adjuster" && run.packId
    ? getRoom(roomId) : undefined;
  const injurySingle = isInjurySingleCase(run);
  const repairPreparation = !injurySingle && v5Adjuster && has(run, "photoConfirmed") && !has(run, "closed")
    ? createDemoCoreClaimPort().listPartnerRepairShops(roomId) : undefined;
  const { referral, injuryCase, ...restSingleCase } = run.singleCaseDetails ?? {};
  const publicSingleCase = {
    ...restSingleCase,
    ...(injuryCase ? { injuryCase: sanitizeInjuryCaseForRole(injuryCase, role === "adjuster") } : {}),
  };
  const roomProposals = !summary && (role === "adjuster" || (run.singleCaseRehearsal && (!referral || injurySingle)))
    ? listRoomProposals(getDb(), roomId, 20) : undefined;
  const settlement = !summary && run.singleCaseRehearsal && !has(run, "receipt")
    ? readSyntheticSettlement(roomId) : undefined;
  const staffReferralPending = Boolean(roomProposals?.some(
    p => p.category === "repair_referral" && p.status === "pending" && p.singleCaseReferral?.source === "staff",
  ));
  const nonStaffReferralPending = Boolean(!staffReferralPending && roomProposals?.some(
    p => p.category === "repair_referral" && p.status === "pending" && p.singleCaseReferral?.source !== "staff",
  ));
  const subrogationProposalPending = injurySingle ? Boolean(roomProposals?.some(
    p => p.category === "subrogation" && (p.status === "pending" || p.status === "awaiting_callback"),
  )) : false;
  const subrogationProposalApproved = injurySingle ? Boolean(injuryCase?.subrogationAdvisedProposalId) : false;
  const postTakeoverCopilotReady = injurySingle ? Boolean(
    room.agentMode === "human_takeover" &&
    has(run, "human") &&
    Boolean(run.claimedAdjuster) &&
    has(run, "humanReply") &&
    has(run, "safety") &&
    !has(run, "closed"),
  ) : false;
  const experienceTargets = !summary && role === "customer" && run.packId && run.standIn !== "customer"
    ? customerExperienceTargets(roomId) : undefined;
  const experienceMaterials = !summary && role === "adjuster" && run.packId && run.standIn !== "adjuster"
    ? adjusterExperienceMaterials(roomId) : undefined;
  const intake = has(run, "joined") ? "joined" : has(run, "groupCreated") ? "invited"
    : has(run, "contacted") ? "contacted" : "contact";
  const progress = has(run, "closed") ? 0
    : has(run, "approved") ? 1
    : (has(run, "assessment") || has(run, "verifyLiability")) ? 2
    : has(run, "photoConfirmed") ? 3
    : has(run, "firstReply") ? 4 : -1;
  return {
    roomId, caseId: room.caseId, role,
    title: room.title || (run.packId ? (getScenarioPack(run.packId)?.title ?? journeyScenarios[run.scenario].title) : journeyScenarios[run.scenario].title),
    ...(run.stopAfterIntakeConfirmation !== undefined && { v5Enabled: true, intakeStopEnabled: run.stopAfterIntakeConfirmation }),
    ...(run.singleCaseRehearsal && { singleCase: {
      ...publicSingleCase, ...(role === "adjuster" && referral && { referral }),
      ...(role === "adjuster" && settlement && { settlement }),
      ...(!summary && {
        referralDrafted: Boolean(referral) || staffReferralPending,
        referralSent: Boolean(referral),
        referralNonStaffPending: !referral && nonStaffReferralPending,
        settlementReady: has(run, "receipt") || Boolean(settlement),
        ...(injurySingle && {
          postTakeoverCopilotReady,
          subrogationProposalPending,
          subrogationProposalApproved,
        }),
      }),
      vehicleModel: singleCaseVehicleModel, stageLabel: singleCaseCurrentStage(run),
      repairShops: !injurySingle && referral && has(run, "approved") && !has(run, "selectRepairShop")
        ? createDemoCoreClaimPort().listPartnerRepairShops(roomId).filter(shop => referral.shopIds.includes(shop.shopId))
          .map(({ shopId, name }) => ({ shopId, name })) : [],
    } }),
    ...(run.intakeMaterials && { intakeMaterials: run.intakeMaterials }),
    ...(v5Adjuster && run.packId && { v5Profile: buildV5Profile(v5Adjuster, run.packId, run.report.collision, run.events) }),
    ...(repairPreparation && run.packId && { repairPreparation: {
      status: repairPreparation.length ? "ready" : "pending_manual_verify",
      vehicleModel: run.singleCaseRehearsal ? singleCaseVehicleModel : getScenarioPack(run.packId)?.v5?.packFacts.vehicleModel ?? "未提供",
      catalogVersion: DEMO_PARTNER_SHOP_VERSION, candidates: repairPreparation,
      guidance: "可询问客户维修意向，自主选择维修机构不影响正常理赔赔付。",
    } }),
    ...(run.packId ? { packId: run.packId, standIn: run.standIn ?? null, ratings: summary ? null : readRatings(roomId), needsRephoto: needsRephoto(run), ...(visionPrecheckEnabled(run.packId) ? { visionDemo: true } : {}) } : {}),
    ...(experienceTargets ? { experienceTargets } : {}),
    ...(experienceMaterials ? { experienceMaterials } : {}),
    ...(run.packId && role === "customer" && run.escalations?.length && !has(run, "humanReply")
      ? { assistanceRequested: true } : {}),
    ...(run.packId ? { promises: (run.promises ?? []).map(({ dueAt, sentAt, remindedAt }) => ({
      dueAt, sentAt, ...(role === "adjuster" ? { remindedAt } : {}),
    })) } : {}),
    scenario: run.scenario,
    stage: progress < 0 ? has(run, "joined") ? 2 : 1 : 7 - progress,
    joined: has(run, "joined"), intake,
    contactStatus: has(run, "contacted") ? "confirmed" : has(run, "contactOffered") ? "offered" : "unverified",
    ...(role === "adjuster" ? {
      ...(run.packId ? { escalations: run.escalations ?? [], ...(!summary && { answerStats: answerStats(roomId) }) } : {}),
      ...(!summary ? {
        proposals: roomProposals ?? [],
        proposalStats: getProposalStats(getDb(), roomId),
        qualityReview: "messages" in room
          ? reviewJourneyConversation(roomId, room.messages, run)
          : null,
      } : {}),
      workOrders: projectWorkOrders(run).map(({ workStartedAt: _workStartedAt, ...order }) => order),
      workHours: (run.workClock ?? 0) / 3600000,
      workNotices: (run.workNotices ?? []).map(notice => ({ ...notice, recipient: noticeTargets[notice.level] })),
      workNotes: (run.workNotes ?? []).map(({ key, note, at }) => ({ key, note, at })),
    } : {}),
    handover: room.agentMode === "human_takeover",
    assigned: (run.stopAfterIntakeConfirmation !== undefined ? Boolean(run.claimedAdjuster) : has(run, "humanClaim"))
      ? run.singleCaseRehearsal ? "安心@华安保险" : "专属理赔顾问" : null,
    feedback: feedbackStatus(run),
    reportLine: describeReport(run.report),
    events: visible.map(({ key, label, role, at, simulatedAt, round, simulatedBy }) => ({ key, label, role, at, simulatedAt, round, simulatedBy })),
    billReview: has(run, "billReviewDone") ? "已答复" : has(run, "billReviewClaim") ? "工作人员处理中" :
      has(run, "billReview") ? "已提交异议" : null,
    simulated: run.clockOffset > 0,
    elapsed: [
      ...(run.packId ? measure("转人工到首次有效回复", visible.find(e => e.key === "human"), visible.find(e => e.key === "humanReply")) : []),
      ...durations.flatMap(([label, start, end]) =>
        measure(label, visible.find(event => event.key === start), visible.find(event => event.key === end))),
      ...Array.from({ length: run.round }, (_, index) => index + 1).flatMap(round => {
        const batch = visible.filter(event => event.round === round);
        const result = batch.find(event => event.key === "reviewReturned") ??
          (round === run.round ? visible.find(event => event.key === "approved") : undefined);
        return roundDurations.flatMap(([label, start, end]) =>
          measure(`第 ${round} 轮 · ${label}`, batch.find(event => event.key === start),
            end === "reviewResult" ? result : batch.find(event => event.key === end)));
      }),
    ],
    actions: [...allowed(run, role).filter(id => (!run.packId || !backendAction(run, id)) &&
      (id !== "receipt" || !run.singleCaseRehearsal || settlement)).map(id => {
      const [, label, note] = controls[id] as [GroupRole, string, string?];
      return { id, label: id === "photo" && !needsRephoto(run) ? "发送合成清晰照片" : label, note, round: ROUND_EVENTS.has(id) || id === "approved" ? run.round : undefined };
    }), ...(role === "adjuster" && !run.singleCaseDetails?.referral && singleCaseReferralPolicy(roomId)?.allowed &&
      repairPreparation?.length ? [{ id: "requestRepairReferral", label: "主动发起合作网点推荐" }] : [])],
    bill: has(run, "bill") ? { ...(injurySingle ? makeInjuryDualExposureBill(run.singleCaseDetails) : makeBill(run.scenario)),
      payment: has(run, "receipt") ? "已到账（合成）" :
        has(run, "payout") ? "已发起付款，等待回执" : "待发起付款" } : null,
    messages: has(run, "joined") && "messages" in room ? room.messages : [],
  };
}

// 已授权顾问的跨群统计只读必要事件和回执，不加载聊天记录、知识依据或图片。
export function journeyQualitySnapshot(roomId: string) {
  const { packId, title, events, standIn, feedback, promises, escalations } = journeySnapshot(roomId, "adjuster", true);
  if (!packId) return reject(404, "未找到指定的多群演练");
  return {
    roomId, packId, title, standIn, feedback, promises,
    events: events.map(({ key, at, simulatedBy }) => ({ key, at, simulatedBy })),
    escalations: escalations ?? [],
    ratings: readRatings(roomId), answerStats: answerStats(roomId),
  };
}

function projectIntakeReceipt(run: Journey, asOf: number) {
  const verified = verifyIntakeConfirmationStructure(run.intakeMaterials, asOf);
  return verified ? { version: verified.version, at: verified.at, verifiedMaterials: verified.verifiedMaterials } : undefined;
}

// 管理者仅取得结构化事件和固定岗位字段，无需载入群消息、工作备注和知识。
export function journeyManagerSnapshot(roomId: string, packId: string, asOf: number, liveStage = false) {
  const run = getJourney(roomId);
  if (!run?.packId || run.packId !== packId) return reject(404, "未找到指定演练");
  const timeline = run.events.map(({ key, at, role, simulatedAt, simulatedBy, round, requestId }) => {
    if (!Object.hasOwn(events, key) || !Number.isSafeInteger(at) || at < 0 || at > asOf ||
        !["customer", "adjuster", "agent", "system"].includes(role) ||
        (simulatedBy !== undefined && !["后台模拟", "客户代演", "顾问代演"].includes(simulatedBy)) ||
        (round !== undefined && !Number.isSafeInteger(round))) {
      throw new Error("演练事件待核对");
    }
    const label = key === "photoCheck" && run.visionPrecheck?.source === "deepseek-flash"
      ? "DeepSeek Flash 影像预检：近照反光，仅补一张" : events[key as EventKey];
    const source = !run.singleCaseRehearsal ? undefined : key === "photoCheck" ?
      run.visionPrecheck?.source === "deepseek-flash" ? "视觉模型" : "合成预检规则" :
      ["repairContact", "repairProgress", "repairComplete"].includes(key) ? "模拟电话" : key === "receipt"
        ? run.singleCaseDetails?.receipt?.source === "synthetic_settlement" ? "合成结算模拟器" : "合成到账回执" : undefined;
    return { key, at, role, simulatedBy, round, label, ...(source && { source }),
      ...(liveStage && run.singleCaseRehearsal && simulatedAt !== at && { simulatedAt }),
      ...(liveStage && requestId && /^[a-f0-9-]{36}$/i.test(requestId) ? { eventId: requestId } : {}) };
  });
  const workOrders = projectWorkOrders(run, asOf)
    .filter(node => node.startedAt !== null || node.completedAt !== null)
    .map(({ title, stage, owner, status, waiting, level, startedAt, completedAt }) => ({
      title, stage, owner, status, waiting, level, startedAt, completedAt,
    }));
  return {
    events: timeline, standIn: run.standIn, escalations: run.escalations ?? [],
    ...(liveStage && { intakeReceipt: projectIntakeReceipt(run, asOf) }),
    ...(liveStage && run.singleCaseRehearsal && {
      singleCase: run.singleCaseDetails
        ? {
            ...run.singleCaseDetails,
            ...(run.singleCaseDetails.injuryCase
              ? { injuryCase: sanitizeInjuryCaseForRole(run.singleCaseDetails.injuryCase, false) }
              : {}),
          }
        : undefined,
    }),
    promises: (run.promises ?? []).map(({ adapterRequest: _adapterRequest, promiseMessageId, feedbackMessageId, ...promise }) =>
      liveStage ? { ...promise, promiseMessageId, receiptId: feedbackMessageId } : promise),
    ratings: readRatings(roomId),
    feedback: feedbackStatus(run), workOrders,
  };
}
