import { getDb } from "../store";
import { getJourney } from "./journey";
import { filterOutbound } from "./outbound-filter";
import { getRoom } from "./store";
import { improvementEvidence, openExperienceCase } from "./v3-experience-evidence";
import { scriptCaseId, scriptHash, type ScriptPolicy } from "./v3-script-policy";

const source = "v3-script-workflow-v1";
const hashShape = /^[a-f0-9]{64}$/;
const uuidShape = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const stages = {
  progress: { label: "办理进展", action: "核对当前办理环节并告知下一步" },
  materials: { label: "补传材料", action: "核对待补材料及已有收件状态" },
};
type Stage = keyof typeof stages;
const allowedActions = ["propose", "business", "compliance", "return-business", "return-compliance",
  "publish", "withdraw", "restore", "adopt"] as const;
type Action = typeof allowedActions[number];
type Role = "proposer" | "business" | "compliance" | "publisher";
type Principal = { subject: string; organization: string };
type Candidate = { stage: Stage; wording: string; condition: string; evidenceId: string };
type Command = { caseId: string; requestId: string; revision: string } & (
  { action: "propose"; candidate: Candidate } |
  { action: Exclude<Action, "propose">; version: string; reason: string }
);
type Approval = { subject: string; at: number; generation: number };
type Version = Candidate & {
  id: string; author: string; submittedAt: number; business?: Approval; compliance?: Approval;
  returned: boolean; everPublished: boolean; withdrawn: boolean;
};
type Ledger = { versions: Map<string, Version>; active?: string; activeGeneration?: number; position?: string };
type Event = {
  action: Action; generation: number; subject: string; inputDigest: string; version: string;
  candidate?: Candidate; reason?: string; authorization: string; role: Role; organization: string;
};
type Scope = NonNullable<ReturnType<typeof openExperienceCase>>;

const roles: Record<Action, Role> = {
  propose: "proposer", adopt: "proposer", business: "business", compliance: "compliance",
  "return-business": "business", "return-compliance": "compliance",
  publish: "publisher", withdraw: "publisher", restore: "publisher",
};
const isHash = (value: unknown): value is string => typeof value === "string" && hashShape.test(value);
const denied = (status: number, error: string) => ({ status, error });

function typedText(value: unknown, limit: number) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > limit || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\p{N}{7}|https?:|@/iu.test(text.normalize("NFKC"))) return null;
  return filterOutbound({ body: text }, { assessmentApproved: false }).allowed ? text : null;
}

function parseCommand(value: unknown): Command | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const { action, caseId, requestId, revision } = body;
  if (!scriptCaseId(caseId) || typeof requestId !== "string" || !uuidShape.test(requestId) ||
      !isHash(revision) || !allowedActions.includes(action as Action)) return null;
  const common = { caseId, requestId, revision };
  if (action === "propose") {
    const { stage, evidenceId } = body;
    const wording = typedText(body.wording, 240);
    const condition = typedText(body.condition, 120);
    if (typeof stage !== "string" || !Object.hasOwn(stages, stage) || !isHash(evidenceId) || !wording || !condition) return null;
    return { ...common, action, candidate: { stage: stage as Stage, wording, condition, evidenceId } };
  }
  const reason = action === "adopt" ? "顾问采用当前获批建议" : typedText(body.reason, 120);
  return isHash(body.version) && reason ? { ...common, action: action as Exclude<Action, "propose">,
    version: body.version, reason } : null;
}

function readLedger(scope: Scope, organization: string) {
  const events = scope.events.replay(scope.caseId, scope.roomId).filter(row => row.source === source)
    .map(row => ({ id: row.eventId, at: row.occurredAt, entry: JSON.parse(row.payloadJson) as Event }))
    .filter(row => row.entry.organization === organization);
  const state: Ledger = { versions: new Map() };
  for (const { id, entry, at } of events) {
    const { action, version, candidate, subject } = entry;
    if (action === "adopt") continue;
    state.position = id;
    if (action === "propose" && candidate) {
      state.versions.set(version, { ...candidate, id: version, submittedAt: at, author: subject,
        returned: false, everPublished: false, withdrawn: false });
      continue;
    }
    const item = state.versions.get(version);
    if (!item) throw new Error("话术版本事件缺失");
    if (action === "business" || action === "compliance") item[action] = { subject, at, generation: entry.generation };
    if (action === "return-business" || action === "return-compliance") item.returned = true;
    if (action === "publish" || action === "restore") {
      item.everPublished = true;
      state.active = version;
      state.activeGeneration = entry.generation;
    }
    if (action === "withdraw") {
      item.withdrawn = true;
      if (state.active === version) {
        state.active = undefined;
        state.activeGeneration = undefined;
      }
    }
  }
  return { events, state };
}

