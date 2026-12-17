// 制作环境使用。V3 原速母带和 Cola 分段录音通过受控媒体包交付。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [masterFile, voiceDir, copyFile, output = "web/chat"] = process.argv.slice(2);
if (!masterFile || !voiceDir || !copyFile) {
  throw new Error("用法：node scripts/build-v4-roadshow-voice.mjs <V3原速母带> <Cola目录> <V4定稿JSON> [输出目录]");
}
const audioName = "v4-show-original.local.mp3";
const audioPath = join(output, audioName);
const mediaPath = join(output, "v4-show-media.js");
if (existsSync(audioPath) || existsSync(mediaPath)) throw new Error("请使用空的输出目录，保留此前制作物");

const rate = 48000;
const bytesPerSample = 2;
const toSamples = seconds => Math.round(seconds * rate);
const silence = seconds => Buffer.alloc(toSamples(seconds) * bytesPerSample);
const digest = buffer => createHash("sha256").update(buffer).digest("hex");
const sourceDuration = 981;
const removed = 120;
const secondsAt = file => Number(execFileSync("ffprobe", [
  "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file,
]));

const sourceHash = "6f918fd722d64e084009bf3efd1ea3de03f2aad4b1afea3236c7a1b27befafbf";
if (digest(readFileSync(masterFile)) !== sourceHash) throw new Error("V3 原速母带和审定时轴不匹配");

// 对应 i/126 的 869c743 及已验收的 1160 秒原速母带。
const sourceAnchors = [
  [0, 0], [168, 252], [180, 270], [473, 709.5], [480, 720],
  [510, 740.054], [540, 758.416], [570, 774.942], [600, 794.852],
  [615, 806.452], [632, 822.712], [655, 850.968],
  [674, 859.368], [697, 896.568], [710, 906.688], [728, 924.87],
  [747, 943.7], [761, 958.066], [785, 983.846], [815, 1014.986],
  [836, 1031.138], [859, 1052.478], [875, 1068.618], [896, 1082.934],
  [913, 1099.854], [934, 1109.494], [951, 1129.69], [960.4, 1139.088],
  [971.8, 1150.502], [981, 1160],
];
function sourceTime(value, from, to) {
  const index = sourceAnchors.findLastIndex(point => point[from] <= value);
  const point = sourceAnchors[index];
  const next = sourceAnchors[index + 1];
  if (!next) return point[to];
  return point[to] + (value - point[from]) * (next[to] - point[to]) / (next[from] - point[from]);
}
const rawTime = source => sourceTime(source, 0, 1);

function decode(file, filter) {
  return execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-i", file, "-af", filter,
    "-ar", String(rate), "-ac", "1", "-f", "s16le", "-",
  ], { maxBuffer: toSamples(1200) * bytesPerSample });
}
function fadeEdges(audio) {
  const samples = audio.length / bytesPerSample;
  const edge = Math.min(toSamples(.015), Math.floor(samples / 2));
  for (let i = 0; i < edge; i++) {
    for (const offset of [i * bytesPerSample, (samples - 1 - i) * bytesPerSample]) {
      audio.writeInt16LE(Math.round(audio.readInt16LE(offset) * i / edge), offset);
    }
  }
  return audio;
}

const { changes } = JSON.parse(readFileSync(copyFile, "utf8"));
const byTime = new Map(changes.map(clip => [clip.sourceTime, clip]));
if (byTime.size !== 6 || [130, 168, 466, 473, 815, 951].some(time => {
  const clip = byTime.get(time);
  return !clip?.text || !/^claimagent-v4-[a-z]+\.mp3$/.test(clip.file);
})) throw new Error("V4 定稿须包含六条已核准的替换台词");

const master = decode(masterFile, "anull");
const anchors = [[0, 0]];
const parts = [];
let length = 0;
const playbackTime = () => length / rate;
function add(audio) {
  parts.push(audio);
  length += audio.length / bytesPerSample;
}
function mark(source, advance = 0) {
  const logical = source >= 600 ? source - removed : source;
  const playback = Math.round((playbackTime() + advance) * 1000) / 1000;
  if (logical <= anchors.at(-1)[0] || playback <= anchors.at(-1)[1]) {
    throw new Error("重排后的字幕时间轴不递增：" + logical);
  }
  anchors.push([logical, playback]);
}
function keep(start, end) {
  const from = toSamples(rawTime(start));
  for (const [at, raw] of sourceAnchors) {
    if (at > start && at < end) mark(at, (toSamples(raw) - from) / rate);
  }
  const until = toSamples(rawTime(end));
  add(fadeEdges(Buffer.from(master.subarray(from * bytesPerSample, until * bytesPerSample))));
  mark(end);
}

const recapThanks = sourceTime(rawTime(896) + 44.5, 1, 0);
const edits = [
  { from: 130, to: 140, minimum: 15 },
  { from: 168, to: 180, minimum: 18 },
  { from: 466, to: 473, minimum: 10.5 },
  { from: 473, to: 600 },
  { from: 815, to: 836 },
  { from: recapThanks, to: 951 },
  { from: 951, to: 960.4, minimum: rawTime(960.4) - rawTime(951) },
];
let cursor = 0;
for (const { from, to, minimum = 0 } of edits) {
  if (from > cursor) keep(cursor, from);
  const clip = byTime.get(from);
  if (clip) {
    const audio = decode(join(voiceDir, clip.file), "loudnorm=I=-17:TP=-2:LRA=9");
    if (audio.length < rate || !audio.some(Boolean)) throw new Error("空音轨：" + clip.file);
    add(fadeEdges(audio));
    add(silence(Math.max(.5, minimum - audio.length / (rate * bytesPerSample))));
  } else {
    // 开发复盘原声的独立致谢句移出连播，制作彩蛋和现场实操仍在后面。
    add(silence(.65));
  }
  mark(to);
  cursor = to;
}
keep(cursor, sourceDuration);

const duration = Math.ceil(playbackTime());
add(silence(duration - playbackTime()));
anchors.at(-1)[1] = duration;
execFileSync("ffmpeg", [
  "-v", "error", "-n", "-ar", String(rate), "-ac", "1", "-f", "s16le", "-i", "-",
  "-map_metadata", "-1", "-b:a", "128k", audioPath,
], { input: Buffer.concat(parts) });
if (Math.abs(secondsAt(audioPath) - duration) > .05) throw new Error("V4 音轨时长不符");
writeFileSync(mediaPath, [
  "// 由 scripts/build-v4-roadshow-voice.mjs 生成。坐标为 V4 分镜秒数、原速音轨秒数。",
  "export const v4AudioFile = " + JSON.stringify(audioName) + ";",
  "export const v4Anchors = " + JSON.stringify(anchors) + ";",
  "export const v4SourceDuration = " + (sourceDuration - removed) + ";",
  "export const v4Duration = v4Anchors.at(-1)[1];",
  "export const v4Narration = new Map(" + JSON.stringify(changes.map(({ sourceTime, text }) => [sourceTime, text]), null, 2) + ");",
  "",
].join("\n"), { flag: "wx" });
console.log(audioPath, secondsAt(audioPath), digest(readFileSync(audioPath)));
