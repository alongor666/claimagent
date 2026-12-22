// ⌘K 导演控制台（ADR 0036）：零写库规则实验舱 + 0–30h 模拟时钟与不可隐藏水印 + 三服预探测 + 投影暗场切换。

/** 纯确定性规则对照（与 src/rules/engine.ts 阈值严格一致，零写库）。 */
export function evaluateDryRunRule({ amount = 4999, approved = true, photoAuthentic = true, samePerson = false, hours = 0 } = {}) {
  const numAmount = Math.max(0, Number(amount) || 0);
  const numHours = Math.max(0, Math.min(30, Number(hours) || 0));

  const routing = numAmount >= 10000
    ? { track: "major", trackLabel: "重案处理", ruleId: "R5_MAJOR_CASE" }
    : numAmount > 5000
      ? { track: "onsite", trackLabel: "现场查勘", ruleId: "D9_FORCED_ONSITE" }
      : { track: "self_service", trackLabel: "自助查勘", ruleId: "D9_SELF_SERVICE" };

  const assessment = approved
    ? { effect: "allow", label: "允许出单", ruleId: "R4_ASSESSMENT_LOCK" }
    : { effect: "deny", label: "拦截出单（须核损通过）", ruleId: "R4_ASSESSMENT_LOCK" };

  const photo = photoAuthentic
    ? { effect: "allow", label: "影像真实有效", ruleId: "R8_IMAGE_SOURCE" }
    : { effect: "deny", label: "拦截并要求重拍", ruleId: "R8_IMAGE_SOURCE" };

  const acceptance = samePerson
    ? { effect: "deny", label: "拦截（验收人不得与定损人相同）", ruleId: "R3_ACCEPTANCE_SEPARATION" }
    : { effect: "allow", label: "回避校验通过", ruleId: "R3_ACCEPTANCE_SEPARATION" };

  const fuseLevel = numHours > 24 ? "L3" : numHours >= 18 ? "L2" : numHours >= 3 ? "L1" : "none";
  const fuseLabel = { none: "正常时效", L1: "一级预警（3h）", L2: "二级升级（18h）", L3: "三级熔断（>24h）" }[fuseLevel];

  return {
    amount: numAmount,
    hours: numHours,
    ...routing,
    assessment,
    photo,
    acceptance,
    fuseLevel,
    fuseLabel,
    simulatedWatermark: numHours > 0,
  };
}

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

export const WORKBUDDY_CMD = "node scripts/demo-v4-single-case.mjs --target local --mode both --pace demo";
export const RESET_8791_CMD = "sudo /opt/claimagent-v4-single/ops/reset.sh --clean";
export const SIM_CLOCK_EVENT = "claimagent:sim-clock";

function emitSimClock(out) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function" || typeof CustomEvent !== "function") {
    return;
  }
  window.dispatchEvent(new CustomEvent(SIM_CLOCK_EVENT, {
    detail: {
      hours: out.hours,
      fuseLevel: out.fuseLevel,
      fuseLabel: out.fuseLabel,
      simulated: out.simulatedWatermark,
    },
  }));
}

function buildSimBannerText(out) {
  return `[模拟推进 +${out.hours}h · ${out.fuseLevel === "none" ? "正常" : out.fuseLevel} ${out.fuseLabel} · 仅供规则演示，不计入真实考核]`;
}

export function resolveProbeTargets(pathname = location.pathname) {
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/chat(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "../../claimagent/api/health"],
      ["单案 26 步（8791）", "../../claimagent-v4-single/api/health"],
      ["双方涉人伤 18 步（8792）", "../../claimagent-v4-injury/api/health"],
    ];
  }
  if (/^\/demos\/chat-v4-(?:single|injury)(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "../claimagent/api/health"],
      ["单案 26 步（8791）", "../claimagent-v4-single/api/health"],
      ["双方涉人伤 18 步（8792）", "../claimagent-v4-injury/api/health"],
    ];
  }
  if (/^\/demos\/claimagent\/chat(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "api/health"],
      ["单案 26 步（8791）", "../../claimagent-v4-single/api/health"],
      ["双方涉人伤 18 步（8792）", "../../claimagent-v4-injury/api/health"],
    ];
  }
  if (/^\/demos\/chat(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "/demos/chat/api/health"],
      ["单案 26 步（8791）", "/demos/claimagent-v4-single/api/health"],
      ["双方涉人伤 18 步（8792）", "/demos/claimagent-v4-injury/api/health"],
    ];
  }
  return [
    ["十组多案（8790）", "api/health"],
    ["单案 26 步（8791）", "/demos/claimagent-v4-single/api/health"],
    ["双方涉人伤 18 步（8792）", "/demos/claimagent-v4-injury/api/health"],
  ];
}