function sameGeneration(approval: Approval | undefined, subject: string, generation: number) {
  return Boolean(approval && approval.subject === subject && approval.generation === generation);
}

function roleInCase(policy: ScriptPolicy, principal: Principal, id: string): Role | null {
  const row = policy.cases.find(item => item.id === id && item.organization === principal.organization);
  if (!row) return null;
  if (row.proposer === principal.subject) return "proposer";
  if (policy.roles.business === principal.subject) return "business";
  if (policy.roles.compliance === principal.subject) return "compliance";
  if (policy.roles.publisher === principal.subject) return "publisher";
  return null;
}

function getCase(policy: ScriptPolicy, id: string, organization: string) {
  const assignment = policy.cases.find(item => item.id === id && item.organization === organization);
  if (!assignment) return undefined;
  const row = getDb().prepare(`SELECT v.room_id FROM group_v3_rooms v
    WHERE v.batch=? AND v.pack_id=? AND v.active=1 AND (v.adjuster=?
      OR EXISTS (SELECT 1 FROM group_v3_room_members m
        WHERE m.room_id=v.room_id AND m.role='adjuster' AND m.actor=?))`)
    .get(policy.batch, id, assignment.seat, assignment.seat) as { room_id: string } | undefined;
  const scope = row && openExperienceCase(row.room_id);
  return scope?.batch === policy.batch && scope.caseId === id ? scope : undefined;
}

function currentStage(scope: Scope, stage: Stage) {
  const run = getJourney(scope.roomId);
  const room = getRoom(scope.roomId);
  if (!run || !room || !run.report.safe || run.report.injury || run.report.rescue ||
      run.standIn === "adjuster" || room.agentMode !== "active") return false;
  const events = new Set(run.events.map(event => event.key));
  if (!events.has("joined") || events.has("assessment") || events.has("closed")) return false;
  return stage === "progress" || ((events.has("self") || events.has("onsite")) && !events.has("photoConfirmed"));
}

function contextFor(item: Version, state: Ledger, policy: ScriptPolicy) {
  const business = sameGeneration(item.business, policy.roles.business, policy.generation);
  const compliance = sameGeneration(item.compliance, policy.roles.compliance, policy.generation);
  const active = state.active === item.id && state.activeGeneration === policy.generation;
  return { business, compliance, active };
}

function availableActions(item: Version, state: Ledger, policy: ScriptPolicy, principal: Principal, role: Role): Action[] {
  if (item.withdrawn) return [];
  if (item.author === principal.subject) return role === "publisher" && item.everPublished ? ["withdraw"] : [];
  const { business, compliance, active } = contextFor(item, state, policy);
  if (role === "business" || role === "compliance") {
    const approved = role === "business" ? business : compliance;
    if (active || item.returned || approved) return [];
    return role === "business" ? ["business", "return-business"] : ["compliance", "return-compliance"];
  }
  if (role !== "publisher") return [];
  const canRelease = !item.returned && business && compliance && !active;
  const release = item.everPublished ? "restore" : "publish";
  return [...(canRelease ? [release as "restore" | "publish"] : []),
    ...(item.everPublished ? ["withdraw" as const] : [])];
}

function approvedSuggestion(scope: Scope, state: Ledger, policy: ScriptPolicy) {
  const item = state.active && state.versions.get(state.active);
  if (!item || item.returned || item.withdrawn) return null;
  const { active, business, compliance } = contextFor(item, state, policy);
  if (!active || !business || !compliance || !currentStage(scope, item.stage)) return null;
  return { version: item.id, wording: item.wording, condition: item.condition, action: stages[item.stage].action };
}

