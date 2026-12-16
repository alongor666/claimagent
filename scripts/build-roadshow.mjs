// 在受控构建目录运行。Git 只保存程序和合成配音的校验值。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const read = file => readFileSync("roadshow/" + file, "utf8").replaceAll("\r\n", "\n");
const digest = (data, encoding) => createHash("sha256").update(data).digest(encoding);
const cast = readFileSync("roadshow/audio/05-cast.mp3");
const keys = readFileSync("roadshow/audio/05-keys.wav");
if (digest(cast, "hex") !== "07c0d5dc632398494a003f3ebf6d22a5b98ae8d25658d728aa6fee97e2af5688") {
  throw new Error("第 05 段四角色配音校验失败");
}
if (digest(keys, "hex") !== "4390ebf261fddb6768c20f60aee8870e5815bbaaa7b09050efaf9c4f27960258") {
  throw new Error("第 05 段键音校验失败");
}
if (!read("chapters/05.js").includes("const speed = 1.5;") || !read("state/player.js").includes("audio.playbackRate = speed;")) {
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
embed('src="audio/05-keys.wav"', 'src="data:audio/wav;base64,' + keys.toString("base64") + '"');
writeFileSync("web/chat/05.local.html", html);
console.log("第 05 段四声示范 · 1.5×", digest(html, "hex"));
