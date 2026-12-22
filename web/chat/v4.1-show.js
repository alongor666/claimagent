// 车险理赔管家 V4.1 路演剧场主控脚本（静音审阅默认零 404，按需挂载本地试听音轨；静音倍速按 L0–L6 开方阻尼求解）
import {
  BASE_CPS,
  buildDefaultTimeline,
  resolveStatusUrl,
  ROLE_META,
  SCENES,
} from "./v4.1-show-data.js";
import { renderV41Stage } from "./v4.1-show-stage.js";

const byId = (id) => document.getElementById(id);
const stage = byId("v41-stage");
const seek = byId("v41-seek");
const elapsedOut = byId("v41-elapsed");
const totalOut = byId("v41-total");
const cueProgress = byId("v41-cue-progress");
const speakerEl = byId("v41-speaker");
const lineEl = byId("v41-line");
const statusEl = byId("v41-status");
const playBtn = byId("v41-btn-play");
const prevBtn = byId("v41-btn-prev");
const nextBtn = byId("v41-btn-next");
const stepBtn = byId("v41-btn-step");
const stepNextBtn = byId("v41-btn-step-next");
const replayBtn = byId("v41-btn-replay");
const rateSel = byId("v41-rate");
const audioBtn = byId("v41-btn-audio");
const themeBtn = byId("v41-btn-theme");
const prompterBtn = byId("v41-btn-prompter");
const fullBtn = byId("v41-btn-fullscreen");
const simWatermark = byId("v41-sim-watermark");
const leftDock = byId("v41-left-dock");
const leftHotspot = byId("v41-left-hotspot");
const leftTrigger = byId("v41-left-trigger");
const leftRail = byId("v41-left-rail");
const viewButtons = [...document.querySelectorAll("#v41-view-switch button")];
const catalogBtn = byId("v41-btn-catalog");
const catalogDialog = byId("v41-catalog");
const catalogTitle = byId("v41-catalog-title");
const catalogCloseBtn = byId("v41-btn-close-catalog");
const catalogList = byId("v41-catalog-list");
const cast = byId("v41-cast");
const partButtons = [...document.querySelectorAll(".v41-part-nav button")];

let timeline = buildDefaultTimeline();
let position = 0;
let playing = false;
let stepMode = false;
let useAudio = false;
let audioReady = false;
let prompterOn = true;
let stageLayout = "stage";
let playbackRate = 1;
let navHideTimer = null;
let rafId = 0;
let lastFrameTs = 0;
let lastRenderKey = "";
let currentCueIdx = -1;
let liveSnapshot = null;

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function getSceneStart(sceneIndex) {
  const first = timeline.cues.find((c) => c.sceneIndex === sceneIndex);
  return first ? first.start : 0;
}

function findCueIndexAt(sec) {
  const t = Math.max(0, Math.min(timeline.totalDuration, sec));
  for (let i = timeline.cues.length - 1; i >= 0; i--) {
    if (timeline.cues[i].start <= t + 1e-4) return i;
  }
  return 0;
}

function buildCatalog() {
  catalogList.replaceChildren(
    ...SCENES.map((scene, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "v41-cat-item";
      btn.dataset.sceneIdx = String(idx);
      const b = document.createElement("b");
      b.className = "num";
      b.textContent = scene.no;
      const span = document.createElement("span");
      span.textContent = scene.title;
      const small = document.createElement("small");
      small.className = "num";
      small.textContent = fmtTime(getSceneStart(idx));
      btn.append(b, span, small);
      btn.addEventListener("click", () => {
        catalogDialog.close();
        jumpTo(getSceneStart(idx));
      });
      return btn;
    }),
  );
}

function updateTimelineMeta() {
  seek.max = String(timeline.totalDuration);
  totalOut.textContent = fmtTime(timeline.totalDuration);
  if (catalogTitle) {
    catalogTitle.textContent = `V4.1 路演目录（${SCENES.length} 幕 · ${timeline.cues.length} 条台词）`;
  }
  buildCatalog();
}

function updateStatus() {
  const rateLabel = `${Number(playbackRate).toFixed(2).replace(/\.?0+$/, "")}×`;
  if (useAudio && audioReady) {
    statusEl.textContent = `本地试听配音 · ${rateLabel}`;
  } else if (timeline.source === "preview") {
    statusEl.textContent = `静音审阅 · ${rateLabel} · 实测时轴`;
  } else {
    statusEl.textContent = `静音审阅 · ${rateLabel} · L0–L6 阻尼停顿`;
  }
  audioBtn.setAttribute("aria-pressed", String(useAudio && audioReady));
  audioBtn.textContent = useAudio && audioReady ? "试听配音开" : "静音审阅";
}

