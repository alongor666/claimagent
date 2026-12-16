// 先在受控构建目录准备 .local/public12/01.local.mp4 至 12.local.mp4。
// 全部媒体校验通过后再生成入口。合成视频已按 1.5 倍速制作。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

import { chapters } from "./series-catalog.mjs";

const acts = new Map([[1, "第一幕　接报案"], [3, "第二幕　查勘与赔付"],
  [8, "第三幕　风险与接管"], [11, "第四幕　测算与试点"]]);
// 对应上方固定 SHA 的合成素材末尾静音秒数，取自本地 silence-check.json。
// 画面为每秒 30 帧，单声道 48 kHz，每帧对应 1600 个采样。
const silence = [0.99625, 1.224125, 0.716, 0.71575, 0.369688, 0.658708,
  1.201146, 0.832187, 0.400583, 0.947062, 1.185625, 1.288042];
const fps = 30;
const secondsAt = frames => frames / fps;
function clock(frames) {
  const t = Math.round(secondsAt(frames));
  return Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
}

let totalFrames = 0;
const clips = chapters.map(([title, seconds, hash], index) => {
  const id = String(index + 1).padStart(2, "0");
  const file = id + ".local.mp4";
  const input = ".local/public12/" + file;
  const bytes = readFileSync(input);
  if (createHash("sha256").update(bytes).digest("hex") !== hash) {
    throw new Error("第 " + id + " 段合成视频校验失败");
  }
  const frames = Math.round((seconds - silence[index] + 0.18) * fps);
  const start = secondsAt(totalFrames);
  totalFrames += frames;
  const act = acts.get(index + 1);
  const row = (act ? `<h2>${act}</h2>` : "") +
    `<button data-id="${id}" data-file="${file}" data-start="${start}"><b>${id}</b><span>${title}</span><small>${clock(frames)}</small></button>`;
  return { file, input, bytes, row, frames, start };
});

function assemble(parts, output) {
  // 逐段在整帧边界裁切，同步裁音频，拼接后只编码一次，消除分段 AAC 编码器延迟。
  const filters = parts.map(({ frames }, i) =>
    `[${i}:v]trim=end_frame=${frames},setpts=PTS-STARTPTS[v${i}];` +
    `[${i}:a]atrim=end_sample=${frames * 1600},asetpts=PTS-STARTPTS[a${i}];`
  ).join("") + parts.map((_, i) => `[v${i}][a${i}]`).join("") +
    `concat=n=${parts.length}:v=1:a=1[v][a]`;
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y",
    ...parts.flatMap(({ input }) => ["-threads", "2", "-i", input]),
    "-filter_complex", filters, "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-r", String(fps),
    "-force_key_frames", parts.map(p => p.start).join(","),
    "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output
  ], { stdio: "inherit" });
}

const pagesOnly = process.argv.includes("--pages-only");
if (!pagesOnly) {
  for (const clip of clips) writeFileSync("web/chat/" + clip.file, clip.bytes);
}
for (const [count, name, movie, title, back, label] of [
  [10, "series", "story.local.mp4", "理赔仿真演示", "./", "返回首页"],
  [12, "full", "full.local.mp4", "十二段路演短片", "roadshow.html", "返回项目路演"]
]) {
  const parts = clips.slice(0, count);
  const frames = parts.reduce((sum, part) => sum + part.frames, 0);
  const output = "web/chat/" + movie;
  if (!pagesOnly) assemble(parts, output);
  const streams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-of", "json",
    "-show_entries", "stream=codec_type,duration,nb_frames", output])).streams;
  const video = streams.find(s => s.codec_type === "video");
  if (streams.length !== 2 || !streams.some(s => s.codec_type === "audio") ||
      Number(video?.nb_frames) !== frames ||
      !streams.every(s => Math.abs(Number(s.duration) - secondsAt(frames)) < 0.001)) {
    throw new Error(movie + " 音视频时长校验失败");
  }
  const page = readFileSync("roadshow/series.html", "utf8")
    .replace("<!-- chapters -->", parts.map(part => part.row).join("\n"))
    .replace("<!-- duration -->", clock(frames))
    .replaceAll("__MOVIE__", movie).replaceAll("__TITLE__", title)
    .replaceAll("__BACK__", back).replaceAll("__LABEL__", label);
  writeFileSync("web/chat/" + name + ".local.html", page);
  console.log(movie, count, "段合成视频", frames, "帧", secondsAt(frames), "秒");
}
