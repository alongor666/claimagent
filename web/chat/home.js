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
    const [currentHealth, singleHealth, capRes] = await Promise.all([
      probeJson("api/health"),
      probeJson(resolveSingleHealthUrl()),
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

    if (viewer && (document.hidden || revision !== probeRevision)) return;
    const singleOnline = singleHealth.ok && singleHealth.data?.ok === true;
    const singleBase = resolveSingleChatBase();
    for (const anchor of document.querySelectorAll("[data-single-path]")) {
      if (singleOnline) {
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
      badge.textContent = singleOnline ? "8791 单案专服在线 · 推荐演示" : "8791 单案专服按需启停";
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
        bannerTitle.textContent = isSingleCase
          ? "已识别为单案只读观察 / 投屏席"
          : "已识别为只读观察 / 投屏席";
        bannerDesc.textContent = isSingleCase
          ? "可直接打开单案三端同案镜像大屏，办理席与观察席物理隔离。"
          : "可直接打开三端同案镜像大屏，办理席与观察席物理隔离。";
        bannerCta.textContent = "打开三端同案镜像 →";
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
  if (viewer) {
    const clearViewer = () => { ++probeRevision; void viewer.then(({ identity }) => identity.clear()); };
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clearViewer();
      else void probeRoleAndServices();
    });
    window.addEventListener("pagehide", clearViewer);
    window.addEventListener("pageshow", event => { if (event.persisted) void probeRoleAndServices(); });
  }
  void probeRoleAndServices();
}