function computeBeatGroupRatio(tl, idx, pos) {
  const cue = tl.cues[idx];
  if (!cue) return 0;
  let gStartIdx = idx;
  while (
    gStartIdx > 0 &&
    tl.cues[gStartIdx - 1].sceneId === cue.sceneId &&
    tl.cues[gStartIdx - 1].beat === cue.beat
  ) {
    gStartIdx--;
  }
  let gEndIdx = idx;
  while (
    gEndIdx < tl.cues.length - 1 &&
    tl.cues[gEndIdx + 1].sceneId === cue.sceneId &&
    tl.cues[gEndIdx + 1].beat === cue.beat
  ) {
    gEndIdx++;
  }
  const gStart = tl.cues[gStartIdx].start;
  const gEnd = tl.cues[gEndIdx].end;
  return Math.max(0, Math.min(1, (pos - gStart) / Math.max(0.1, gEnd - gStart)));
}

function paint(sec, force = false) {
  position = Math.max(0, Math.min(timeline.totalDuration, sec));
  const idx = findCueIndexAt(position);
  const cue = timeline.cues[idx];
  const scene = SCENES[cue.sceneIndex];
  const cueLen = Math.max(0.1, cue.end - cue.start);
  const elapsedInCue = Math.max(0, position - cue.start);
  const cueRatio = Math.min(1, elapsedInCue / cueLen);
  const elapsedRatio = computeBeatGroupRatio(timeline, idx, position);

  // 高频更新进度条与字幕时钟
  elapsedOut.textContent = fmtTime(position);
  seek.value = String(position);
  cueProgress.value = cueRatio;

  if (idx !== currentCueIdx || force) {
    currentCueIdx = idx;
    const role = ROLE_META[cue.role] || ROLE_META.n;
    speakerEl.textContent = role.label;
    speakerEl.dataset.role = role.tone;
    lineEl.textContent = cue.subtitle || cue.text;
    prevBtn.disabled = cue.sceneIndex === 0;
    nextBtn.disabled = cue.sceneIndex === SCENES.length - 1;
    partButtons.forEach((btn) => {
      btn.classList.toggle("is-active", Number(btn.dataset.part) === scene.part);
    });
    [...catalogList.children].forEach((node) => {
      node.classList.toggle("is-current", Number(node.dataset.sceneIdx) === cue.sceneIndex);
    });
  }

  // 更新右上角模拟推进水印浮标（仅 clock 节拍可见，绝不挤偏居中红底导轨）
  if (simWatermark) {
    if (cue.beat === "clock") {
      const simHours = elapsedRatio < 0.33 ? 3 : elapsedRatio < 0.66 ? 18 : 25;
      simWatermark.textContent = `⚠ 模拟推进 +${simHours}h`;
      simWatermark.hidden = false;
    } else {
      simWatermark.hidden = true;
    }
  }

  // 量化重绘键（避免无意义的每帧整树重建，同时保证句内动画精准推进）
  const quant = ["members", "proposalSheet", "bill", "clock", "inbox"].includes(cue.beat)
    ? Math.floor(elapsedRatio * 12)
    : 0;
  const renderKey = `${cue.id}:${quant}:${liveSnapshot ? 1 : 0}:${stageLayout}:${prompterOn ? 1 : 0}`;
  if (force || renderKey !== lastRenderKey) {
    lastRenderKey = renderKey;
    renderV41Stage(stage, {
      scene,
      cue,
      cueIndex: idx,
      sceneCueIndex: cue.sceneCueIndex,
      elapsedInCue,
      elapsedRatio,
      timelineProgress: position / Math.max(1, timeline.totalDuration),
      liveSnapshot,
      stageLayout,
      prompterOn,
    });
  }
}

function stopPlayback() {
  playing = false;
  cancelAnimationFrame(rafId);
  if (useAudio && audioReady && !cast.paused) cast.pause();
  playBtn.textContent = position > 0 && position < timeline.totalDuration - 0.1 ? "继续" : "开始路演";
}

function tick(ts) {
  if (!playing) return;
  if (useAudio && audioReady) {
    paint(cast.currentTime);
    if (cast.ended) {
      stopPlayback();
      paint(timeline.totalDuration);
      return;
    }
  } else {
    const dt = lastFrameTs ? Math.min(0.25, (ts - lastFrameTs) / 1000) : 0;
    lastFrameTs = ts;
    // 默认阻尼时间轴的每一段物理时长已按 playbackRate 求解，按真实 dt 推进；实测音轨静音兜底时按倍率推进
    const nextPos = position + (timeline.source === "default" ? dt : dt * playbackRate);
    if (stepMode) {
      const curr = timeline.cues[currentCueIdx];
      if (curr && nextPos >= curr.end) {
        paint(curr.end);
        stopPlayback();
        return;
      }
    }
    if (nextPos >= timeline.totalDuration) {
      paint(timeline.totalDuration);
      stopPlayback();
      return;
    }
    paint(nextPos);
  }
  rafId = requestAnimationFrame(tick);
}

