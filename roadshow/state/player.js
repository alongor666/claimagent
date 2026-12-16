const audio = $("audio");
const {duration, actions, captions, speed} = scene05;
const keys = $("keys");
$("seek").max = duration;
$("demo").textContent = `观看示范 · ${speed}× · ${duration / speed} 秒`;
const milestones = actions.map(([, end]) => [end]);
let position = 0;
let playing = false;
let frame, timeout, round = 0, speech = false;
function show(t) {
  position = Math.max(0, Math.min(duration, t));
  paint(position);
  $("prev").disabled = position <= 0;
  $("next").disabled = position >= duration;
  $("play").textContent = playing ? "暂停" : position >= duration ? "重播" : position ? "继续播放" : "播放短样";
}
function stop() {
  round++;
  playing = false;
  clearTimeout(timeout);
  cancelAnimationFrame(frame);
  audio.pause();
  keys.pause();
  audio.onended = audio.onerror = audio.onwaiting = audio.onplaying = null;
  if (speech) window.speechSynthesis.cancel();
  speech = false;
  show(position);
}
function jump(t) {
  stop();
  show(t);
  $("soundStatus").textContent = "";
}
function tick() {
  if (!playing) return;
  const t = audio.currentTime;
  // 只在连续播放跨过输入起点时触发，跳段和拖动不补播键音。
  if (!keys.muted && actions.some(([start, end, who]) =>
    who !== "claim" && position < start && start <= t && t < end)) {
    keys.currentTime = 0;
    keys.play().catch(() => {}); // 音效失败不阻断人声和剧情。
  }
  show(t);
  frame = requestAnimationFrame(tick);
}
function manual() {
  stop();
  $("soundStatus").textContent = "配音不可用 · 已暂停，可用上下步或拖动查看字幕，点播放重试";
}
// 只调用设备本地中文音色；缺失时保留手动字幕。
function fallback(id) {
  if (round !== id || !playing) return;
  if (audio.hasAttribute("data-cast-required")) return manual();
  stop();
  const voice = window.speechSynthesis?.getVoices().find(v => v.localService && /^zh[-_]CN/i.test(v.lang));
  if (!voice || audio.muted) return manual();
  speech = playing = true;
  const token = round;
  $("soundStatus").textContent = "四声配音不可用 · 正在使用本机单声朗读";
  function read(index) {
    if (token !== round) return;
    if (index >= captions.length) return jump(duration);
    const end = captions[index+1]?.[0] ?? duration;
    const utterance = new SpeechSynthesisUtterance(captions[index][1]);
    utterance.voice = voice;
    utterance.lang = "zh-CN";
    utterance.rate = speed;
    const start = performance.now(), offset = position;
    let ended = false;
    utterance.onend = () => { ended = true; };
    utterance.onerror = () => { if (token === round) manual(); };
    window.speechSynthesis.speak(utterance);
    function update(now) {
      if (token !== round) return;
      const t = offset + (now - start) * speed / 1000;
      if (t > end + 10) return manual();
      show(Math.min(t, end));
      if (t >= end && ended) read(index + 1);
      else frame = requestAnimationFrame(update);
    }
    frame = requestAnimationFrame(update);
  }
  read(captions.findLastIndex(([start]) => position >= start));
}
function play() {
  if (position >= duration) show(0);
  const id = ++round;
  playing = true;
  $("soundStatus").textContent = "";
  const fail = () => fallback(id);
  audio.onerror = fail;
  audio.onwaiting = () => { clearTimeout(timeout); timeout = setTimeout(fail, 5000); };
  audio.onplaying = () => clearTimeout(timeout);
  audio.onended = () => {
    if (id !== round) return;
    if (audio.currentTime + .08 < duration) return fail();
    jump(duration);
  };
  if (audio.error) audio.load();
  audio.playbackRate = speed;
  audio.preservesPitch = true;
  audio.currentTime = position;
  audio.onwaiting();
  audio.play().then(() => { if (id === round) tick(); }).catch(fail);
  show(position);
}
function toggle() { if (playing) stop(); else play(); }
function next() { jump(milestones.find(([at]) => at > position)?.[0] ?? duration); }
function previous() { jump(milestones.findLast(([at]) => at < position)?.[0] ?? 0); }
$("play").onclick = toggle;

$("prev").onclick = previous;
$("next").onclick = next;

$("seek").oninput = event => jump(Number(event.target.value));
$("effects").onclick = () => {
  keys.muted = !keys.muted;
  if (keys.muted) keys.pause();
  $("effects").textContent = keys.muted ? "键音关" : "键音开";
  $("effects").setAttribute("aria-pressed", String(!keys.muted));
};
$("voice").onclick = () => {
  if (speech) stop();
  audio.muted = !audio.muted;
  $("voice").textContent = audio.muted ? "配音关" : "配音开";
};
window.addEventListener("keydown", event => {
  if (shown === live || event.target.matches("input,textarea") || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === "Space" && !event.target.matches("button")) toggle();
  else if (event.key === "ArrowLeft") previous();
  else if (event.key === "ArrowRight") next();
  else return;
  event.preventDefault();
});
const drafts = {};
function preview() {
  for (const role of roles) drafts[role] = [$(role).value, $(role).placeholder];
  $("live").hidden = true;
  $("sample").hidden = false;
  $("source").textContent = "四声演练 · 1.5× · 模拟计时";
  show(0);
}
$("demo").onclick = () => { preview(); play(); };
$("back").onclick = () => {
  stop();
  $("sample").hidden = true;
  $("live").hidden = false;
  $("source").textContent = "本机对话 · 示例 / 合成";
  for (const role of roles) {
    [$(role).value, $(role).placeholder] = drafts[role];
    $(role + "Form").classList.remove("typing");
  }
  for (const btn of document.querySelectorAll(".pressed")) btn.classList.remove("pressed");
  draw(live);
};
window.addEventListener("pagehide", () => { if (playing) stop(); });
