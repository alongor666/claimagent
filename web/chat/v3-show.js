import { el } from "./client.js";
import { scenes } from "./v3-show-scenes.js";
import { renderStage } from "./v3-show-stage.js";
import { originalNarration, recap, walkthrough } from "./v3-show-extension.js";
import * as compact from "./v3-show-timing.js";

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
let audioContext;
let castMissing = false;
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

const presenterNotes = [
  ["开场定调：不讲技术黑话，直击客户反复说、反复交、等不到消息的痛点。", "业务映射：减少无效催办电话"],
  ["团队共创：用同一张反光近照串起客服、查勘、定损、流程与品质五岗位。", "业务映射：只补缺项 · 非必要重拍率下降"],
  ["衡量体系：把关怀、掌控、速度、便捷拆成可核验指标，与财务硬账分列。", "业务映射：AI 提案采纳率与人工时效同表核验"],
  ["工程方法：任务卡 → 规则护栏 → 脱敏门禁 → 双窗口实测，同核驱动演练与生产。", "业务映射：零越权外发 · 演练与生产零漂移"],
  ["安全前置：先问人安全与人伤，再问车损；高危人伤直接进人工硬熔断。", "业务映射：高风险安全漏报 = 0%"],
  ["入口选择权：不强迫加微信；进群首条即亮明“可问四类事”服务边界。", "业务映射：自主查询占比提升 · 预期落空减少"],
  ["定向补拍：已合格全景保留，只补反光近照；知识答复严格受手册依据约束。", "业务映射：补拍轮次压降 · 重复索照率下降"],
  ["核损锁 R4：核损终审通过前严禁透露估损额；正式账单逐项可复算。", "业务映射：核损前越权报金额 = 0 · 争议透明可查"],
  ["三级人工接管：转人工即静默对客，顾问工作台置顶二级提案与 30/60/120 秒时钟。", "业务映射：60 秒内首次有效回应率提升"],
  ["工单与推返修：一张工单跨岗追踪；定损核准后二级提案推返修并硬锁自主选择权告知。", "业务映射：跨岗透明协同 · 合作厂返修转化留痕"],
  ["三级熔断：3h 橙色提醒 / 18h 红色预警 / >24h 黑色熔断，附带卡点上下文。", "业务映射：填补报案到拆检、核损到回执零时效黑洞"],
  ["回执与收口：未获银行回执绝不宣称到账；随后切入双窗口现场互动或打开全局看板。", "业务映射：无回执错报到账 = 0 · 话术质检可跳回原话"],
];

const summaryFixtures = {
  today: {
    kpis: [
      ["合成受理案件", "10 件", "含 3 件自助、5 件现场、2 件争议/重案"],
      ["60 秒内首次有效回应", "90.0%", "慢于基线时由主管按待办优先级队列调配值班"],
      ["二级提案有效采纳率", "78.6%", "采纳与改写差异自动沉淀为知识库评测样本"],
      ["话术质检高风险项", "0 条", "出现越权承诺或漏告知自主选择权时立即人工复核"],
    ],
    actions: [
      "推返修触达（含自主选择权告知）：3 / 3 均由顾问一键确认发出，合规留痕 100%。",
      "三级熔断与承诺预警：提前 60 秒预备进度提案，按约主动反馈率达 100%。",
    ],
  },
  week: {
    kpis: [
      ["合成演练累计案件", "68 件", "覆盖 10 类典型理赔场景与对抗测试"],
      ["60 秒内首次有效回应", "92.4%", "较传统人工爬楼模式耗时第 95 百分位显著下降"],
      ["二级提案有效采纳率", "74.2%", "驳回样本按原因码归类反哺规则与手册"],
      ["出站硬闸门拦截", "14 次", "全部成功阻断核损前金额试探与无回执报到账"],
    ],
    actions: [
      "推返修采纳跟踪：合成推返修触达 22 次，自主选择权告知完整率 100%。",
      "语料辅导闭环：检出 3 条指令性用语并一键定位原消息，已纳入一线服务辅导。",
    ],
  },
  month: {
    kpis: [
      ["合成演练月度案件", "280 件", "同核引擎稳定运行，演练与生产零代码漂移"],
      ["60 秒内首次有效回应", "93.1%", "结合企微侧边栏秒批与待办优先级队列"],
      ["二级提案有效采纳率", "76.8%", "覆盖进度、补拍、修换、账单与推返修场景"],
      ["重大合规越权外发", "0 起", "规则进代码、模型管语义、双闸门硬拦截"],
    ],
    actions: [
      "财务硬账口径：持续核对控损减损 6 项 + 委外人力降本 3 项 + 推返修转化增量。",
      "生产灰度纪律：先影子双轨、再企微侧边栏二级提案副驾、最后窄口径自动播报。",
    ],
  },
};

function renderPresenterTip(sceneIndex) {
  const chapter = scenes[sceneIndex];
  const pair = presenterNotes[sceneIndex] ?? [chapter.lines[0][2], chapter.title];
  $("tipHeading").textContent = `讲解要点 · 第 ${String(sceneIndex + 1).padStart(2, "0")} 幕`;
  $("tipBody").textContent = pair[0];
  $("tipMetric").textContent = pair[1];
}

function renderSummaryBoard(windowKey) {
  const fixture = summaryFixtures[windowKey] ?? summaryFixtures.today;
  for (const btn of document.querySelectorAll(".summary-seg button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.window === windowKey));
  }
  $("summaryKpis").replaceChildren(...fixture.kpis.map(([label, value, hint]) => {
    const card = el("div", "summary-kpi");
    card.append(el("small", "", label), el("strong", "", value), el("span", "", hint));
    return card;
  }));
  $("summaryActions").replaceChildren(...fixture.actions.map((line) => el("p", "", "• " + line)));
}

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
    : castMissing ? "录制配音不可用 · 字幕演示"
    : !castReady ? "正在加载配音…"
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
    renderPresenterTip(index);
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
  if (running && next && "cw".includes(next.role) && position < nextTap && playback >= nextTap) keyTap();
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
  if (window.AudioContext && keys) {
    try {
      audioContext ??= new AudioContext();
      audioContext.resume().catch(() => {});
    } catch { /* 键音不阻塞演示 */ }
  }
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
  try {
    const response = await fetch(original ? "v3-show-original.local.mp3" : "v3-show-10.local.mp3", { redirect: "error" });
    if (!response.ok) return fallback(epoch);
    const data = await response.blob();
    if (castMissing) return;
    cast.onerror = () => fallback(epoch);
    cast.onloadedmetadata = () => {
      if (!Number.isFinite(cast.duration) || Math.abs(cast.duration / speed - duration) > .1) return fallback(epoch);
      castReady = true;
      soundStatus();
    };
    cast.src = URL.createObjectURL(data);
  } catch { fallback(epoch); }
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
    renderPresenterTip(Math.max(0, scene));
  }
};
$("stepNext").onclick = () => {
  const nextCue = cues.find(c => c.at > toSourceTime(position) + 1e-8);
  if (nextCue) move(toPlaybackTime(nextCue.at), false);
  else $("summaryBoard").click();
};
$("summaryBoard").onclick = () => {
  stop();
  renderSummaryBoard("today");
  $("summaryDialog").showModal();
};
$("closeSummary").onclick = () => $("summaryDialog").close();
for (const btn of document.querySelectorAll(".summary-seg button")) {
  btn.onclick = () => renderSummaryBoard(btn.dataset.window);
}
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