async function startPlayback() {
  if (position >= timeline.totalDuration - 0.1) position = 0;
  playing = true;
  playBtn.textContent = "暂停";
  lastFrameTs = 0;
  if (useAudio && audioReady) {
    try {
      cast.currentTime = position;
      cast.playbackRate = playbackRate;
      await cast.play();
    } catch {
      useAudio = false;
      statusEl.textContent = "浏览器阻止自动播音，已切换静音审阅";
      updateStatus();
    }
  }
  rafId = requestAnimationFrame(tick);
}

function jumpTo(sec) {
  paint(sec, true);
  if (useAudio && audioReady) {
    try { cast.currentTime = position; } catch { /* 音频尚未 seek 就绪时忽略 */ }
  }
}

async function enablePreviewAudio() {
  if (useAudio && audioReady) {
    useAudio = false;
    if (!cast.paused) cast.pause();
    updateStatus();
    return;
  }
  statusEl.textContent = "正在探测本地试听配音…";
  try {
    const res = await fetch("v4.1-show-preview-timeline.local.json", {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    });
    if (!res.ok) throw new Error("missing timeline");
    const data = await res.json();
    if (!Array.isArray(data?.cues) || data.cues.length !== timeline.cues.length) {
      throw new Error("timeline mismatch");
    }
    timeline = {
      source: "preview",
      totalDuration: Number(data.totalDuration) || timeline.totalDuration,
      cues: data.cues,
    };
    if (!cast.getAttribute("src")) {
      cast.src = data.audioFile || "v4.1-show-preview.local.mp3";
    }
    await new Promise((resolve, reject) => {
      if (cast.readyState >= 2) return resolve();
      const onOk = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error("audio load error")); };
      const cleanup = () => {
        cast.removeEventListener("canplay", onOk);
        cast.removeEventListener("error", onErr);
      };
      cast.addEventListener("canplay", onOk, { once: true });
      cast.addEventListener("error", onErr, { once: true });
      cast.load();
    });
    audioReady = true;
    useAudio = true;
    updateTimelineMeta();
    const anchor = timeline.cues[Math.max(0, currentCueIdx)];
    if (anchor) jumpTo(anchor.start);
    updateStatus();
  } catch {
    useAudio = false;
    audioReady = false;
    statusEl.textContent = "未检测到本地试听配音，继续静音审阅";
    audioBtn.setAttribute("aria-pressed", "false");
    audioBtn.textContent = "静音审阅";
  }
}

function openLeftNav() {
  if (!leftDock) return;
  clearTimeout(navHideTimer);
  leftDock.classList.add("is-open");
  leftTrigger?.setAttribute("aria-expanded", "true");
}

function closeLeftNav() {
  if (!leftDock) return;
  clearTimeout(navHideTimer);
  leftDock.classList.remove("is-open");
  leftTrigger?.setAttribute("aria-expanded", "false");
  if (leftRail && leftRail.contains(document.activeElement) && typeof document.activeElement.blur === "function") {
    document.activeElement.blur();
  }
}

function scheduleHideLeftNav() {
  clearTimeout(navHideTimer);
  navHideTimer = setTimeout(closeLeftNav, 260);
}

function toggleTheme() {
  const dark = document.body.classList.toggle("theme-dark");
  themeBtn.setAttribute("aria-pressed", String(dark));
  themeBtn.textContent = dark ? "浅色极简" : "投影暗场";
}

function togglePrompter() {
  prompterOn = !prompterOn;
  if (prompterBtn) {
    prompterBtn.setAttribute("aria-pressed", String(prompterOn));
    prompterBtn.classList.toggle("is-on", prompterOn);
    prompterBtn.textContent = prompterOn ? "提词器：开" : "提词器：关";
  }
  paint(position, true);
}

function toggleFullscreen() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
}

