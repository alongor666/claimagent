// ClaimAgent 总导航抗脆弱探测客户端（纯 ESM，零外部依赖，浏览器与 Node 通用）

const DEFAULT_TIMEOUT_MS = 5000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isRedirectResponse(response) {
  return Boolean(response && (response.type === "opaqueredirect" || REDIRECT_STATUSES.has(response.status)));
}

function isSessionExpiredResponse(response) {
  return isRedirectResponse(response) || response?.status === 401;
}

function isJsonContentType(response) {
  const ct = (response?.headers?.get?.("content-type") || "").toLowerCase();
  return ct.includes("application/json");
}

function readOptionalBoolean(data, key) {
  return typeof data?.[key] === "boolean" ? data[key] : null;
}

function readOptionalString(data, key) {
  return typeof data?.[key] === "string" ? data[key] : null;
}

function normalizeTimeout(timeoutMs) {
  return typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : DEFAULT_TIMEOUT_MS;
}

function createTimeoutController(timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;
  let rejectAbort;
  const abortPromise = new Promise((_, reject) => {
    rejectAbort = reject;
  });
  // 提前吞掉未挂载竞争分支的 rejection，避免 unhandledRejection
  abortPromise.catch(() => {});

  const onExternalAbort = () => {
    controller.abort();
    rejectAbort(new Error("probe aborted"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else if (typeof externalSignal.addEventListener === "function") {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    rejectAbort(new Error("probe timeout"));
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    race: promise => Promise.race([promise, abortPromise]),
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal && typeof externalSignal.removeEventListener === "function") {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}

async function runWithTimeout(timeoutMs, externalSignal, task) {
  const guard = createTimeoutController(timeoutMs, externalSignal);
  try {
    return await task(guard);
  } catch (error) {
    if (guard.isTimedOut()) {
      throw new Error("probe timeout");
    }
    throw error;
  } finally {
    guard.cleanup();
  }
}

/**
 * 创建总导航探测客户端。
 * 责任边界：本模块维护单调 latestEpoch 并标记 stale = requestEpoch < latestEpoch；
 * 消费端（如 nav-app.js）在任何状态或 DOM 更新前须丢弃 stale === true || epoch !== activeEpoch 的结果。
 */
export function createProbeClient({ fetchImpl, timeoutMs } = {}) {
  const runFetch = typeof fetchImpl === "function"
    ? fetchImpl
    : (...args) => globalThis.fetch(...args);
  const resolvedTimeoutMs = normalizeTimeout(timeoutMs);
  let latestEpoch = 0;

  function nextEpoch() {
    latestEpoch += 1;
    return latestEpoch;
  }

  function resolveEpoch(opts) {
    if (opts && Number.isInteger(opts.epoch) && opts.epoch >= 0) {
      if (opts.epoch > latestEpoch) {
        latestEpoch = opts.epoch;
      }
      return opts.epoch;
    }
    return nextEpoch();
  }

  function isStale(requestEpoch) {
    return requestEpoch < latestEpoch;
  }

  async function probeHealth(url, opts = {}) {
    const epoch = resolveEpoch(opts);
    if (typeof url !== "string" || !url) {
      return {
        epoch,
        stale: isStale(epoch),
        kind: "network_error",
        status: 0,
        ok: false,
        service: null,
        planEnabled: null,
        portalEnabled: null,
      };
    }

    const effectiveTimeout = normalizeTimeout(opts?.timeoutMs ?? resolvedTimeoutMs);
    let outcome;
    try {
      outcome = await runWithTimeout(effectiveTimeout, opts?.signal, async (guard) => {
        const response = await guard.race(runFetch(url, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "manual",
          signal: guard.signal,
        }));

        if (isSessionExpiredResponse(response)) {
          return {
            kind: "session_expired",
            status: response.status || 0,
            ok: false,
            service: null,
            planEnabled: null,
            portalEnabled: null,
          };
        }

        const status = typeof response.status === "number" ? response.status : 0;
        const isJson = isJsonContentType(response);

        if (status === 502 || status === 504) {
          return {
            kind: "gateway_unavailable",
            status,
            ok: false,
            service: null,
            planEnabled: null,
            portalEnabled: null,
          };
        }

        if (!isJson) {
          return {
            kind: status >= 500 || response.ok ? "gateway_unavailable" : "app_unavailable",
            status,
            ok: false,
            service: null,
            planEnabled: null,
            portalEnabled: null,
          };
        }

        let data = null;
        try {
          data = await guard.race(response.json());
        } catch (error) {
          if (guard.isTimedOut() || opts?.signal?.aborted) {
            throw error;
          }
          return {
            kind: "gateway_unavailable",
            status,
            ok: false,
            service: null,
            planEnabled: null,
            portalEnabled: null,
          };
        }

        const isObject = data !== null && typeof data === "object" && !Array.isArray(data);
        if (!isObject) {
          return {
            kind: status >= 500 || response.ok ? "gateway_unavailable" : "app_unavailable",
            status,
            ok: false,
            service: null,
            planEnabled: null,
            portalEnabled: null,
          };
        }

        const service = readOptionalString(data, "service");
        const planEnabled = readOptionalBoolean(data, "planEnabled");
        const portalEnabled = readOptionalBoolean(data, "portalEnabled");

        if (response.ok && data.ok === true && service === "claimagent") {
          return {
            kind: "ok",
            status,
            ok: true,
            service,
            planEnabled,
            portalEnabled,
          };
        }

        return {
          kind: "app_unavailable",
          status,
          ok: false,
          service,
          planEnabled,
          portalEnabled,
        };
      });
    } catch {
      return {
        epoch,
        stale: isStale(epoch),
        kind: "network_error",
        status: 0,
        ok: false,
        service: null,
        planEnabled: null,
        portalEnabled: null,
      };
    }

    return {
      epoch,
      stale: isStale(epoch),
      ...outcome,
    };
  }

  async function probeScope(url, opts = {}) {
    // 强制关闭请求合并（coalesce: false），确保角色/会话切换后每次探测直达服务端
    void opts?.coalesce;
    const epoch = resolveEpoch(opts);
    if (typeof url !== "string" || !url) {
      return { epoch, stale: isStale(epoch), kind: "unavailable", status: 0, packs: [] };
    }

    const effectiveTimeout = normalizeTimeout(opts?.timeoutMs ?? resolvedTimeoutMs);
    let outcome;
    try {
      outcome = await runWithTimeout(effectiveTimeout, opts?.signal, async (guard) => {
        const response = await guard.race(runFetch(url, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "manual",
          signal: guard.signal,
        }));

        if (isSessionExpiredResponse(response)) {
          return { kind: "session_expired", status: response.status || 0, packs: [] };
        }

        const status = typeof response.status === "number" ? response.status : 0;
        if (status === 403) {
          return { kind: "forbidden", status: 403, packs: [] };
        }

        if (!response.ok || !isJsonContentType(response)) {
          return { kind: "unavailable", status, packs: [] };
        }

        let data = null;
        try {
          data = await guard.race(response.json());
        } catch (error) {
          if (guard.isTimedOut() || opts?.signal?.aborted) {
            throw error;
          }
          return { kind: "unavailable", status, packs: [] };
        }

        if (!Array.isArray(data?.packs)) {
          return { kind: "unavailable", status, packs: [] };
        }

        return {
          kind: "ok",
          status,
          packs: data.packs,
        };
      });
    } catch {
      return { epoch, stale: isStale(epoch), kind: "unavailable", status: 0, packs: [] };
    }

    return {
      epoch,
      stale: isStale(epoch),
      ...outcome,
    };
  }

  async function probeHead(url, opts = {}) {
    const epoch = resolveEpoch(opts);
    if (typeof url !== "string" || !url) {
      return { epoch, stale: isStale(epoch), kind: "unavailable", status: 0 };
    }

    const effectiveTimeout = normalizeTimeout(opts?.timeoutMs ?? resolvedTimeoutMs);
    let response;
    try {
      response = await runWithTimeout(effectiveTimeout, opts?.signal, guard => guard.race(runFetch(url, {
        method: "HEAD",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
        signal: guard.signal,
      })));
    } catch {
      return { epoch, stale: isStale(epoch), kind: "unavailable", status: 0 };
    }

    if (isSessionExpiredResponse(response)) {
      return { epoch, stale: isStale(epoch), kind: "session_expired", status: response.status || 0 };
    }

    const status = typeof response.status === "number" ? response.status : 0;
    if (status === 200) {
      return { epoch, stale: isStale(epoch), kind: "ok", status: 200 };
    }
    if (status === 404) {
      return { epoch, stale: isStale(epoch), kind: "not_found", status: 404 };
    }
    return { epoch, stale: isStale(epoch), kind: "unavailable", status };
  }

  return {
    nextEpoch,
    probeHealth,
    probeScope,
    probeHead,
  };
}
