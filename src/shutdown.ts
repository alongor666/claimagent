import type http from "node:http";
import type { RequestHandler } from "express";

export const DEFAULT_SQLITE_BUSY_TIMEOUT_MS = 2000;
const MAX_TIMER_MS = 2_147_483_647;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
let draining = false;
let inflightTaskFailed = false;
const cleanups = new Set<() => void>();
const inflightTasks = new Set<Promise<unknown>>();
function assertTimerMs(name: string, value: number, min: number): void {
  if (!Number.isSafeInteger(value) || value < min || value > MAX_TIMER_MS) {
    throw new RangeError(`${name} 必须是 ${min}..${MAX_TIMER_MS} 之间的安全整数，收到: ${String(value)}`);
  }
}
export function resolveSqliteBusyTimeoutMs(): number {
  const raw = process.env.CLAIM_SQLITE_BUSY_TIMEOUT_MS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_SQLITE_BUSY_TIMEOUT_MS;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 500 && value <= 4000 ? value : DEFAULT_SQLITE_BUSY_TIMEOUT_MS;
}

export const isDraining = (): boolean => draining;
export function beginDrain(): boolean {
  if (draining) return false;
  draining = true;
  return true;
}
export function resetDrainForTest(): void {
  draining = false;
  inflightTaskFailed = false;
  cleanups.clear();
  inflightTasks.clear();
}
export function trackInflightTask<T>(task: Promise<T>): Promise<T> {
  const tracked = Promise.resolve(task);
  inflightTasks.add(tracked);
  void tracked.then(
    () => { inflightTasks.delete(tracked); },
    () => {
      inflightTaskFailed = true;
      inflightTasks.delete(tracked);
    },
  );
  return tracked;
}
export async function waitForInflightTasks(timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted || inflightTasks.size === 0) return true;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (inflightTasks.size > 0) {
    if (signal?.aborted) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const races: Array<Promise<boolean | "aborted">> = [
      Promise.allSettled([...inflightTasks]).then(() => false),
      new Promise<true>((resolve) => {
        timer = setTimeout(() => resolve(true), remaining);
      }),
    ];
    if (signal) {
      races.push(new Promise<"aborted">((resolve) => {
        onAbort = () => {
          if (timer) { clearTimeout(timer); timer = undefined; }
          resolve("aborted");
        };
        signal.addEventListener("abort", onAbort, { once: true });
      }));
    }
    try {
      const result = await Promise.race(races);
      if (result === "aborted") return true;
      if (result === true) return false;
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    }
  }
  return true;
}
export function registerShutdownCleanup(fn: () => void): () => void {
  cleanups.add(fn);
  return () => { cleanups.delete(fn); };
}
function logShutdownError(label: string, err: unknown): void {
  console.error(`[shutdown] ${label}:`, err instanceof Error ? err.message : String(err));
}
function runCleanups(): boolean {
  const pending = [...cleanups];
  cleanups.clear();
  let ok = true;
  for (const fn of pending) {
    try { fn(); } catch (err) { ok = false; logShutdownError("清理回调失败", err); }
  }
  return ok;
}

export function createDrainGuardMiddleware(): RequestHandler {
  return (req, res, next) => {
    if (!draining) return next();
    res.setHeader("Connection", "close");
    if (req.method === "GET" || req.method === "HEAD") return next();
    if (WRITE_METHODS.has(req.method)) {
      res.setHeader("Cache-Control", "no-store");
      res.status(503).json({ error: "服务正在维护重启，请稍后重试", code: "SERVICE_DRAINING" });
      return;
    }
    next();
  };
}

export interface GracefulShutdownOptions {
  server: http.Server;
  closeDbs: () => void;
  deadlineMs?: number;
  safetyTimeoutMs?: number;
  taskTimeoutMs?: number;
  disconnectIpc?: boolean;
  exitOnSafetyTimeout?: boolean;
}

