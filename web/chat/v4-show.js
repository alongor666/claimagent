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
const liveHeading = liveStage?.querySelector(".live-heading");
const liveContext = liveStage?.querySelector(".live-context");
const liveMirrorHost = byId("live-mirror");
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
const switchSingleBtn = byId("switch-single-stage");
const switchInjuryLink = byId("switch-injury-stage");
const directMirrorLink = byId("open-direct-mirror");
const liveWorkbenchLink = byId("open-live-workbench");
const liveRoleBadge = liveStage?.querySelector(".live-role-badge");
const singleStageNotice = byId("single-stage-notice");
const isOnSingleMount = /^\/demos\/(?:chat-v4-(?:single|injury)|claimagent-v4-(?:single|injury)\/chat)(?:\/|$)/.test(location.pathname);
const isOnInjuryMount = resolveSingleChatBase(location.pathname, "injury") === "";

function resolveIsolatedHealthUrl(variant) {
  const needle = variant === "injury" ? "claimagent-v4-injury" : "claimagent-v4-single";
  const probeTarget = resolveProbeTargets(location.pathname).find(([, url]) => url.includes(needle));
  return probeTarget ? probeTarget[1] : `/demos/${needle}/api/health`;
}

async function probeLiveStageCapability() {
  try {
    const res = await fetch("api/v3/quality?view=capabilities", {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    });
    if (res.status === 401) return { allowed: false, unauthenticated: true };
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.includes("application/json")) {
      const data = await res.json();
      if (data?.ok === true && data?.authenticated === true && data?.capabilities && typeof data.capabilities === "object") {
        return { allowed: data.capabilities.liveStage === true, unauthenticated: false };
      }
    }
  } catch {
    // 旧版后端或网络波动时交由后续三端镜像挂载链路兜底。
  }
  return { allowed: true, unauthenticated: false };
}

async function syncInjuryStageLink(entry) {
  if (!switchInjuryLink) return;
  if (isOnInjuryMount) {
    switchInjuryLink.hidden = true;
    switchInjuryLink.removeAttribute("href");
    return;
  }
  try {
    const res = await fetch(resolveIsolatedHealthUrl("injury"), {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    });
    if (liveEntry !== entry) return;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.includes("application/json")) {
      const data = await res.json();
      if (liveEntry !== entry) return;
      if (data?.ok === true) {
        switchInjuryLink.setAttribute("href", resolveSingleChatBase(location.pathname, "injury") + "v4-live-stage.html?pack=11");
        switchInjuryLink.hidden = false;
        return;
      }
    }
  } catch {
    // 8792 涉人伤专服离线或未挂载时保持隐藏。
  }
  if (liveEntry === entry) {
    switchInjuryLink.hidden = true;
    switchInjuryLink.removeAttribute("href");
  }
}
if (switchSingleBtn) {
  if (isOnSingleMount) {
    switchSingleBtn.hidden = true;
  } else {
    switchSingleBtn.addEventListener("click", async () => {
      switchSingleBtn.disabled = true;
      if (singleStageNotice) {
        singleStageNotice.hidden = true;
        singleStageNotice.textContent = "";
      }
      const healthUrl = resolveIsolatedHealthUrl("single");
      const singleBase = resolveSingleChatBase(location.pathname, "single");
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
        location.assign(singleBase + "v4-live-stage.html?pack=02");
        return;
      }
      if (singleStageNotice) {
        singleStageNotice.textContent = "8791 单案专服当前未开启（按需启停），可继续在下方选择当前场次镜像，或按 ⌘K 在导演台查看三服状态。";
        singleStageNotice.hidden = false;
      }
      switchSingleBtn.disabled = false;
    });
  }
}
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
let castAudioReady;
let castAudioSettled = false;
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

function restoreLiveChrome() {
  if (live) {
    live.destroy();
    live = undefined;
  }
  const nodes = [liveHeading, liveContext].filter(Boolean);
  if (liveStage && nodes.length) {
    liveStage.prepend(...nodes);
  }
  if (liveContext) liveContext.hidden = false;
  if (liveWorkbenchLink) liveWorkbenchLink.hidden = false;
  if (sandboxLink) sandboxLink.hidden = false;
  liveMirrorHost?.replaceChildren();
}

