import { el } from "./client.js";

const time = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium" });
const evidenceLabel = proof => proof.kind + " · " + proof.id.slice(0, 12) + " · " + time.format(proof.at);
const stateLabel = { assigned: "已指派，待顾问回填", submitted: "已回填，待经理复验", reviewed: "已复验" };

function field(name, options) {
  const label = el("label");
  const select = el("select");
  for (const [value, text] of options) {
    const option = el("option", "", text);
    option.value = String(value);
    select.append(option);
  }
  label.append(el("span", "", name), select);
  return { label, select };
}

function sample(name, value) {
  return value ? name + " " + value.numerator + " / " + value.denominator +
    " · 证据 " + value.evidenceId.slice(0, 12) + " · 约定 " + time.format(value.dueAt) +
    " · 实际发送 " + time.format(value.sentAt) : name + "待取证";
}

export function improvementPanel(container, refresh) {
  let shown = "";
  function render(caseId, model) {
    const item = model?.cases.find(row => row.id === caseId);
    const next = item ? JSON.stringify([item, model.canWrite]) : "";
    if (next === shown) return;
    shown = next;
    container.hidden = !item;
    container.replaceChildren();
    if (!item) return;
    const status = el("p");
    status.setAttribute("role", "status");
    container.append(el("h3", "", caseId + " 群 · 服务整改"), status);

    function submit(button, payload) {
      let requestId;
      let previous;
      return async event => {
        event.preventDefault();
        if (button.disabled) return;
        const data = payload();
        const signature = JSON.stringify(data);
        if (signature !== previous) requestId = crypto.randomUUID();
        previous = signature;
        button.disabled = true;
        try {
          const response = await fetch("api/v3/quality?view=manager", {
            method: "POST", credentials: "same-origin", redirect: "manual", cache: "no-store",
            headers: { "Content-Type": "application/json", "X-Claim-Improvement": "1" },
            body: JSON.stringify({ ...data, caseId, requestId }), signal: AbortSignal.timeout(4000),
          });
          if (response.status === 403 || response.status === 401 || response.type === "opaqueredirect") refresh();
          if (!response.ok) throw new Error("整改操作未完成，请核对权限及证据后重试。");
          if (status.isConnected) status.textContent = "已保存整改记录。";
          refresh();
        } catch (error) {
          if (status.isConnected) status.textContent = error.name === "TimeoutError" ? "请求超时，可使用原请求重试。" : error.message;
        } finally {
          button.disabled = false;
        }
      };
    }

    if (model.canWrite) {
      if (!item.evidence.length) container.append(el("p", "", "本案还没有可引用的结构化证据。"));
      else {
        const category = field("整改分类", Object.entries(model.categories).map(([key, entry]) => [key, entry.label]));
        const evidence = field("问题证据", item.evidence.map(proof => [proof.id, evidenceLabel(proof)]));
        const baseline = field("按约反馈基线", [["", "暂无可对账基线"], ...item.evidence.filter(item => item.timing)
          .map(proof => [proof.id, evidenceLabel(proof)])]);
        const due = field("整改到期", [[10, "10 分钟"], [30, "30 分钟"], [60, "60 分钟"]]);
        due.select.value = "30";
        const action = el("p");
        const goal = el("p");
        category.select.onchange = () => {
          action.textContent = model.categories[category.select.value].action;
          goal.textContent = category.select.value === "service"
            ? "复验使用同案的一对承诺，每期一条。目标在整改截止前按约发送 1 / 1。"
            : "记录跟进证据，实际处置由有权岗位核查。";
        };
        category.select.onchange();
        const form = el("form");
        const button = el("button", "", "登记并指派给本案顾问");
        form.append(category.label, evidence.label, baseline.label, due.label, action, goal, button);
        form.onsubmit = submit(button, () => ({
          action: "register", category: category.select.value, evidenceId: evidence.select.value,
          baselineId: baseline.select.value || null, minutes: Number(due.select.value),
        }));
        container.append(form);
      }
    }

    for (const record of item.records) {
      const definition = model.categories[record.category];
      const row = el("article", "improvement-record");
      row.append(el("h3", "", definition.label + " · " + stateLabel[record.state]),
        el("p", "", definition.action),
        el("p", "", "问题证据 " + record.evidenceId.slice(0, 12) + " · 责任岗 专属理赔管家 · 到期 " + time.format(record.dueAt)));
      if (record.assessment) {
        row.append(el("p", "", "跟进反馈复验 · " + record.assessment.outcome),
          el("p", "", sample("基线", record.assessment.baseline)),
          el("p", "", sample("复验", record.assessment.followup)));
        if (record.assessment.deadlineMet === false) row.append(el("p", "", "反馈在整改截止后发送。"));
      }
      if (model.canWrite && record.state === "submitted") {
        const button = el("button", "", "复验本项整改");
        button.type = "button";
        button.onclick = submit(button, () => ({ action: "review", id: record.id }));
        row.append(button);
      }
      container.append(row);
    }
    if (!item.records.length) container.append(el("p", "", "本案暂无整改记录。"));
  }
  return render;
}
