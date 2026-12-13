const $ = (id) => document.getElementById(id);

const state = { cases: [], active: null };

async function api(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json();
}

function fmtMoney(n) {
  return `¥${Number(n || 0).toLocaleString("zh-CN")}`;
}

function tagClass(effect) {
  return ["allow", "deny", "escalate", "require_human"].includes(effect) ? effect : "allow";
}

function renderScripts() {
  const box = $("scripts");
  if (!box) return;
  box.innerHTML = "";
  for (const c of state.cases) {
    const btn = document.createElement("button");
    btn.textContent = c.label;
    btn.onclick = () => selectCase(c, btn);
    box.appendChild(btn);
  }
}

async function selectCase(c, btn) {
  state.active = c;
  document.querySelectorAll(".scripts button").forEach((b) => b.classList.remove("active"));
  if (btn) btn.classList.add("active");

  const result = await api("api/route", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(c.facts),
  });

  renderChat(c, result);
  renderDecision(result.decision);
  renderSteps(result.steps);
}

function renderChat(c, result) {
  const chat = $("chat");
  chat.innerHTML = "";
  const facts = c.facts;

  addMsg(chat, "user", `报案：${c.label}，估损 ${fmtMoney(facts.estimatedAmount)}，${facts.hasInjury ? "涉人伤" : "无人伤"}`);
  addMsg(chat, "agent", result.decision.reason);

  const trackText = {
    self_service: "已为您安排自助快处，点开卡片拍照即可，预计 30 分钟内完成。",
    onsite: "已为您安排查勘员到场，预计 30 分钟内联系您。",
    major: "本案已进入重案流程，专属顾问会全程跟进。",
    handover: "稍后由专属顾问与您确认服务方式。",
  };
  addMsg(chat, "agent", trackText[result.decision.track] || "已受理，正在处理。");
  if (result.finance.preventedLoss > 0) {
    addMsg(chat, "agent", `低碳修复校验：已拦截换件，减损 ${fmtMoney(result.finance.preventedLoss)}。`);
  }
}

function addMsg(chat, role, text) {
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  el.textContent = text;
  chat.appendChild(el);
  chat.scrollTop = chat.scrollHeight;
}

function renderDecision(d) {
  $("decision").innerHTML = `
    <span class="tag ${tagClass(d.effect)}">${d.effect}</span>
    <b>${d.ruleId}</b> · ${d.track || "-"}<br/>
    <span class="muted">${d.reason}</span>
  `;
}

function renderSteps(steps) {
  const ol = $("steps");
  ol.innerHTML = "";
  for (const s of steps || []) {
    const li = document.createElement("li");
    li.textContent = s;
    ol.appendChild(li);
  }
}

async function refreshMetrics() {
  try {
    const m = await api("api/metrics");
    $("m-cases").textContent = m.cases;
    $("m-loss").textContent = fmtMoney(m.preventedLoss);
  } catch {
    /* ignore */
  }
}

async function checkHealth() {
  try {
    await api("api/health");
    $("health").textContent = "在线";
    $("health").classList.add("ok");
  } catch {
    $("health").textContent = "离线";
    $("health").classList.add("bad");
  }
}

function bindFuse() {
  const slider = $("fuse");
  const update = async () => {
    const hours = Number(slider.value);
    $("fuse-hours").textContent = `${hours}h`;
    try {
      const r = await api(`api/fuse/${hours}`);
      const badge = $("fuse-level");
      badge.textContent = r.level;
      badge.className = "badge";
      if (r.level === "L1") badge.classList.add("ok");
      if (r.level === "L2") badge.classList.add("ok");
      if (r.level === "L3") badge.classList.add("bad");
    } catch {
      /* ignore */
    }
  };
  slider.addEventListener("input", update);
  update();
}

function bindGuards() {
  document.querySelectorAll("[data-guard]").forEach((btn) => {
    btn.onclick = async () => {
      const kind = btn.dataset.guard;
      let d;
      if (kind === "assessment") {
        d = await api("api/guardrails/assessment", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ approved: false }),
        });
      } else if (kind === "gallery") {
        d = await api("api/guardrails/photo", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: "gallery" }),
        });
      } else {
        d = await api("api/guardrails/acceptance", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ lossAssessorId: "u1", acceptorId: "u1", amount: 1000 }),
        });
      }
      $("guard-out").textContent = JSON.stringify(d, null, 2);
    };
  });
}

const customerRouteMessage = {
  self_service: "您可以按提示继续线上自助拍照。",
  onsite: "后续由查勘人员与您联系，请留意来电。",
  major: "后续由理赔人员与您联系，确认现场情况。",
  handover: "后续由工作人员与您确认办理方式。",
};

const estimateLabel = /(?:预估|预计|估计)?(?:估损(?:金额)?|损失金额|维修费(?:用)?)/;

