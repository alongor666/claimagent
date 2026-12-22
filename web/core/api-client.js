// ClaimAgent 总导航抗脆弱探测客户端（纯 ESM，零外部依赖，浏览器与 Node 通用）

const DEFAULT_TIMEOUT_MS = 5000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const isRedirectResponse = res => Boolean(res && (res.type === "opaqueredirect" || REDIRECT_STATUSES.has(res.status)));
const isSessionExpired = res => isRedirectResponse(res) || res?.status === 401;
const isJsonContent = res => (res?.headers?.get?.("content-type") || "").toLowerCase().includes("application/json");
const optBool = (data, key) => (typeof data?.[key] === "boolean" ? data[key] : null);
const optStr = (data, key) => (typeof data?.[key] === "string" ? data[key] : null);
const normalizeTimeout = ms => (typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_TIMEOUT_MS);

const healthOutcome = (kind, status = 0, extra = {}) => ({
  kind,
  status,
  ok: false,
  service: null,
  planEnabled: null,
  portalEnabled: null,
  ...extra,
});
const scopeOutcome = (kind, status = 0, packs = []) => ({ kind, status, packs });
const capabilitiesOutcome = (kind, status = 0, capabilities = null) => ({ kind, status, capabilities });
const headOutcome = (kind, status = 0) => ({ kind, status });