export function resolveSingleChatBase(pathname = location.pathname, variant = "single") {
  const slug = variant === "injury" ? "v4-injury" : "v4-single";
  const sameMount = variant === "injury"
    ? /^\/demos\/(?:chat-v4-injury|claimagent-v4-injury\/chat)(?:\/|$)/
    : /^\/demos\/(?:chat-v4-single|claimagent-v4-single\/chat)(?:\/|$)/;
  if (sameMount.test(pathname)) {
    return "";
  }
  if (/^\/demos\/claimagent(?:-v4-(?:single|injury))?\/chat(?:\/|$)/.test(pathname)) {
    return `../../chat-${slug}/`;
  }
  return `../chat-${slug}/`;
}

export function mountDirectorConsole({ readOnlyStage = false, ruleLabContainer } = {}) {
  const trigger = make("button", "director-trigger", "⌘K 导演台");
  trigger.type = "button";
  trigger.dataset.directorTrigger = "";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");

  const dialog = make("dialog", "director-console");
  dialog.id = "director-console";
  dialog.setAttribute("aria-label", "导演控制台");
  const head = make("header", "director-console__head");
  const closeBtn = make("button", "director-btn", "关闭");
  closeBtn.type = "button";
  closeBtn.onclick = () => dialog.close();
  head.append(make("h2", "", "⌘K 导演控制台 · 零写库沙盒"), closeBtn);

  const simBanner = make("div", "director-sim-banner");
  simBanner.dataset.directorSimBanner = "";
  simBanner.setAttribute("role", "status");
  simBanner.hidden = true;

  const tabDefs = [
    { id: "rules", label: "规则对照实验室" },
    { id: "clock", label: "0–30h 模拟时钟" },
    { id: "session", label: "场次与录屏衔接" },
  ];
  const tabList = make("div", "director-tabs");
  tabList.setAttribute("role", "tablist");
  tabList.setAttribute("aria-label", "导演控制台页签");

  const body = make("div", "director-console__body");
  const panels = new Map();
  const tabButtons = new Map();
  let activeTab = "rules";

  function selectTab(tabId, focusTab = false) {
    if (!panels.has(tabId)) return;
    activeTab = tabId;
    for (const def of tabDefs) {
      const selected = def.id === tabId;
      const btn = tabButtons.get(def.id);
      const panel = panels.get(def.id);
      btn.setAttribute("aria-selected", String(selected));
      btn.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
      if (selected && focusTab && typeof btn.focus === "function") {
        btn.focus();
      }
    }
  }

  for (const def of tabDefs) {
    const tabBtn = make("button", "director-tab", def.label);
    tabBtn.type = "button";
    tabBtn.id = `director-tab-${def.id}`;
    tabBtn.dataset.directorTab = def.id;
    tabBtn.setAttribute("role", "tab");
    tabBtn.setAttribute("aria-controls", `director-panel-${def.id}`);
    tabBtn.setAttribute("aria-selected", String(def.id === activeTab));
    tabBtn.tabIndex = def.id === activeTab ? 0 : -1;
    tabBtn.onclick = () => selectTab(def.id);

    const panel = make("section", "director-panel");
    panel.id = `director-panel-${def.id}`;
    panel.dataset.directorPanel = def.id;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tabBtn.id);
    panel.hidden = def.id !== activeTab;

    tabButtons.set(def.id, tabBtn);
    panels.set(def.id, panel);
    tabList.append(tabBtn);
    body.append(panel);
  }

  tabList.addEventListener("keydown", event => {
    const idx = tabDefs.findIndex(def => def.id === activeTab);
    if (idx < 0) return;
    let nextIdx = idx;
    if (event.key === "ArrowRight") nextIdx = (idx + 1) % tabDefs.length;
    else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + tabDefs.length) % tabDefs.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = tabDefs.length - 1;
    else return;
    event.preventDefault();
    selectTab(tabDefs[nextIdx].id, true);
  });

  // 1. 规则对照实验室
  const ruleCard = make("section", "director-card");
  ruleCard.append(make("h3", "", "规则实验舱（Dry-run 零写库）"));
  let state = { amount: 4999, approved: true, photoAuthentic: true, samePerson: false, hours: 0 };
  let lastHours = 0;

  const amountHead = make("div", "director-amount-head");
  const amountValue = make("output", "director-amount-value", `${state.amount.toLocaleString("zh-CN")} 元`);
  amountValue.dataset.ruleAmountValue = "";
  amountHead.append(make("span", "", "定损金额连续滑块（1,000–15,000 元）"), amountValue);

  const amountSlider = make("input", "director-slider");
  amountSlider.type = "range";
  amountSlider.min = "1000";
  amountSlider.max = "15000";
  amountSlider.step = "1";
  amountSlider.value = String(state.amount);
  amountSlider.setAttribute("aria-label", "模拟定损金额");
  amountSlider.dataset.ruleAmountSlider = "";
  amountSlider.oninput = () => {
    state.amount = Math.max(1000, Math.min(15000, Number(amountSlider.value) || 1000));
    refreshDryRun();
  };

  const amountRow = make("div", "director-row");
  const amountButtons = [4999, 5000, 5001, 10000].map(value => {
    const btn = make("button", "director-btn", `${value.toLocaleString("zh-CN")} 元`);
    btn.type = "button";
    btn.dataset.ruleAmount = String(value);
    btn.setAttribute("aria-pressed", String(state.amount === value));
    btn.onclick = () => {
      state.amount = value;
      amountSlider.value = String(value);
      refreshDryRun();
    };
    amountRow.append(btn);
    return btn;
  });

  const toggleRow = make("div", "director-row");
  const r4Check = make("input");
  r4Check.type = "checkbox";
  r4Check.checked = true;
  r4Check.dataset.ruleToggle = "r4";
  r4Check.onchange = () => { state.approved = r4Check.checked; refreshDryRun(); };
  const r4Label = make("label", "director-check");
  r4Label.append(r4Check, "R4 核损已通过");

  const r8Check = make("input");
  r8Check.type = "checkbox";
  r8Check.checked = true;
  r8Check.dataset.ruleToggle = "r8";
  r8Check.onchange = () => { state.photoAuthentic = r8Check.checked; refreshDryRun(); };
  const r8Label = make("label", "director-check");
  r8Label.append(r8Check, "R8 影像真实有效");

  const r3Check = make("input");
  r3Check.type = "checkbox";
  r3Check.checked = false;
  r3Check.dataset.ruleToggle = "r3";
  r3Check.onchange = () => { state.samePerson = r3Check.checked; refreshDryRun(); };
  const r3Label = make("label", "director-check");
  r3Label.append(r3Check, "R3 同人自验（违背回避）");
  toggleRow.append(r4Label, r8Label, r3Label);

  const resultBox = make("div", "director-result");
  resultBox.dataset.directorRuleResult = "";
  ruleCard.append(amountHead, amountSlider, amountRow, toggleRow, resultBox);
  if (!readOnlyStage && ruleLabContainer) {
    ruleCard.append(ruleLabContainer);
  }
  panels.get("rules").append(ruleCard);

  // 2. 0–30h 模拟时钟与不可隐藏水印 + ADR 0035 复位说明
  const clockCard = make("section", "director-card");
  clockCard.append(make("h3", "", "0–30 小时模拟时钟与三级熔断"));
  const slider = make("input", "director-slider");
  slider.type = "range";
  slider.min = "0";
  slider.max = "30";
  slider.step = "1";
  slider.value = "0";
  slider.setAttribute("aria-label", "模拟推进小时数");
  slider.dataset.directorClock = "";
  const fuseLine = make("p", "director-muted");
  const clockResetBtn = make("button", "director-btn", "恢复 0 小时（正常）");
  clockResetBtn.type = "button";
  clockResetBtn.dataset.directorClockReset = "";
  clockResetBtn.onclick = () => {
    state.hours = 0;
    slider.value = "0";
    refreshDryRun();
  };
  const clockActionRow = make("div", "director-row");
  clockActionRow.append(clockResetBtn);

  const watermark = make("div", "sim-watermark");
  watermark.dataset.simWatermark = "";
  watermark.hidden = true;
  watermark.setAttribute("role", "status");
  slider.oninput = () => {
    state.hours = Number(slider.value);
    refreshDryRun();
  };
  clockCard.append(
    slider,
    fuseLine,
    clockActionRow,
    make("p", "director-muted", "推进 > 0h 时页面顶部与弹窗内同步挂载不可隐藏琥珀色 [模拟推进] 水印，并纯前端联动三端视图；归零后复原，不写库、不污染真实考核。"),
  );

  const resetInfoCard = make("section", "director-card director-card--readonly");
  resetInfoCard.append(make("h3", "", "单案隔离服（8791）复位说明（只读）"));
  resetInfoCard.append(make("p", "director-muted", `单案隔离服（8791）复位至待报案初态须经运维脚本 ${RESET_8791_CMD} 执行，公网不暴露删库接口。`));
  const copyResetBtn = make("button", "director-btn", "复制 8791 复位命令");
  copyResetBtn.type = "button";
  copyResetBtn.dataset.directorCopyReset = "";
  const resetCode = make("code", "director-code", RESET_8791_CMD);
  copyResetBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(RESET_8791_CMD);
      copyResetBtn.textContent = "已复制复位命令";
    } catch {
      copyResetBtn.textContent = "请手动复制下方命令";
    }
  };
  const resetRow = make("div", "director-row");
  resetRow.append(copyResetBtn, resetCode);
  resetInfoCard.append(resetRow);
  panels.get("clock").append(clockCard, resetInfoCard);

  function refreshDryRun() {
    const out = evaluateDryRunRule(state);
    amountValue.textContent = `${out.amount.toLocaleString("zh-CN")} 元`;
    if (amountSlider.value !== String(out.amount)) {
      amountSlider.value = String(out.amount);
    }
    for (const btn of amountButtons) {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.ruleAmount) === out.amount));
    }
    resultBox.replaceChildren(
      make("div", "", `路径：${out.trackLabel}（${out.ruleId}）`),
      make("div", "", `出单：${out.assessment.label}（${out.assessment.ruleId}）`),
      make("div", "", `影像：${out.photo.label}（${out.photo.ruleId}）`),
      make("div", "", `回避：${out.acceptance.label}（${out.acceptance.ruleId}）`),
    );
    const badge = make("span", `director-fuse director-fuse--${out.fuseLevel}`, `${out.fuseLevel} · ${out.fuseLabel}`);
    fuseLine.replaceChildren(`模拟推进 +${out.hours} 小时 · `, badge);
    clockResetBtn.disabled = out.hours === 0;
    const bannerText = out.simulatedWatermark ? buildSimBannerText(out) : "";
    watermark.hidden = !out.simulatedWatermark;
    simBanner.hidden = !out.simulatedWatermark;
    watermark.textContent = bannerText;
    simBanner.textContent = bannerText;
    if (out.hours !== lastHours) {
      lastHours = out.hours;
      emitSimClock(out);
    }
  }
  refreshDryRun();

  // 3. 场次与录屏衔接（三服按需 GET 预探测 + 暗场切换 + WorkBuddy 命令）
  const probeCard = make("section", "director-card");
  probeCard.append(make("h3", "", "三服场次预探测（8790 / 8791 / 8792，仅按需 GET）"));
  const probeBtn = make("button", "director-btn", "探测可用场次");
  probeBtn.type = "button";
  const probeList = make("ul", "director-probe-list");
  probeBtn.onclick = async () => {
    probeBtn.disabled = true;
    probeList.replaceChildren();
    const targets = resolveProbeTargets();
    const singleChatBase = resolveSingleChatBase(location.pathname, "single");
    const injuryChatBase = resolveSingleChatBase(location.pathname, "injury");
    for (const [label, url] of targets) {
      const item = make("li", "");
      try {
        const res = await fetch(url, { cache: "no-store", credentials: "same-origin", redirect: "manual", signal: AbortSignal.timeout(2500) });
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        let healthy = false;
        if (res.ok && ct.includes("application/json")) {
          const data = await res.json().catch(() => null);
          healthy = data?.ok === true;
        }
        const isIsolated = url.includes("claimagent-v4-single") || url.includes("claimagent-v4-injury");
        const status = healthy
          ? "在线可用"
          : res.ok
            ? "响应异常"
            : res.status === 401 || res.status === 403
              ? "需授权/无权限"
              : isIsolated && [404, 502, 503].includes(res.status)
                ? "按需启停（当前未开启）"
                : `状态 ${res.status}`;
        item.textContent = `${label}：${status}`;
        if (healthy && isIsolated) {
          const isInjury = url.includes("claimagent-v4-injury");
          const targetBase = isInjury ? injuryChatBase : singleChatBase;
          const packId = isInjury ? "11" : "02";
          const links = make("span", "director-probe-links");
          const deskLink = make("a", "director-probe-link", "办理端");
          deskLink.href = `${targetBase}v3.html`;
          const stageLink = make("a", "director-probe-link", "超管投屏");
          stageLink.href = `${targetBase}v4-live-stage.html?pack=${packId}`;
          links.append(deskLink, stageLink);
          item.append(links);
        }
      } catch {
        item.textContent = `${label}：离线或未挂载`;
      }
      probeList.append(item);
    }
    probeBtn.disabled = false;
  };
  const probeRow = make("div", "director-row");
  probeRow.append(probeBtn);
  probeCard.append(probeRow, probeList);

  const stageCard = make("section", "director-card");
  stageCard.append(make("h3", "", "投影外观与自动录屏"));
  const darkBtn = make("button", "director-btn", "切换投影暗场");
  darkBtn.type = "button";
  darkBtn.dataset.directorDarkToggle = "";
  const syncDark = () => darkBtn.setAttribute("aria-pressed", String(document.documentElement.classList.contains("theme-dark")));
  syncDark();
  darkBtn.onclick = () => {
    document.documentElement.classList.toggle("theme-dark");
    syncDark();
  };
  const Observer = typeof MutationObserver === "function" ? MutationObserver : null;
  let themeObserver = null;
  if (Observer && document.documentElement) {
    themeObserver = new Observer(() => syncDark());
    if (typeof themeObserver.observe === "function") {
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    }
  }
  const copyBtn = make("button", "director-btn", "复制 WorkBuddy 录屏命令");
  copyBtn.type = "button";
  const copyHint = make("code", "director-code", WORKBUDDY_CMD);
  copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(WORKBUDDY_CMD);
      copyBtn.textContent = "已复制命令";
    } catch {
      copyBtn.textContent = "请手动复制下方命令";
    }
  };
  const actionRow = make("div", "director-row");
  actionRow.append(darkBtn, copyBtn);
  stageCard.append(actionRow, copyHint);
  panels.get("session").append(probeCard, stageCard);

  dialog.append(head, simBanner, tabList, body);
  document.body.append(watermark, trigger, dialog);

  const openConsole = () => {
    if (!dialog.open) {
      syncDark();
      dialog.showModal();
      trigger.setAttribute("aria-expanded", "true");
    }
  };
  dialog.addEventListener("close", () => trigger.setAttribute("aria-expanded", "false"));
  dialog.addEventListener("click", event => {
    if (event.target !== dialog || typeof dialog.getBoundingClientRect !== "function") return;
    if (typeof event.clientX !== "number" || typeof event.clientY !== "number") return;
    const rect = dialog.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
      dialog.close();
    }
  });
  trigger.addEventListener("click", event => {
    event.stopPropagation();
    openConsole();
  });
  const onKeyDown = event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) dialog.close();
      else openConsole();
    }
  };
  document.addEventListener("keydown", onKeyDown);

  return {
    open: openConsole,
    close: () => dialog.close(),
    selectTab,
    destroy() {
      document.removeEventListener("keydown", onKeyDown);
      themeObserver?.disconnect?.();
      if (state.hours > 0) {
        state.hours = 0;
        lastHours = 0;
        emitSimClock(evaluateDryRunRule(state));
      }
      watermark.remove();
      trigger.remove();
      dialog.remove();
    },
  };
}
