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

function bindRouteInput() {
  $("run-route").onclick = async () => {
    const text = $("case-input").value.trim() || "日间小额刮擦，估损 3200 元";
    const amount = Number((text.match(/(\d{3,6})/) || [])[1] || 3200);
    const facts = {
      id: "C-INPUT",
      reportedAt: new Date().toISOString(),
      estimatedAmount: amount,
      hasInjury: /人伤|受伤|住院/.test(text),
      customerWantsOnsite: /到场|现场查勘/.test(text),
      consentSelfService: !/拒绝|不愿|不要自助/.test(text),
      riskFlags: /夜间|酒驾|逃逸|套牌/.test(text) ? ["manual_flag"] : [],
      photos: [],
    };
    const result = await api("api/route", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(facts),
    });
    renderDecision(result.decision);
    renderSteps(result.steps);
    const chat = $("chat");
    chat.innerHTML = "";
    addMsg(chat, "user", text);
    addMsg(chat, "agent", result.decision.reason);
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
  if (state.cases[0]) {
    const first = document.querySelector(".scripts button");
    await selectCase(state.cases[0], first);
  }
}

main().catch((err) => {
  $("health").textContent = "初始化失败";
  $("health").classList.add("bad");
  console.error(err);
});
