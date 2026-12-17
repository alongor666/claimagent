import { el } from "./client.js";
import { chapters, cues } from "./v4-show-timeline.js";
import { renderV4Story } from "./v4-show-stage.js";
import { playKeyTap } from "./show-key-audio.js";
import { renderStage } from "./v3-show-stage.js";
import { mountLiveStage } from "./v4-live.js";
import { v4Anchors, v4AudioFile, v4Duration, v4SourceDuration } from "./v4-show-media.js";

const byId = id => document.getElementById(id);
const stage = byId("stage");
const storyStage = byId("story-stage");
const recordedStage = byId("recorded-stage");
const cast = byId("cast");
const seek = byId("seek");
const play = byId("play");
const status = byId("status");
const directory = byId("directory");
const live = mountLiveStage(byId("live-stage"));
const speakers = { n: "解说", c: "客户", a: "精灵 AI", w: "理赔顾问" };
const marks = [
  ["project", chapters[0]],
  ["demo", chapters.find(chapter => chapter.start === 180)],
  ["recap", chapters.find(chapter => chapter.group === "项目复盘")],
  ["bonus", chapters.at(-1)],
];

function stamp(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(number => String(number).padStart(2, "0")).join(":");
}

function mapTime(value, input, output) {
  const index = v4Anchors.findLastIndex(anchor => anchor[input] <= value);
  const a = v4Anchors[Math.max(index, 0)];
  const b = v4Anchors[index + 1];
  if (!b || index < 0) return a[output];
  return a[output] + (value - a[input]) * (b[output] - a[output]) / (b[input] - a[input]);
}

const toPlayback = source => mapTime(source, 0, 1);
const toSource = seconds => mapTime(seconds, 1, 0);
const castMatchesTimeline = () => Number.isFinite(cast.duration) && Math.abs(cast.duration - v4Duration) < .15;
let position = 0;
let currentChapter;
let currentCue;
let frame;
let playAttempt;
let showingLive = false;
let liveReturnPosition = 0;
let unusable = false;
let stepMode = false;
let keyboardSound = true;
let keyAt = Infinity;
let audioContext;
const hostOptions = byId("host-options");

const chapterButtons = chapters.map(chapter => {
  const button = el("button");
  button.type = "button";
  button.append(el("span", "", chapter.title),
    el("small", "", stamp(toPlayback(chapter.source))));
  button.addEventListener("click", () => {
    directory.close();
    moveToChapter(chapter);
  });
  byId("chapters").append(button);
  return button;
});

function paint(seconds) {
  position = Math.min(v4Duration, Math.max(0, seconds));
  const source = toSource(position);
  const chapter = chapters.findLast(item => item.source <= source + 1e-8);
  const cue = cues.findLast(item => item.source <= source + 1e-8);
  const next = cues.find(item => item.source > source + 1e-8);
  if (chapter !== currentChapter) {
    currentChapter = chapter;
    stage.parentElement.scrollTop = 0;
    storyStage.hidden = !chapter.group;
    recordedStage.hidden = Boolean(chapter.group);
    if (chapter.group) {
      delete stage.dataset.scene;
      renderV4Story(storyStage, chapter);
    } else stage.dataset.scene = String(chapter.index + 1);
    byId("prev").disabled = chapter === chapters[0];
    byId("next").disabled = chapter === chapters.at(-1);
    chapterButtons.forEach((button, i) => button.setAttribute("aria-current", String(chapters[i] === chapter)));
    const mark = marks.findLast(([, first]) => first.source <= source + 1e-8);
    for (const [id] of marks) byId(id).setAttribute("aria-current", String(id === mark[0]));
  }
  if (cue !== currentCue) {
    currentCue = cue;
    keyAt = next && "cw".includes(next.role) ? toPlayback(next.source) - .3 : Infinity;
    byId("speaker").textContent = speakers[cue.role];
    byId("speaker").dataset.role = cue.role;
    byId("line").textContent = cue.text;
  }
  byId("step").disabled = !next;
  const originalSource = Math.min(v4SourceDuration, source);
  byId("cueProgress").value = (source - cue.source) / ((next?.source ?? v4SourceDuration) - cue.source);
  if (!chapter.group) {
    renderStage(recordedStage, chapter.index, cue, next, originalSource, cues, { v4: true, title: chapter.title });
  }
  byId("elapsed").textContent = stamp(position);
  seek.value = position;
  seek.setAttribute("aria-valuetext", stamp(position));
}

function setPlaying(playing) {
  play.textContent = playing ? "暂停" : position > 0 ? "继续" : "开始路演";
}

function stop() {
  playAttempt = undefined;
  cast.pause();
  cancelAnimationFrame(frame);
  setPlaying(false);
}

function frameUpdate() {
  if (!playAttempt || cast.paused) return;
  if (keyboardSound && !cast.muted && position < keyAt && cast.currentTime >= keyAt) playKeyTap(audioContext);
  paint(cast.currentTime);
  frame = requestAnimationFrame(frameUpdate);
}

function fail(message) {
  stop();
  unusable = true;
  status.textContent = message;
  play.disabled = true;
}

function leaveLive() {
  if (!showingLive) return;
  live.leave();
  showingLive = false;
  byId("playback").hidden = false;
  stage.hidden = false;
  move(liveReturnPosition);
  byId("open-live").focus();
}

