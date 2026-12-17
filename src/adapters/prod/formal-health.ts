import { createServer } from "node:http";
import { createProdAssembly, type ProdAssemblyOptions } from "./assembly";

type ProbePorts = Pick<ProdAssemblyOptions, "identity" | "messaging" | "coreClaim" | "modelGatewayOptions">;

/** 第一阶段只监听本机探针。端口在进程内显式装配，不从部署环境加载模块。 */
export function startFormalHealthProbe(ports: ProbePorts, port = 8791) {
  const { identity, messaging, coreClaim, modelGatewayOptions } = ports;
  if (typeof identity?.resolveActor !== "function" || typeof identity.canAccessCase !== "function") {
    throw new Error("正式身份端口缺失或不完整");
  }
  if (typeof messaging?.sendOutbound !== "function" ||
      (messaging.deliveryMode !== "direct_send" && messaging.deliveryMode !== "wecom_prefill")) {
    throw new Error("正式消息端口缺失或不完整");
  }
  if (typeof coreClaim?.getCaseState !== "function" || typeof coreClaim.searchKnowledge !== "function" ||
      typeof coreClaim.listPartnerRepairShops !== "function" || typeof coreClaim.executeAction !== "function") {
    throw new Error("正式理赔核心端口缺失或不完整");
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("正式探针监听端口无效");
  }
  if (modelGatewayOptions !== undefined &&
      (!modelGatewayOptions || typeof modelGatewayOptions !== "object" || Array.isArray(modelGatewayOptions) ||
        (modelGatewayOptions.invoke !== undefined && typeof modelGatewayOptions.invoke !== "function") ||
        (modelGatewayOptions.allowPrivateHost !== undefined && typeof modelGatewayOptions.allowPrivateHost !== "boolean"))) {
    throw new Error("正式脱敏模型网关配置无效");
  }
  const runtime = createProdAssembly({ identity, messaging, coreClaim, modelGatewayOptions });
  return createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/healthz") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ ok: true, environment: runtime.env }));
  }).listen(port, "127.0.0.1");
}

if (typeof require !== "undefined" && require.main === module) {
  try {
    startFormalHealthProbe({});
  } catch (failure) {
    console.error(failure instanceof Error ? failure.message : "正式构件拒绝启动");
    process.exitCode = 1;
  }
}