export function attachGracefulShutdown({
  server,
  closeDbs,
  deadlineMs = 3500,
  safetyTimeoutMs = deadlineMs + 700,
  taskTimeoutMs = 11_000,
  disconnectIpc = true,
  exitOnSafetyTimeout = true,
}: GracefulShutdownOptions): () => void {
  assertTimerMs("deadlineMs", deadlineMs, 1);
  assertTimerMs("safetyTimeoutMs", safetyTimeoutMs, 1);
  assertTimerMs("taskTimeoutMs", taskTimeoutMs, 0);
  let detached = false;
  const waitAbort = new AbortController();
  let shuttingDown = false;
  let finished = false;
  let hasError = false;
  let serverClosed = false;
  let inflightDone = false;
  let taskWaitPromise: Promise<boolean> | null = null;
  let taskDeadline = 0;
  let safetyDeadline = 0;
  let forceTimer: NodeJS.Timeout | undefined;
  let safetyTimer: NodeJS.Timeout | undefined;
  const effectiveSafetyMs = Math.min(MAX_TIMER_MS, Math.max(safetyTimeoutMs, deadlineMs + 100));
  const normalizedTaskTimeoutMs = taskTimeoutMs;
  const markFailed = (label: string, err: unknown) => {
    if (detached) return;
    hasError = true;
    process.exitCode = 1;
    logShutdownError(label, err);
  };
  const armSafetyTimer = (delayMs: number) => {
    if (detached) return;
    const normalizedDelay = Math.max(0, Math.min(MAX_TIMER_MS, delayMs));
    if (safetyTimer) clearTimeout(safetyTimer);
    safetyDeadline = Date.now() + normalizedDelay;
    safetyTimer = setTimeout(() => {
      if (detached) return;
      if (!finished) {
        markFailed("优雅停机总超时强制终止", "超过停机总期限");
        finish();
      }
      if (exitOnSafetyTimeout) {
        const code = typeof process.exitCode === "number" ? process.exitCode : (hasError ? 1 : 0);
        process.exit(code);
      }
    }, normalizedDelay).unref();
  };
  const detach = () => {
    detached = true;
    if (forceTimer) { clearTimeout(forceTimer); forceTimer = undefined; }
    if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = undefined; }
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
    waitAbort.abort();
  };
  const finish = () => {
    if (detached || finished) return;
    finished = true;
    if (forceTimer) { clearTimeout(forceTimer); forceTimer = undefined; }
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
    try { closeDbs(); } catch (err) { markFailed("关闭数据库失败", err); }
    if (inflightTaskFailed) hasError = true;
    if (hasError) process.exitCode = 1;
    else if (process.exitCode === undefined || process.exitCode === 0) process.exitCode = 0;
    if (disconnectIpc && process.connected && typeof process.disconnect === "function") process.disconnect();
  };
  const maybeFinish = () => {
    if (detached) return;
    if (serverClosed && inflightDone) finish();
  };
  const startTaskWaitIfNeeded = () => {
    if (detached || finished || taskWaitPromise || inflightTasks.size === 0) return;
    inflightDone = false;
    const remaining = taskDeadline - Date.now();
    if (remaining <= 0) {
      markFailed("等待在途任务超时", `仍有 ${inflightTasks.size} 个任务未完成`);
      inflightDone = true;
      maybeFinish();
      return;
    }
    const targetSafetyDeadline = taskDeadline + 500;
    if (safetyDeadline < targetSafetyDeadline) {
      armSafetyTimer(Math.max(0, targetSafetyDeadline - Date.now()));
    }
    const current = waitForInflightTasks(remaining, waitAbort.signal).then((ok) => {
      if (taskWaitPromise === current) taskWaitPromise = null;
      if (detached) return ok;
      if (!ok) markFailed("等待在途任务超时", `仍有 ${inflightTasks.size} 个任务未完成`);
      inflightDone = true;
      maybeFinish();
      return ok;
    });
    taskWaitPromise = current;
  };
  const onSignal = () => {
    if (detached || shuttingDown) return;
    shuttingDown = true;
    beginDrain();
    if (!runCleanups()) markFailed("部分清理回调执行失败", "已继续执行停机收尾");
    taskDeadline = Date.now() + normalizedTaskTimeoutMs;
    forceTimer = setTimeout(() => {
      if (!detached) server.closeAllConnections?.();
    }, deadlineMs).unref();
    const initialSafetyMs = inflightTasks.size > 0
      ? Math.max(effectiveSafetyMs, normalizedTaskTimeoutMs + 500)
      : effectiveSafetyMs;
    armSafetyTimer(initialSafetyMs);
    if (inflightTasks.size === 0) {
      inflightDone = true;
    } else {
      startTaskWaitIfNeeded();
    }
    server.close((err) => {
      if (detached) return;
      if (err) markFailed("关闭 HTTP 服务失败", err);
      serverClosed = true;
      if (!finished && inflightTasks.size > 0) {
        if (!taskWaitPromise) {
          startTaskWaitIfNeeded();
        } else if (safetyDeadline < taskDeadline + 500) {
          armSafetyTimer(Math.max(0, taskDeadline + 500 - Date.now()));
        }
      }
      maybeFinish();
    });
    server.closeIdleConnections?.();
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  return detach;
}
