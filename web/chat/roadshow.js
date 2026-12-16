import { renderRuleLab } from "./rule-lab.js";

const ruleLabMount = document.querySelector("#ruleLabMount");
ruleLabMount?.append(renderRuleLab());

const pages = [...document.querySelectorAll("main section")];
const acts = [...document.querySelectorAll("nav a")];
const previous = document.querySelector("#prev");
const next = document.querySelector("#next");
let index = 0;

function showPage() {
  index = Math.max(0, pages.findIndex(page => page.id === location.hash.slice(1)));
  pages.forEach((page, i) => { page.hidden = i !== index; });
  const current = acts.findLast(link => link.hash.slice(1) <= pages[index].id);
  for (const link of acts) {
    if (link === current) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  }
  previous.disabled = index === 0;
  next.disabled = index === pages.length - 1;
  document.querySelector("output").textContent = pages[index].id + " / " + pages.length;
  window.scrollTo(0, 0);
}

function move(delta) {
  const destination = pages[index + delta];
  if (destination) location.hash = destination.id;
}

previous.onclick = () => move(-1);
next.onclick = () => move(1);
window.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
  if (event.key === "ArrowLeft") move(-1);
  if (event.key === "ArrowRight") move(1);
});
window.addEventListener("hashchange", showPage);
// 再次点击当前幕时，浏览器的默认锚点滚动会把导航栏移出视口。
for (const link of acts) {
  link.onclick = event => {
    if (link.hash === location.hash) {
      event.preventDefault();
      window.scrollTo(0, 0);
    }
  };
}
document.querySelector("#steps").hidden = false;
showPage();

// 讲解本身不依赖媒体包。每个可选入口独立判断，避免单段缺失影响其它材料。
const checks = new Map();
function installed(file, type) {
  if (!checks.has(file)) {
    checks.set(file, fetch(file, { method: "HEAD", redirect: "error" })
      .then(response => response.ok && response.headers.get("content-type")?.startsWith(type))
      .catch(() => false));
  }
  return checks.get(file);
}

for (const link of document.querySelectorAll("a[hidden]")) {
  const [file, clip] = link.getAttribute("href").split("#");
  const required = [installed(file, "text/html")];
  if (file === "full.local.html") required.push(installed("full.local.mp4", "video/mp4"));
  if (file === "series.local.html") required.push(installed("story.local.mp4", "video/mp4"));
  if (clip) required.push(installed(clip + ".local.mp4", "video/mp4"));
  Promise.all(required).then(results => {
    if (results.every(Boolean)) link.hidden = false;
  });
}
