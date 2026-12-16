import { assembleRuntime, type RuntimeAssembly } from "../../core/runtime";
import { createDemoClock } from "./demo-clock";
import {
  createDemoCoreClaimPort,
  createDemoIdentityPort,
  createDemoMessagingPort,
  createDemoModelGateway,
  type DemoIdentityOptions,
} from "./demo-ports";

export interface DemoAssemblyOptions {
  identityOptions?: DemoIdentityOptions;
  onNotifyRoom?: (roomId: string) => void;
  envSource?: NodeJS.ProcessEnv;
}

/** 演练环境装配入口：完整接入五个合成端口并保留可快进工单时钟。 */
export function createDemoAssembly(options: DemoAssemblyOptions = {}): RuntimeAssembly {
  return assembleRuntime({
    env: "demo",
    allowSimulation: true,
    clock: createDemoClock(),
    modelGateway: createDemoModelGateway(),
    identity: createDemoIdentityPort(options.identityOptions),
    messaging: createDemoMessagingPort(options.onNotifyRoom),
    coreClaim: createDemoCoreClaimPort(),
    envSource: options.envSource,
  });
}
