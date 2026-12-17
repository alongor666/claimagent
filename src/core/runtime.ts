import type {
  ClaimEnv,
  ClockPort,
  CoreClaimPort,
  IdentityPort,
  MessagingPort,
  ModelGatewayPort,
} from "./ports";

export interface RuntimeFeatureFlags {
  proposalEngineEnabled: boolean;
  proactiveWorkerEnabled: boolean;
  preAlertLeadSeconds: number;
}

export interface RuntimeAssembly {
  readonly env: ClaimEnv;
  readonly allowSimulation: boolean;
  readonly flags: RuntimeFeatureFlags;
  readonly clock: ClockPort;
  readonly modelGateway: ModelGatewayPort;
  readonly identity?: IdentityPort;
  readonly messaging?: MessagingPort;
  readonly coreClaim?: CoreClaimPort;
}

export function resolveClaimEnv(raw: string | undefined = process.env.CLAIM_ENV): ClaimEnv {
  const normalized = (raw ?? "demo").trim().toLowerCase();
  if (normalized === "" || normalized === "demo") return "demo";
  if (normalized === "prod") return "prod";
  throw new Error(`无效的运行环境 CLAIM_ENV=${raw}，仅允许 demo 或 prod`);
}

export function readFeatureFlags(
  env: ClaimEnv,
  source: NodeJS.ProcessEnv = process.env,
): RuntimeFeatureFlags {
  const leadRaw = Number(source.CLAIM_PROMISE_LEAD_SECONDS ?? (env === "prod" ? "300" : "60"));
  const preAlertLeadSeconds =
    Number.isFinite(leadRaw) && leadRaw >= 10 && leadRaw <= 3600 ? Math.floor(leadRaw) : 60;
  return {
    proposalEngineEnabled: source.PROPOSAL_ENGINE_ENABLED !== "0",
    proactiveWorkerEnabled: source.PROACTIVE_WORKER_ENABLED !== "0",
    preAlertLeadSeconds,
  };
}

/**
 * 演练与正式环境硬隔离守卫（ADR 0017 / ADR 0018 / #79）：
 * - 正式态物理禁止启用演练代演与工单时钟快进；
 * - 正式态必须配置并就绪受控脱敏模型网关，否则在挂载路由与开启监听前 fail-closed 拒启。
 */
export function assertRuntimeAssembly(assembly: {
  env: ClaimEnv;
  allowSimulation: boolean;
  clock: ClockPort;
  modelGateway: ModelGatewayPort | null | undefined;
}): void {
  if (assembly.env !== "prod") return;
  if (assembly.allowSimulation) {
    throw new Error("正式环境禁止启用演练代演或合成剧本（ADR 0018）");
  }
  if (assembly.clock.canAdvanceWorkOrderClock) {
    throw new Error("正式环境禁止启用可快进的演练业务时钟（ADR 0018）");
  }
  if (!assembly.modelGateway) {
    throw new Error("正式环境必须注入受控脱敏模型网关（ADR 0017）");
  }
  if (!assembly.modelGateway.requiresDesensitization || !assembly.modelGateway.isReady()) {
    throw new Error("正式环境缺少已就绪的敏感信息脱敏模型网关，拒绝启动（ADR 0017）");
  }
}

export function assembleRuntime(input: {
  env: ClaimEnv;
  allowSimulation: boolean;
  clock: ClockPort;
  modelGateway: ModelGatewayPort;
  identity?: IdentityPort;
  messaging?: MessagingPort;
  coreClaim?: CoreClaimPort;
  envSource?: NodeJS.ProcessEnv;
}): RuntimeAssembly {
  assertRuntimeAssembly(input);
  return Object.freeze({
    env: input.env,
    allowSimulation: input.env === "prod" ? false : input.allowSimulation,
    flags: readFeatureFlags(input.env, input.envSource),
    clock: input.clock,
    modelGateway: input.modelGateway,
    identity: input.identity,
    messaging: input.messaging,
    coreClaim: input.coreClaim,
  });
}
