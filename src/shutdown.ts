import type http from "node:http";
import type { RequestHandler } from "express";

export const DEFAULT_SQLITE_BUSY_TIMEOUT_MS = 2000;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
let draining = false;
const cleanups = new Set<() => void>();
const inflightTasks = new Set<Promise<unknown>>();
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
  cleanups.clear();
  inflightTasks.clear();
}
export function trackInflightTask<T>(task: Promise<T>): Promise<T> {
  const tracked = Promise.resolve(task);
  inflightTasks.add(tracked);
  tracked.finally(() => { inflightTasks.delete(tracked); }).catch(() => {});
  return tracked;
}
export async function waitForInflightTasks(timeoutMs: number): Promise<void> {
  if (inflightTasks.size === 0) return;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (inflightTasks.size > 0) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      logShutdownError("等待在途任务超时", `仍有 ${inflightTasks.size} 个任务未完成`);
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      Promise.allSettled([...inflightTasks]).then(() => false),
      new Promise<true>((resolve) => {
        timer = setTimeout(() => resolve(true), remaining);
        timer.unref?.();
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (timedOut) {
      logShutdownError("等待在途任务超时", `仍有 ${inflightTasks.size} 个任务未完成`);
      return;
    }
  }
}
export function registerShutdownCleanup(fn: () => void): () => void {
  cleanups.add(fn);
  return () => { cleanups.delete(fn); };
}
function logShutdownError(label: string, err: unknown): void {
  console.error(`[shutdown] ${label}:`, err instanceof Error ? err.message : String(err));
}
function runCleanups(): void {
  const pending = [...cleanups];
  cleanups.clear();
  for (const fn of pending) {
    try { fn(); } catch (err) { logShutdownError("清理回调失败", err); }
  }
}

export function createDrainGuardMiddleware(): RequestHandler {
  return (req, res, next) => {
    if (!draining) return next();
    res.setHeader("Connection", "close");
    if (req.method === "GET" || req.method === "HEAD") return next();
    if (WRITE_METHODS.has(req.method)) {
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
  disconnectIpc?: boolean;
  exitOnSafetyTimeout?: boolean;
}

export function attachGracefulShutdown({
  server,
  closeDbs,
  deadlineMs = 3500,
  safetyTimeoutMs = deadlineMs + 700,
  disconnectIpc = true,
  exitOnSafetyTimeout = true,
}: GracefulShutdownOptions): () => void {
  let shuttingDown = false;
  let finished = false;
  let hasError = false;
  let serverClosed = false;
  let inflightDone = false;
  let shutdownDeadline = 0;
  let forceTimer: NodeJS.Timeout | undefined;
  let safetyTimer: NodeJS.Timeout | undefined;
  const markFailed = (label: string, err: unknown) => {
    hasError = true;
    process.exitCode = 1;
    logShutdownError(label, err);
  };
  const detach = () => {
    if (forceTimer) { clearTimeout(forceTimer); forceTimer = undefined; }
    if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = undefined; }
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    if (forceTimer) { clearTimeout(forceTimer); forceTimer = undefined; }
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
    try { closeDbs(); } catch (err) { markFailed("关闭数据库失败", err); }
    if (hasError) process.exitCode = 1;
    else if (process.exitCode === undefined || process.exitCode === 0) process.exitCode = 0;
    if (disconnectIpc && process.connected && typeof process.disconnect === "function") process.disconnect();
  };
  const maybeFinish = () => {
    if (serverClosed && inflightDone) finish();
  };
  const waitInflight = () => {
    if (inflightTasks.size === 0) {
      inflightDone = true;
      maybeFinish();
      return;
    }
    inflightDone = false;
    const remaining = Math.max(0, shutdownDeadline - Date.now());
    void waitForInflightTasks(remaining).then(() => {
      inflightDone = true;
      maybeFinish();
    });
  };
  const onSignal = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    shutdownDeadline = Date.now() + deadlineMs;
    beginDrain();
    runCleanups();
    forceTimer = setTimeout(() => server.closeAllConnections?.(), deadlineMs).unref();
    safetyTimer = setTimeout(() => {
      finish();
      if (exitOnSafetyTimeout) {
        const code = typeof process.exitCode === "number" ? process.exitCode : (hasError ? 1 : 0);
        process.exit(code);
      }
    }, safetyTimeoutMs).unref();
    waitInflight();
    server.close((err) => {
      if (err) markFailed("关闭 HTTP 服务失败", err);
      serverClosed = true;
      waitInflight();
    });
    server.closeIdleConnections?.();
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  return detach;
}
