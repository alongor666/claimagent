// 只读合成场景。按需加载，单个模块失败不妨碍其它场景演练。
const scenes = [
  ["报案与企微", async () => (await import("./sim-channel.js")).createChannel],
  ["网点维修", async () => (await import("./sim-repair.js")).createRepair],
  ["管理与复核", async () => (await import("./sim-management.js")).createManagement],
  ["授权与装配", async () => (await import("./sim-core.js")).createCore],
];
const panel = document.querySelector("#simulator");
const find = selector => panel.querySelector(selector);
const slots = scenes.map(([name, load], index) => {
  const button = node("button", name);
  button.type = "button";
  button.onclick = () => select(index);
  find(".sim-switch").append(button);
  return { button, load };
});
let selected = 0;
let generation = 0;

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

// 只使用浏览器明确标记为本地的中文声音。没有可用声音时仍可人工核对文字。
let playback;
function stopPlayback() {
  if (!playback) return;
  playback.onend = playback.onerror = null;
  playback = undefined;
  window.speechSynthesis.cancel();
}
function addPlayback(text) {
  const synth = window.speechSynthesis;
  const button = node("button", "试听合成语音");
  const status = node("span", "");
  status.setAttribute("role", "status");
  button.type = "button";
  button.onclick = () => {
    if (playback) {
      stopPlayback();
      button.textContent = "试听合成语音";
      status.textContent = "已停止";
      return;
    }
    const voice = synth?.getVoices().find(v => v.localService && /^zh([-_]|$)/i.test(v.lang));
    if (!voice || !window.SpeechSynthesisUtterance) {
      status.textContent = "本机中文语音不可用，请核对转写摘录或转人工。";
      return;
    }
    const audio = new SpeechSynthesisUtterance(text);
    audio.voice = voice;
    audio.lang = voice.lang;
    playback = audio;
    button.textContent = "停止试听";
    status.textContent = "正在本机合成播放";
    audio.onend = audio.onerror = event => {
      if (playback !== audio) return;
      playback = undefined;
      button.textContent = "试听合成语音";
      status.textContent = event.type === "error" ? "播放失败，请核对文字或转人工。" : "试听结束";
    };
    synth.speak(audio);
  };
  find(".sim-actions").append(button, status);
}

function render(state, focus) {
  stopPlayback();
  const { title, detail, blocked, next, facts, actions, history } = state;
  find("#sim-step").textContent = title;
  find("#sim-detail").textContent = detail;
  find("#sim-block").hidden = !blocked;
  find("#sim-block").textContent = blocked ? "受阻 · " + blocked : "";
  find("#sim-next").textContent = next;
  find("dl").replaceChildren(...facts.flatMap(([label, value]) => [node("dt", label), node("dd", value)]));
  const list = find("ol");
  list.replaceChildren(...(history.length ? [...history].reverse() : ["尚无操作"]).map(entry => node("li", entry)));
  list.scrollTop = 0;
  const slot = slots[selected];
  slot.button.dataset.status = blocked ? "受阻" : actions.some(a => a.kind === "primary") ? "演练中" : "已完成";
  find(".sim-actions").replaceChildren(...actions.map(({ id, label, kind }) => {
    const button = node("button", label);
    button.dataset.kind = kind;
    button.dataset.action = id;
    button.onclick = () => {
      slot.model.act(id);
      render(slot.model.view(), true);
    };
    return button;
  }));
  if (state.audio) addPlayback(state.audio);
  if (focus) {
    find("#sim-step").focus({ preventScroll: true });
    panel.scrollTop = 0;
  }
}

async function select(index, reset = false) {
  stopPlayback();
  selected = index;
  const ticket = ++generation;
  const slot = slots[index];
  slots.forEach(({ button }, i) => button.setAttribute("aria-pressed", String(index === i)));
  find(".sim-actions").replaceChildren();
  find("#sim-step").textContent = "正在加载演练场景…";
  for (const selector of ["#sim-detail", "#sim-next", "dl", "ol"]) find(selector).replaceChildren();
  find("#sim-block").hidden = true;
  try {
    const create = await slot.load();
    if (ticket !== generation) return;
    if (reset || !slot.model) slot.model = create();
    render(slot.model.view(), reset);
  } catch {
    if (ticket !== generation) return;
    render({ title: "场景暂不可用", detail: "未执行新操作。", blocked: "未能加载该场景的演练组件。",
      next: "可切换到其他场景，或检查页面版本和网络后刷新重试。", facts: [], actions: [], history: [] });
  }
}

document.querySelector("#open-simulator").onclick = () => {
  panel.showModal();
  select(selected);
};
panel.addEventListener("close", () => {
  if (panel.open) return;
  stopPlayback();
  find(".sim-actions").replaceChildren();
  find("dl").replaceChildren();
});
window.addEventListener("pagehide", stopPlayback);
find("#sim-reset").onclick = () => select(selected, true);
