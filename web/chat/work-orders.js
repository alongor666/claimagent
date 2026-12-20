import { el } from "./client.js";

const statusNames = { pending: "待开始", active: "待岗位办理", waiting: "等待前置动作", completed: "已完成" };
const levelNames = { L1: "橙色提醒", L2: "红色预警", L3: "黑色熔断" };
const materialCredentialNames = { "v5-intake-1": "收单四件齐备确认", adjuster_material_check: "顾问材料核验凭证" };
const materialReopenNames = {
  returned: "核损退回补件",
  rephoto: "客户补拍近照",
  client_supply: "客户补充材料",
  supplement_receipt: "已登记补件回执",
};
const dateTime = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  second: "2-digit", hourCycle: "h23", timeZone: "Asia/Shanghai" });

const formatTime = value => value === null ? "—" : dateTime.format(value);
function elapsed(value) {
  if (value === null) return "—";
  const mins = Math.floor(value / 60000);
  return mins < 1 ? Math.floor(value / 1000) + " 秒" : Math.floor(mins / 60) + " 小时 " + mins % 60 + " 分";
}

export function workOrders(state, check, addNote, button, selected, reportImprovement, runMaterialAction) {
  const panel = el("section", "sheet-content work-orders");
  const rows = state.workOrders ?? [];
  const active = rows.filter(row => row.status === "active");
  panel.append(el("h3", "", state.caseId + " · " + state.title),
    el("p", "", "专属理赔管家和数字客服共用同一份案件记录。数字客服按演练规则生成督办，岗位负责处理和反馈。"),
    el("p", "muted", "合成时钟已额外推进 " + (state.workHours ?? 0) +
      " 小时。沿用演练三级督办线。各节点正式服务时限、值守和升级接收人待确认。"));
  const actions = el("div", "action-grid");
  actions.append(button("检查并执行督办", e => check(0, e.currentTarget), "primary"),
    button("模拟过去 1 小时", e => check(1, e.currentTarget), "secondary"));
  panel.append(actions);
  if (state.scriptDesk && /^(0[1-9]|10)$/.test(state.scriptDesk)) {
    const url = new URL("manager.html?scriptCase=" + state.scriptDesk + "#script-panel", location.href).href;
    const status = el("p", "muted", "请在已登录普通平台账号的浏览器窗口打开此入口。");
    status.setAttribute("role", "status");
    panel.append(button("复制本案话术入口", async () => {
      try {
        await navigator.clipboard.writeText(url);
        status.textContent = "已复制。在普通平台账号窗口打开即可。";
      } catch {
        const field = el("input");
        field.readOnly = true;
        field.setAttribute("aria-label", "本案话术入口地址");
        field.value = url;
        status.replaceChildren(field);
        field.focus();
        field.select();
      }
    }, "secondary"), status);
  }
  const improvement = state.improvements;
  if (reportImprovement && improvement?.records.length) {
    panel.append(el("h3", "", "本案整改工单"));
    for (const record of improvement.records) {
      const item = el("article", "work-order");
      const category = improvement.categories[record.category];
      item.append(el("h4", "", category.label + "整改"), el("p", "", category.action),
        el("p", "muted", "到期 " + formatTime(record.dueAt)));
      if (record.state === "assigned" || record.assessment?.outcome === "待取证") {
        const evidence = el("select");
        evidence.setAttribute("aria-label", "整改回填证据");
        evidence.dataset.overlayFocus = "improvement-evidence-" + record.id;
        for (const [id, label] of [["", "暂无发送证据"], ...improvement.evidence.filter(proof =>
          proof.timing.promisedAt >= record.createdAt && proof.id !== record.baselineId)
          .map(proof => [proof.id, "反馈发送 · " + formatTime(proof.at)])]) {
          const option = el("option", "", label);
          option.value = id;
          evidence.append(option);
        }
        const submit = button("提交整改回填", e =>
          reportImprovement(record.id, evidence.value || null, e.currentTarget), "secondary");
        submit.dataset.overlayFocus = "improvement-submit-" + record.id;
        item.append(evidence, submit);
      } else item.append(el("p", "", record.assessment ? "跟进反馈复验 · " + record.assessment.outcome : "已回填，待经理复验"));
      panel.append(item);
    }
  }
  const materials = state.experienceMaterials;
  if (runMaterialAction && materials) {
    const section = el("section", "material-demands");
    section.append(el("h3", "", "本案材料诉求核验"),
      el("p", "muted", "仅限同批次同案专属理赔管家凭核验回执逐条办结或凭新证据重开；当前可用未消费核验凭证 " +
        materials.credentials.length + " 项。"));
    const checkRow = el("div", "action-grid");
    const count = el("select");
    count.setAttribute("aria-label", "核验材料项数");
    count.dataset.overlayFocus = "material-check-count";
    for (let i = 1; i <= 5; i++) {
      const option = el("option", "", i + " 项材料已核验");
      option.value = String(i);
      count.append(option);
    }
    count.value = selected.materialCount || "1";
    count.onchange = () => { selected.materialCount = count.value; };
    const verify = button("登记材料核验凭证", e => {
      const materialsCount = Number(count.value) || 1;
      void runMaterialAction(
        { action: "verifyMaterials", materialsCount },
        e.currentTarget,
        "verify:" + materialsCount,
      );
    }, "secondary");
    verify.dataset.overlayFocus = "material-check-submit";
    checkRow.append(count, verify);
    section.append(checkRow);
    if (!materials.demands.length) {
      section.append(el("p", "muted", "暂无可核验的补传材料诉求。"));
    }
    for (const demand of materials.demands) {
      const key = demand.openedBy.slice(0, 12);
      const item = el("article", "work-order");
      item.dataset.demand = demand.openedBy;
      const heading = el("div", "work-order-heading");
      heading.append(el("h4", "", "材料诉求 · " + key),
        el("span", "work-level work-level--" + (demand.status === "resolved" ? "none" : "L1"),
          demand.status === "resolved" ? "已办结" : "未办结"));
      item.append(heading,
        el("p", "muted", "登记 " + formatTime(demand.at) + " · 追问 " + demand.followUps + " 次 · 重开 " + demand.reopens + " 次"));
      if (demand.status === "open") {
        const eligible = demand.eligibleCredentials ?? [];
        if (eligible.length) {
          const select = el("select");
          select.setAttribute("aria-label", "材料办结凭证");
          select.dataset.overlayFocus = "material-cred-" + key;
          for (const cred of eligible) {
            const option = el("option", "",
              (materialCredentialNames[cred.kind] ?? cred.kind) + " · " + formatTime(cred.at) + " · " + cred.id.slice(0, 12));
            option.value = JSON.stringify({ kind: cred.kind, id: cred.id });
            select.append(option);
          }
          const resolveBtn = button("办结此材料诉求", e => {
            const picked = JSON.parse(select.value);
            void runMaterialAction(
              { action: "resolveMaterialDemand", openedBy: demand.openedBy,
                credentialKind: picked.kind, credentialId: picked.id },
              e.currentTarget,
              "resolve:" + demand.openedBy + ":" + picked.kind + ":" + picked.id,
            );
          }, "primary");
          resolveBtn.dataset.overlayFocus = "material-resolve-" + key;
          item.append(select, resolveBtn);
        } else {
          item.append(el("p", "muted", "暂无晚于当前周期起点的可用核验凭证，请先登记核验凭证。"));
        }
      } else if (demand.resolvedId) {
        item.append(el("p", "muted", "当前办结凭证 · " + demand.resolvedId.slice(0, 12)));
        const choices = [
          ...(demand.eligibleReopenEvidences ?? []).map(ev => ({
            mode: "evidence",
            kind: ev.kind,
            id: ev.id,
            label: (materialReopenNames[ev.kind] ?? ev.kind) + " · " + formatTime(ev.at) + " · " + ev.id.slice(0, 12),
          })),
          ...(demand.eligibleReopenSources ?? []).map(src => ({
            mode: "source",
            kind: src.kind,
            id: src.id,
            label: "客户补充照片（登记回执并重开） · " + formatTime(src.at) + " · " + src.id.slice(0, 12),
          })),
        ];
        if (choices.length) {
          const select = el("select");
          select.setAttribute("aria-label", "材料重开新证据");
          select.dataset.overlayFocus = "material-reopen-ev-" + key;
          for (const choice of choices) {
            const option = el("option", "", choice.label);
            option.value = JSON.stringify({ mode: choice.mode, kind: choice.kind, id: choice.id });
            select.append(option);
          }
          const reopenBtn = button("凭新证据重开诉求", e => {
            const picked = JSON.parse(select.value);
            if (picked.mode === "source") {
              void runMaterialAction(
                {
                  receipt: { action: "recordMaterialReopenReceipt", sourceKind: picked.kind, sourceId: picked.id },
                  reopen: { action: "reopenMaterialDemand", openedBy: demand.openedBy, resolvedId: demand.resolvedId },
                },
                e.currentTarget,
                "reopen-src:" + demand.openedBy + ":" + demand.resolvedId + ":" + picked.kind + ":" + picked.id,
              );
            } else {
              void runMaterialAction(
                { action: "reopenMaterialDemand", openedBy: demand.openedBy, resolvedId: demand.resolvedId,
                  evidenceKind: picked.kind, evidenceId: picked.id },
                e.currentTarget,
                "reopen:" + demand.openedBy + ":" + demand.resolvedId + ":" + picked.kind + ":" + picked.id,
              );
            }
          }, "secondary");
          reopenBtn.dataset.overlayFocus = "material-reopen-" + key;
          item.append(select, reopenBtn);
        } else {
          item.append(el("p", "muted", "暂无晚于办结时点的可用重开新证据。"));
        }
      }
      section.append(item);
    }
    panel.append(section);
  }
  const filter = el("select");
  filter.setAttribute("aria-label", "筛选工单");
  for (const [value, label] of [["all", "全生命周期"], ["active", "待岗位办理"], ["alerts", "需要督办"], ["done", "已完成"]]) {
    const option = el("option", "", label);
    option.value = value;
    filter.append(option);
  }
  filter.value = selected.value;
  panel.append(el("p", "muted", active.length + " 项待岗位办理 · " +
    active.filter(row => row.level !== "none").length + " 项达到督办条件"), filter);
  const list = el("div", "work-order-list");
  panel.append(list);
  function draw() {
    selected.value = filter.value;
    list.replaceChildren();
    const priority = ["none", "L1", "L2", "L3"];
    const visible = filter.value === "alerts"
      ? active.filter(row => row.level !== "none").sort((a, b) => priority.indexOf(b.level) - priority.indexOf(a.level))
      : rows;
    for (const row of visible) {
      if (filter.value === "active" && row.status !== "active") continue;
      if (filter.value === "done" && row.status !== "completed") continue;
      const item = el("article", "work-order");
      item.dataset.order = row.key;
      const heading = el("div", "work-order-heading");
      heading.append(el("h4", "", row.title),
        el("span", "work-level work-level--" + row.level, levelNames[row.level] ?? statusNames[row.status]));
      item.append(heading, el("p", "muted", row.stage + " · " + row.owner),
        el("p", "", row.promise));
      if (row.waiting) item.append(el("p", "", row.waiting));
      if (row.startedAt !== null) item.append(el("p", "muted", formatTime(row.startedAt) + " 开始 · " + elapsed(row.elapsedMs)));
      if (row.evidence) item.append(el("p", "", "完成凭证　" + row.evidence + " · " + formatTime(row.completedAt)));
      for (const entry of state.workNotices.filter(n => n.key === row.key)) {
        item.append(el("p", "notice", levelNames[entry.level] + " · " + entry.recipient + " · " + formatTime(entry.at)));
      }
      for (const entry of state.workNotes.filter(n => n.key === row.key)) {
        item.append(el("p", "notice", "处置记录 · " + formatTime(entry.at) + "　" + entry.note));
      }
      if (row.status === "active") {
        const note = button("记录处置进展", event => addNote(row, event.currentTarget), "secondary");
        note.dataset.overlayFocus = "work-order-note-" + row.key;
        item.append(note);
      }
      list.append(item);
    }
    if (!list.childElementCount) list.append(el("p", "muted", "此筛选下暂无工单"));
  }
  filter.onchange = draw;
  draw();
  return panel;
}
