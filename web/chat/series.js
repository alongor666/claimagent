const video = document.querySelector("video");
const chapters = [...document.querySelectorAll("nav button")];
const auto = document.querySelector("#auto");
const start = document.querySelector("#start");
const prev = document.querySelector("#prev");
const next = document.querySelector("#next");
const retry = document.querySelector("#retry");
const hint = document.querySelector("#hint");
const current = document.querySelector("#current");
let index = 0;
let revision = 0;

function describeMode() {
  hint.textContent = auto.checked ? "点选任意段，从该段连续播放。" : "单段模式，播完所选段落即停止。";
}

function failed() {
  hint.textContent = "视频加载失败，请检查网络或重新登录，也可选择其他段落。";
  retry.hidden = false;
}

function select(i, play = true) {
  if (!chapters[i]) return;
  const token = ++revision;
  index = i;
  const button = chapters[i];
  const { id, file } = button.dataset;
  history.replaceState(null, "", "#" + id);
  for (const item of chapters) item.setAttribute("aria-current", String(item === button));
  current.textContent = id + "　" + button.querySelector("span").textContent;
  prev.disabled = i === 0;
  next.disabled = i === chapters.length - 1;
  retry.hidden = true;
  describeMode();
  const nav = button.parentElement;
  const row = button.getBoundingClientRect();
  const area = nav.getBoundingClientRect();
  if (row.top < area.top) nav.scrollTop += row.top - area.top - 32;
  if (row.bottom > area.bottom) nav.scrollTop += row.bottom - area.bottom;

  // 同一个播放器承接用户的播放手势。视频已经加速，避免二次变速。
  video.src = file;
  if (play) video.play().catch(error => {
    if (token !== revision || error.name === "AbortError") return;
    if (error.name === "NotAllowedError") hint.textContent = "请点视频上的播放键继续。";
    else failed();
  });
}

function fromLink() {
  const i = chapters.findIndex(button => button.dataset.id === location.hash.slice(1));
  select(Math.max(0, i), false);
}

chapters.forEach((button, i) => button.addEventListener("click", () => select(i)));
prev.onclick = () => select(index - 1);
next.onclick = () => select(index + 1);
retry.onclick = () => select(index);
start.onclick = () => {
  auto.checked = true;
  select(0);
};
document.querySelector(".modes").onchange = () => { if (retry.hidden) describeMode(); };
video.onerror = () => { if (video.error) failed(); };
video.onended = () => {
  if (!video.ended) return;
  if (auto.checked && index + 1 < chapters.length) select(index + 1);
  else hint.textContent = auto.checked ? "已播至最后一段。" : "本段已结束。";
};
window.addEventListener("hashchange", fromLink);
fromLink();
