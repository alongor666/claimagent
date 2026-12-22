const { searchParams, search, hash } = new URL(location.href);
// 旧二维码、未完成案件和旧版角色链接仍直达对应页面。
if (["join", "case", "view", "role"].some(key => searchParams.has(key)) ||
    new URLSearchParams(hash.slice(1)).has("join")) {
  location.replace("live.html" + search + hash);
} else {
  const card = document.querySelector("#simulation");
  const label = card?.querySelector("b");
  const identityNode = document.querySelector("#seat-identity");
  const viewer = identityNode && import("./core/seat-identity.js").then(({ createSeatIdentity, formatSeatScope }) => ({
    identity: createSeatIdentity(identityNode),
    formatSeatScope,
  }));
  let probeRevision = 0;
  let movieSynced = false;

  async function checkMovie() {
    if (!card || !label) return;
    const path = "series.local.html";
    try {
      const [page, movie] = await Promise.all([path, "story.local.mp4"].map(file =>
        fetch(file, { method: "HEAD", redirect: "error" })));
      if (page.ok && movie.ok && movie.headers.get("content-type")?.startsWith("video/mp4")) {
        card.href = path;
        card.removeAttribute("aria-disabled");
        label.textContent = "连播与选段";
        return;
      }
      label.textContent = (page.status === 404 || movie.status === 404) ? "本环境未安装短片" : "短片暂不可用，请刷新重试";
    } catch {
      label.textContent = "短片暂不可用，请刷新重试";
    }
  }

  function syncMovieCard(healthRes) {
    if (!card || !label) return;
    const available = healthRes?.ok ? healthRes.data?.seriesMediaAvailable : undefined;
    if (available === true) {
      card.href = "series.local.html";
      card.removeAttribute("aria-disabled");
      label.textContent = "连播与选段";
      return;
    }
    if (available === false) {
      card.removeAttribute("href");
      card.setAttribute("aria-disabled", "true");
      label.textContent = "本环境未安装短片";
      return;
    }
    void checkMovie();
  }

  async function probeJson(url) {
    if (String(url).includes("api/v3/quality?view=capabilities")) {
      return probeCapabilitiesShared(url);
    }
    try {
      const res = await fetch(url, { cache: "no-store", credentials: "same-origin", redirect: "error" });
      if (!res.ok) return { ok: false, status: res.status, data: null };
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (!ct.includes("application/json")) return { ok: false, status: res.status, data: null };
      return { ok: true, status: res.status, data: await res.json() };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  }

  function normalizeCapabilitiesCacheKey(url, locationLike = location) {
    try {
      if (locationLike?.href) return new URL(url, locationLike.href).href;
      const proto = locationLike?.protocol || "https:";
      const host = locationLike?.host || "claimagent.local";
      const pathname = locationLike?.pathname || "/";
      return new URL(url, `${proto}//${host}${pathname}`).href;
    } catch {
      return String(url || "");
    }
  }

  function clearCapabilitiesCache() {
    try {
      delete globalThis.__CLAIMAGENT_CAPABILITIES_PROMISES__;
      delete globalThis.__CLAIMAGENT_CAPABILITIES__;
    } catch {
      globalThis.__CLAIMAGENT_CAPABILITIES_PROMISES__ = undefined;
      globalThis.__CLAIMAGENT_CAPABILITIES__ = undefined;
    }
  }

  function probeCapabilitiesShared(url = "api/v3/quality?view=capabilities") {
    if (typeof fetch !== "function") {
      return Promise.resolve({ ok: false, status: 0, data: null });
    }
    const key = normalizeCapabilitiesCacheKey(url, location);
    let store = globalThis.__CLAIMAGENT_CAPABILITIES_PROMISES__;
    if (!store || typeof store !== "object") {
      store = Object.create(null);
      globalThis.__CLAIMAGENT_CAPABILITIES_PROMISES__ = store;
    }
    if (key && typeof store[key]?.then === "function") {
      return store[key];
    }
    let pending;
    const evictIfSelf = () => {
      if (key && store[key] === pending) {
        delete store[key];
      }
    };
    pending = Promise.resolve().then(async () => {
      try {
        const res = await fetch(url, {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
          redirect: "manual",
        });
        if (!res || res.type === "opaqueredirect" || !res.ok) {
          evictIfSelf();
          return { ok: false, status: res?.status ?? 0, data: null };
        }
        const ct = (res.headers?.get?.("content-type") || "").toLowerCase();
        if (!ct.includes("application/json")) {
          evictIfSelf();
          return { ok: false, status: res.status, data: null };
        }
        const data = await res.json();
        const caps = data?.ok === true && data?.authenticated === true &&
          data?.capabilities && typeof data.capabilities === "object"
          ? data.capabilities
          : null;
        if (!caps) {
          evictIfSelf();
          return { ok: true, status: res.status, data };
        }
        if (globalThis.__CLAIMAGENT_CAPABILITIES_PROMISES__ === store) {
          globalThis.__CLAIMAGENT_CAPABILITIES__ = { ...caps };
        }
        return { ok: true, status: res.status, data };
      } catch {
        evictIfSelf();
        return { ok: false, status: 0, data: null };
      }
    });
    if (key) store[key] = pending;
    return pending;
  }

  function resolveClaimagentBase() {
    // 生产主挂载在 /demos/chat/、/demos/chat-v4-single/ 或 /demos/chat-v4-injury/ 时，兄弟目录位于 ../claimagent/ 下，而非 ../。
    const isStandaloneChat = /^\/demos\/chat(?:-v4-(?:single|injury))?(?:\/|$)/.test(location.pathname);
    if (!isStandaloneChat) return;
    for (const anchor of document.querySelectorAll("a[data-claimagent-path]")) {
      anchor.setAttribute("href", "../claimagent/" + (anchor.dataset.claimagentPath || ""));
    }
  }

  function checkPlanLinks() {
    for (const anchor of document.querySelectorAll("a[data-plan-link]")) {
      fetch(anchor.href, { method: "HEAD", redirect: "error", cache: "no-store" })
        .then(response => { anchor.hidden = response.status !== 200; })
        .catch(() => { anchor.hidden = true; });
    }
  }

  function syncPlanLinks(healthRes) {
    const planEnabled = healthRes?.ok ? healthRes.data?.planEnabled : undefined;
    if (typeof planEnabled === "boolean") {
      for (const anchor of document.querySelectorAll("a[data-plan-link]")) {
        anchor.hidden = !planEnabled;
      }
      return;
    }
    checkPlanLinks();
  }

  function resolveSingleHealthUrl(pathname = location.pathname) {
    if (/^\/demos\/claimagent(?:-v4-(?:single|injury))?\/chat(?:\/|$)/.test(pathname)) {
      return "../../claimagent-v4-single/api/health";
    }
    if (/^\/demos\/chat(?:-v4-(?:single|injury))?(?:\/|$)/.test(pathname)) {
      return "../claimagent-v4-single/api/health";
    }
    return "../claimagent-v4-single/api/health";
  }

  function resolveSingleChatBase(pathname = location.pathname) {
    if (/^\/demos\/claimagent(?:-v4-injury)?\/chat(?:\/|$)/.test(pathname)) {
      return "../../chat-v4-single/";
    }
    if (/^\/demos\/(?:chat-v4-single|claimagent-v4-single\/chat)(?:\/|$)/.test(pathname)) {
      return "";
    }
    return "../chat-v4-single/";
  }

  function resolveInjuryHealthUrl(pathname = location.pathname) {
    if (/^\/demos\/claimagent(?:-v4-(?:single|injury))?\/chat(?:\/|$)/.test(pathname)) {
      return "../../claimagent-v4-injury/api/health";
    }
    return "../claimagent-v4-injury/api/health";
  }

  function resolveInjuryChatBase(pathname = location.pathname) {
    if (/^\/demos\/claimagent(?:-v4-single)?\/chat(?:\/|$)/.test(pathname)) {
      return "../../chat-v4-injury/";
    }
    if (/^\/demos\/(?:chat-v4-injury|claimagent-v4-injury\/chat)(?:\/|$)/.test(pathname)) {
      return "";
    }
    return "../chat-v4-injury/";
  }

  function resolveMainChatBase(pathname = location.pathname) {
    if (/^\/demos\/claimagent-v4-(?:single|injury)\/chat(?:\/|$)/.test(pathname)) {
      return "../../claimagent/chat/";
    }
    if (/^\/demos\/chat-v4-(?:single|injury)(?:\/|$)/.test(pathname)) {
      return "../chat/";
    }
    return "";
  }

  function adaptInstanceCopyAndLinks({ isSingleCase, singleCasePackId, managerEnabled }) {
    const mainChatBase = resolveMainChatBase();
    if (managerEnabled === false && mainChatBase) {
      for (const anchor of document.querySelectorAll("a[data-manager-hub-link]")) {
        anchor.setAttribute("href", mainChatBase + (anchor.dataset.managerHubLink || ""));
      }
      const managerKicker = document.querySelector("[data-manager-card-kicker]");
      if (managerKicker) managerKicker.textContent = "管理端 · 跨服跳转至 8790 常驻管理总控";
    }

    const singleStrip = document.querySelector('[data-isolated-strip="single"]');
    const injuryStrip = document.querySelector('[data-isolated-strip="injury"]');
    singleStrip?.classList.remove("is-current-instance");
    injuryStrip?.classList.remove("is-current-instance");

    const seatKicker = document.querySelector("[data-seat-card-kicker]");
    const seatTitle = document.querySelector("[data-seat-card-title]");
    const seatDesc = document.querySelector("[data-seat-card-desc]");
    const seatMainLink = document.querySelector("[data-seat-card-main-link]");
    const mainSeatSubLink = document.querySelector("[data-main-seat-link]");

    if (isSingleCase && singleCasePackId === "11") {
      injuryStrip?.classList.add("is-current-instance");
      const tag = document.querySelector("[data-injury-tag]");
      const title = document.querySelector("[data-injury-title]");
      if (tag) tag.textContent = "当前专服 · 11 组双方涉人伤 18 步";
      if (title) title.textContent = "V4 双方涉人伤单案 18 步实操（当前实例 · 8792）";
      if (seatKicker) seatKicker.textContent = "客户端 / 专属理赔管家端 · 涉人伤单案 18 步专服（8792 · 11 组）";
      if (seatTitle) seatTitle.textContent = "我的服务群（11 组双方涉人伤 18 步）";
      if (seatDesc) seatDesc.textContent = "当前服务物理隔离于十组常驻服务，承载 11 组双方事故涉第三者人伤 18 步实操、安安（AI 理赔管家）有据直答与伤情核验回执。";
      if (seatMainLink) seatMainLink.textContent = "进入 11 组涉人伤 18 步办理端";
      if (mainSeatSubLink && mainChatBase) {
        mainSeatSubLink.setAttribute("href", mainChatBase + "v3.html");
        mainSeatSubLink.hidden = false;
      }
    } else if (isSingleCase && singleCasePackId === "02") {
      singleStrip?.classList.add("is-current-instance");
      const tag = document.querySelector("[data-single-tag]");
      const title = document.querySelector("[data-single-title]");
      if (tag) tag.textContent = "当前专服 · 02 组单案 26 步";
      if (title) title.textContent = "V4 单案 26 步实操（当前实例 · 8791）";
      if (seatKicker) seatKicker.textContent = "客户端 / 专属理赔管家端 · 单案 26 步专服（8791 · 02 组）";
      if (seatTitle) seatTitle.textContent = "我的服务群（02 组单案 26 步）";
      if (seatDesc) seatDesc.textContent = "当前服务物理隔离于十组常驻服务，承载 02 组单方无人伤 26 步实操、安安（AI 理赔管家）有据直答与双证回执。";
      if (seatMainLink) seatMainLink.textContent = "进入 02 组单案 26 步办理端";
      if (mainSeatSubLink && mainChatBase) {
        mainSeatSubLink.setAttribute("href", mainChatBase + "v3.html");
        mainSeatSubLink.hidden = false;
      }
    } else if (mainSeatSubLink) {
      mainSeatSubLink.removeAttribute("href");
      mainSeatSubLink.hidden = true;
    }
  }

  async function probeRoleAndServices() {
    const revision = ++probeRevision;
    const statusPill = document.querySelector("#hub-status");
    const banner = document.querySelector("#role-banner");
    const bannerTitle = document.querySelector("#role-banner-title");
    const bannerDesc = document.querySelector("#role-banner-desc");
    const bannerCta = document.querySelector("#role-banner-cta");
    if (!statusPill) {
      void probeJson("api/health").then(healthRes => {
        syncPlanLinks(healthRes);
        if (!movieSynced) {
          movieSynced = true;
          syncMovieCard(healthRes);
        }
      });
      return;
    }

    const emptyRes = { ok: false, status: 0, data: null };
    const [currentHealth, singleHealth, injuryHealth, capRes] = await Promise.all([
      probeJson("api/health"),
      probeJson(resolveSingleHealthUrl()),
      probeJson(resolveInjuryHealthUrl()),
      probeJson("api/v3/quality?view=capabilities"),
    ]);
    syncPlanLinks(currentHealth);
    if (!movieSynced) {
      movieSynced = true;
      syncMovieCard(currentHealth);
    }

    const caps = capRes.ok && capRes.data?.ok === true && capRes.data?.authenticated === true &&
      capRes.data?.capabilities && typeof capRes.data.capabilities === "object"
      ? capRes.data.capabilities
      : null;

    let scopeRes = emptyRes;
    let managerRes = emptyRes;
    let liveStageRes = emptyRes;
    let roomsRes = emptyRes;

    const healthData = currentHealth.ok ? currentHealth.data : null;
    let isManager = false;
    let isObserver = false;
    let isLiveStage = false;
    let isSeat = false;
    let isSingleCase = healthData?.singleCaseRehearsal === true;
    let singleCasePackId = typeof healthData?.singleCasePackId === "string" && healthData.singleCasePackId
      ? healthData.singleCasePackId
      : null;

    if (caps) {
      isManager = caps.manager === true;
      isObserver = caps.observer === true;
      isLiveStage = caps.liveStage === true;
      isSeat = caps.seat === true;
      if (typeof caps.singleCaseRehearsal === "boolean") isSingleCase = caps.singleCaseRehearsal;
      if (typeof caps.singleCasePackId === "string" && caps.singleCasePackId) singleCasePackId = caps.singleCasePackId;
      else if (caps.singleCasePackId === null) singleCasePackId = null;
      if (isSeat && !isManager && !isObserver) {
        roomsRes = await probeJson("api/v3/rooms");
      }
    } else if (capRes.status === 400 || capRes.status === 404 || (capRes.ok && !caps)) {
      // 旧版后端尚无 view=capabilities 时平滑降级，优先按 /api/health 实例能力跳过已关闭接口的盲探。
      const shouldProbeScope = healthData?.mirrorEnabled !== false;
      const shouldProbeManager = healthData?.managerEnabled !== false;
      [scopeRes, managerRes] = await Promise.all([
        shouldProbeScope ? probeJson("api/v3/quality?view=scope") : Promise.resolve(emptyRes),
        shouldProbeManager ? probeJson("api/v3/quality?view=manager") : Promise.resolve(emptyRes),
      ]);
      isObserver = scopeRes.ok;
      isManager = managerRes.ok;
      if (!isObserver && !isManager && isSingleCase && healthData?.liveStageEnabled === true) {
        liveStageRes = await probeJson("api/v4/live-stage/sessions");
        isLiveStage = liveStageRes.ok;
      }
      if (!isObserver && !isManager && !isLiveStage) {
        roomsRes = await probeJson("api/v3/rooms");
        isSeat = roomsRes.ok;
      }
    }

    if (revision !== probeRevision || (viewer && document.hidden)) return;
    adaptInstanceCopyAndLinks({
      isSingleCase,
      singleCasePackId,
      managerEnabled: healthData?.managerEnabled,
    });
    const liveStageAllowed = caps ? isLiveStage : true;
    const singleOnline = (singleHealth.ok && singleHealth.data?.ok === true) ||
      (isSingleCase && singleCasePackId === "02" && currentHealth.ok && healthData?.ok === true);
    const injuryOnline = (injuryHealth.ok && injuryHealth.data?.ok === true) ||
      (isSingleCase && singleCasePackId === "11" && currentHealth.ok && healthData?.ok === true);
    const singleBase = resolveSingleChatBase();
    const injuryBase = resolveInjuryChatBase();

    for (const anchor of document.querySelectorAll("[data-live-stage-link]")) {
      if ("singlePath" in anchor.dataset || "injuryPath" in anchor.dataset) continue;
      anchor.hidden = !liveStageAllowed;
    }
    for (const node of document.querySelectorAll("[data-live-stage-unavailable]")) {
      node.hidden = liveStageAllowed;
    }

    for (const anchor of document.querySelectorAll("[data-single-path]")) {
      const requiresLiveStage = "liveStageLink" in anchor.dataset;
      const isDuplicateSelfSeat = isSingleCase && singleCasePackId === "02" &&
        anchor.classList?.contains?.("card-sub-link") && anchor.dataset.singlePath === "v3.html";
      const visible = singleOnline && (!requiresLiveStage || liveStageAllowed) && !isDuplicateSelfSeat;
      if (visible) {
        anchor.setAttribute("href", singleBase + (anchor.dataset.singlePath || ""));
        anchor.hidden = false;
      } else {
        anchor.removeAttribute("href");
        anchor.hidden = true;
      }
    }
    for (const node of document.querySelectorAll("[data-single-offline]")) {
      node.hidden = singleOnline;
    }
    for (const badge of document.querySelectorAll("[data-single-online-badge]")) {
      badge.textContent = singleOnline
        ? (isSingleCase && singleCasePackId === "02" ? "8791 单案专服在线 · 当前实例" : "8791 单案专服在线 · 推荐演示")
        : "8791 单案专服按需启停";
    }

    for (const anchor of document.querySelectorAll("[data-injury-path]")) {
      const requiresLiveStage = "liveStageLink" in anchor.dataset;
      const isDuplicateSelfSeat = isSingleCase && singleCasePackId === "11" &&
        anchor.classList?.contains?.("card-sub-link") && anchor.dataset.injuryPath === "v3.html";
      const visible = injuryOnline && (!requiresLiveStage || liveStageAllowed) && !isDuplicateSelfSeat;
      if (visible) {
        anchor.setAttribute("href", injuryBase + (anchor.dataset.injuryPath || ""));
        anchor.hidden = false;
      } else {
        anchor.removeAttribute("href");
        anchor.hidden = true;
      }
    }
    for (const node of document.querySelectorAll("[data-injury-offline]")) {
      node.hidden = injuryOnline;
    }
    for (const badge of document.querySelectorAll("[data-injury-online-badge]")) {
      badge.textContent = injuryOnline
        ? (isSingleCase && singleCasePackId === "11" ? "8792 涉人伤专服在线 · 当前实例" : "8792 涉人伤专服在线 · 推荐演示")
        : "8792 涉人伤专服按需启停";
    }

    const v5Accessible = caps ? isObserver : (scopeRes.ok && Array.isArray(scopeRes.data?.packs));
    for (const anchor of document.querySelectorAll("[data-v5-link]")) {
      anchor.hidden = !v5Accessible;
    }
    for (const node of document.querySelectorAll("[data-v5-unavailable]")) {
      node.hidden = v5Accessible;
    }

    for (const roleKey of ["seat", "manager", "mirror"]) {
      document.querySelector(`[data-role-card="${roleKey}"]`)?.classList.remove("is-recommended");
    }

    const parts = [];
    if (currentHealth.ok) parts.push("当前场次在线");
    else parts.push("当前场次待核实");
    if (singleOnline) parts.push("单案服在线");
    else parts.push("单案服按需启停");
    if (injuryOnline) parts.push("人伤服在线");

    if (isObserver || isManager) {
      parts.push(isObserver ? "管理/观察席" : "管理席");
      statusPill.classList.add("is-ready");
      if (isManager) {
        document.querySelector('[data-role-card="manager"]')?.classList.add("is-recommended");
      }
      if (isObserver || isLiveStage) {
        document.querySelector('[data-role-card="mirror"]')?.classList.add("is-recommended");
      }
      if (banner && bannerTitle && bannerDesc && bannerCta) {
        bannerTitle.textContent = isObserver
          ? "已识别为管理 / 只读观察席"
          : "已识别为管理席";
        bannerDesc.textContent = isObserver && isManager
          ? "可直接打开三端同案镜像或管理总控工作台，办理席与观察席物理隔离。"
          : isObserver
            ? "可直接打开 V5 同案观察或三端同案镜像，办理席与观察席物理隔离。"
            : "可直接进入实时管理看板或管理总控工作台，办理席与管理席物理隔离。";
        bannerCta.textContent = isManager ? "打开管理总控工作台 →" : "打开 V5 同案观察 →";
        bannerCta.href = isManager ? "manager-workspace.html" : "v5-show.html";
        banner.hidden = false;
      }
    } else if (isLiveStage) {
      parts.push(isSingleCase ? "单案观察/投屏席" : "观察/投屏席");
      statusPill.classList.add("is-ready");
      document.querySelector('[data-role-card="mirror"]')?.classList.add("is-recommended");
      if (banner && bannerTitle && bannerDesc && bannerCta) {
        const isInjurySingle = isSingleCase && singleCasePackId === "11";
        bannerTitle.textContent = isInjurySingle
          ? "已识别为人伤只读观察 / 投屏席"
          : isSingleCase
            ? "已识别为单案只读观察 / 投屏席"
            : "已识别为只读观察 / 投屏席";
        bannerDesc.textContent = isInjurySingle
          ? "可直接打开人伤三端同案镜像大屏，办理席与观察席物理隔离。"
          : isSingleCase
            ? "可直接打开单案三端同案镜像大屏，办理席与观察席物理隔离。"
            : "可直接打开三端同案镜像大屏，办理席与观察席物理隔离。";
        bannerCta.textContent = isInjurySingle ? "打开人伤三端镜像 →" : "打开三端同案镜像 →";
        bannerCta.href = singleCasePackId
          ? ("v4-live-stage.html?pack=" + encodeURIComponent(singleCasePackId))
          : "v4-live-stage.html";
        banner.hidden = false;
      }
    } else if (isSeat) {
      parts.push("办理席");
      statusPill.classList.add("is-ready");
      document.querySelector('[data-role-card="seat"]')?.classList.add("is-recommended");
      if (banner && bannerTitle && bannerDesc && bannerCta) {
        bannerTitle.textContent = "已识别为客户 / 专属理赔管家办理席";
        bannerDesc.textContent = "可直达我的服务群继续办案、核对安安（AI 理赔管家）建议与双证回执。";
        bannerCta.textContent = "进入我的服务群 →";
        bannerCta.href = "v3.html";
        banner.hidden = false;
      }
    } else {
      statusPill.classList.remove("is-ready");
      if (banner) banner.hidden = true;
    }
    statusPill.textContent = parts.join(" · ");
    if (viewer) {
      const rooms = roomsRes.data?.rooms;
      const roles = new Set(Array.isArray(rooms) ? rooms.map(row => row.role) : []);
      const role = isManager ? "manager" : (isObserver || isLiveStage) ? "observer" : isSeat
        ? (roomsRes.data?.singleCase?.role ?? (roles.size === 1 ? roles.values().next().value : "participant"))
        : undefined;
      const rejected = [roomsRes, scopeRes, managerRes, liveStageRes];
      const status = role ? "ready" : caps ? "unassigned" : capRes.status === 401 ? "unauthenticated" :
        (roomsRes.ok || rejected.some(result => result.status === 403) ? "unassigned" :
          rejected.some(result => result.status === 401) ? "unauthenticated" : "unavailable");
      const singleCaseScope = roomsRes.data?.singleCase ?? (isSingleCase ? { packId: singleCasePackId || undefined } : undefined);
      const fallbackPackId = Array.isArray(rooms) && rooms.length === 1 ? rooms[0]?.packId : (singleCasePackId || undefined);
      void viewer.then(({ identity, formatSeatScope }) => {
        const scope = formatSeatScope({ singleCase: singleCaseScope, packId: fallbackPackId });
        if (revision === probeRevision && !document.hidden) identity.update({ role, scope, status });
      });
    }
  }

  resolveClaimagentBase();
  const winTarget = typeof window !== "undefined" ? window : globalThis;
  const handleHiddenOrPageHide = () => {
    ++probeRevision;
    clearCapabilitiesCache();
    if (viewer) {
      void viewer.then(({ identity }) => identity.clear());
    }
  };
  document.addEventListener?.("visibilitychange", () => {
    if (document.hidden) handleHiddenOrPageHide();
    else void probeRoleAndServices();
  });
  winTarget.addEventListener?.("pagehide", handleHiddenOrPageHide);
  winTarget.addEventListener?.("pageshow", event => {
    if (event?.persisted) {
      clearCapabilitiesCache();
      void probeRoleAndServices();
    }
  });
  void probeRoleAndServices();
}
