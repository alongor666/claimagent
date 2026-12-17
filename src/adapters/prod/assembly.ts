import type { CoreClaimPort, IdentityPort, MessagingPort, ModelGatewayPort } from "../../core/ports";
import { assembleRuntime, type RuntimeAssembly } from "../../core/runtime";
import { createProdModelGateway, type ProdModelGatewayOptions } from "./pii-gateway";
import { createProdClock } from "./prod-clock";

export interface ProdAssemblyOptions {
  modelGateway?: ModelGatewayPort;
  modelGatewayOptions?: ProdModelGatewayOptions;
  identity?: IdentityPort;
  messaging?: MessagingPort;
  coreClaim?: CoreClaimPort;
  envSource?: NodeJS.ProcessEnv;
}

/**
 * 正式环境独立装配入口（ADR 0017 / ADR 0018 / #79）：
 * - 零静态引用 `src/adapters/demo/**` 或任何演练剧本模块；
 * - 强制使用不可快进的真实墙钟与已就绪的敏感信息脱敏模型网关，缺失即在监听前抛出异常拒启。
 */
export function createProdAssembly(options: ProdAssemblyOptions = {}): RuntimeAssembly {
  const modelGateway = options.modelGateway ?? createProdModelGateway(options.modelGatewayOptions);
  return assembleRuntime({
    env: "prod",
    allowSimulation: false,
    clock: createProdClock(),
    modelGateway,
    identity: options.identity,
    messaging: options.messaging,
    coreClaim: options.coreClaim,
    envSource: options.envSource,
  });
}
