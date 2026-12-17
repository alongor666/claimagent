import { el } from "./client.js";
import { scenes } from "./v3-show-scenes.js";
import { productionBonus, walkthrough } from "./v3-show-extension.js";
import { renderStage } from "./v3-show-stage.js";
import { mountLiveStage } from "./v4-live.js";
import { v4Anchors, v4AudioFile, v4Duration, v4Narration, v4SourceDuration } from "./v4-show-media.js";

const byId = id => document.getElementById(id);
const stage = byId("stage");
const cast = byId("cast");
const seek = byId("seek");
const play = byId("play");
const status = byId("status");
const directory = byId("directory");
const live = mountLiveStage(byId("live-stage"));
const speakers = { n: "解说", c: "客户", a: "精灵 AI", w: "理赔顾问" };
const compactSource = source => source < walkthrough.start ? source : source - walkthrough.duration;

const chapters = scenes.flatMap((chapter, index) => chapter === walkthrough ? [] : [{
  ...chapter, index, source: compactSource(chapter.start),
}]);
const cues = chapters.flatMap(({ start, lines }) => lines.map(([offset, role, text], index) => ({
  at: start + offset, source: compactSource(start + offset), role, index, text: v4Narration.get(start + offset) ?? text,
})));
const marks = [
  ["project", chapters[0]],
  ["demo", chapters.find(chapter => chapter.start === 180)],
  ["recap", chapters.find(chapter => chapter.start === 600)],
  ["bonus", chapters.find(chapter => chapter.start === productionBonus.start)],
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

const chapterButtons = chapters.map((chapter, i) => {
  const button = el("button");
  button.type = "button";
  button.append(el("b", "", String(i + 1).padStart(2, "0")), el("span", "", chapter.title),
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
    stage.dataset.scene = String(chapter.index + 1);
    byId("prev").disabled = chapter === chapters[0];
    byId("next").disabled = chapter === chapters.at(-1);
    chapterButtons.forEach((button, i) => button.setAttribute("aria-current", String(chapters[i] === chapter)));
    const mark = marks.findLast(([, first]) => first.source <= source + 1e-8);
    for (const [id] of marks) byId(id).setAttribute("aria-current", String(id === mark[0]));
  }
  if (cue !== currentCue) {
    currentCue = cue;
    byId("speaker").textContent = speakers[cue.role];
    byId("speaker").dataset.role = cue.role;
    byId("line").textContent = cue.text;
  }
  const originalSource = Math.min(v4SourceDuration, source) + (chapter.start >= walkthrough.start ? walkthrough.duration : 0);
  byId("cueProgress").value = (source - cue.source) / ((next?.source ?? v4SourceDuration) - cue.source);
  renderStage(stage, chapter.index, cue, next, originalSource, cues, { v4: true });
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
  enterLive(0);
}

async function start() {
  if (unusable || showingLive || playAttempt) return;
  const attempt = {};
  playAttempt = attempt;
  cast.playbackRate = 1;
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
  if (!unusable) status.textContent = "录制配音 · 1× 原速";
});
cast.addEventListener("waiting", () => {
  if (!unusable) status.textContent = "正在加载原速配音…";
});
cast.addEventListener("playing", () => {
  if (!unusable) status.textContent = "录制配音 · 1× 原速";
});
cast.addEventListener("ended", finish);
cast.addEventListener("error", () => fail("原速配音不可用，请核对本次发布产物。"));
for (const [id, chapter] of marks) byId(id).addEventListener("click", () => moveToChapter(chapter));
byId("open-live").addEventListener("click", () => enterLive(position));
byId("leave-live").addEventListener("click", leaveLive);
byId("catalog").addEventListener("click", () => directory.showModal());
byId("close").addEventListener("click", () => directory.close());
byId("prev").addEventListener("click", () => moveRelative(-1));
byId("next").addEventListener("click", () => moveRelative(1));
byId("fullscreen").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen()?.catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
});
play.addEventListener("click", () => playAttempt ? stop() : void start());
seek.addEventListener("input", () => move(seek.valueAsNumber));
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || directory.open || showingLive ||
      event.target.closest("button,a,input,select,textarea,summary")) return;
  if (event.key === " ") {
    event.preventDefault();
    if (playAttempt) stop(); else void start();
  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    moveRelative(event.key === "ArrowLeft" ? -1 : 1);
  }
});

seek.max = v4Duration;
byId("total").textContent = stamp(v4Duration);
paint(0);
play.disabled = false;
cast.src = v4AudioFile;