function renderLiveDeniedCard(unauthenticated) {
  const card = el("section", "v4-live-denied-card");
  card.setAttribute("aria-label", "三端投屏权限引导");
  const badge = el("span", "claim-live-empty-badge", "项目超管只读投屏镜像 · 权限提示");
  const title = el("h2", "", unauthenticated
    ? "请先登录已授权的项目超管会话"
    : "当前账号未获三端只读投屏权限");
  const notice = el("p", "claim-live-status", unauthenticated
    ? "三端同案投屏仅面向已登录的项目超管只读观察席开放；您可先完成平台登录，或免切号体验单人 6 步沙盘。"
    : "当前账号未获项目超管只读投屏权限（仅限已授权只读观察席查看）；如需动手办案请进入办理端，或免切号体验单人 6 步沙盘。");
  notice.setAttribute("role", "status");
  notice.dataset.livePermissionDenied = "true";
  const boundary = el("p", "v4-live-denied-boundary",
    "角色边界：客户与专属理赔管家使用各自演练账号办理同一合成案；三端只读投屏镜像仅用于观察消息、节点与回执，不提供发消息或办案控件。");
  const actions = el("div", "v4-live-denied-actions");
  const workbench = el("a", "v4-denied-primary", "打开办理端");
  workbench.setAttribute("href", liveWorkbenchLink?.getAttribute("href") || "v3.html");
  const sandbox = el("a", "v4-denied-secondary", "单人 6 步沙盘");
  sandbox.setAttribute("href", sandboxLink?.getAttribute("href") || "../status/lifecycle.html#screen=experience");
  actions.append(workbench, sandbox);
  card.append(badge, title, notice, boundary, actions);
  return card;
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
  if (liveRoleBadge) liveRoleBadge.hidden = true;
  liveStatus.hidden = false;
  liveStatus.textContent = "正在核对投屏权限…";
  const capability = await probeLiveStageCapability();
  if (liveEntry !== entry) return;
  if (!capability.allowed) {
    if (liveRoleBadge) liveRoleBadge.hidden = true;
    if (directMirrorLink) directMirrorLink.hidden = true;
    if (switchSingleBtn) switchSingleBtn.hidden = true;
    if (switchInjuryLink) {
      switchInjuryLink.hidden = true;
      switchInjuryLink.removeAttribute("href");
    }
    restoreLiveChrome();
    if (liveContext) liveContext.hidden = true;
    if (liveWorkbenchLink) liveWorkbenchLink.hidden = true;
    if (sandboxLink) sandboxLink.hidden = true;
    liveStatus.hidden = true;
    if (liveMirrorHost) {
      liveMirrorHost.replaceChildren(renderLiveDeniedCard(capability.unauthenticated));
    }
    return;
  }
  if (liveContext) liveContext.hidden = false;
  if (liveWorkbenchLink) liveWorkbenchLink.hidden = false;
  if (sandboxLink) sandboxLink.hidden = false;
  if (liveRoleBadge) liveRoleBadge.hidden = false;
  if (directMirrorLink) directMirrorLink.hidden = false;
  if (switchSingleBtn) switchSingleBtn.hidden = isOnSingleMount;
  void syncInjuryStageLink(entry);
  liveStatus.textContent = "正在打开三端镜像…";
  try {
    const { mountLiveMirror } = await import("./v4-live-stage.js");
    if (liveEntry !== entry) return;
    if (!live) {
      liveMirrorHost?.replaceChildren();
      live = mountLiveMirror(liveMirrorHost, {
        ...liveOptions,
        headerNodes: [liveHeading, liveContext].filter(Boolean),
      });
    }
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
  const waitingInit = !castAudioSettled;
  const attempt = {
    pendingInit: waitingInit,
    usingCast: !waitingInit && !audioFailure && (voice || cast.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA),
  };
  playAttempt = attempt;
  setPlaying(true);
  if (keys) keySound.enable();
  if (waitingInit) {
    soundStatus(true);
    await initCastAudio();
    if (playAttempt !== attempt || showingLive) return;
    attempt.pendingInit = false;
    if (audioFailure) {
      if (voice) {
        voice = false;
        const voiceBtn = byId("voice");
        if (voiceBtn) {
          voiceBtn.textContent = "配音关";
          voiceBtn.setAttribute("aria-pressed", "false");
        }
        cast.muted = true;
      }
      play.disabled = false;
      status.textContent = "录制配音未安装，已静音仅字幕继续 · " + rateLabel();
      attempt.usingCast = false;
    } else {
      attempt.usingCast = voice || cast.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    }
  }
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
  if (playAttempt && !playAttempt.pendingInit && ((voice && !playAttempt.usingCast) ||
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

async function initCastAudio() {
  castAudioReady ??= (async () => {
    try {
      const res = await fetch("api/health", { cache: "no-store", credentials: "same-origin", redirect: "error" });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && ct.includes("application/json")) {
        const data = await res.json();
        if (data?.v4AudioAvailable === false) {
          castAudioSettled = true;
          if (playAttempt?.pendingInit) {
            audioFailure = "录制配音未安装，可静音或看字幕继续";
            return false;
          }
          fail("录制配音未安装，可静音或看字幕继续");
          return false;
        }
      }
    } catch {
      // 旧版后端或离线环境无 api/health 时回退直接挂载音轨。
    }
    if (!cast.getAttribute("src")) {
      cast.src = v4AudioFile;
    }
    castAudioSettled = true;
    return true;
  })().catch(() => {
    castAudioSettled = true;
    return false;
  });
  return castAudioReady;
}

updateRate();
void initCastAudio();
// 静默读取静态 status.json 刷新复盘屏最新主干实测卡（零写入请求，不影响音轨与播放门禁）。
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
