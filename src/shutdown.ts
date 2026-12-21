import type http from "node:http";
import type { RequestHandler } from "express";

export const DEFAULT_SQLITE_BUSY_TIMEOUT_MS = 2000;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
let draining = false;
const cleanups = new Set<() => void>();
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
  disconnectIpc?: boolean;
}

export function attachGracefulShutdown({
  server,
  closeDbs,
  deadlineMs = 3500,
  disconnectIpc = true,
}: GracefulShutdownOptions): () => void {
  let shuttingDown = false;
  let finished = false;
  let forceTimer: NodeJS.Timeout | undefined;
  let safetyTimer: NodeJS.Timeout | undefined;
  const detach = () => {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    if (forceTimer) clearTimeout(forceTimer);
    if (safetyTimer) clearTimeout(safetyTimer);
    detach();
    try { closeDbs(); } catch (err) { logShutdownError("关闭数据库失败", err); }
    process.exitCode = 0;
    if (disconnectIpc && process.connected && typeof process.disconnect === "function") process.disconnect();
  };
  const onSignal = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    beginDrain();
    runCleanups();
    forceTimer = setTimeout(() => server.closeAllConnections?.(), deadlineMs).unref();
    safetyTimer = setTimeout(() => { finish(); process.exit(0); }, deadlineMs + 700).unref();
    server.close(() => finish());
    server.closeIdleConnections?.();
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  return detach;
}