// 版本历史变动和配置换代均使旧表单失效；采用回执不改变发布指针。
const revisionOf = (policy: ScriptPolicy, scope: Scope, state: Ledger) => scriptHash([
  policy.digest, scope.roomId, state.position ?? null, state.active ?? null, state.activeGeneration ?? null,
]);

export function scriptWorklist(policy: ScriptPolicy, principal: Principal, now: number) {
  return policy.cases.flatMap(({ id }) => {
    const role = roleInCase(policy, principal, id);
    const scope = role && getCase(policy, id, principal.organization);
    if (!role || !scope) return [];
    const { state } = readLedger(scope, principal.organization);
    return [{
      id, label: id + " 群", revision: revisionOf(policy, scope, state),
      capabilities: role === "proposer" ? ["propose", "adopt"] : role === "publisher" ? ["publish", "withdraw", "restore"] : [role],
      evidence: improvementEvidence(scope.roomId, now).map(row => ({ id: row.id, label: row.kind, at: row.at })),
      versions: [...state.versions.values()].reverse().filter(item => role !== "proposer" || item.author === principal.subject).map(item => {
        const { active, business, compliance } = contextFor(item, state, policy);
        const status = item.withdrawn ? "已撤回" : item.returned ? "已退回" : active ? "当前生效"
          : business && compliance ? "待启用" : "待审核";
        const { id, stage, wording, condition, evidenceId, submittedAt } = item;
        return { id, stage, wording, condition, action: stages[stage].action, evidenceId, submittedAt, status,
          business, compliance, available: availableActions(item, state, policy, principal, role) };
      }),
      suggestion: role === "proposer" ? approvedSuggestion(scope, state, policy) : null,
    }];
  });
}

export function changeScript(policy: ScriptPolicy, principal: Principal, input: unknown, now: number) {
  const command = parseCommand(input);
  if (!command) return denied(400, "话术操作或字段无效");
  const role = roleInCase(policy, principal, command.caseId);
  const scope = role && getCase(policy, command.caseId, principal.organization);
  if (!role || !scope) return denied(403, "当前会话无对应的话术岗位权限");
  const reject = (status: number, error: string) => {
    const reasonId = scriptHash([source, "denied", scope.batch, scope.roomId, principal.organization,
      principal.subject, policy.generation, command.requestId, command.action, status]);
    if (!scope.events.replay(scope.caseId, scope.roomId).some(event => event.eventId === reasonId)) {
      scope.events.append({ eventId: reasonId, idempotencyKey: reasonId, source: source + "-denied", type: "script.denied",
        caseId: scope.caseId, roomId: scope.roomId, traceId: reasonId, occurredAt: now,
        payloadJson: JSON.stringify({ generation: policy.generation, organization: principal.organization,
          subject: principal.subject, role, action: command.action, status }) });
    }
    return denied(status, error);
  };
  if (roles[command.action] !== role) return reject(403, "当前会话无对应的话术操作权限");
  const { events, state } = readLedger(scope, principal.organization);
  const id = scriptHash([source, scope.batch, scope.roomId, principal.organization, principal.subject, command.requestId]);
  const inputDigest = scriptHash(command);
  const retry = events.find(row => row.id === id)?.entry;
  const suggestion = command.action === "adopt" ? approvedSuggestion(scope, state, policy) : null;
  if (retry && (retry.inputDigest !== inputDigest || retry.generation !== policy.generation)) {
    return reject(409, "同一请求的内容或授权已变化");
  }
  if (command.action === "adopt" && (!suggestion || suggestion.version !== command.version)) {
    return reject(409, "该建议已失效，请重新核对当前案件");
  }
  if (retry) return { id: retry.version, ...(suggestion ? { wording: suggestion.wording } : {}) };
  if (command.revision !== revisionOf(policy, scope, state)) return reject(409, "案件话术状态已变化，请刷新后重试");

  if (command.action === "propose") {
    if (!improvementEvidence(scope.roomId, now).some(row => row.id === command.candidate.evidenceId)) {
      return reject(404, "未找到本案可引用的合成证据");
    }
  } else if (command.action !== "adopt") {
    const item = state.versions.get(command.version);
    if (!item || !availableActions(item, state, policy, principal, role).includes(command.action)) {
      return reject(409, "当前版本不能执行此操作");
    }
  }

  const version = command.action === "propose" ? id : command.version;
  scope.events.append({ eventId: id, idempotencyKey: id, traceId: version, caseId: scope.caseId, roomId: scope.roomId,
    source, type: source + "." + command.action, occurredAt: now,
    payloadJson: JSON.stringify({
      action: command.action, generation: policy.generation, subject: principal.subject, inputDigest, version,
      authorization: policy.approvalRef, role, organization: principal.organization,
      ...(command.action === "propose" ? { candidate: command.candidate } : { reason: command.reason }),
    } satisfies Event) });
  return { id: version, ...(suggestion ? { wording: suggestion.wording } : {}) };
}