function createTimeoutController(timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;
  let rejectAbort;
  const abortPromise = new Promise((_, reject) => { rejectAbort = reject; });
  abortPromise.catch(() => {});

  const onExternalAbort = () => {
    controller.abort();
    rejectAbort(new Error("probe aborted"));
  };
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else if (typeof externalSignal.addEventListener === "function") {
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
      if (typeof externalSignal?.removeEventListener === "function") {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}

async function readJsonSafely(guard, response, externalSignal) {
  try {
    return { ok: true, data: await guard.race(response.json()) };
  } catch (error) {
    if (guard.isTimedOut() || externalSignal?.aborted) throw error;
    return { ok: false, data: null };
  }
}

/**
 * 创建总导航探测客户端。
 * 维护单调 latestEpoch 并标记 stale = requestEpoch < latestEpoch；
 * 消费端在更新状态或 DOM 前须丢弃 stale === true || epoch !== activeEpoch 的结果。
 */
export function createProbeClient({ fetchImpl, timeoutMs } = {}) {
  const runFetch = typeof fetchImpl === "function"
    ? fetchImpl
    : (...args) => globalThis.fetch(...args);
  const resolvedTimeoutMs = normalizeTimeout(timeoutMs);
  let latestEpoch = 0;

  const nextEpoch = () => {
    latestEpoch += 1;
    return latestEpoch;
  };
  const resolveEpoch = opts => {
    if (opts && Number.isInteger(opts.epoch) && opts.epoch >= 0) {
      if (opts.epoch > latestEpoch) latestEpoch = opts.epoch;
      return opts.epoch;
    }
    return nextEpoch();
  };
  const finish = (epoch, outcome) => ({ epoch, stale: epoch < latestEpoch, ...outcome });

  async function runProbe(url, opts, { method = "GET", fallback, parse }) {
    const epoch = resolveEpoch(opts);
    if (typeof url !== "string" || !url) return finish(epoch, fallback("error", 0));

    const guard = createTimeoutController(normalizeTimeout(opts?.timeoutMs ?? resolvedTimeoutMs), opts?.signal);
    try {
      const response = await guard.race(runFetch(url, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
        signal: guard.signal,
      }));
      if (isSessionExpired(response)) {
        return finish(epoch, fallback("session_expired", response.status || 0));
      }
      const status = typeof response.status === "number" ? response.status : 0;
      const outcome = await parse(response, status, guard);
      return finish(epoch, outcome);
    } catch {
      return finish(epoch, fallback("error", 0));
    } finally {
      guard.cleanup();
    }
  }

  function probeHealth(url, opts = {}) {
    return runProbe(url, opts, {
      fallback: (type, status) => healthOutcome(type === "session_expired" ? type : "network_error", status),
      parse: async (response, status, guard) => {
        if (status === 502 || status === 504) return healthOutcome("gateway_unavailable", status);
        if (!isJsonContent(response)) {
          return healthOutcome(status >= 500 || response.ok ? "gateway_unavailable" : "app_unavailable", status);
        }
        const parsed = await readJsonSafely(guard, response, opts?.signal);
        if (!parsed.ok) return healthOutcome("gateway_unavailable", status);
        const data = parsed.data;
        if (data === null || typeof data !== "object" || Array.isArray(data)) {
          return healthOutcome(status >= 500 || response.ok ? "gateway_unavailable" : "app_unavailable", status);
        }
        const service = optStr(data, "service");
        const planEnabled = optBool(data, "planEnabled");
        const portalEnabled = optBool(data, "portalEnabled");
        const mirrorEnabled = optBool(data, "mirrorEnabled");
        const ok = Boolean(response.ok && data.ok === true && service === "claimagent");
        return healthOutcome(ok ? "ok" : "app_unavailable", status, {
          ok,
          service,
          planEnabled,
          portalEnabled,
          ...(mirrorEnabled !== null ? { mirrorEnabled } : {}),
        });
      },
    });
  }

  function probeCapabilities(url, opts = {}) {
    return runProbe(url, opts, {
      fallback: (type, status) => capabilitiesOutcome(type === "session_expired" ? type : "unavailable", status),
      parse: async (response, status, guard) => {
        if (status === 403) return capabilitiesOutcome("forbidden", 403);
        if (status === 400 || status === 404 || status === 405) return capabilitiesOutcome("unsupported", status);
        if (!response.ok || !isJsonContent(response)) return capabilitiesOutcome("unavailable", status);
        const parsed = await readJsonSafely(guard, response, opts?.signal);
        if (!parsed.ok || !parsed.data || typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
          return capabilitiesOutcome("unavailable", status);
        }
        const data = parsed.data;
        if (data.authenticated === false) return capabilitiesOutcome("session_expired", status);
        const caps = data.capabilities;
        if (data.ok !== true || data.authenticated !== true || !caps || typeof caps !== "object" || typeof caps.observer !== "boolean") {
          return capabilitiesOutcome("unsupported", status);
        }
        return capabilitiesOutcome("ok", status, {
          manager: optBool(caps, "manager"),
          observer: caps.observer,
          liveStage: optBool(caps, "liveStage"),
          seat: optBool(caps, "seat"),
          singleCaseRehearsal: optBool(caps, "singleCaseRehearsal"),
          singleCasePackId: optStr(caps, "singleCasePackId"),
        });
      },
    });
  }

  function probeScope(url, opts = {}) {
    // 强制关闭请求合并，确保角色/会话切换后每次探测直达服务端
    void opts?.coalesce;
    return runProbe(url, opts, {
      fallback: (type, status) => scopeOutcome(type === "session_expired" ? type : "unavailable", status),
      parse: async (response, status, guard) => {
        if (status === 403) return scopeOutcome("forbidden", 403);
        if (!response.ok || !isJsonContent(response)) return scopeOutcome("unavailable", status);
        const parsed = await readJsonSafely(guard, response, opts?.signal);
        if (!parsed.ok || !Array.isArray(parsed.data?.packs)) return scopeOutcome("unavailable", status);
        return scopeOutcome("ok", status, parsed.data.packs);
      },
    });
  }

  function probeHead(url, opts = {}) {
    return runProbe(url, opts, {
      method: "HEAD",
      fallback: (type, status) => headOutcome(type === "session_expired" ? type : "unavailable", status),
      parse: async (_response, status) => {
        if (status === 200) return headOutcome("ok", 200);
        if (status === 404) return headOutcome("not_found", 404);
        return headOutcome("unavailable", status);
      },
    });
  }

  return { nextEpoch, probeHealth, probeCapabilities, probeScope, probeHead };
}