// 绑定事件
playBtn.addEventListener("click", () => {
  if (playing) stopPlayback();
  else void startPlayback();
});
prevBtn.addEventListener("click", () => {
  const curr = timeline.cues[currentCueIdx]?.sceneIndex ?? 0;
  jumpTo(getSceneStart(Math.max(0, curr - 1)));
});
nextBtn.addEventListener("click", () => {
  const curr = timeline.cues[currentCueIdx]?.sceneIndex ?? 0;
  jumpTo(getSceneStart(Math.min(SCENES.length - 1, curr + 1)));
});
replayBtn.addEventListener("click", () => {
  const curr = timeline.cues[currentCueIdx]?.sceneIndex ?? 0;
  jumpTo(getSceneStart(curr));
  void startPlayback();
});
seek.addEventListener("input", () => jumpTo(Number(seek.value)));
rateSel.addEventListener("change", () => {
  const prevIdx = Math.max(0, currentCueIdx);
  const prevCue = timeline.cues[prevIdx];
  const prevRatio = prevCue
    ? Math.max(0, Math.min(1, (position - prevCue.start) / Math.max(0.1, prevCue.end - prevCue.start)))
    : 0;
  playbackRate = Number(rateSel.value) || 1;
  cast.playbackRate = playbackRate;
  if (!useAudio && timeline.source === "default") {
    timeline = buildDefaultTimeline(SCENES, BASE_CPS, playbackRate);
    updateTimelineMeta();
    const nextCue = timeline.cues[prevIdx] || timeline.cues[0];
    paint(nextCue ? nextCue.start + prevRatio * (nextCue.end - nextCue.start) : 0, true);
  }
  updateStatus();
});
stepBtn.addEventListener("click", () => {
  stepMode = !stepMode;
  stepBtn.setAttribute("aria-pressed", String(stepMode));
  stepNextBtn.hidden = !stepMode;
});
stepNextBtn.addEventListener("click", () => {
  const nextIdx = Math.min(timeline.cues.length - 1, currentCueIdx + 1);
  jumpTo(timeline.cues[nextIdx].start);
  void startPlayback();
});
audioBtn.addEventListener("click", () => void enablePreviewAudio());
themeBtn.addEventListener("click", toggleTheme);
prompterBtn?.addEventListener("click", togglePrompter);
fullBtn.addEventListener("click", toggleFullscreen);
catalogBtn.addEventListener("click", () => {
  closeLeftNav();
  catalogDialog.showModal();
});
catalogCloseBtn.addEventListener("click", () => catalogDialog.close());
leftHotspot?.addEventListener("mouseenter", openLeftNav);
leftHotspot?.addEventListener("mouseleave", scheduleHideLeftNav);
leftRail?.addEventListener("mouseenter", openLeftNav);
leftRail?.addEventListener("mouseleave", scheduleHideLeftNav);
leftTrigger?.addEventListener("click", () => {
  if (leftDock?.classList.contains("is-open")) closeLeftNav();
  else openLeftNav();
});
stage.addEventListener("click", () => closeLeftNav());
viewButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    stageLayout = btn.dataset.view || "stage";
    viewButtons.forEach((b) => b.classList.toggle("is-active", b === btn));
    paint(position, true);
  });
});
partButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const part = Number(btn.dataset.part);
    const idx = SCENES.findIndex((s) => s.part === part);
    if (idx >= 0) jumpTo(getSceneStart(idx));
  });
});

document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, select, textarea, dialog")) return;
  if (e.key === "Escape") {
    closeLeftNav();
  } else if (e.code === "Space") {
    e.preventDefault();
    if (playing) stopPlayback();
    else void startPlayback();
  } else if (e.key === "ArrowLeft") {
    prevBtn.click();
  } else if (e.key === "ArrowRight") {
    nextBtn.click();
  } else if (e.key === "f" || e.key === "F") {
    toggleFullscreen();
  } else if (e.key === "t" || e.key === "T") {
    toggleTheme();
  }
});

// 初始化与可选参数（?scene=N / ?cue=ID / ?audio=preview / ?theme=dark）
updateTimelineMeta();
updateStatus();
const params = new URLSearchParams(location.search);
if (params.get("theme") === "dark") toggleTheme();
if (params.get("cue")) {
  const hit = timeline.cues.find((c) => c.id === params.get("cue"));
  paint(hit ? hit.start + 0.05 : 0, true);
} else if (params.get("scene")) {
  const sIdx = Math.max(0, Math.min(SCENES.length - 1, Number(params.get("scene")) || 0));
  paint(getSceneStart(sIdx), true);
} else {
  paint(0, true);
}
if (params.get("audio") === "preview") void enablePreviewAudio();

// 静默只读拉取 status.json 刷新幕 07 右侧最新主干实测卡
void fetch(resolveStatusUrl(location.pathname), { cache: "no-store", credentials: "same-origin", redirect: "error" })
  .then((res) => (res.ok && (res.headers.get("content-type") || "").includes("application/json") ? res.json() : null))
  .then((data) => {
    if (!data) return;
    liveSnapshot = data?.metrics ?? data?.stats ?? data;
    paint(position, true);
  })
  .catch(() => { /* 离线或无 status.json 时保持兜底文字 */ });