const demoSource = "v3-script-demo-direct-v1";
const demoEvidenceSentinel = "demo-direct";
const demoDefaultReason = "Demo 演练操作";
const demoActions = ["propose", "adopt", "withdraw", "restore"] as const;
type DemoAction = typeof demoActions[number];
type DemoCommand = { caseId: string; requestId: string; revision: string } & (
  { action: "propose"; candidate: Candidate } |
  { action: Exclude<DemoAction, "propose">; version: string; reason: string }
);
type DemoVersion = Candidate & { id: string; author: string; submittedAt: number; withdrawn: boolean };
type DemoLedger = { versions: Map<string, DemoVersion>; active?: string; position?: string };
type DemoEvent = {
  action: DemoAction; subject: string; inputDigest: string; version: string;
  candidate?: Candidate; reason?: string;
};

function parseDemoCommand(value: unknown): DemoCommand | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const { action, caseId, requestId, revision } = body;
  if (!scriptCaseId(caseId) || typeof requestId !== "string" || !uuidShape.test(requestId) ||
      !isHash(revision) || !demoActions.includes(action as DemoAction)) return null;
  const common = { caseId, requestId, revision };
  if (action === "propose") {
    const { stage } = body;
    const rawEvidence = body.evidenceId;
    const evidenceId = rawEvidence === undefined || rawEvidence === "" ? demoEvidenceSentinel : rawEvidence;
    const wording = typedText(body.wording, 240);
    const condition = typedText(body.condition, 120);
    if (typeof stage !== "string" || !Object.hasOwn(stages, stage) ||
        (evidenceId !== demoEvidenceSentinel && !isHash(evidenceId)) || !wording || !condition) return null;
    return { ...common, action, candidate: { stage: stage as Stage, wording, condition, evidenceId } };
  }
  const rawReason = typeof body.reason === "string" ? body.reason.trim() : "";
  const reason = action === "adopt" ? "顾问采用当前演练话术"
    : rawReason ? typedText(rawReason, 120) : demoDefaultReason;
  return isHash(body.version) && reason ? { ...common, action: action as Exclude<DemoAction, "propose">,
    version: body.version, reason } : null;
}

function readDemoLedger(scope: Scope) {
  const events = scope.events.replay(scope.caseId, scope.roomId).filter(row => row.source === demoSource)
    .map(row => ({ id: row.eventId, at: row.occurredAt, entry: JSON.parse(row.payloadJson) as DemoEvent }));
  const state: DemoLedger = { versions: new Map() };
  for (const { id, entry, at } of events) {
    const { action, version, candidate, subject } = entry;
    if (action === "adopt") continue;
    state.position = id;
    if (action === "propose" && candidate) {
      state.versions.set(version, { ...candidate, id: version, submittedAt: at, author: subject, withdrawn: false });
      state.active = version;
      continue;
    }
    const item = state.versions.get(version);
    if (!item) throw new Error("演练话术版本事件缺失");
    if (action === "withdraw") {
      item.withdrawn = true;
      if (state.active === version) state.active = undefined;
    }
    if (action === "restore") {
      item.withdrawn = false;
      state.active = version;
    }
  }
  return { events, state };
}

function demoSuggestion(state: DemoLedger) {
  const item = state.active ? state.versions.get(state.active) : undefined;
  if (!item || item.withdrawn) return null;
  return { version: item.id, wording: item.wording, condition: item.condition, action: stages[item.stage].action };
}

