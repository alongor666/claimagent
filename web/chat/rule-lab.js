const routeFacts = {
  id: "SIM-RULE-LAB",
  reportedAt: "2026-01-12T10:00:00+08:00",
  hasInjury: false,
  customerWantsOnsite: false,
  consentSelfService: true,
  riskFlags: [],
};

const trials = {
  assessment: {
    title: "核损与正式出单",
    description: "仅改变核损是否通过，查看正式定损单是否放行。",
    endpoint: "api/guardrails/assessment",
    cases: [false, true].map(approved => ({
      label: approved ? "核损已通过" : "核损未通过",
      input: { approved },
    })),
  },
  routing: {
    title: "估损金额与查勘路径",
    description: "报案时间设为北京时间 10:00。无人伤、无风险标记，未要求到场，且明确同意自助。仅改变估损金额。",
    endpoint: "api/route",
    cases: [4999, 5000, 5001, 9999, 10000].map(estimatedAmount => ({
      label: `${new Intl.NumberFormat("zh-CN").format(estimatedAmount)} 元`,
      input: { ...routeFacts, estimatedAmount },
    })),
  },
};

const effectLabels = { allow: "放行", deny: "拦截", escalate: "升级处理", require_human: "需人工确认" };
const trackLabels = { self_service: "自助查勘", onsite: "现场查勘", major: "重案处理", handover: "人工确认" };

async function findApiBase(moduleUrl, signal) {
  const relative = new URL("../", moduleUrl);
  // /demos/chat 是独立入口，规则接口由相邻应用挂载提供。开发环境也支持根挂载。
  const candidates = relative.pathname === "/demos/"
    ? [new URL("claimagent/", relative), new URL("/", relative)]
    : [relative];

  for (const base of candidates) {
    try {
      const response = await fetch(new URL("api/health", base), { redirect: "error", cache: "no-store", signal });
      if (!response.ok) continue;
      const health = await response.json();
      const path = base.pathname.replace(/\/$/, "") || "/";
      if (health?.ok === true && health.service === "claimagent" && health.base === path) return base;
    } catch {
      if (signal.aborted) break;
    }
  }
  throw new Error("规则服务不可用");
}

export async function runRuleLab(kind, moduleUrl = import.meta.url) {
  if (!Object.hasOwn(trials, kind)) throw new Error("未知对照试验");
  const trial = trials[kind];
  const signal = AbortSignal.timeout(8000);
  const base = await findApiBase(moduleUrl, signal);
  return Promise.all(trial.cases.map(async ({ label, input }) => {
    const response = await fetch(new URL(trial.endpoint, base), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      redirect: "error",
      signal,
    });
    if (!response.ok) throw new Error("规则服务调用失败");
    const data = await response.json();
    const decision = kind === "routing" ? data?.decision : data;
    if (!decision || !Object.hasOwn(effectLabels, decision.effect) ||
        (kind === "routing" && !Object.hasOwn(trackLabels, decision.track)) ||
        typeof decision.ruleId !== "string" || !decision.ruleId || typeof decision.reason !== "string" || !decision.reason) {
      throw new Error("规则服务未返回有效判定");
    }
    return { label, decision };
  }));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderTrial(kind) {
  const trial = trials[kind];
  const panel = element("figure", "rule-lab__trial");
  const run = element("button", "rule-lab__run", "运行对照");
  run.type = "button";
  run.setAttribute("aria-label", `运行${trial.title}对照`);
  const status = element("p", "rule-lab__status");
  status.setAttribute("role", "status");
  const list = element("ul", "rule-lab__results");
  panel.append(
    element("figcaption", "rule-lab__title", trial.title),
    element("p", "rule-lab__description", trial.description),
    element("p", "rule-lab__cases", trial.cases.map(item => item.label).join(" · ")),
    run, status, list,
  );

  run.addEventListener("click", async () => {
    run.disabled = true;
    status.textContent = "正在执行合成输入对照…";
    list.replaceChildren();
    try {
      const results = await runRuleLab(kind);
      for (const { label, decision } of results) {
        const item = element("li", "rule-lab__result");
        item.dataset.effect = decision.effect;
        const outcome = kind === "routing" ? trackLabels[decision.track] : effectLabels[decision.effect];
        item.append(
          element("span", "rule-lab__input", label),
          element("strong", "rule-lab__outcome", outcome),
          element("p", "rule-lab__reason", decision.reason),
          element("code", "rule-lab__code", decision.ruleId),
        );
        list.append(item);
      }
      status.textContent = `规则服务已返回 ${results.length} 组结果。`;
    } catch {
      status.textContent = "未取得规则服务结果，请稍后重试。";
    } finally {
      run.disabled = false;
    }
  });
  return panel;
}

export function renderRuleLab(kind) {
  const lab = element("div", "rule-lab");
  lab.append(element("p", "rule-lab__scope", "合成试验 · 只返回规则判定，无案件写入"));
  lab.append(...(kind === undefined ? ["routing", "assessment"] : [kind]).map(renderTrial));
  return lab;
}
