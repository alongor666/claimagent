// 在受控构建目录运行。Git 只保存程序和合成配音的校验值。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const read = file => readFileSync("roadshow/" + file, "utf8").replaceAll("\r\n", "\n");
const digest = (data, encoding) => createHash("sha256").update(data).digest(encoding);
const cast = readFileSync("roadshow/audio/05-cast.mp3");
if (digest(cast, "hex") !== "831664e3b9ee69cdcda0d8c363a2d296deb2f7188d8be9a325ce1058c84c92a9") {
  throw new Error("第 05 段四角色配音校验失败");
}
if (!read("chapters/05.js").includes("speed: 1.5,") || !read("state/player.js").includes("audio.playbackRate = speed;")) {
  throw new Error("请先核验 1.5 倍速播放");
}
let html = read("index.html");
function embed(from, to) {
  if (!html.includes(from)) throw new Error("未找到页面资源 " + from);
  html = html.replace(from, () => to);
}
embed('<link rel="stylesheet" href="components/stage.css">', "<style>" + read("components/stage.css") + "</style>");
const hashes = [];
for (const file of ["chapters/05.js", "components/stage.js", "state/player.js"]) {
  const code = read(file);
  hashes.push("'sha256-" + digest(code, "base64") + "'");
  embed('<script src="' + file + '"></script>', "<script>" + code + "</script>");
}
embed("script-src 'self'", "script-src " + hashes.join(" "));
embed('src="audio/05-cast.mp3"', 'data-cast-required src="data:audio/mpeg;base64,' + cast.toString("base64") + '"');
writeFileSync("web/chat/05.local.html", html);
console.log("第 05 段四声示范 · 1.5×", digest(html, "hex"));
