const $ = id => document.getElementById(id);
const stamp = t => [Math.floor(t / 60), Math.floor(t % 60)].map(n => String(n).padStart(2, "0")).join(":");
const roles = ["customer", "staff"];
const names = { customer: "客户", staff: "专属理赔顾问" };
const localTime = ms => new Date(ms).toTimeString().slice(0, 8);
const demoTime = sec => "10:" + stamp(24 * 60 + sec);
function blank() {
  return { messages: [], requested: null, claimed: null, replied: null };
}
const live = blank();
let demo = blank();
let shown = null;
let count = 0;
function append(state, who, body, at) {
  if (who === "claim") {
    if (state.requested === null || state.claimed !== null) return;
    state.claimed = at;
    state.messages.push({ who: "notice", body: "专属理赔顾问已接手群聊", at });
    return;
  }
  state.messages.push({ who, body, at });
  if (who === "customer" && state.requested === null && /投诉|人工|找真人/.test(body.normalize("NFKC").replace(/[\s\p{Cf}\p{P}]/gu, ""))) {
    state.requested = at;
    state.messages.push({ who: "notice", body: "已发出人工接手请求，正在等待顾问接手", at });
  }
  if (who === "staff" && state.claimed !== null && state.replied === null) state.replied = at;
}
function bottom(box) {
  if (box.scrollHeight > box.clientHeight) box.scrollTop = box.scrollHeight - box.clientHeight;
}
for (const role of roles) {
  const box = $(role + "Chat");
  new ResizeObserver(() => bottom(box)).observe(box);
}
function draw(state) {
  const sample = state !== live;
  const timeOf = sample ? demoTime : at => localTime(at * 1000);
  const waiting = state.requested !== null && state.claimed === null;
  if (shown !== state) {
    for (const role of roles) $(role + "Chat").replaceChildren();
    count = 0;
    shown = state;
  }
  if (count !== state.messages.length) {
    for (const role of roles) {
      const box = $(role + "Chat");
      for (const {who, body, at} of state.messages.slice(count)) {
        const row = document.createElement("div");
        row.className = "bubble " + (who === role ? "mine" : who);
        if (who !== "notice") {
          const label = document.createElement("small");
          label.textContent = names[who] + "　" + timeOf(at);
          row.append(label);
        }
        const text = document.createElement("p");
        text.textContent = body;
        row.append(text);
        box.append(row);
      }
      bottom(box);
    }
    count = state.messages.length;
  }
  $("badge").textContent = waiting ? "等待接手" : state.replied !== null ? "人工跟进中" : state.claimed !== null ? "顾问已接手" : "已入群";
  $("mode").textContent = waiting ? "待接手 · 助理静默" : state.claimed !== null ? "助理已静默" : "在线";
  $("mode").classList.toggle("warn", waiting);
  $("badge").classList.toggle("warn", waiting);
  $("claim").hidden = !waiting;
  $("respond").hidden = waiting;
  for (const [key, from] of [["requested"], ["claimed","requested"], ["replied","claimed"]]) {
    const at = state[key];
    $(key).textContent = at === null ? "—" : timeOf(at) + (from ? " · " + Math.floor(at - state[from]) + " 秒" : "");
  }
  for (const role of roles) $(role).readOnly = sample;
  $("claim").disabled = sample;
  enableSends();
}
function enableSends() {
  $("send").disabled = shown !== live || !$("customer").value.trim();
  $("respond").disabled = shown !== live || !$("staff").value.trim();
}
for (const role of roles) {
  const input = $(role);
  input.maxLength = 800;
  input.oninput = enableSends;
  input.onkeydown = event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    $(role + "Form").requestSubmit();
  };
  $(role + "Form").onsubmit = event => {
    event.preventDefault();
    const body = input.value.trim();
    if (shown !== live || !body) return;
    if (role === "staff" && !$("claim").hidden) {
      $("hint").textContent = "请先接手群聊，再发送回复。草稿已保留。";
      return;
    }
    append(live, role, body, Date.now() / 1000);
    input.value = "";
    draw(live);
    $("hint").textContent = names[role] + "已发送 · " + ($("claim").hidden ? "两端消息已同步" : "请在理赔顾问端接手群聊");
    input.focus({preventScroll:true});
  };
}
$("claim").onclick = () => {
  if (shown !== live) return;
  append(live, "claim", "", Date.now() / 1000);
  draw(live);
  $("hint").textContent = "顾问已接手，请输入回复并说明下一步。";
  $("staff").focus({preventScroll:true});
};
$("reset").onclick = () => {
  Object.assign(live, blank());
  shown = null;
  for (const role of roles) $(role).value = "";
  draw(live);
  $("hint").textContent = "已开始新演练。双方可自由输入，按 Enter 发送。";
};
function paint(t) {
  const finished = scene05.actions.filter(([, end]) => end <= t);
  if (finished.length < demo.index) demo = blank();
  for (let i = demo.index || 0; i < finished.length; i++) {
    const [, , who, body] = finished[i];
    append(demo, who, body, scene05.eventTimes[i]);
  }
  demo.index = finished.length;
  draw(demo);
  const action = scene05.actions.find(([start,end]) => start <= t && t < end);
  for (const role of roles) {
    const active = action?.[2] === role;
    $(role + "Form").classList.toggle("typing", active);
    const progress = active ? (t - action[0]) / (action[1] - action[0]) : 0;
    const text = active ? action[3].slice(0, Math.ceil(action[3].length * progress / .72)) : "";
    if ($(role).value !== text) {
      $(role).value = text;
      bottom($(role));
    }
    $(role).placeholder = " ";
  }
  for (const [id,who] of [["send","customer"],["respond","staff"],["claim","claim"]]) {
    $(id).classList.toggle("pressed", action?.[2] === who && action[1] - t < .1);
  }
  const [, line, speaker] = scene05.captions.findLast(([start]) => t >= start);
  if ($("line").textContent !== line) {
    $("speaker").textContent = speaker;
    $("line").textContent = line;
  }
  $("seek").value = t;
  $("time").textContent = $("filmTime").textContent = stamp(t / scene05.speed) + " / " + stamp(scene05.duration / scene05.speed);
  $("progress").style.setProperty("--played", (100 * t / scene05.duration) + "%");
}
draw(live);
