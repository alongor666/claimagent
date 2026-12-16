import { orchestrate } from "../agents/orchestrator";
import { getCase, getDb } from "../store";
import { sendCustomerSafeMessage, triggerHumanTakeover } from "./agent";
import { lookup } from "./knowledge";
import { prepareAnswer } from "./knowledge-answer";
import {
  appendMessage,
  createRoom,
  findMessageByTransaction,
  getRoom,
  getRoomSnapshot,
  inGroupTransaction,
  issueRoleToken,
  listRoomTokens,
  redeemJoinCode,
  saveMedia,
  updateRoom,
} from "./store";
import type { GroupRole, GroupRoomRecord, IssuedToken } from "./types";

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
  label: string;
  role: Actor;
  at: number;
  simulatedAt: number;
  public: boolean;
  requestId?: string;
  round?: number;
};

interface Journey {
  scenario: Scenario;
  report: Report;
  selfServiceEligible: boolean;
  events: Event[];
  clockOffset: number;
  round: number;
}

const events = {
  reported: "报案受理",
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
} as const;

type EventKey = keyof typeof events;

const controls = {
  joined: ["customer", "打开入群邀请"],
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
} satisfies Partial<Record<EventKey, [GroupRole, string, string?]>>;

type Action = keyof typeof controls;
const ROUND_EVENTS = new Set<EventKey>([
  "returned", "reviewReturned", "clientClaim", "staffClaim", "clientSupply", "staffSupply", "supplied",
]);
const INTERNAL_EVENTS: EventKey[] = ["reviewClaim", "staffClaim", "staffSupply"];
const DEFAULT_OFFSET = 2 * 60 * 60 * 1000;

