const video = document.querySelector("video");
const chapters = [...document.querySelectorAll("nav button")];
const auto = document.querySelector("#auto");
const prev = document.querySelector("#prev");
const next = document.querySelector("#next");
const retry = document.querySelector("#retry");
const resume = document.querySelector("#resume");
const hint = document.querySelector("#hint");
const current = document.querySelector("#current");
const starts = chapters.map(button => Number(button.dataset.start));
let index = 0;
let revision = 0;
let lastInput = -Infinity;
let intended = false;
let recoveryAt = null;
let lastPosition = 0;
let watchdog;

function describeMode() {
  hint.textContent = auto.checked ? "连播中可点选章节或拖动进度条。" : "单段模式，播完所选段落即停止。";
}

function mark(i) {
  index = i;
  const button = chapters[i];
  const id = button.dataset.id;
  history.replaceState(null, "", "#" + id);
  for (const item of chapters) item.setAttribute("aria-current", String(item === button));
  current.textContent = id + "　" + button.querySelector("span").textContent;
  prev.disabled = i === 0;
  next.disabled = i === chapters.length - 1;
  const nav = button.parentElement;
  const row = button.getBoundingClientRect();
  const area = nav.getBoundingClientRect();
  if (row.top < area.top) nav.scrollTop += row.top - area.top - 32;
  if (row.bottom > area.bottom) nav.scrollTop += row.bottom - area.bottom;
}

// 连播只更新目录。章节边界不切换媒体，不触发第二次播放授权。
function sync() {
  if (!auto.checked || video.readyState < 1 || video.error) return;
  const i = starts.findLastIndex(start => start <= video.currentTime + 0.0001);
  if (i >= 0 && index !== i) mark(i);
}

function failed() {
  clearTimeout(watchdog);
  intended = false;
  hint.textContent = "视频加载失败，请检查网络或重新登录，也可选择其他段落。";
  resume.hidden = true;
  retry.hidden = false;
}

function play() {
  const token = revision;
  intended = true;
  video.play().catch(error => {
    if (token !== revision || !intended) return;
    if (error.name === "NotAllowedError" || error.name === "AbortError") {
      intended = false;
      hint.textContent = "播放已中断，请点继续播放。";
      resume.hidden = false;
    } else failed();
  });
}

function select(i, playing = true, offset = 0) {
  if (!chapters[i]) return;
  revision++;
  clearTimeout(watchdog);
  intended = playing;
  recoveryAt = null;
  retry.hidden = resume.hidden = true;
  mark(i);
  describeMode();
  const source = auto.checked ? video.dataset.movie : chapters[i].dataset.file;
  if (video.getAttribute("src") !== source || video.error) video.src = source;
  else if (!playing) video.pause();
  lastPosition = (auto.checked ? starts[i] : 0) + offset;
  video.currentTime = lastPosition;
  if (playing) play();
}

function fromLink() {
  const id = location.hash.slice(1);
  // 保留原十二段目录中两条评审书签。
  if (chapters.length === 10 && ["11", "12"].includes(id)) {
    location.replace("full.local.html#" + id);
    return;
  }
  select(Math.max(0, chapters.findIndex(b => b.dataset.id === id)), false);
}

chapters.forEach((button, i) => button.addEventListener("click", () => select(i)));
prev.onclick = () => select(index - 1);
next.onclick = () => select(index + 1);
retry.onclick = () => select(index, true, Math.max(0, lastPosition - (auto.checked ? starts[index] : 0)));
resume.onclick = play;
document.querySelector("#start").onclick = () => {
  auto.checked = true;
  select(0);
};
document.querySelector(".modes").onchange = () => {
  // 此时单选框已经改变，原模式与新模式相反。单段原片可能带有更长的留白。
  const offset = video.currentTime - (auto.checked ? 0 : starts[index]);
  const limit = (starts[index + 1] ?? Infinity) - starts[index];
  select(index, !video.paused, video.ended ? 0 : Math.max(0, Math.min(offset, limit - 0.1)));
};

function noteInput() {
  lastInput = performance.now();
}
for (const type of ["pointerdown", "pointerup", "keydown", "click"]) {
  video.addEventListener(type, noteInput, true);
}
if (navigator.mediaSession?.setActionHandler) {
  navigator.mediaSession.setActionHandler("pause", () => {
    intended = false;
    video.pause();
  });
  navigator.mediaSession.setActionHandler("play", play);
}
video.onplay = () => {
  intended = true;
  retry.hidden = resume.hidden = true;
  describeMode();
};
video.onplaying = () => {
  clearTimeout(watchdog);
  describeMode();
};
video.ontimeupdate = () => {
  if (!video.error && video.readyState >= 1) lastPosition = video.currentTime;
  // 只有时间轴已经继续前进才允许下一次自恢复，避免反复抢播。
  if (recoveryAt !== null && lastPosition - recoveryAt >= 5) recoveryAt = null;
  sync();
};
video.onseeked = sync;
video.onwaiting = () => {
  if (!intended) return;
  hint.textContent = "正在缓冲…";
  clearTimeout(watchdog);
  const position = video.currentTime;
  watchdog = setTimeout(() => {
    if (!intended || video.paused || video.currentTime > position) return;
    if (recoveryAt !== null) return failed();
    recoveryAt = position;
    lastPosition = position;
    video.load();
    video.currentTime = position;
    play();
  }, 8000);
};
video.onpause = () => {
  clearTimeout(watchdog);
  if (!video.paused || video.ended || video.error || video.seeking || !video.currentTime) return;
  // Chrome 原生控件可能吞掉指针事件，此时浏览器的短时用户激活仍有效。
  const recentInput = performance.now() - lastInput <= 2000 || navigator.userActivation?.isActive;
  const recover = intended && auto.checked && recoveryAt === null && !recentInput &&
    !document.hidden && !document.pictureInPictureElement && !document.fullscreenElement;
  // 仅记录播放状态，不采集用户操作内容、地址或身份。
  console.info("演练播放暂停", { chapter: index + 1, time: video.currentTime,
    ready: video.readyState, visible: !document.hidden, recentInput, recover });
  if (recover) {
    recoveryAt = video.currentTime;
    play();
  } else {
    intended = false;
    hint.textContent = "已暂停，进度已保留。";
    resume.hidden = false;
  }
};
video.onloadedmetadata = () => {
  const totalEl = document.querySelector("#total-duration");
  if (totalEl && auto.checked && Number.isFinite(video.duration)) {
    const t = Math.floor(video.duration);
    totalEl.textContent = Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
  }
};
video.onerror = () => { if (video.error) failed(); };
video.onended = () => {
  if (!video.ended) return;
  intended = false;
  sync();
  hint.textContent = auto.checked ? "已播至最后一段。" : "本段已结束。";
};
window.addEventListener("hashchange", fromLink);
fromLink();
const sample = document.querySelector("#sample");
fetch(sample.href, { method: "HEAD", redirect: "error" })
  .then(response => { sample.hidden = !response.ok; }).catch(() => {});
