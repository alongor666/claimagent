import { el } from "./client.js";
import { scenes } from "./v3-show-scenes.js";
import { productionBonus, walkthrough } from "./v3-show-extension.js";
import { renderStage, resolveV4StatusUrl } from "./v3-show-stage.js";
import { createKeySound, mountSummaryBoard, renderPresenterTip } from "./show-host-controls.js";
import { mountDirectorConsole } from "./core/director-console.js";
import { resolveProbeTargets, resolveSingleChatBase } from "./core/director-console.js";
import { v4Anchors, v4AudioFile, v4Duration, v4Narration, v4SourceDuration } from "./v4-show-media.js";

const byId = id => document.getElementById(id);
const stage = byId("stage");
const cast = byId("cast");
const seek = byId("seek");
const play = byId("play");
const status = byId("status");
const directory = byId("directory");
const rateOptions = byId("rateOptions");
const summaryDialog = byId("summaryDialog");
const presenterTip = byId("presenterTip");
const keySound = createKeySound();
const liveStage = byId("live-stage");
const liveStatus = byId("live-load-status");
const liveUrl = new URL("v4-live-stage.html", location.href);
const showParams = new URLSearchParams(location.search);
for (const key of ["session", "pack"]) {
  const value = showParams.get(key);
  if (value) liveUrl.searchParams.set(key, value);
}
byId("open-direct-mirror").href = liveUrl.href;
const sandboxLink = byId("open-live-sandbox");
if (sandboxLink && /^\/demos\/chat(?:-v4-(?:single|injury))?(?:\/|$)/.test(location.pathname)) {
  sandboxLink.setAttribute("href", "../claimagent/status/lifecycle.html#screen=experience");
}
const singleStageNotice = byId("single-stage-notice");
function bindIsolatedStageSwitch(button, variant, packId, label) {
  if (!button) return;
  const targetBase = resolveSingleChatBase(location.pathname, variant);
  if (targetBase === "") {
    button.hidden = true;
    return;
  }
  const needle = variant === "injury" ? "claimagent-v4-injury" : "claimagent-v4-single";
  button.addEventListener("click", async () => {
    button.disabled = true;
    if (singleStageNotice) {
      singleStageNotice.hidden = true;
      singleStageNotice.textContent = "";
    }
    const probeTarget = resolveProbeTargets(location.pathname).find(([, url]) => url.includes(needle));
    const healthUrl = probeTarget ? probeTarget[1] : `/demos/${needle}/api/health`;
    let online = false;
    try {
      const res = await fetch(healthUrl, { cache: "no-store", credentials: "same-origin", redirect: "error" });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && ct.includes("application/json")) {
        const data = await res.json();
        online = data?.ok === true;
      }
    } catch {
      online = false;
    }
    if (online) {
      location.assign(targetBase + "v4-live-stage.html?pack=" + packId);
      return;
    }
    if (singleStageNotice) {
      singleStageNotice.textContent = `${label}当前未开启（按需启停），可继续在下方选择当前场次镜像，或按 ⌘K 在导演台查看三服状态。`;
      singleStageNotice.hidden = false;
    }
    button.disabled = false;
  });
}
bindIsolatedStageSwitch(byId("switch-single-stage"), "single", "02", "8791 单案专服");
bindIsolatedStageSwitch(byId("switch-injury-stage"), "injury", "11", "8792 涉人伤专服");
const liveOptions = Object.fromEntries(liveUrl.searchParams);
let live;
let liveEntry;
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
let playbackRate = 1;
let keys = true;
let voice = true;
let stepByStep = false;
let clockStart;
let clockPosition;
let audioFailure = "";
let showingLive = false;
let liveReturnPosition = 0;
let liveSnapshot = null;


const displayedTime = seconds => seconds / playbackRate;
const rateLabel = () => Number(playbackRate.toFixed(3)) + "×";
const resetClock = () => {
  clockStart = performance.now();
  clockPosition = position;
};
const openSummary = mountSummaryBoard(summaryDialog, byId("summaryBoard"), stop);

