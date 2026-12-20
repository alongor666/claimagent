import { el } from "./client.js";
import { scenes } from "./v3-show-scenes.js";
import { renderStage } from "./v3-show-stage.js";
import { originalNarration, recap, walkthrough } from "./v3-show-extension.js";
import * as compact from "./v3-show-timing.js";
import { createKeySound, mountSummaryBoard, renderPresenterTip } from "./show-host-controls.js";

const original = new URL(location.href).searchParams.get("edition") === "original";
const { duration, trackSpeed: speed, toPlaybackTime, toSourceTime } = original
  ? compact.originalPlayback((await import("./v3-show-original-timing.js")).originalAnchors)
  : compact;
const { sourceDuration } = compact;

const $ = id => document.getElementById(id);
const chapterGroups = [
  ["project", scenes[0].start],
  ["demo", scenes[4].start],
  ["walkthrough", walkthrough.start],
  ["recap", recap[0].start],
];
const names = { n: "解说", c: "客户", a: "精灵 AI", w: "理赔顾问" };
const cues = scenes.flatMap(scene => scene.lines.map(([at, role, text], index) => ({
  at: scene.start + at, role, text: original ? originalNarration.get(scene.start + at) ?? text : text, index,
})));
const stamp = seconds => [Math.floor(seconds / 60), Math.floor(seconds % 60)]
  .map(n => String(n).padStart(2, "0")).join(":");
const cast = $("cast");
const trackLength = duration * speed;
let playbackRate = speed;
const keySound = createKeySound();
let castMissing = false;
let castTimedOut = false;
let castSlow = false;
let castPercent = null;
let castReady = false;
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
let stepByStep = false;

function stopSpeech() {
  if (speaking) window.speechSynthesis.cancel();
  speaking = false;
}

function narrate() {
  stopSpeech();
  if (usingCast || !voice || !running || !cue || position - toPlaybackTime(cue.at) > .8) return;
  const local = window.speechSynthesis?.getVoices().find(v => v.localService && /^zh[-_]CN/i.test(v.lang));
  if (!local) return;
  const utterance = new SpeechSynthesisUtterance(cue.text);
  utterance.voice = local;
  utterance.lang = "zh-CN";
  utterance.rate = playbackRate;
  utterance.onerror = () => {
    if (!window.speechSynthesis.speaking && !usingCast) $("status").textContent = "配音不可用 · 字幕演示";
  };
  window.speechSynthesis.speak(utterance);
  speaking = true;
  $("status").textContent = "本机中文语音 · " + rateLabel();
}

const displayedTime = playback => playback * speed / playbackRate;
const baseTime = displayed => displayed * playbackRate / speed;
const rateLabel = () => Number(playbackRate.toFixed(3)) + "×";
const resetClock = () => { origin = performance.now() - displayedTime(position) * 1000; };

function soundStatus() {
  $("voice").textContent = voice ? "配音开" : "配音关";
  $("voice").setAttribute("aria-pressed", String(voice));
  $("status").textContent = !voice ? "仅字幕"
    : castMissing ? (castTimedOut ? "录制配音加载超时 · 已切换字幕演示" : "录制配音不可用 · 字幕演示")
    : !castReady ? (castSlow
      ? `正在缓冲录制配音${castPercent !== null ? ` ${castPercent}%` : ""}，可直接点开始以字幕演示…`
      : "正在加载配音…")
    : "录制配音 · " + stamp(displayedTime(duration));
}

const chapters = scenes.map(({ title, start }, index) => {
  const item = el("button");
  item.append(el("b", "", String(index + 1).padStart(2, "0")), el("span", "", title), el("small", "", stamp(displayedTime(toPlaybackTime(start)))));
  item.onclick = () => {
    $("directory").close();
    move(toPlaybackTime(start), true);
  };
  $("chapters").append(item);
  return item;
});

