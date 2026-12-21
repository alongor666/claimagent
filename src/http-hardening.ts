import crypto from "node:crypto";
import path from "node:path";
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { InputError } from "./api-input";

export const ALLOWED_CLIENT_ERROR_STATUSES = [400, 403, 404, 409, 413, 415, 422, 429, 503] as const;
export type HttpClientErrorStatus = (typeof ALLOWED_CLIENT_ERROR_STATUSES)[number];
const ALLOWED_CLIENT_ERROR_STATUS_SET = new Set<number>(ALLOWED_CLIENT_ERROR_STATUSES);

export type ErrorCategory = "input" | "body_parser" | "sqlite" | "filesystem" | "network" | "unknown";

export class HttpClientError extends Error {
  readonly status: HttpClientErrorStatus;
  readonly code?: string;

  constructor(status: HttpClientErrorStatus, message: string, code?: string) {
    super(message);
    this.name = "HttpClientError";
    if (!ALLOWED_CLIENT_ERROR_STATUS_SET.has(status)) {
      throw new RangeError(`不支持的 HTTP 业务错误状态码: ${String(status)}`);
    }
    this.status = status;
    if (code !== undefined) this.code = code;
  }
}

export function isHttpClientError(error: unknown): error is HttpClientError {
  return error instanceof HttpClientError && ALLOWED_CLIENT_ERROR_STATUS_SET.has(error.status);
}

export interface ExpressBodyParserErrorInfo {
  status: 400 | 413 | 415;
  message: string;
  code: string;
  type: string;
}

const BODY_PARSER_ERROR_MAP: Readonly<Record<string, Omit<ExpressBodyParserErrorInfo, "type">>> = {
  "entity.parse.failed": { status: 400, message: "请求体必须是有效的 JSON 对象", code: "INVALID_JSON" },
  "entity.too.large": { status: 413, message: "请求体过大，请精简后重试", code: "PAYLOAD_TOO_LARGE" },
  "encoding.unsupported": { status: 415, message: "不支持的请求体编码格式", code: "UNSUPPORTED_ENCODING" },
  "charset.unsupported": { status: 415, message: "不支持的请求体字符集", code: "UNSUPPORTED_CHARSET" },
  "request.aborted": { status: 400, message: "请求体读取已中断，请重试", code: "REQUEST_ABORTED" },
};

export function getExpressBodyParserError(error: unknown): ExpressBodyParserErrorInfo | null {
  if (!(error instanceof Error) || !("type" in error)) return null;
  const rawType = (error as { type?: unknown }).type;
  if (typeof rawType !== "string" || !Object.hasOwn(BODY_PARSER_ERROR_MAP, rawType)) return null;
  return { ...BODY_PARSER_ERROR_MAP[rawType], type: rawType };
}

export function isExpressBodyParserError(error: unknown): error is Error & { type: string } {
  return getExpressBodyParserError(error) !== null;
}

const FILESYSTEM_ERROR_CODES = new Set([
  "ENOENT", "EACCES", "EPERM", "ENOSPC", "EISDIR", "ENOTDIR", "EMFILE", "ENFILE", "EROFS", "EEXIST", "EBUSY",
]);

const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN",
  "EHOSTUNREACH", "ENETUNREACH", "ECONNABORTED", "ABORT_ERR",
]);

export function classifyErrorCategory(error: unknown): ErrorCategory {
  if (error instanceof InputError || isHttpClientError(error)) return "input";
  if (isExpressBodyParserError(error)) return "body_parser";
  if (error instanceof Error) {
    const code = "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "";
    const hasErrCode = "errcode" in error && typeof (error as { errcode?: unknown }).errcode === "number";
    if (code.startsWith("SQLITE_") || code === "ERR_SQLITE_ERROR" || hasErrCode) return "sqlite";
    if (FILESYSTEM_ERROR_CODES.has(code)) return "filesystem";
    if (NETWORK_ERROR_CODES.has(code)) return "network";
  }
  return "unknown";
}

export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => unknown,
): RequestHandler {
  return (req, res, next) => {
    try {
      const result = handler(req, res, next);
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        Promise.resolve(result).catch(next);
      }
    } catch (error) {
      next(error);
    }
  };
}

function normalizePathname(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  return path.posix.normalize(decoded.replace(/\\/g, "/")).toLowerCase();
}