const chapterButtons = chapters.map((chapter, i) => {
  const button = el("button");
  button.type = "button";
  button.append(el("b", "", String(i + 1).padStart(2, "0")), el("span", "", chapter.title),
    el("small", "", stamp(displayedTime(toPlayback(chapter.source)))));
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
    if (stepByStep) renderPresenterTip(presenterTip, chapter.index, chapter);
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
  renderStage(stage, chapter.index, cue, next, originalSource, cues, { v4: true, liveSnapshot });
  const elapsed = displayedTime(position);
  byId("elapsed").textContent = stamp(elapsed);
  seek.value = elapsed;
  seek.setAttribute("aria-valuetext", stamp(elapsed));
}

function setPlaying(playing) {
  play.textContent = playing ? "暂停" : position > 0 ? "继续" : "开始路演";
}

function soundStatus(loading = cast.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
  play.disabled = Boolean(audioFailure && voice);
  if (!voice) status.textContent = "仅字幕 · " + rateLabel();
  else if (audioFailure) status.textContent = audioFailure;
  else if (loading) status.textContent = "正在加载配音…";
  else status.textContent = "录制配音 · " + rateLabel() + (playbackRate === 1 ? " 原速" : "");
}

function stop() {
  if (playAttempt?.usingCast && !cast.paused && !cast.seeking && castMatchesTimeline()) paint(cast.currentTime);
  playAttempt = undefined;
  cast.pause();
  cancelAnimationFrame(frame);
  setPlaying(false);
}

function frameUpdate() {
  if (!playAttempt) return;
  const usingCast = playAttempt.usingCast;
  if (!usingCast || (castMatchesTimeline() && !cast.paused && !cast.seeking)) {
    const nextPosition = usingCast ? cast.currentTime : clockPosition + (performance.now() - clockStart) * playbackRate / 1000;
    const nextCue = cues[cues.indexOf(currentCue) + 1];
    const tap = nextCue ? toPlayback(nextCue.source) - .3 : Infinity;
    if (keys && nextCue && "cw".includes(nextCue.role) && position < tap && nextPosition >= tap) keySound.tap();
    paint(nextPosition);
    if (!usingCast && position >= v4Duration) return finish();
  }
  frame = requestAnimationFrame(frameUpdate);
}

function fail(message) {
  audioFailure = message;
  if (voice || playAttempt?.usingCast) {
    stop();
    if (!voice) void start();
  }
  soundStatus();
}

function leaveLive() {
  if (!showingLive) return;
  liveEntry = undefined;
  live?.leave();
  liveStage.hidden = true;
  document.body.classList.remove("v4-live-mode");
  showingLive = false;
  byId("playback").hidden = false;
  presenterTip.hidden = !stepByStep;
  stage.hidden = false;
  move(liveReturnPosition);
  byId("open-live").focus();
}

async function enterLive(returnPosition) {
  liveReturnPosition = returnPosition;
  stop();
  showingLive = true;
  stage.hidden = true;
  byId("playback").hidden = true;
  presenterTip.hidden = true;
  liveStage.hidden = false;
  document.body.classList.add("v4-live-mode");
  byId("live-title").focus();
  const entry = {};
  liveEntry = entry;
  liveStatus.hidden = false;
  liveStatus.textContent = "正在打开三端镜像…";
  try {
    const { mountLiveMirror } = await import("./v4-live-stage.js");
    if (liveEntry !== entry) return;
    live ??= mountLiveMirror(byId("live-mirror"), {
      ...liveOptions,
      headerNodes: [liveStage.querySelector(".live-heading"), liveStage.querySelector(".live-context")],
    });
    liveStatus.hidden = true;
    await live.enter();
  } catch {
    if (liveEntry !== entry) return;
    liveStatus.hidden = false;
    liveStatus.textContent = "暂时无法载入三端镜像。请重试，或直接打开三端镜像。";
  }
}

function finish() {
  if (!playAttempt || (playAttempt.usingCast && (audioFailure || !castMatchesTimeline()))) return;
  paint(v4Duration);
  void enterLive(0);
}

async function start() {
  if ((voice && audioFailure) || showingLive || playAttempt) return;
  const attempt = { usingCast: !audioFailure && (voice || cast.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) };
  playAttempt = attempt;
  setPlaying(true);
  if (keys) keySound.enable();
  resetClock();
  if (attempt.usingCast) {
    cast.playbackRate = playbackRate;
    cast.muted = !voice;
    if (castMatchesTimeline()) cast.currentTime = position;
    try {
      await cast.play();
    } catch {
      if (playAttempt !== attempt) return;
      stop();
      status.textContent = "录制配音暂未播放，请重试。";
      return;
    }
  }
  if (playAttempt !== attempt) return;
  frameUpdate();
}

function move(seconds) {
  const target = Math.max(0, Math.min(v4Duration - .05, seconds));
  if (castMatchesTimeline()) cast.currentTime = target;
  paint(target);
  resetClock();
  setPlaying(Boolean(playAttempt));
}

function updateRate() {
  const rate = byId("rate");
  const automatic = rate.value === "auto";
  const target = byId("targetMinutes");
  byId("targetLabel").hidden = !automatic;
  if (automatic && !target.reportValidity()) return;
  playbackRate = automatic ? v4Duration / (target.valueAsNumber * 60) : Number(rate.value);
  cast.playbackRate = playbackRate;
  byId("actualRate").textContent = automatic ? rateLabel() : "";
  seek.max = displayedTime(v4Duration);
  byId("total").textContent = stamp(automatic ? target.valueAsNumber * 60 : displayedTime(v4Duration));
  chapterButtons.forEach((button, i) => {
    button.lastElementChild.textContent = stamp(displayedTime(toPlayback(chapters[i].source)));
  });
  resetClock();
  paint(position);
  soundStatus();
}

function toggle() {
  if (playAttempt) stop();
  else void start();
}

function toggleStep() {
  stepByStep = !stepByStep;
  const step = byId("stepMode");
  step.setAttribute("aria-pressed", String(stepByStep));
  step.textContent = stepByStep ? "退出步进" : "步进";
  byId("stepNext").hidden = !stepByStep;
  presenterTip.hidden = !stepByStep || showingLive;
  if (stepByStep) {
    stop();
    renderPresenterTip(presenterTip, currentChapter.index, currentChapter);
  }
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
  if (!castMatchesTimeline()) return fail("录制配音与时间轴不匹配，可关闭配音继续。");
  cast.currentTime = position;
});
for (const type of ["canplay", "playing"]) cast.addEventListener(type, () => soundStatus(false));
cast.addEventListener("waiting", () => soundStatus(true));
cast.addEventListener("ended", finish);
cast.addEventListener("error", () => fail("录制配音不可用，可关闭配音继续。"));
for (const [id, chapter] of marks) byId(id).addEventListener("click", () => moveToChapter(chapter));
byId("open-live").addEventListener("click", () => { void enterLive(position); });
byId("leave-live").addEventListener("click", leaveLive);
byId("catalog").addEventListener("click", () => directory.showModal());
byId("close").addEventListener("click", () => directory.close());
byId("openRate").addEventListener("click", () => rateOptions.showModal());
byId("closeRate").addEventListener("click", () => rateOptions.close());
byId("rate").addEventListener("change", updateRate);
byId("targetMinutes").addEventListener("change", updateRate);
byId("prev").addEventListener("click", () => moveRelative(-1));
byId("next").addEventListener("click", () => moveRelative(1));
byId("keys").addEventListener("click", event => {
  keys = !keys;
  event.currentTarget.textContent = keys ? "键音开" : "键音关";
  event.currentTarget.setAttribute("aria-pressed", String(keys));
  if (keys) keySound.enable();
});
byId("voice").addEventListener("click", event => {
  voice = !voice;
  event.currentTarget.textContent = voice ? "配音开" : "配音关";
  event.currentTarget.setAttribute("aria-pressed", String(voice));
  cast.muted = !voice;
  if (playAttempt && ((voice && !playAttempt.usingCast) ||
    (!voice && playAttempt.usingCast && cast.readyState < HTMLMediaElement.HAVE_FUTURE_DATA))) {
    stop();
    void start();
  }
  soundStatus();
});
byId("stepMode").addEventListener("click", toggleStep);
byId("stepNext").addEventListener("click", () => {
  stop();
  const next = cues[cues.indexOf(currentCue) + 1];
  if (next) move(toPlayback(next.source));
  else openSummary();
});
byId("reset").addEventListener("click", () => {
  stop();
  moveToChapter(currentChapter);
  if (!stepByStep) void start();
});
byId("fullscreen").addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { status.textContent = "当前浏览器无法全屏"; }
});
play.addEventListener("click", toggle);
seek.addEventListener("input", () => move(seek.valueAsNumber * playbackRate));
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
      directory.open || rateOptions.open || summaryDialog.open || showingLive ||
      event.target.closest("input,select,textarea,summary")) return;
  if (event.code === "Space" && !event.target.closest("a,button:focus-visible")) {
    event.preventDefault();
    toggle();
  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    moveRelative(event.key === "ArrowLeft" ? -1 : 1);
  } else if (event.code === "KeyF") byId("fullscreen").click();
});
window.addEventListener("pagehide", () => {
  if (showingLive) leaveLive();
  stop();
});

updateRate();
cast.src = v4AudioFile;
// 静默读取静态 status.json 刷新复盘屏最新主干实测卡（零 /api/ 请求，不影响音轨与播放门禁）。
void fetch(resolveV4StatusUrl(location.pathname), { cache: "no-store", credentials: "same-origin", redirect: "error" })
  .then(async res => {
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || !ct.includes("application/json")) return;
    const data = await res.json();
    const metrics = data?.metrics ?? data?.stats ?? data;
    const lastCiSha = typeof metrics?.lastCiSha === "string" ? metrics.lastCiSha : "";
    const testCount = Number.isFinite(metrics?.testCount) ? metrics.testCount : undefined;
    const lastDeploy = typeof metrics?.lastDeploy === "string" ? metrics.lastDeploy : "";
    if (!lastCiSha && testCount === undefined) return;
    liveSnapshot = { lastCiSha, testCount, lastDeploy };
    if (!showingLive && currentChapter?.title === "研发节奏与模型用量") paint(position);
  })
  .catch(() => {});
// 放映首屏即挂载 ⌘K 导演台；进入三端镜像时 v4-live-stage.js 会检测现有触发器避免重复挂载。
mountDirectorConsole({ readOnlyStage: true });