function paint(playback) {
  const t = Math.min(sourceDuration, toSourceTime(playback) + 1e-8);
  const index = scenes.findLastIndex(s => s.start <= t);
  if (scene !== index) {
    scene = index;
    $("prev").disabled = scene === 0;
    $("next").disabled = scene === scenes.length - 1;
    chapters.forEach((item, i) => item.setAttribute("aria-current", String(i === scene)));
    const group = chapterGroups.findLastIndex(([, at]) => at <= t);
    chapterGroups.forEach(([id], i) => $(id).setAttribute("aria-current", String(i === group)));
    $("stage").dataset.scene = String(index + 1);
    renderPresenterTip($("presenterTip"), index, scenes[index]);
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
  const nextTap = next ? toPlaybackTime(next.at) - .3 : Infinity;
  if (running && next && "cw".includes(next.role) && position < nextTap && playback >= nextTap && keys) keySound.tap();
  $("cueProgress").value = (t - cue.at) / ((next?.at ?? sourceDuration) - cue.at);
  renderStage($("stage"), scene, cue, next, t, cues);
  position = playback;
  if (cueChanged) narrate();
  const displayed = displayedTime(playback);
  $("elapsed").textContent = stamp(displayed);
  $("seek").value = displayed;
  $("seek").setAttribute("aria-valuetext", stamp(displayed));
}

function updateRate() {
  const automatic = $("rate").value === "auto";
  $("targetLabel").hidden = !automatic;
  const target = $("targetMinutes");
  if (automatic && !target.reportValidity()) return;
  playbackRate = automatic ? trackLength / (target.valueAsNumber * 60) : Number($("rate").value);
  cast.playbackRate = playbackRate;
  resetClock();
  $("actualRate").textContent = automatic ? rateLabel() : "";
  $("seek").max = displayedTime(duration);
  $("total").textContent = stamp(displayedTime(duration));
  chapters.forEach((item, i) => { item.lastChild.textContent = stamp(displayedTime(toPlaybackTime(scenes[i].start))); });
  paint(position);
  soundStatus();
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
  const t = !usingCast ? baseTime((performance.now() - origin) / 1000)
    : !castReady || cast.seeking ? position : Math.max(position, cast.currentTime / speed);
  if (t >= duration || (usingCast && cast.ended)) {
    paint(duration);
    stop();
    return;
  }
  paint(t);
  frame = requestAnimationFrame(tick);
}

let stallTimer;
function fallback(id) {
  if (id !== epoch || castMissing) return;
  castMissing = true;
  usingCast = false;
  cast.pause();
  resetClock();
  soundStatus();
  narrate();
}

function play() {
  const id = ++epoch;
  running = true;
  usingCast = !castMissing;
  controls();
  if (keys) keySound.enable();
  resetClock();
  if (!usingCast) narrate();
  else {
    cast.onwaiting = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => fallback(id), 4000);
    };
    cast.onplaying = () => clearTimeout(stallTimer);
    const startTrack = () => {
      if (id !== epoch || !usingCast || !running) return;
      cast.playbackRate = playbackRate;
      cast.preservesPitch = true;
      cast.currentTime = position * speed;
      cast.onwaiting();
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
  const controller = new AbortController();
  const slowTimer = setTimeout(() => {
    if (!castReady && !castMissing) {
      castSlow = true;
      soundStatus();
    }
  }, 2500);
  const timeoutTimer = setTimeout(() => {
    if (!castReady && !castMissing) {
      castTimedOut = true;
      controller.abort();
      fallback(epoch);
    }
  }, 15000);
  try {
    const response = await fetch(original ? "v3-show-original.local.mp3" : "v3-show-10.local.mp3", {
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) return fallback(epoch);
    const totalBytes = Number(response.headers.get("content-length")) || 0;
    let data;
    if (totalBytes > 0 && response.body?.getReader) {
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        const pct = Math.min(99, Math.floor((received / totalBytes) * 100));
        if (pct !== castPercent) {
          castPercent = pct;
          if (castSlow && !castReady && !castMissing) soundStatus();
        }
      }
      data = new Blob(chunks, { type: response.headers.get("content-type") || "audio/mpeg" });
    } else {
      data = await response.blob();
    }
    if (castMissing) return;
    cast.onerror = () => fallback(epoch);
    cast.onloadedmetadata = () => {
      if (!Number.isFinite(cast.duration) || Math.abs(cast.duration / speed - duration) > .1) return fallback(epoch);
      castReady = true;
      castSlow = false;
      soundStatus();
    };
    cast.src = URL.createObjectURL(data);
  } catch {
    if (controller.signal.aborted) castTimedOut = true;
    fallback(epoch);
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(timeoutTimer);
  }
}
void preload();
$("play").onclick = toggle;
for (const [id, at] of chapterGroups) $(id).onclick = () => move(toPlaybackTime(at), true);
$("rate").onchange = updateRate;
$("targetMinutes").onchange = updateRate;
$("prev").onclick = () => move(toPlaybackTime(scenes[scene - 1].start));
$("next").onclick = () => move(toPlaybackTime(scenes[scene + 1].start));
$("reset").onclick = () => move(toPlaybackTime(scenes[scene].start), false);
$("seek").oninput = event => move(baseTime(Number(event.target.value)));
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
$("openRate").onclick = () => $("rateOptions").showModal();
$("closeRate").onclick = () => $("rateOptions").close();
$("stepMode").onclick = () => {
  stepByStep = !stepByStep;
  $("stepMode").setAttribute("aria-pressed", String(stepByStep));
  $("stepMode").textContent = stepByStep ? "退出步进" : "步进";
  $("stepNext").hidden = !stepByStep;
  $("presenterTip").hidden = !stepByStep;
  if (stepByStep) {
    stop();
    const index = Math.max(0, scene);
    renderPresenterTip($("presenterTip"), index, scenes[index]);
  }
};
$("stepNext").onclick = () => {
  const nextCue = cues.find(c => c.at > toSourceTime(position) + 1e-8);
  if (nextCue) move(toPlaybackTime(nextCue.at), false);
  else $("summaryBoard").click();
};
mountSummaryBoard($("summaryDialog"), $("summaryBoard"), stop);
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing
      || $("directory").open || $("rateOptions").open || $("summaryDialog").open) return;
  reveal();
  if (event.target.matches("input, select")) return;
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
if (original) {
  $("rate").value = "1";
  $("otherEdition").href = "v3-show.html";
  $("otherEdition").textContent = "打开十分钟版";
}
updateRate();
controls();
