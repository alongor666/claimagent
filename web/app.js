const $ = (id) => document.getElementById(id);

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
    const text = $("case-input").value.trim() || "车辆刮擦，估损 3200 元";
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
