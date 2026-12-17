import { el } from "./client.js";
import { originalScenes, scenes } from "./v3-show-scenes.js";
import { renderStage } from "./v3-show-stage.js";
import { recap, walkthrough } from "./v3-show-extension.js";

const $ = id => document.getElementById(id);
const speed = 1.5;
const duration = scenes.at(-1).start + scenes.at(-1).duration;
const chapterGroups = [
  ["project", scenes[0].start],
  ["demo", scenes[4].start],
  ["walkthrough", walkthrough.start],
  ["recap", recap[0].start],
];
const names = { n: "解说", c: "客户", a: "精灵 AI", w: "理赔顾问" };
const cues = scenes.flatMap(scene => scene.lines.map(([at, role, text], index) => ({
  at: scene.start + at, role, text, index,
})));
const stamp = seconds => [Math.floor(seconds / 60), Math.floor(seconds % 60)]
  .map(n => String(n).padStart(2, "0")).join(":");
const cast = $("cast");
let audioContext;
let castMissing = false;
let castReady = false;
let castEnd = duration;
let usingCast = false;
let voice = true;
let keys = true;
let running = false;
let position = 0;
let scene = -1;
let cue;
let epoch = 0;
let frame, origin, idleTimer;
let speaking = false;

// 键音本地合成，手动拖动与跳段不补播。
function keyTap() {
  if (!keys || audioContext?.state !== "running") return;
  const ctx = audioContext;
  for (const [offset, hz] of [[0, 740], [.08, 930], [.17, 650]]) {
    const t = ctx.currentTime + offset;
    const sound = ctx.createOscillator();
    sound.frequency.setValueAtTime(hz, t);
    sound.frequency.exponentialRampToValueAtTime(220, t + .04);
    const volume = ctx.createGain();
    volume.gain.setValueAtTime(.026, t);
    volume.gain.exponentialRampToValueAtTime(.0001, t + .05);
    sound.connect(volume).connect(ctx.destination);
    sound.start(t);
    sound.stop(t + .05);
  }
}

function stopSpeech() {
  if (speaking) window.speechSynthesis.cancel();
  speaking = false;
}

function narrate() {
  stopSpeech();
  if (usingCast || !voice || !running || !cue || position - cue.at > .8) return;
  const local = window.speechSynthesis?.getVoices().find(v => v.localService && /^zh[-_]CN/i.test(v.lang));
  if (!local) return;
  const utterance = new SpeechSynthesisUtterance(cue.text);
  utterance.voice = local;
  utterance.lang = "zh-CN";
  utterance.rate = speed;
  utterance.onerror = () => {
    if (!window.speechSynthesis.speaking && !usingCast) $("status").textContent = "配音不可用 · 字幕演示";
  };
  window.speechSynthesis.speak(utterance);
  speaking = true;
  $("status").textContent = "本机中文语音 · 1.5×";
}

function soundStatus() {
  $("voice").textContent = voice ? "配音开" : "配音关";
  $("voice").setAttribute("aria-pressed", String(voice));
  $("status").textContent = !voice ? "仅字幕"
    : castMissing || position >= castEnd ? "录制配音不可用 · 字幕演示"
    : !castReady ? "正在加载配音…"
    : castEnd === duration ? "录制配音 · 15:00" : "前八分钟四声配音 · 1.5×";
}

const chapters = scenes.map(({ title, start }, index) => {
  const item = el("button");
  item.append(el("b", "", String(index + 1).padStart(2, "0")), el("span", "", title), el("small", "", stamp(start)));
  item.onclick = () => {
    $("directory").close();
    move(start, true);
  };
  $("chapters").append(item);
  return item;
});

function paint(t) {
  const index = scenes.findLastIndex(s => s.start <= t);
  if (scene !== index) {
    scene = index;
    $("prev").disabled = scene === 0;
    $("next").disabled = scene === scenes.length - 1;
    chapters.forEach((item, i) => item.setAttribute("aria-current", String(i === scene)));
    const group = chapterGroups.findLastIndex(([, at]) => at <= t);
    chapterGroups.forEach(([id], i) => $(id).setAttribute("aria-current", String(i === group)));
    $("stage").dataset.scene = String(index + 1);
  }
  const current = cues.findLast(c => c.at <= t);
  const cueChanged = cue !== current;
  if (cueChanged) {
    cue = current;
    $("speaker").textContent = names[cue.role];
    $("speaker").dataset.role = cue.role;
    $("line").textContent = cue.text;
  }
  const next = cues.find(c => c.at > t);
  if (running && next && "cw".includes(next.role) && position < next.at - .3 && t >= next.at - .3) keyTap();
  $("cueProgress").value = (t - cue.at) / ((next?.at ?? duration) - cue.at);
  renderStage($("stage"), scene, cue, next, t, cues);
  position = t;
  if (cueChanged) narrate();
  $("elapsed").textContent = stamp(t);
  $("seek").value = t.toFixed(1);
  $("seek").setAttribute("aria-valuetext", stamp(t));
}

