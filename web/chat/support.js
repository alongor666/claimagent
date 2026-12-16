import { el } from "./client.js";

const materialTasks = {
  photo: ["车损照片", "先在演练中提交一张近照，体验照片质量检查。"],
  rephoto: ["补拍受损部位", "原照片会保留。请避开反光，对焦受损部位，补一张清晰近照。"],
  clientClaim: ["有新的补件清单", "先接收清单，再按本轮要求补充现场照片。"],
  clientSupply: ["补充现场照片", "请补一张能看清事故现场和车辆位置的照片。"],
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
  if (done("photo")) return { title: "首张照片已提交", hint: "请等待顾问确认下一步补拍安排。" };
  return { title: "暂时无需上传", hint: "查勘安排确认后，这里会显示需要提交的照片。" };
}

export function materials(state, submit, draft) {
  const panel = el("section", "sheet-content materials");
  const { title, hint, round, action } = materialStatus(state);
  const summary = el("div", "materials-summary");
  summary.append(el("small", "", round ? "核损补件 · 第 " + round + " 轮" : "本案材料"),
    el("h3", "", title), el("p", "", hint));
  panel.append(summary, el("p", "muted", "演练只生成合成照片，请勿提供真实证件或个人信息。"));
  if (action) {
    const button = el("button", "btn btn--primary", action.label);
    button.dataset.material = action.id;
    button.onclick = () => submit(action, button);
    panel.append(button);
  }
  const prompts = el("div", "action-grid");
  for (const text of ["照片要怎么拍？", "我还要补什么资料？"]) {
    const question = el("button", "btn btn--secondary", text);
    question.onclick = () => draft(text);
    prompts.append(question);
  }
  panel.append(el("h3", "", "填入群聊，确认后发送"), prompts);
  return panel;
}