export function isManagedStaticPath(pathname: string, basePrefix = ""): boolean {
  const normalized = normalizePathname(pathname);
  if (!normalized) return false;
  const cleanPrefix = basePrefix
    ? path.posix.normalize(basePrefix.replace(/\\/g, "/")).replace(/\/+$/, "").toLowerCase()
    : "";
  const prefix = cleanPrefix === "/" ? "" : cleanPrefix;
  let relPath = normalized;
  if (prefix) {
    if (normalized === prefix) {
      relPath = "/";
    } else if (normalized.startsWith(`${prefix}/`)) {
      relPath = normalized.slice(prefix.length);
    } else {
      return false;
    }
  }
  if (relPath === "/portal" || relPath.startsWith("/portal/")) return false;
  if (relPath === "/" || relPath === "/index.html") return true;
  if (relPath === "/app.js" || relPath === "/styles.css" || relPath === "/portal-link.js") return true;
  if (relPath === "/core" || relPath.startsWith("/core/")) return true;
  if (relPath.startsWith("/nav") || relPath.startsWith("/status") || relPath.startsWith("/workbuddy")) return true;
  return false;
}

export function isMirrorGatePath(pathname: string, chatMounts: readonly string[]): boolean {
  const normalized = normalizePathname(pathname);
  if (!normalized) return false;
  const page = path.posix.basename(normalized);
  if (page === "v5-show.html" || page === "v4-live-stage.html") return true;
  for (const rawMount of chatMounts) {
    const mount = rawMount.replace(/\/+$/, "").toLowerCase();
    if (!mount) continue;
    if (
      normalized === `${mount}/api/v4/live-stage` ||
      normalized.startsWith(`${mount}/api/v4/live-stage/`) ||
      normalized === `${mount}/api/v3/mirror` ||
      normalized.startsWith(`${mount}/api/v3/mirror/`)
    ) {
      return true;
    }
  }
  return false;
}

export function createRequestIdMiddleware(chatMounts: readonly string[]): RequestHandler {
  const mounts = [...chatMounts];
  return (req, res, next) => {
    if (isMirrorGatePath(req.path, mounts)) {
      next();
      return;
    }
    const requestId = crypto.randomUUID();
    res.locals.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  };
}

export interface GlobalErrorHandlerOptions {
  log?: (line: string) => void;
}

function formatSafeLogLine(
  requestId: string,
  category: ErrorCategory,
  phase: "response" | "headers_sent_ended" | "headers_sent_aborted",
  method: string,
): string {
  const safeMethod = /^[A-Z]{1,16}$/.test(method) ? method : "UNKNOWN";
  return `[http-error] requestId=${requestId} category=${category} phase=${phase} method=${safeMethod}`;
}

export function createGlobalErrorHandler(
  options: GlobalErrorHandlerOptions = {},
): ErrorRequestHandler {
  const log = options.log ?? ((line: string) => { console.error(line); });
  return (error: unknown, req, res, _next) => {
    if (res.headersSent) {
      const requestId = typeof res.locals.requestId === "string"
        ? res.locals.requestId
        : crypto.randomUUID();
      const category = classifyErrorCategory(error);
      if (res.writableEnded) {
        log(formatSafeLogLine(requestId, category, "headers_sent_ended", req.method));
      } else {
        log(formatSafeLogLine(requestId, category, "headers_sent_aborted", req.method));
        res.destroy();
      }
      return;
    }

    // 首条业务分支：完整保留原有 InputError 400 中文提示。
    if (error instanceof InputError) {
      res.status(400).json({ error: error.message });
      return;
    }

    const bodyParserError = getExpressBodyParserError(error);
    if (bodyParserError) {
      res.status(bodyParserError.status).json({ error: bodyParserError.message });
      return;
    }

    if (isHttpClientError(error)) {
      res.status(error.status).json(
        error.code ? { error: error.message, code: error.code } : { error: error.message },
      );
      return;
    }

    const requestId = typeof res.locals.requestId === "string"
      ? res.locals.requestId
      : crypto.randomUUID();
    const category = classifyErrorCategory(error);
    log(formatSafeLogLine(requestId, category, "response", req.method));
    res.status(500).json({
      error: "服务内部处理异常，请稍后重试",
      code: "INTERNAL_ERROR",
      requestId,
    });
  };
}
