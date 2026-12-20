import { apiUrl } from "./client.js";

const LEASE_MS = 3000;
const POLL_INTERVAL_MS = 1800;
const REQUEST_TIMEOUT_MS = 2200;
const mediaTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const readClock = () => ({ monotonic: performance.now(), wall: Date.now() });
const elapsed = at => Math.max(performance.now() - at.monotonic, Date.now() - at.wall);
const inLease = at => Date.now() >= at.wall && elapsed(at) < LEASE_MS;
const assetId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);

function validSnapshot(data, view, pack) {
  if (!data || !Number.isSafeInteger(data.asOf) || data.asOf < 1 ||
      typeof data.batch !== "string" || !/^[a-f0-9]{64}$/.test(data.signature)) return false;
  if (view === "recap") {
    return data.scope === (pack ? "case" : "batch") && Array.isArray(data.packs) &&
      (!pack || (data.packs.length === 1 && data.packs[0] === pack)) &&
      ["feedbackCoverage", "feedbackCounts", "knowledgeDirect", "knowledgeGaps", "claimTime", "replyTime",
        "longestWait", "proposals", "repair", "sources"].every(key =>
        data[key] && typeof data[key] === "object" && !Array.isArray(data[key]));
  }
  return data.packId === pack && typeof data.caseId === "string" && [data.customerPane, data.staffPane].every(pane =>
    pane?.timer && pane.progress && Array.isArray(pane.messages) &&
    pane.messages.every(message => message && assetId(message.id) &&
      Array.isArray(message.mediaIds) && message.mediaIds.every(assetId)));
}

async function read(path, signal, accepts) {
  const response = await fetch(apiUrl(path), {
    method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
  });
  if (!response.ok || response.redirected || !accepts(response.headers.get("content-type")?.split(";", 1)[0])) {
    throw new Error("观察响应不可用");
  }
  return response;
}

export function createMirror({ render, clear, status, snapshotPath, mediaPath,
  project = data => data, awaitingReport, onAwaitingReport, onFailure }) {
  let generation = 0;
  let selection = null;
  let inFlight;
  let lease;
  let expiryTimer;
  let pollTimer;
  let tickTimer;
  let pageActive = true;
  const mediaUrls = new Map();

  function clearAll(message) {
    generation++;
    inFlight?.abort();
    inFlight = null;
    lease = null;
    clearTimeout(expiryTimer);
    clearTimeout(pollTimer);
    clearInterval(tickTimer);
    for (const url of mediaUrls.values()) URL.revokeObjectURL(url);
    mediaUrls.clear();
    clear();
    status(message);
  }

  function stop(message = "已停止展示") {
    selection = null;
    clearAll(message);
  }

  const available = () => pageActive && document.visibilityState === "visible";

  async function refresh() {
    if (!selection || !available() || inFlight) return;
    if (lease && !inLease(lease.at)) {
      clearAll("展示租期已结束，正在重新核验授权");
    }
    const ticket = generation;
    const at = readClock();
    const { view, pack } = selection;
    const controller = new AbortController();
    inFlight = controller;
    const usable = () => generation === ticket && inFlight === controller &&
      !controller.signal.aborted && available() && inLease(at);
    const remaining = lease ? LEASE_MS - elapsed(lease.at) : LEASE_MS;
    const timeout = setTimeout(() => controller.abort(), Math.max(0, Math.min(REQUEST_TIMEOUT_MS, remaining)));
    try {
      const query = new URLSearchParams({ view });
      if (pack) query.set("pack", pack);
      const response = await read(snapshotPath?.(view, pack) ?? "api/v3/quality?" + query,
        controller.signal, type => type === "application/json");
      const payload = await response.json();
      if (usable() && !lease && awaitingReport?.(payload, pack)) {
        onAwaitingReport?.();
        status("已验权 · 等待客户提交合成报案");
        pollTimer = setTimeout(() => void refresh(), POLL_INTERVAL_MS);
        return;
      }
      const data = project(payload, view, pack);
      if (!usable() || !validSnapshot(data, view, pack) ||
          (lease && (lease.signature !== data.signature || lease.batch !== data.batch || lease.asOf > data.asOf))) {
        throw new Error("观察会话已变更");
      }
      // 每一轮按当前公开关联重建图片范围，已失效关联当轮移除。
      const ids = new Set(view === "mirror" ?
        [data.customerPane, data.staffPane].flatMap(pane => pane.messages.flatMap(message => message.mediaIds)) : []);
      for (const [id, url] of mediaUrls) {
        if (!ids.has(id)) { URL.revokeObjectURL(url); mediaUrls.delete(id); }
      }
      await Promise.all([...ids].filter(id => !mediaUrls.has(id)).map(async id => {
        const path = mediaPath?.(id, pack) ?? "api/v3/mirror/media/" + encodeURIComponent(id) + "?" + new URLSearchParams({ pack });
        const response = await read(path, controller.signal, type => mediaTypes.has(type));
        const blob = await response.blob();
        if (!usable() || !blob.size) throw new Error("合成媒体已失效");
        mediaUrls.set(id, URL.createObjectURL(blob));
      }));
      if (!usable()) throw new Error("展示租期已结束");
      clearTimeout(expiryTimer);
      clearInterval(tickTimer);
      lease = { at, signature: data.signature, batch: data.batch, asOf: data.asOf };
      const tick = render(view, data, mediaUrls, payload);
      if (!usable()) throw new Error("展示租期已结束");
      status("已验权 · 实时更新");
      expiryTimer = setTimeout(() => {
        if (ticket === generation) {
          stop("展示租期已结束，请重新开启");
          onFailure?.();
        }
      }, Math.max(0, LEASE_MS - elapsed(at)));
      tickTimer = setInterval(() => {
        if (!available() || !inLease(at)) {
          stop("展示租期已结束，请重新开启");
          onFailure?.();
        } else tick?.(data.asOf + elapsed(at));
      }, 250);
      pollTimer = setTimeout(() => void refresh(), Math.max(0, POLL_INTERVAL_MS - elapsed(at)));
    } catch {
      if (ticket === generation) {
        stop("展示已清除，请重新开启以核验授权");
        onFailure?.();
      }
    } finally {
      clearTimeout(timeout);
      if (inFlight === controller) inFlight = null;
    }
  }

  function silentRevalidate() {
    if (!selection || !available()) return;
    if (lease && !inLease(lease.at)) {
      clearAll("展示租期已结束，正在重新核验授权");
    }
    void refresh();
  }

  function revalidate() {
    clearAll(selection ? "正在重新核验观察授权" : "请选择观察范围");
    if (selection && available()) void refresh();
  }

  const onVisibilityChange = () => revalidate();
  const onPageHide = () => {
    pageActive = false;
    clearAll("页面已离开");
  };
  const onPageShow = event => {
    pageActive = true;
    if (event.persisted) revalidate();
  };
  const onWindowFocus = () => {
    if (selection && available()) silentRevalidate();
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("focus", onWindowFocus);

  return {
    open(view, pack) {
      selection = { view, pack };
      revalidate();
    },
    stop,
    destroy() {
      stop("已销毁观察镜像");
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onWindowFocus);
    },
  };
}
