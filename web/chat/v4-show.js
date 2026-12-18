import { el } from "./client.js";
import { originalScenes, scenes } from "./v3-show-scenes.js";
import { productionBonus } from "./v3-show-extension.js";
import { renderStage } from "./v3-show-stage.js";
import { createKeySound, mountSummaryBoard, renderPresenterTip } from "./show-host-controls.js";
import {
  renderV4Panel,
  v4BonusOverrides,
  v4DemoOverrides,
  v4OptionalMaterials,
  v4ProcessChapters,
  v4RecapChapters,
} from "./v4-show-content.js";
import { v4AudioFile, v4CueStarts, v4Duration } from "./v4-show-media.js";

const byId = id => document.getElementById(id);
const stage = byId("stage");
const cast = byId("cast");
const seek = byId("seek");
const play = byId("play");
const status = byId("status");
const directory = byId("directory");
const optionalDialog = byId("optionalDialog");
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
const liveOptions = Object.fromEntries(liveUrl.searchParams);
let live;
let liveEntry;
const speakers = { n: "解说", c: "客户", a: "精灵 AI", w: "理赔顾问" };

const demoScenes = originalScenes.slice(4, 12);
const bonusSceneIndex = scenes.indexOf(productionBonus);

const chapters = [
  ...v4ProcessChapters.map(item => ({
    kind: "v4",
    section: "project",
    id: item.id,
    title: item.title,
    presenterTip: item.presenterTip,
    data: item,
    rawLines: item.beats.map(beat => ({ role: beat.role, text: beat.text })),
  })),
  ...demoScenes.map((scene, offset) => {
    const v3Index = 4 + offset;
    const nextStart = offset + 1 < demoScenes.length ? demoScenes[offset + 1].start : 480;
    return {
      kind: "demo",
      section: "demo",
      id: "D" + String(offset + 1).padStart(2, "0"),
      title: scene.title,
      v3Index,
      rawLines: scene.lines.map(([lineOffset, role, text], i) => {
        const demoAt = scene.start + lineOffset;
        const demoEndAt = i + 1 < scene.lines.length ? scene.start + scene.lines[i + 1][0] : nextStart;
        return {
          role,
          text: v4DemoOverrides.get(demoAt) ?? text,
          at: demoAt,
          demoAt,
          demoEndAt,
        };
      }),
    };
  }),
  ...v4RecapChapters.map(item => ({
    kind: "v4",
    section: "recap",
    id: item.id,
    title: item.title,
    presenterTip: item.presenterTip,
    data: item,
    rawLines: item.beats.map(beat => ({ role: beat.role, text: beat.text })),
  })),
  {
    kind: "bonus",
    section: "bonus",
    id: "BONUS",
    title: productionBonus.title,
    v3Index: bonusSceneIndex,
    presenterTip: [
      "30 秒制作彩蛋交代脚手架、网页分镜、Cola 配音与剪辑流程，播完自动进入三端同案实操。",
      "衔接动作：彩蛋结束即留在本页切入五分钟现场互动",
    ],
    rawLines: productionBonus.lines.map(([lineOffset, role, text]) => {
      const bonusAt = productionBonus.start + lineOffset;
      return {
        role,
        text: v4BonusOverrides.get(bonusAt) ?? text,
        at: bonusAt,
      };
    }),
  },
];

const cues = [];
for (const [chapterIndex, chapter] of chapters.entries()) {
  chapter.index = chapterIndex;
  chapter.firstCueIndex = cues.length;
  chapter.lines = chapter.rawLines.map((line, beatIndex) => {
    const cueIndex = cues.length;
    const start = v4CueStarts[cueIndex] ?? 0;
    const end = v4CueStarts[cueIndex + 1] ?? v4Duration;
    const cue = {
      ...line,
      cueIndex,
      chapterIndex,
      index: beatIndex,
      start,
      end,
    };
    cues.push(cue);
    return cue;
  });
  chapter.start = chapter.lines[0].start;
}

const demoCues = cues.filter(cue => cue.demoAt != null);
const marks = [
  ["project", chapters.find(chapter => chapter.section === "project")],
  ["demo", chapters.find(chapter => chapter.section === "demo")],
  ["recap", chapters.find(chapter => chapter.section === "recap")],
  ["bonus", chapters.find(chapter => chapter.section === "bonus")],
];

function stamp(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(number => String(number).padStart(2, "0")).join(":");
}

const castMatchesTimeline = () => Number.isFinite(cast.duration) && Math.abs(cast.duration - v4Duration) < .15;
let position = 0;
let currentChapter;
let currentCue;
let lastRenderedV4Key = "";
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