function parseEstimatedAmount(clauses) {
  const estimated = clauses.flatMap((clause) => {
    const label = clause.match(estimateLabel);
    return label ? [clause.slice(label.index + label[0].length)] : [];
  });
  // 未标明估损时仅接受独立金额，不能把保费、免赔额等当作损失。
  const candidates = estimated.length ? estimated : clauses.filter(clause => /^[\d,.\s]+万?\s*元$/.test(clause));
  const found = [];

  for (const clause of candidates) {
    if (estimated.length && /不清楚|不确定|不明确|未确定|不知道|说不准|不详|未知|待定|待确认/.test(clause)) return null;
    for (const match of clause.matchAll(/(?<![\d.+\-−])(?<!\d,)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(万)?\s*元/g)) {
      const before = clause.slice(0, match.index);
      const after = clause.slice(match.index + match[0].length);
      if (/(?:\d\s*(?:万|元)?\s*[-~—–至到/或]|不[到足]|至少|最多|超过|高于|低于|少于|多于|[-−])\s*$/.test(before) ||
          /^\s*(?:以上|以下|起步|[-~—–至到/或]\s*\d)/.test(after)) {
        return null;
      }
      const [, amount, unit] = match;
      const decimal = amount.replaceAll(",", "");
      found.push(Number(unit ? decimal + "e4" : decimal));
    }
  }

  return found.length === 1 && found[0] <= Number.MAX_SAFE_INTEGER ? found[0] : null;
}

function readRouteFacts(text) {
  const normalized = text.normalize("NFKC");
  const clauses = normalized.split(/(?<!\d),|,(?!\d)|[。;、\n]/).map((clause) => clause.trim());
  const estimatedAmount = parseEstimatedAmount(clauses);
  if (estimatedAmount === null) return null;

  const refuseSelfService = /(?:不同意|不愿意?|不接受|不想|不要|拒绝|反对|取消).{0,12}自助|(?:转|找|要|联系|接入|切换|改[为走]|切到|需要|要求)人工|人工(?:客服|处理|服务)/;
  const acceptSelfService = /^(?:(?:我(?:们)?|客户)\s*)?(?:明确\s*)?(?:同意|愿意|接受)\s*(?:使用|选择|走)?\s*(?:线上)?\s*自助(?:理赔|快处|处理)?\s*!?$/;
  const injuryText = normalized.replace(/(?:无|没有|并无|不涉及)\s*(?:任何|人员?|人身)?\s*(?:人伤|受伤|伤亡|住院)/g, "");
  const onsiteText = normalized.replace(/(?:不需要|不要求|不必|无需|不用|不要|无须)\s*(?:查勘员|工作人员|派人)?\s*(?:到场|去?现场(?:查勘)?)/g, "");
  const riskFlags = [];
  if (/水淹|火烧|盗抢/.test(normalized)) riskFlags.push("major_case");
  if (/夜间|酒驾|逃逸|套牌/.test(normalized)) riskFlags.push("manual_flag");

  return {
    id: "C-INPUT",
    reportedAt: new Date().toISOString(),
    estimatedAmount,
    hasInjury: /人伤|受伤|伤亡|住院/.test(injuryText),
    customerWantsOnsite: /到场|现场查勘/.test(onsiteText),
    consentSelfService: !refuseSelfService.test(normalized) && clauses.some((clause) => acceptSelfService.test(clause)),
    riskFlags,
    photos: [],
  };
}

function bindRouteInput() {
  let latestRequest = 0;
  const chat = $("chat");
  const decision = $("decision");

  function showStatus(text, message) {
    chat.replaceChildren();
    if (text) addMsg(chat, "user", text);
    addMsg(chat, "agent", message);
    decision.textContent = message;
    renderSteps([]);
  }

  $("route-form").onsubmit = async (event) => {
    event.preventDefault();
    const request = ++latestRequest;
    const text = $("case-input").value.trim();
    if (!text) {
      showStatus("", "请输入报案描述");
      return;
    }
    const facts = readRouteFacts(text);
    if (!facts) {
      showStatus(text, "请输入明确的估损金额，例如 3200 元。");
      return;
    }
    showStatus(text, "正在分流…");

    try {
      const result = await api("api/route", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(facts),
      });
      if (request !== latestRequest) return;

      chat.replaceChildren();
      addMsg(chat, "user", text);
      addMsg(chat, "agent", customerRouteMessage[result.decision.track] ?? "后续由工作人员与您联系。");
      renderDecision(result.decision);
      renderSteps(result.steps);
    } catch {
      if (request === latestRequest) showStatus(text, "分流请求失败，请重试。");
    }
  };
}

async function main() {
  await checkHealth();
  const data = await api("api/cases");
  state.cases = data.cases || [];
  renderScripts();
  await refreshMetrics();
  bindFuse();
  bindGuards();
  bindRouteInput();
}

main().catch((err) => {
  $("health").textContent = "初始化失败";
  $("health").classList.add("bad");
  console.error(err);
});
