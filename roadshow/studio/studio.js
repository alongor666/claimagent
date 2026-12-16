const $ = selector => document.querySelector(selector);
const video = $("video");
const roles = { c: "男客户", w: "女工作人员", a: "精灵 · 性感魅惑 2.0", n: "男解说" };
const flag = /[0-9A-Za-z]|[零一二三四五六七八九十两百千万]+(?:元|秒|分|千|百)/;
const node = (tag, title) => {
  const element = document.createElement(tag);
  element.textContent = title;
  return element;
};

let until;
let frame;
function checkEnd() {
  cancelAnimationFrame(frame);
  if (until !== undefined && video.currentTime >= until) {
    until = undefined;
    video.pause();
  } else if (until !== undefined && !video.paused) {
    frame = requestAnimationFrame(checkEnd);
  }
}
video.addEventListener("timeupdate", checkEnd);
video.addEventListener("playing", checkEnd);
video.addEventListener("pause", () => { if (video.paused) until = undefined; });
function listen(line) {
  video.currentTime = line.start;
  until = line.end;
  video.play().catch(error => {
    if (error.name !== "AbortError") $("#notice").textContent = "无法播放，请检查本地成片。";
  });
}

function field(line, key, title) {
  const label = node("label", title);
  const area = node("textarea", line[key]);
  area.rows = 3;
  area.oninput = () => { line[key] = area.value; };
  label.append(area);
  return label;
}

function select(clip, button) {
  video.pause();
  until = undefined;
  video.removeAttribute("src");
  if (clip.file) video.src = clip.file;
  video.load();
  video.hidden = !clip.file;
  $("nav [aria-current]")?.removeAttribute("aria-current");
  button.setAttribute("aria-current", "true");
  $("#title").textContent = clip.id + "　" + clip.title + " · " + clip.seconds + " 秒";
  $("#notice").className = clip.issues.length ? "warn" : "";
  $("#notice").textContent = clip.issues.join("、") || "已核对文件、时长、四角色时间轴及静音区间。";
  $("#lines").replaceChildren();
  $("#voices").replaceChildren();
  if (!clip.lines) return;
  for (const [role, title] of Object.entries(roles)) {
    const sample = node("button", "▶ " + title);
    sample.onclick = () => listen(clip.lines.find(line => line.role === role));
    $("#voices").append(sample);
  }
  for (const line of clip.lines) {
    const row = node("article", "");
    const play = node("button", "▶ " + line.start.toFixed(2) + " s　" + roles[line.role]);
    play.onclick = () => listen(line);
    row.append(play);
    if (flag.test(line.text)) row.append(node("mark", "核对读法"));
    const pair = node("div", "");
    pair.className = "pair";
    pair.append(field(line, "caption", "字幕"), field(line, "speech", "朗读稿"));
    row.append(pair);
    $("#lines").append(row);
  }
}

async function init() {
  const report = await (await fetch("report.json", { cache: "no-store" })).json();
  const issues = report.filter(clip => clip.issues.length);
  $("#summary").textContent = "共 " + report.length + " 段　·　" + issues.length + " 段异常　·　仅本机校对";
  for (const clip of report) {
    for (const line of clip.lines ?? []) {
      line.caption = line.text;
      line.speech = line.text;
    }
    const button = node("button", clip.id + (clip.issues.length ? " !" : ""));
    button.title = clip.title;
    if (clip.issues.length) button.className = "warn";
    button.onclick = () => select(clip, button);
    $("nav").append(button);
  }
  $("nav button").click();
  $("#save").disabled = false;
  $("#save").onclick = () => {
    const link = node("a", "");
    link.download = "proof.local.json";
    link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
}
init().catch(() => { $("#summary").textContent = "请重新生成预检表，并通过本地服务打开。"; });