function reject(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function has(run: Journey, key: EventKey): boolean {
  return run.events.some(event => event.key === key && (!ROUND_EVENTS.has(key) || event.round === run.round));
}

function record(run: Journey, key: EventKey, role: Actor, requestId?: string) {
  const at = Date.now();
  const round = ROUND_EVENTS.has(key) ? run.round : undefined;
  run.events.push({ key, label: round ? `第 ${round} 轮 · ${events[key]}` : events[key], role, at,
    simulatedAt: at + run.clockOffset, public: !INTERNAL_EVENTS.includes(key), requestId, round });
}

function mustRescue(run: Journey): boolean {
  return run.report.rescue || !run.report.drivable;
}

function allowed(run: Journey, role: GroupRole): Action[] {
  const done = (key: EventKey) => has(run, key);
  if (!done("joined")) return role === "customer" ? ["joined"] : [];
  const options: Action[] = [];
  if (!done("human")) options.push("human");
  if (done("human") && !done("humanClaim")) options.push("humanClaim");
  if (done("humanClaim") && !done("humanReply")) options.push("humanReply");
  if (!done("firstReply") && (!done("human") || done("humanReply"))) options.push("firstReply");
  if ((!run.report.safe || run.report.injury) && !done("safety")) options.push("safety");
  if (mustRescue(run)) {
    if (!done("rescueClaim")) options.push("rescueClaim");
    else if (!done("rescueDone")) options.push("rescueDone");
  }

  if (done("bill")) {
    if (!done("billReview")) options.push("billReview");
    else if (!done("billReviewClaim")) options.push("billReviewClaim");
    else if (!done("billReviewDone") && (!done("human") || done("humanReply"))) options.push("billReviewDone");
  }

  const canSurvey = done("firstReply") && ((run.report.safe && !run.report.injury) || done("safety"))
    && (!mustRescue(run) || done("rescueDone")) && (!done("human") || done("humanReply"));

  if (canSurvey) {
    if (!done("self") && !done("onsite")) {
      if (run.selfServiceEligible && !done("requestOnsite")) options.push("self", "requestOnsite");
      else options.push("onsite");
    } else if (!done("photo")) options.push("photo");
    else if (!done("rephoto")) options.push("rephoto");
    else if (!done("photoConfirmed")) options.push("photoConfirmed");
    else if (!done("plan")) options.push("plan");
    else if (!done("assessment")) {
      if (!done("review")) options.push("review", "assessment");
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
    } else if (!done("bill")) options.push("bill");
    else if (done("self") && !done("quickConfirm")) options.push("quickConfirm");
    else if (!done("payout")) {
      if (!done("billReview") || done("billReviewDone")) options.push("payout");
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
  return options.filter(action => controls[action][0] === role);
}

export function getJourney(roomId: string): Journey | null {
  const row = getDb().prepare("SELECT state_json FROM group_journeys WHERE room_id = ?").get(roomId) as
    { state_json: string } | undefined;
  return row ? JSON.parse(row.state_json) as Journey : null;
}

function save(roomId: string, run: Journey) {
  getDb().prepare("UPDATE group_journeys SET state_json = ? WHERE room_id = ?").run(JSON.stringify(run), roomId);
}

function issueAgain(room: GroupRoomRecord, role: GroupRole): IssuedToken {
  const current = listRoomTokens(room.id).find(token => token.role === role && !token.revokedAt && token.expiresAt > Date.now());
  const redeemed = current && redeemJoinCode(current.joinCode);
  if (!redeemed) return reject(409, "本次演练邀请已失效，请返回案件选择重新开始");
  return redeemed.issued;
}

export function startJourney(input: Record<string, unknown>) {
  const key = input.scenario;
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
    const facts = { ...seed.facts, id: "SIM-" + reportId.slice(0, 8).toUpperCase(), hasInjury: injury,
      customerWantsOnsite: !(scenario === "quick" && safe && !injury && drivable && !rescue),
      consentSelfService: false, assessmentApproved: false, photos: [] };
    const collision = input.collision === "single" || input.collision === "multiple" ? input.collision : null;
    const result = orchestrate(facts);
    const selfServiceEligible = !facts.customerWantsOnsite &&
      orchestrate({ ...facts, consentSelfService: true }).decision.track === "self_service";
    const run: Journey = { scenario, report: { safe, injury, drivable, rescue, collision },
      selfServiceEligible, events: [], clockOffset: 0, round: 1 };
    record(run, "reported", "system");
    const room = createRoom({ caseId: facts.id, scenarioKey: scenario, title: fixture.title, track: result.decision.track ?? "handover",
      stage: "reported", facts, decision: result.decision, steps: result.steps, adjusterName: "专属理赔顾问", customerName: "客户" });
    record(run, "groupCreated", "system");
    getDb().prepare("INSERT INTO group_journeys (room_id, report_id, state_json) VALUES (?, ?, ?)")
      .run(room.id, reportId, JSON.stringify(run));
    return { roomId: room.id, customer: issueRoleToken(room.id, "customer", room.customerName),
      adjuster: issueRoleToken(room.id, "adjuster", room.adjusterName) };
  });
}

function describeReport(report: Report): string {
  const collision = report.collision === "single" ? "单方事故" : report.collision === "multiple" ? "多方事故" : "事故方数待补充";
  return `现场${report.safe ? "已确认安全" : "仍需安全协助"}，${report.injury ? "有人伤" : "已反馈无人伤"}，车辆${report.drivable ? "可行驶" : "不可行驶"}，${report.rescue ? "需要救援" : "未主动请求救援"}，${collision}`;
}

function post(room: GroupRoomRecord, role: Actor, body: string, requestId?: string, mediaIds?: string[]) {
  if (role === "customer") {
    appendMessage({ roomId: room.id, senderRole: role, senderName: room.customerName, body, clientTxnId: requestId, mediaIds });
    return;
  }
  const sent = sendCustomerSafeMessage(room, { senderRole: role,
    senderName: role === "agent" ? "AI 理赔管家" : role === "adjuster" ? room.adjusterName : "理赔进度",
    body, clientTxnId: requestId, mediaIds });
  if (!sent.ok && role !== "agent") reject(422, sent.reason);
}

function handover(room: GroupRoomRecord, run: Journey, reason: string) {
  if (has(run, "human")) return;
  record(run, "human", "system");
  triggerHumanTakeover(room.id, reason);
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

function addPhoto(room: GroupRoomRecord, data: unknown, label: string) {
  if (typeof data !== "string" || data.length > 850_000 || !data.startsWith("data:image/")) {
    return reject(400, "请在演练页面生成并发送合成照片");
  }
  const image = saveMedia({ roomId: room.id, uploaderRole: "customer", buffer: Buffer.from(data.split(",")[1] ?? "", "base64") });
  post(room, "customer", label, undefined, [image.id]);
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
  payout: "已发起模拟付款，到账回执仍在等待中。",
  receipt: "已收到本次演练的合成到账回执。",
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
  const action = input.action as Action;
  const requestId = input.requestId;
  if (typeof action !== "string" || !Object.hasOwn(controls, action) || typeof requestId !== "string" ||
      !/^[a-f0-9-]{36}$/i.test(requestId)) return reject(400, "流程操作无效");
  if (controls[action][0] !== role) return reject(403, "当前角色不能办理此任务");

  return inGroupTransaction(() => {
    const run = getJourney(roomId);
    const room = getRoom(roomId);
    if (!run || !room) return reject(404, "演练案件不存在");
    if (run.events.some(event => event.requestId === requestId && event.key === action && event.role === role)) return;
    if (!allowed(run, role).includes(action)) return reject(409, "当前阶段无法办理，请刷新群内进度");
    if ((ROUND_EVENTS.has(action) || action === "approved") && input.round !== run.round) {
      return reject(409, "补件轮次已更新，请查看当前任务");
    }
    const note = typeof input.note === "string" ? input.note.trim() : "";
    if (controls[action].length === 3 && (!note || note.length > 500)) return reject(400, "请填写本次处理记录，最多 500 字");

    if (action === "escalated") run.clockOffset += DEFAULT_OFFSET;
    if (action === "returned" && has(run, "returned")) {
      record(run, "reviewReturned", role);
      run.round++;
    }
    record(run, action, role, requestId);
    const body = publicMessages[action];
    if (body) post(room, role === "customer" ? role : "system", body);

    switch (action) {
      case "joined":
        updateRoom(roomId, { stage: "routed" });
        post(room, "agent", `您好，已收到报案。${describeReport(run.report)}。${run.report.collision ? "" : "事故方数尚未记录，请在群里补充是单方还是多方事故。"}您可以在这里查看进度、补齐材料和联系顾问。`);
        record(run, "welcome", "agent");
        if (run.scenario === "night" || run.report.injury || !run.report.safe) {
          handover(getRoom(roomId)!, run, "合成案件需要人工安全或重案处理");
        }
        break;
      case "firstReply":
      case "reviewDone":
      case "billReview":
      case "billReviewDone":
      case "supervisorAgain":
      case "followup":
      case "supervisor":
      case "humanReply":
      case "low":
        post(room, role, note);
        if (action === "humanReply" && !has(run, "firstReply")) record(run, "firstReply", role);
        break;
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
        addPhoto(room, input.photo, "上传了合成车损照（演练反光）");
        if (room.agentMode === "active") {
          post(room, "agent", "示例预检发现这张车损照片反光，受损近照看不清。只需补一张清晰近照，已提交的材料会保留。");
          record(run, "photoCheck", "agent");
        } else {
          post(room, "system", "已收到合成照片。近照任务尚未完成，请按任务卡补拍。");
        }
        break;
      case "clientSupply":
        addPhoto(room, input.photo, "已提交合成现场补充照片");
        break;
      case "rephoto":
        addPhoto(room, input.photo, "已补一张合成清晰近照");
        if (room.agentMode === "active") post(room, "agent", "已收到这张补拍近照，交查勘员核对。");
        break;
      case "human":
        triggerHumanTakeover(room.id, "客户在演练中请求人工");
        break;
      case "dissatisfied":
        record(run, "escalated", "system");
        break;
      case "plan":
        post(room, "agent", "定损员确认了示例前杠的修复依据。修复可恢复它的使用状态。如需再次核对，可以申请修换复核。");
        break;
      case "returned":
        post(room, "agent", "您只需要补一张现场补充照片。定损复核说明由工作人员补齐，补齐后由核损岗继续复审。");
        break;
      case "bill":
        post(room, "agent", "理算结果已经确认。您可点开账单查看核定项目和扣减依据，有疑问可以请工作人员核实。");
        break;
      case "approved":
        updateRoom(roomId, { assessmentApproved: true, formalAmount: makeBill(run.scenario).total });
        break;
      case "closed":
        updateRoom(roomId, { stage: "settled", payoutSent: true });
        break;
    }

    if (has(run, "clientSupply") && has(run, "staffSupply") && !has(run, "supplied")) record(run, "supplied", "system");
    save(roomId, run);
  });
}

export function talkInJourney(roomId: string, role: GroupRole, input: Record<string, unknown>) {
  const body = typeof input.text === "string" ? input.text.trim() : "";
  const txn = input.requestId;
  if (!body || body.length > 800 || typeof txn !== "string" || !/^[a-f0-9-]{36}$/i.test(txn)) return reject(400, "请输入要发送的消息，最多 800 字");
  return inGroupTransaction(() => {
    const run = getJourney(roomId);
    const room = getRoom(roomId);
    if (!run || !room || !has(run, "joined")) return reject(409, "请先接受入群邀请");
    if (findMessageByTransaction(roomId, role, txn)) return;
    if (role === "adjuster" && has(run, "human") && !has(run, "humanClaim")) {
      return reject(409, "请先接手群聊，再回复客户");
    }
    post(room, role, body, txn);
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
    if (role === "customer" && /投诉|找真人|转人工|12378/.test(text)) {
      handover(room, run, `客户消息请求人工或出现投诉线索。已收案情：${describeReport(run.report)}`);
      save(roomId, run);
      return;
    }
    if (room.agentMode !== "active") return;
    if (/找经理|监管|银保监|人伤|住院|伤亡|受伤了|太慢了|骗人|气死了|人工|真人客服/.test(text)) {
      handover(room, run, "客户提出人工协助请求或需要人工安全核实。");
      save(roomId, run);
      return;
    }
    if (declared) {
      post(room, "agent", `已补录${declared[1]}事故，工作人员可在同一案情摘要查看。`);
      return;
    }
    const job = prepareAnswer(roomId, reference.id, text, evidence);
    if (job) return job;
    if (/修复|换件|只给修|修换/.test(text) && room.agentMode === "active") {
      const explanation = has(run, "plan")
        ? "定损员已核实示例前杠可修复，依据是裂纹范围与合成修复工艺清单。仍有异议可以点「申请修换复核」。"
        : "定损员还在核对修换依据，有正式结论后会在群里说明。";
      post(room, "agent", explanation);
    }
  });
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

export function journeySnapshot(roomId: string, role: GroupRole) {
  const run = getJourney(roomId);
  const room = getRoomSnapshot(roomId, role);
  if (!run || !room) return reject(404, "演练案件不存在");
  const visible = run.events.filter(event => role === "adjuster" || event.public);
  const progress = (["closed", "approved", "assessment", "photoConfirmed", "firstReply"] as const)
    .findIndex(key => has(run, key));
  return {
    roomId, caseId: room.caseId, role,
    title: journeyScenarios[run.scenario].title,
    scenario: run.scenario,
    stage: progress < 0 ? has(run, "joined") ? 2 : 1 : 7 - progress,
    joined: has(run, "joined"),
    handover: room.agentMode === "human_takeover",
    assigned: has(run, "humanClaim") ? "专属理赔顾问" : null,
    feedback: has(run, "supervisorFeedback") || has(run, "feedback") || has(run, "good") ? "closed"
      : has(run, "supervisor") ? "supervisor" : has(run, "escalated") ? "escalated" : has(run, "low") ? "open" : null,
    reportLine: describeReport(run.report),
    events: visible.map(({ key, label, role, at, simulatedAt, round }) => ({ key, label, role, at, simulatedAt, round })),
    billReview: has(run, "billReviewDone") ? "已答复" : has(run, "billReviewClaim") ? "工作人员处理中" :
      has(run, "billReview") ? "已提交异议" : null,
    simulated: run.clockOffset > 0,
    elapsed: [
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
    actions: allowed(run, role).map(id => {
      const [, label, note] = controls[id] as [GroupRole, string, string?];
      return { id, label, note, round: ROUND_EVENTS.has(id) || id === "approved" ? run.round : undefined };
    }),
    bill: has(run, "bill") ? { ...makeBill(run.scenario), payment: has(run, "receipt") ? "已到账（合成）" :
      has(run, "payout") ? "已发起付款，等待回执" : "待发起付款" } : null,
    messages: has(run, "joined") ? room.messages : [],
  };
}
