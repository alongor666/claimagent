// ⌘K 导演控制台（ADR 0036）：零写库规则实验舱 + 0–30h 模拟时钟与不可隐藏水印 + 双服预探测 + 投影暗场切换。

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

function resolveProbeTargets(pathname = location.pathname) {
  if (/^\/demos\/claimagent-v4-single\/chat(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "../../claimagent/api/health"],
      ["单案 26 步（8791）", "../../claimagent-v4-single/api/health"],
    ];
  }
  if (/^\/demos\/chat-v4-single(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "../claimagent/api/health"],
      ["单案 26 步（8791）", "../claimagent-v4-single/api/health"],
    ];
  }
  if (/^\/demos\/claimagent\/chat(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "api/health"],
      ["单案 26 步（8791）", "../../claimagent-v4-single/api/health"],
    ];
  }
  if (/^\/demos\/chat(?:\/|$)/.test(pathname)) {
    return [
      ["十组多案（8790）", "/demos/chat/api/health"],
      ["单案 26 步（8791）", "/demos/claimagent-v4-single/api/health"],
    ];
  }
  return [
    ["十组多案（8790）", "api/health"],
    ["单案 26 步（8791）", "/demos/claimagent-v4-single/api/health"],
  ];
}

function resolveSingleChatBase(pathname = location.pathname) {
  if (/^\/demos\/claimagent\/chat(?:\/|$)/.test(pathname)) {
    return "../../chat-v4-single/";
  }
  if (/^\/demos\/(?:chat-v4-single|claimagent-v4-single\/chat)(?:\/|$)/.test(pathname)) {
    return "";
  }
  return "../chat-v4-single/";
}

export function mountDirectorConsole({ readOnlyStage = false, ruleLabContainer } = {}) {
  const trigger = make("button", "director-trigger", "⌘K 导演台");
  trigger.type = "button";
  trigger.dataset.directorTrigger = "";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");

  const dialog = make("dialog", "director-console");
  dialog.setAttribute("aria-label", "导演控制台");
  const head = make("header", "director-console__head");
  const closeBtn = make("button", "director-btn", "关闭");
  closeBtn.type = "button";
  closeBtn.onclick = () => dialog.close();
  head.append(make("h2", "", "⌘K 导演控制台 · 零写库沙盒"), closeBtn);

  const body = make("div", "director-console__body");

  // 1. 规则实验舱
  const ruleCard = make("section", "director-card");
  ruleCard.append(make("h3", "", "规则实验舱（Dry-run 零写库）"));
  const amountRow = make("div", "director-row");
  let state = { amount: 4999, approved: true, photoAuthentic: true, samePerson: false, hours: 0 };
  const amountButtons = [4999, 5000, 5001, 10000].map(value => {
    const btn = make("button", "director-btn", `${value.toLocaleString("zh-CN")} 元`);
    btn.type = "button";
    btn.dataset.ruleAmount = String(value);
    btn.setAttribute("aria-pressed", String(state.amount === value));
    btn.onclick = () => {
      state.amount = value;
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
  ruleCard.append(amountRow, toggleRow, resultBox);
  if (!readOnlyStage && ruleLabContainer) {
    ruleCard.append(ruleLabContainer);
  }

  // 2. 0–30h 模拟时钟与不可隐藏水印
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
  const watermark = make("div", "sim-watermark");
  watermark.dataset.simWatermark = "";
  watermark.hidden = true;
  watermark.setAttribute("role", "status");
  slider.oninput = () => {
    state.hours = Number(slider.value);
    refreshDryRun();
  };
  clockCard.append(slider, fuseLine, make("p", "director-muted", "推进 > 0h 时顶部强制挂载不可隐藏琥珀色 [模拟推进] 水印，不污染真实考核。"));

  function refreshDryRun() {
    const out = evaluateDryRunRule(state);
    for (const btn of amountButtons) {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.ruleAmount) === state.amount));
    }
    resultBox.replaceChildren(
      make("div", "", `路径：${out.trackLabel}（${out.ruleId}）`),
      make("div", "", `出单：${out.assessment.label}（${out.assessment.ruleId}）`),
      make("div", "", `影像：${out.photo.label}（${out.photo.ruleId}）`),
      make("div", "", `回避：${out.acceptance.label}（${out.acceptance.ruleId}）`),
    );
    const badge = make("span", `director-fuse director-fuse--${out.fuseLevel}`, `${out.fuseLevel} · ${out.fuseLabel}`);
    fuseLine.replaceChildren(`模拟推进 +${out.hours} 小时 · `, badge);
    watermark.hidden = !out.simulatedWatermark;
    if (out.simulatedWatermark) {
      watermark.textContent = `[模拟推进 +${out.hours}h · ${out.fuseLevel} ${out.fuseLabel} · 仅供规则演示，不计入真实考核]`;
    }
  }
  refreshDryRun();

  // 3. 双服场次预探测
  const probeCard = make("section", "director-card");
  probeCard.append(make("h3", "", "双服场次预探测（仅按需 GET）"));
  const probeBtn = make("button", "director-btn", "探测可用场次");
  probeBtn.type = "button";
  const probeList = make("ul", "director-probe-list");
  probeBtn.onclick = async () => {
    probeBtn.disabled = true;
    probeList.replaceChildren();
    const targets = resolveProbeTargets();
    const singleChatBase = resolveSingleChatBase();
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
        const status = healthy
          ? "在线可用"
          : res.ok
            ? "响应异常"
            : res.status === 401 || res.status === 403
              ? "需授权/无权限"
              : url.includes("claimagent-v4-single") && [404, 502, 503].includes(res.status)
                ? "按需启停（当前未开启）"
                : `状态 ${res.status}`;
        item.textContent = `${label}：${status}`;
        if (healthy && url.includes("claimagent-v4-single")) {
          const links = make("span", "director-probe-links");
          const deskLink = make("a", "director-probe-link", "办理端");
          deskLink.href = `${singleChatBase}v3.html`;
          const stageLink = make("a", "director-probe-link", "超管投屏");
          stageLink.href = `${singleChatBase}v4-live-stage.html?pack=02`;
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
  probeCard.append(probeBtn, probeList);

  // 4. 投影暗场开关与 WorkBuddy 指令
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
  const copyBtn = make("button", "director-btn", "复制 WorkBuddy 录屏命令");
  copyBtn.type = "button";
  const copyHint = make("span", "director-muted", WORKBUDDY_CMD);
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

  body.append(ruleCard, clockCard, probeCard, stageCard);
  dialog.append(head, body);
  document.body.append(watermark, trigger, dialog);

  const openConsole = () => {
    if (!dialog.open) {
      dialog.showModal();
      trigger.setAttribute("aria-expanded", "true");
    }
  };
  dialog.addEventListener("close", () => trigger.setAttribute("aria-expanded", "false"));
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
    destroy() {
      document.removeEventListener("keydown", onKeyDown);
      watermark.remove();
      trigger.remove();
      dialog.remove();
    },
  };
}