function enterLive(returnPosition) {
  liveReturnPosition = returnPosition;
  stop();
  showingLive = true;
  stage.hidden = true;
  byId("playback").hidden = true;
  live.enter();
}

function finish() {
  if (!playAttempt || unusable || !castMatchesTimeline()) return;
  paint(v4Duration);
  enterLive(toPlayback(chapters.at(-1).source));
}

function prepareKeySound() {
  if (!window.AudioContext || !keyboardSound || cast.muted) return;
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => {});
}

async function start() {
  if (unusable || showingLive || playAttempt) return;
  const attempt = {};
  playAttempt = attempt;
  setStepMode(false);
  prepareKeySound();
  cast.playbackRate = Number(byId("rate").value);
  setPlaying(true);
  try {
    await cast.play();
  } catch {
    if (playAttempt !== attempt) return;
    stop();
    status.textContent = "原速配音暂未播放，请重试。";
    return;
  }
  if (playAttempt !== attempt) return;
  cancelAnimationFrame(frame);
  frameUpdate();
}

function move(seconds) {
  const target = Math.max(0, Math.min(v4Duration - .05, seconds));
  if (cast.readyState >= HTMLMediaElement.HAVE_METADATA) cast.currentTime = target;
  paint(target);
  setPlaying(Boolean(playAttempt));
}

function moveToChapter(chapter) {
  if (showingLive) leaveLive();
  move(toPlayback(chapter.source));
}

function moveRelative(offset) {
  const chapter = chapters[chapters.indexOf(currentChapter) + offset];
  if (chapter) moveToChapter(chapter);
}

cast.addEventListener("loadedmetadata", () => {
  if (!castMatchesTimeline()) return fail("原速配音与时间轴不匹配，请核对本次发布产物。");
  cast.currentTime = position;
});
cast.addEventListener("canplay", () => {
  if (!unusable) soundStatus();
});
cast.addEventListener("waiting", () => {
  if (!unusable) status.textContent = "正在加载原速配音…";
});
cast.addEventListener("playing", () => {
  if (!unusable) soundStatus();
});
cast.addEventListener("ended", finish);
cast.addEventListener("error", () => fail("原速配音不可用，请核对本次发布产物。"));
for (const [id, chapter] of marks) byId(id).addEventListener("click", () => moveToChapter(chapter));
byId("open-live").addEventListener("click", () => enterLive(playAttempt ? cast.currentTime : position));
byId("leave-live").addEventListener("click", leaveLive);
byId("catalog").addEventListener("click", () => directory.showModal());
byId("close").addEventListener("click", () => directory.close());
byId("host").addEventListener("click", () => hostOptions.showModal());
byId("close-host").addEventListener("click", () => hostOptions.close());
byId("rate").addEventListener("change", event => {
  cast.playbackRate = Number(event.target.value);
  if (!unusable && cast.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) soundStatus();
});

function soundStatus() {
  const rate = cast.playbackRate;
  status.textContent = (cast.muted ? "配音已静音" : "录制配音") + " · " + rate + "×" + (rate === 1 ? " 原速" : "");
}

function toggleSound(id, label, enabled) {
  byId(id).setAttribute("aria-pressed", String(enabled));
  byId(id).textContent = label + (enabled ? "开" : "关");
}

byId("voice").addEventListener("click", () => {
  cast.muted = !cast.muted;
  toggleSound("voice", "配音", !cast.muted);
  if (!unusable && cast.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) soundStatus();
  prepareKeySound();
});
byId("keys").addEventListener("click", () => {
  keyboardSound = !keyboardSound;
  toggleSound("keys", "键音", keyboardSound);
  prepareKeySound();
});
function setStepMode(enabled) {
  stepMode = enabled;
  byId("step-mode").setAttribute("aria-pressed", String(enabled));
  byId("step-mode").textContent = enabled ? "退出步进" : "步进";
  byId("step").hidden = !enabled;
}
byId("step-mode").addEventListener("click", () => {
  setStepMode(!stepMode);
  if (stepMode) stop();
  hostOptions.close();
  (stepMode && !byId("step").disabled ? byId("step") : play).focus();
});
byId("step").addEventListener("click", () => {
  const next = cues.find(cue => cue.source > toSource(position) + 1e-8);
  if (next) move(toPlayback(next.source));
});
byId("reset").addEventListener("click", () => {
  stop();
  move(toPlayback(currentChapter.source));
  hostOptions.close();
  play.focus();
});
byId("prev").addEventListener("click", () => moveRelative(-1));
byId("next").addEventListener("click", () => moveRelative(1));
byId("fullscreen").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen()?.catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
});
play.addEventListener("click", () => playAttempt ? stop() : void start());
seek.addEventListener("input", () => move(seek.valueAsNumber));
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || directory.open || hostOptions.open || showingLive ||
      event.target.closest("button,a,input,select,textarea,summary")) return;
  if (event.code === "KeyF") byId("fullscreen").click();
  if (event.key === " ") {
    event.preventDefault();
    if (playAttempt) stop(); else void start();
  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    if (stepMode && event.key === "ArrowRight") byId("step").click();
    else moveRelative(event.key === "ArrowLeft" ? -1 : 1);
  }
});

seek.max = v4Duration;
byId("total").textContent = stamp(v4Duration);
paint(0);
play.disabled = false;
cast.src = v4AudioFile;
