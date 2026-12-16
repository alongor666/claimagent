import type { ClockPort } from "../../core/ports";

/**
 * 演练双时钟适配器（ADR 0016 / #79）：
 * - `wallNow()` 始终返回真实墙钟，用于租约、会话超时、人工接管首回；绝不受合成快进影响；
 * - `workOrderNow()` 仅对业务工单时效叠加偏移量，便于演示 SLA / 提醒触发。
 */
export function createDemoClock(baseWallNow: () => number = () => Date.now()): ClockPort {
  let workOrderOffsetMs = 0;
  return {
    canAdvanceWorkOrderClock: true,
    wallNow: () => baseWallNow(),
    workOrderNow: () => baseWallNow() + workOrderOffsetMs,
    advanceWorkOrderMs(deltaMs: number): number {
      if (!Number.isFinite(deltaMs) || deltaMs < 0) {
        throw new Error("演练工单时钟偏移必须为非负有限毫秒数");
      }
      workOrderOffsetMs += Math.floor(deltaMs);
      return workOrderOffsetMs;
    },
  };
}