const displayedTime = seconds => seconds / playbackRate;
const rateLabel = () => Number(playbackRate.toFixed(3)) + "×";
const resetClock = () => {
  clockStart = performance.now();
  clockPosition = position;
};
const openSummary = mountSummaryBoard(summaryDialog, byId("summaryBoard"), stop);

function renderOptionalContent() {
  const container = byId("optionalContent");
  container.replaceChildren(...v4OptionalMaterials.map(item => {
    const card = el("section", "optional-card");
    const list = el("ul");
    for (const line of item.items) list.append(el("li", "", line));
    card.append(el("small", "", item.tag), el("h3", "", item.title), list);
    return card;
  }));
}
renderOptionalContent();

function openOptional() {
  stop();
  if (directory.open) directory.close();
  optionalDialog.showModal();
}

const chapterButtons = chapters.map((chapter, i) => {
  const button = el("button");
  button.type = "button";
  button.append(
    el("b", "", String(i + 1).padStart(2, "0")),
    el("span", "", chapter.title),
    el("small", "", stamp(displayedTime(chapter.start))),
  );
  button.addEventListener("click", () => {
    directory.close();
    moveToChapter(chapter);
  });
  byId("chapters").append(button);
  return button;
});

function paint(seconds) {
  position = Math.min(v4Duration, Math.max(0, seconds));
  const cueIndex = Math.max(0, v4CueStarts.findLastIndex(start => start <= position + 1e-8));
  const cue = cues[cueIndex];
  const next = cues[cueIndex + 1];
  const chapter = chapters[cue.chapterIndex];
  if (chapter !== currentChapter) {
    currentChapter = chapter;
    if (stepByStep) renderPresenterTip(presenterTip, chapter.kind === "demo" ? chapter.v3Index : chapter.index, chapter);
    stage.dataset.scene = String(chapter.index + 1);
    byId("prev").disabled = chapter === chapters[0];
    byId("next").disabled = chapter === chapters.at(-1);
    chapterButtons.forEach((button, i) => button.setAttribute("aria-current", String(chapters[i] === chapter)));
    for (const [id] of marks) byId(id).setAttribute("aria-current", String(id === chapter.section));
  }
  if (cue !== currentCue) {
    currentCue = cue;
    byId("speaker").textContent = speakers[cue.role];
    byId("speaker").dataset.role = cue.role;
    byId("line").textContent = cue.text;
  }
  byId("cueProgress").value = Math.min(1, Math.max(0, (position - cue.start) / Math.max(.001, cue.end - cue.start)));
  if (chapter.kind === "v4") {
    const key = chapter.id + ":" + cue.index;
    if (lastRenderedV4Key !== key || !stage.querySelector(".v4-deck")) {
      lastRenderedV4Key = key;
      stage.replaceChildren(renderV4Panel(chapter.data, cue.index, openOptional));
    }
  } else if (chapter.kind === "demo") {
    lastRenderedV4Key = "";
    const frac = Math.min(1, Math.max(0, (position - cue.start) / Math.max(.001, cue.end - cue.start)));
    const demoT = cue.demoAt + frac * (cue.demoEndAt - cue.demoAt);
    const nextDemoCue = next && next.demoAt != null ? next : undefined;
    renderStage(stage, chapter.v3Index, cue, nextDemoCue, demoT, demoCues, { v4: true });
  } else {
    lastRenderedV4Key = "";
    renderStage(stage, chapter.v3Index, cue, next, cue.at, cues, { v4: true });
  }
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
    const nextCue = cues[currentCue.cueIndex + 1];
    const tap = nextCue ? nextCue.start - .3 : Infinity;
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
    live ??= mountLiveMirror(byId("live-mirror"), liveOptions);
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
    button.lastElementChild.textContent = stamp(displayedTime(chapters[i].start));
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
    renderPresenterTip(presenterTip, currentChapter.kind === "demo" ? currentChapter.v3Index : currentChapter.index, currentChapter);
  }
}

function moveToChapter(chapter) {
  if (showingLive) leaveLive();
  move(chapter.start);
}

function moveRelative(offset) {
  const chapter = chapters[currentChapter.index + offset];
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
byId("openOptionalFromDir").addEventListener("click", openOptional);
byId("closeOptional").addEventListener("click", () => optionalDialog.close());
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
  const next = cues[currentCue.cueIndex + 1];
  if (next) move(next.start);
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
      directory.open || optionalDialog.open || rateOptions.open || summaryDialog.open || showingLive ||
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
