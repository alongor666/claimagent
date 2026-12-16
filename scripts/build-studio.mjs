// 仅在本地生成审核副本。无需访问外部服务，失败时仍可查看各段诊断。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chapters } from "./series-catalog.mjs";
import { readFive, checkCues, checkSound } from "./studio-check.mjs";

const [media = ".local/public12", scripts = ".local/series"] = process.argv.slice(2).filter(arg => arg !== "--preview");
const out = ".local/studio";
mkdirSync(out, { recursive: true });
for (const name of ["index.html", "studio.css", "studio.js"]) copyFileSync(join("roadshow/studio", name), join(out, name));

const report = chapters.map(([title, seconds, hash], index) => {
  const id = String(index + 1).padStart(2, "0");
  const file = id + ".local.mp4";
  const input = join(media, file);
  const item = { id, title, seconds, issues: [] };
  try {
    const bytes = readFileSync(input);
    if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("成片错序或内容变化");
    const streams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries",
      "stream=codec_type,duration", "-of", "json", input])).streams;
    const duration = Number(streams.find(s => s.codec_type === "video")?.duration);
    if (!Number.isFinite(duration) || Math.abs(duration - seconds) > 0.05) throw Error("画面缺失或时长不符");
    if (!streams.some(s => s.codec_type === "audio")) throw Error("缺少音轨");
    const cues = id === "05" ? readFive(readFileSync("roadshow/chapters/05.js", "utf8"))
      : JSON.parse(readFileSync(join(scripts, id, "cues.json"), "utf8"));
    const lines = checkCues(cues, id, seconds);
    const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", input, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"]);
    item.issues = checkSound(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2), seconds, lines);
    writeFileSync(join(out, file), bytes);
    Object.assign(item, { lines, file });
  } catch (error) {
    item.issues.push(error.code === "ENOENT" ? "缺少成片、台词或本地音视频工具" :
      error instanceof SyntaxError || error.code || error.status ? "素材无法解析" : error.message);
  }
  console.log(id, item.issues.join("、") || (item.lines.length + " 句 · 四角色 · 音画时长及文件一致"));
  if (item.issues.length) process.exitCode = 1;
  return item;
});
writeFileSync(join(out, "report.json"), JSON.stringify(report));

// Chrome 按字节范围请求 MP4 以定位每句起点。仅开放核对台所需的固定文件。
if (process.argv.includes("--preview")) {
  const { default: express } = await import("express");
  const app = express();
  const allowed = new Set(["index.html", "studio.css", "studio.js", "report.json", ...report.map(c => c.file).filter(Boolean)]);
  app.get(["/", "/:name"], (req, res) => {
    const name = req.params.name ?? "index.html";
    if (!allowed.has(name)) return res.sendStatus(404);
    res.sendFile(name, { root: out, dotfiles: "allow", maxAge: 0 });
  });
  app.listen(8799, "127.0.0.1", () => console.log("仅本机核对 http://127.0.0.1:8799/"));
}
