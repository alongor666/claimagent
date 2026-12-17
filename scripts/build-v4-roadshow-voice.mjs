// 制作环境使用。已核对的 V4 母带和分句录音通过受控媒体包交付。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bonusClosing, demoClosing, development, retrospective } from "../web/chat/v4-show-content.js";
import { productionBonus, walkthrough } from "../web/chat/v3-show-extension.js";
import { cues } from "../web/chat/v4-show-timeline.js";

const [masterFile, voiceDir, output] = process.argv.slice(2);
if (!masterFile || !voiceDir || !output) {
  throw new Error("用法：node scripts/build-v4-roadshow-voice.mjs <V4基线原速母带> <分句录音目录> <空输出目录>");
}
const audioName = "v4-show-story.local.mp3";
const audioPath = join(output, audioName);
const mediaPath = join(output, "v4-show-media.js");
if (existsSync(audioPath) || existsSync(mediaPath)) throw new Error("请使用空的输出目录");

const digest = buffer => createHash("sha256").update(buffer).digest("hex");
const baselineHash = "41391897a444a5f8a94b781cacc7086b8e9972e150c6657d724c171de787e1a8";
if (digest(readFileSync(masterFile)) !== baselineHash) throw new Error("母带与 PR #135 的 V4 原速制品不一致");

const sampleRate = 48000;
const bytesPerSample = 2;
const toBytes = seconds => Math.round(seconds * sampleRate) * bytesPerSample;
const toSeconds = bytes => bytes / toBytes(1);
const logical = source => source < walkthrough.start ? source : source - walkthrough.duration;
const decode = (file, filter) => execFileSync("ffmpeg", [
  "-v", "error", "-nostdin", "-i", file, "-af", filter,
  "-ar", String(sampleRate), "-ac", "1", "-f", "s16le", "-",
], { maxBuffer: toBytes(1200) });
const master = decode(masterFile, "anull");
const parts = [];
const anchors = [];
let bytes = 0;

function mark(source, advance = 0) {
  const point = [logical(source), Math.round(toSeconds(bytes + advance) * 1000) / 1000];
  if (anchors.length && (point[0] <= anchors.at(-1)[0] || point[1] <= anchors.at(-1)[1])) {
    throw new Error("分镜与音轨时间须递增：" + point);
  }
  anchors.push(point);
}

function add(audio) {
  parts.push(audio);
  bytes += audio.length;
}

function fadeEdges(audio) {
  const samples = audio.length / bytesPerSample;
  const edge = Math.min(Math.round(.015 * sampleRate), Math.floor(samples / 2));
  for (let i = 0; i < edge; i++) {
    for (const offset of [i * bytesPerSample, (samples - 1 - i) * bytesPerSample]) {
      audio.writeInt16LE(Math.round(audio.readInt16LE(offset) * i / edge), offset);
    }
  }
  return audio;
}

function insert(source, minimum = 0) {
  mark(source);
  const file = "voice-" + source + ".wav";
  const audio = decode(join(voiceDir, file), "loudnorm=I=-17:TP=-2:LRA=9");
  if (audio.length < toBytes(.5) || !audio.some(Boolean)) throw new Error("空音轨：" + file);
  add(fadeEdges(audio));
  add(Buffer.alloc(toBytes(Math.max(.65, minimum - toSeconds(audio.length)))));
}

function retain(points, end) {
  const from = toBytes(points[0][1]);
  for (const [source, at] of points) mark(source, toBytes(at) - from);
  add(fadeEdges(Buffer.from(master.subarray(from, toBytes(end)))));
}

function insertChapters(chapters) {
  for (const { start, lines } of chapters) for (const [offset] of lines) insert(start + offset);
}

insertChapters(development);
// PR #135 前片的同案办理原声及其分镜切点。末句改为交给两章之间的复盘口播。
retain([[180, 279.944], [466, 708.944]], 719.444);
insert(445 + demoClosing[1][0]);
insertChapters(retrospective);
// 保留彩蛋的制作台和配音剪辑原声，末句转入现场互动。
retain([[951, 1064.956], [960.4, 1074.852]], 1086.266);
insert(productionBonus.start + bonusClosing[0], 9);
mark(productionBonus.start + productionBonus.duration);

execFileSync("ffmpeg", [
  "-v", "error", "-n", "-ar", String(sampleRate), "-ac", "1", "-f", "s16le", "-i", "-",
  "-map_metadata", "-1", "-b:a", "128k", audioPath,
], { input: Buffer.concat(parts) });
const duration = Number(execFileSync("ffprobe", [
  "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", audioPath,
]));
if (Math.abs(duration - anchors.at(-1)[1]) > .05) throw new Error("V4 音轨时长不符");
const sha = digest(readFileSync(audioPath));

writeFileSync(mediaPath, [
  "// 由 scripts/build-v4-roadshow-voice.mjs 生成。坐标为 V4 分镜秒数、原速音轨秒数。",
  "export const v4AudioFile = " + JSON.stringify(audioName) + ";",
  "export const v4AudioSha256 = " + JSON.stringify(sha) + ";",
  "export const v4ScriptSha256 = " + JSON.stringify(digest(JSON.stringify(cues))) + ";",
  "export const v4Anchors = " + JSON.stringify(anchors) + ";",
  "export const v4SourceDuration = v4Anchors.at(-1)[0];",
  "export const v4Duration = v4Anchors.at(-1)[1];",
  "",
].join("\n"), { flag: "wx" });
console.log(audioPath, duration, sha);