const demoRevisionOf = (batch: string, scope: Scope, state: DemoLedger) => scriptHash([
  demoSource, batch, scope.roomId, state.position ?? null, state.active ?? null,
]);

export function demoScriptWorklist(batch: string, rooms: Array<{ room_id: string; pack_id: string }>, now: number) {
  return rooms.flatMap(({ room_id }) => {
    const scope = openExperienceCase(room_id);
    if (!scope || scope.batch !== batch) return [];
    const { state } = readDemoLedger(scope);
    return [{
      id: scope.caseId, label: scope.caseId + " 群", demoDirect: true, revision: demoRevisionOf(batch, scope, state),
      capabilities: [...demoActions],
      evidence: [
        { id: demoEvidenceSentinel, label: "演练直发（无需前置证据）", at: now },
        ...improvementEvidence(scope.roomId, now).map(row => ({ id: row.id, label: row.kind, at: row.at })),
      ],
      versions: [...state.versions.values()].reverse().map(item => {
        const active = state.active === item.id && !item.withdrawn;
        const status = item.withdrawn ? "已撤回" : active ? "当前生效" : "历史版本";
        const available: DemoAction[] = active ? ["withdraw"] : ["restore"];
        const { id, stage, wording, condition, evidenceId, submittedAt } = item;
        return { id, stage, wording, condition, action: stages[stage].action, evidenceId, submittedAt, status,
          demoDirect: true, business: true, compliance: true, available };
      }),
      suggestion: demoSuggestion(state),
    }];
  });
}

export function demoChangeScript(batch: string, actor: string, rooms: Array<{ room_id: string; pack_id: string }>,
  input: unknown, now: number) {
  const command = parseDemoCommand(input);
  if (!command) return denied(400, "话术操作或字段无效");
  const room = rooms.find(item => item.pack_id === command.caseId);
  const scope = room && openExperienceCase(room.room_id);
  if (!scope || scope.batch !== batch || scope.caseId !== command.caseId) {
    return denied(403, "当前会话无该案话术权限");
  }
  const { events, state } = readDemoLedger(scope);
  const id = scriptHash([demoSource, scope.batch, scope.roomId, actor, command.requestId]);
  const inputDigest = scriptHash(command);
  const retry = events.find(row => row.id === id)?.entry;
  const suggestion = command.action === "adopt" ? demoSuggestion(state) : null;
  if (retry && retry.inputDigest !== inputDigest) return denied(409, "同一请求的内容已变化");
  if (command.action === "adopt" && (!suggestion || suggestion.version !== command.version)) {
    return denied(409, "该建议已失效，请重新核对当前案件");
  }
  if (retry) return { id: retry.version, ...(suggestion ? { wording: suggestion.wording } : {}) };
  if (command.revision !== demoRevisionOf(batch, scope, state)) {
    return denied(409, "案件话术状态已变化，请刷新后重试");
  }
  if (command.action === "propose") {
    if (command.candidate.evidenceId !== demoEvidenceSentinel &&
        !improvementEvidence(scope.roomId, now).some(row => row.id === command.candidate.evidenceId)) {
      return denied(404, "未找到本案可引用的合成证据");
    }
  } else if (command.action !== "adopt") {
    const item = state.versions.get(command.version);
    if (!item) return denied(404, "未找到对应话术版本");
    const active = state.active === item.id && !item.withdrawn;
    if (command.action === "withdraw" && !active) return denied(409, "当前版本未处于生效状态");
    if (command.action === "restore" && active) return denied(409, "当前版本已处于生效状态");
  }

  const version = command.action === "propose" ? id : command.version;
  scope.events.append({ eventId: id, idempotencyKey: id, traceId: version, caseId: scope.caseId, roomId: scope.roomId,
    source: demoSource, type: demoSource + "." + command.action, occurredAt: now,
    payloadJson: JSON.stringify({
      action: command.action, subject: actor, inputDigest, version,
      ...(command.action === "propose" ? { candidate: command.candidate } : { reason: command.reason }),
    } satisfies DemoEvent) });
  return { id: version, ...(suggestion ? { wording: suggestion.wording } : {}) };
}
