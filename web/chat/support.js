import { el } from "./client.js";

const materialTasks = {
  photo: ["车损照片", "先在演练中提交一张近照，体验照片质量检查。"],
  rephoto: ["补拍受损部位", "原照片会保留。请避开反光，对焦受损部位，补一张清晰近照。"],
  clientClaim: ["有新的补件清单", "先接收清单，再按本轮要求补充现场照片。"],
  clientSupply: ["补充现场照片", "请补一张能看清事故现场和车辆位置的照片。"],
  photoConfirmed: ["核对查勘照片", "确认材料齐全后再进入定损。"],
  staffClaim: ["接收岗位补件清单", "接收后按本轮清单补充定损复核说明。"],
  staffSupply: ["补充定损复核说明", "提交后等待核损复审。"],
};

function materialStatus(state) {
  const done = key => state.events.some(event => event.key === key);
  const round = state.events.findLast(event => event.key === "returned")?.round;
  const action = state.actions.find(item => Object.hasOwn(materialTasks, item.id));
  if (action) {
    const [title, hint] = materialTasks[action.id];
    return { title, hint, round, action };
  }
  if (done("approved")) return { title: "核损已通过", hint: "目前无需再补充材料。" };
  if (round) {
    const submitted = state.events.some(event => event.key === "clientSupply" && event.round === round);
    return { round, title: submitted ? "本轮照片已提交" : "补件暂未开放",
      hint: submitted ? "请等待复审结果，无需重复提交。" : "请等待顾问在群内说明下一步。" };
  }
  if (done("photoConfirmed")) return { title: "查勘材料已确认", hint: "如需补件，群内会发出新的清单。" };
  if (done("rephoto")) return { title: "补拍照片已提交", hint: "正在等待查勘员核对。" };
  if (done("photo") && state.needsRephoto === false) return { title: "首张照片已提交", hint: "请等待查勘员核实，无需补拍。" };
  if (done("photo")) return { title: "首张照片已提交", hint: "请等待顾问确认下一步补拍安排。" };
  return { title: "暂时无需上传", hint: "查勘安排确认后，这里会显示需要提交的照片。" };
}

function checkList(state) {
  const events = state.events;
  const has = key => events.some(event => event.key === key);
  const rounds = events.filter(event => event.key === "returned");
  const list = el("ul", "material-checks");
  const row = (title, tone, status) => {
    const item = el("li", "material-check");
    item.append(el("span", "", title), el("span", `material-status material-status--${tone}`, status));
    list.append(item);
  };
  if (has("photo") && state.needsRephoto === false) {
    row("首张车损近照", has("photoConfirmed") ? "complete" : "pending", has("photoConfirmed") ? "已核实" : "已提交，待核对");
  } else if (has("photo")) {
    row("首张车损近照", "missing", has("photoCheck") ? "反光，原照保留" : "演练反光，原照保留");
  } else {
    row("首张车损近照", "pending", "待提交");
  }
  if (state.needsRephoto !== false && has("photoConfirmed")) row("受损部位补拍", "complete", "已确认齐全");
  else if (has("rephoto")) row("受损部位补拍", "pending", "已提交，待核对");
  else if (state.needsRephoto !== false && has("photo")) row("受损部位补拍", "missing", "缺少清晰近照");

  for (const [index, request] of rounds.entries()) {
    const round = request.round;
    const inRound = key => events.some(event => event.key === key && event.round === round);
    const passed = index === rounds.length - 1 && has("approved");
    if (inRound("clientSupply")) {
      row(`第 ${round} 轮 · 现场照片`, passed ? "complete" : "pending", passed ? "已提交，复审通过" : "已提交，原件保留");
    } else {
      row(`第 ${round} 轮 · 现场照片`, "missing", "待补现场照片");
    }
    if (state.role === "adjuster") {
      row(`第 ${round} 轮 · 定损复核说明`, passed ? "complete" : inRound("staffSupply") ? "pending" : "missing",
        passed ? "复审通过" : inRound("staffSupply") ? "已提交，原件保留" : "待岗位补件");
    }
    if (inRound("reviewReturned")) row(`第 ${round} 轮 · 核损复审`, "missing", "复审退回");
  }
  return list;
}

export function materials(state, submit, send) {
  const panel = el("section", "sheet-content materials");
  if (state.v5Enabled) {
    const intake = state.intakeMaterials;
    panel.append(el("h3", "", intake?.confirmation ? "收单确认（材料齐备待定损）" : "合成收单清单"));
    const list = el("ul", "material-checks");
    const rows = [
      ["现场全景", intake?.panorama, intake?.panorama?.confirmedAt],
      ["受损近照", intake?.closeup, intake?.closeup?.confirmedAt],
      ["驾驶证", intake?.documents.driver_license, intake?.documents.driver_license?.verification?.at],
      ["行驶证", intake?.documents.vehicle_license, intake?.documents.vehicle_license?.verification?.at],
    ];
    for (const [title, data, verified] of rows) {
      const row = el("li", "material-check");
      row.append(el("span", "", title), el("span", "", verified ? "已核验" : data?.clear === false
        ? "反光，待补拍" : data ? "已提交" : "待提交"));
      list.append(row);
    }
    panel.append(list, el("p", "muted", "请通过群内办理按钮提交或核验合成资料。"));
    return panel;
  }
  const { title, hint, round, action } = materialStatus(state);
  const summary = el("div", "materials-summary");
  summary.append(el("small", "", round ? "核损补件 · 第 " + round + " 轮" : "本案材料"),
    el("h3", "", title), el("p", "", hint));
  panel.append(summary, el("p", "muted", "演练只生成合成照片，请勿提供真实证件或个人信息。"));
  panel.append(el("h3", "", "逐项质检"), checkList(state));
  if (action) {
    const button = el("button", "btn btn--primary", action.label);
    button.dataset.material = action.id;
    button.onclick = () => submit(action, button);
    panel.append(button);
  }
  if (state.role === "customer") {
    const prompts = el("div", "action-grid");
    for (const text of ["照片要怎么拍？", "我还要补什么资料？"]) {
      const question = el("button", "btn btn--secondary", text);
      question.dataset.overlayFocus = text;
      question.onclick = () => send(text);
      prompts.append(question);
    }
    panel.append(el("h3", "", "快捷发送到群聊"), prompts);
  }
  return panel;
}
