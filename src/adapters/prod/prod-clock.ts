import type { ClockPort } from "../../core/ports";

/** 正式环境时钟适配器：墙钟与业务工单时钟恒定一致，物理不提供快进偏移能力（ADR 0018 / #79）。 */
export function createProdClock(nowFn: () => number = () => Date.now()): ClockPort {
  return {
    canAdvanceWorkOrderClock: false,
    wallNow: () => nowFn(),
    workOrderNow: () => nowFn(),
  };
}