function reveal() {
  clearTimeout(idleTimer);
  document.body.classList.remove("idle");
  if (running) idleTimer = setTimeout(() => document.body.classList.add("idle"), 3600);
}
function controls() {
  document.body.classList.toggle("running", running);
  document.body.classList.toggle("show-complete", position >= duration);
  $("play").textContent = running ? "暂停" : position >= duration ? "重播" : !position ? "开始路演" : "继续";
  reveal();
}
function stop() {
  ++epoch;
  clearTimeout(stallTimer);
  running = false;
  cast.onplaying = cast.onwaiting = null;
  cast.pause();
  stopSpeech();
  cancelAnimationFrame(frame);
  controls();
}

// 录制音轨锁定演示时钟。字幕模式使用单调时钟。
function tick() {
  if (!running) return;
  // 音轨装载中保留用户选择的起点，禁止回跳至第一段。
  const t = !usingCast ? (performance.now() - origin) / 1000
    : !castReady || cast.seeking ? position : cast.currentTime / speed;
  if (t >= duration || (usingCast && cast.ended && castEnd === duration)) {
    paint(duration);
    stop();
    return;
  }
  if (usingCast && cast.ended && castEnd < duration) {
    usingCast = false;
    origin = performance.now() - castEnd * 1000;
    paint(castEnd);
    soundStatus();
  } else {
    paint(t);
  }
  frame = requestAnimationFrame(tick);
}

let stallTimer;
function fallback(id) {
  if (id !== epoch || castMissing) return;
  castMissing = true;
  usingCast = false;
  cast.pause();
  origin = performance.now() - position * 1000;
  soundStatus();
  narrate();
}

function play() {
  const id = ++epoch;
  running = true;
  usingCast = !castMissing && position < castEnd;
  controls();
  if (window.AudioContext && keys) {
    try {
      audioContext ??= new AudioContext();
      audioContext.resume().catch(() => {});
    } catch { /* 键音不阻塞演示 */ }
  }
  origin = performance.now() - position * 1000;
  if (!usingCast) narrate();
  else {
    cast.onwaiting = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => fallback(id), 4000);
    };
    cast.onplaying = () => clearTimeout(stallTimer);
    cast.onwaiting();
    const startTrack = () => {
      if (id !== epoch || !usingCast || !running) return;
      if (position >= castEnd) {
        usingCast = false;
        clearTimeout(stallTimer);
        origin = performance.now() - position * 1000;
        soundStatus();
        narrate();
        return;
      }
      cast.playbackRate = speed;
      cast.preservesPitch = true;
      cast.currentTime = position * speed;
      cast.play().catch(() => fallback(id));
    };
    if (castReady) startTrack();
    else cast.addEventListener("loadedmetadata", startTrack, { once: true });
  }
  tick();
}

function move(t, resume = running) {
  stop();
  paint(Math.max(0, Math.min(duration, t)));
  soundStatus();
  if (resume) play();
  else controls();
}
function toggle() {
  if (running) stop();
  else if (position >= duration) move(0, true);
  else play();
}

// 一次装入整条音轨后再跳段，避免不支持 Range 的静态服务把音频重播到开头。
async function preload() {
  try {
    let response = await fetch("v3-show-15.local.mp3", { redirect: "error" });
    if (response.status === 404) {
      response = await fetch("v3-show.local.mp3", { redirect: "error" });
      const last = originalScenes.at(-1);
      castEnd = last.start + last.duration;
    }
    if (!response.ok) return fallback(epoch);
    const data = await response.blob();
    if (castMissing) return;
    cast.onerror = () => fallback(epoch);
    cast.onloadedmetadata = () => {
      if (!Number.isFinite(cast.duration) || Math.abs(cast.duration / speed - castEnd) > .1) return fallback(epoch);
      castReady = true;
      soundStatus();
    };
    cast.src = URL.createObjectURL(data);
  } catch { fallback(epoch); }
}
void preload();
$("play").onclick = toggle;
for (const [id, at] of chapterGroups) $(id).onclick = () => move(at, true);
$("seek").max = duration;
$("total").textContent = stamp(duration);
$("prev").onclick = () => move(scenes[scene - 1].start);
$("next").onclick = () => move(scenes[scene + 1].start);
$("reset").onclick = () => move(scenes[scene].start, false);
$("seek").oninput = event => move(Number(event.target.value));
$("keys").onclick = () => {
  keys = !keys;
  $("keys").textContent = keys ? "键音开" : "键音关";
  $("keys").setAttribute("aria-pressed", String(keys));
};
$("voice").onclick = () => {
  voice = !voice;
  cast.muted = !voice;
  soundStatus();
  narrate();
};
$("fullscreen").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { $("status").textContent = "当前浏览器无法全屏"; }
};
$("catalog").onclick = () => $("directory").showModal();
$("close").onclick = () => $("directory").close();
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || $("directory").open) return;
  reveal();
  if (event.target.tagName === "INPUT") return;
  if (event.code === "Space" && !event.target.closest("a, button:focus-visible")) {
    event.preventDefault();
    toggle();
  }
  if (event.code === "KeyF") $("fullscreen").click();
  if (event.key === "ArrowRight") $("next").click();
  if (event.key === "ArrowLeft") $("prev").click();
});
for (const type of ["pointermove", "pointerdown", "focusin"]) document.addEventListener(type, reveal);
window.addEventListener("pagehide", stop);
paint(0);
soundStatus();
controls();
