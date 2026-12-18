// 制作环境使用。V3 原速母带和 Cola 分段录音通过受控媒体包交付。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { originalScenes } from "../web/chat/v3-show-scenes.js";

const [masterFile, voiceDir, specFile, output = "web/chat"] = process.argv.slice(2);
if (!masterFile || !voiceDir || !specFile) {
  throw new Error("用法：node scripts/build-v4-roadshow-voice.mjs <V3原速母带> <Cola目录> <四轨定稿JSON> [空输出目录]");
}
mkdirSync(output, { recursive: true });
const audioName = "v4-show-original.local.mp3";
const audioPath = join(output, audioName);
const mediaPath = join(output, "v4-show-media.js");
if (existsSync(audioPath) || existsSync(mediaPath)) throw new Error("请使用空的输出目录，保留此前制作物");

const rate = 48000;
const bytesPerSample = 2;
const toSamples = seconds => Math.round(seconds * rate);
const silence = seconds => Buffer.alloc(Math.max(0, toSamples(seconds)) * bytesPerSample);
const digest = buffer => createHash("sha256").update(buffer).digest("hex");
const secondsAt = file => Number(execFileSync("ffprobe", [
  "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file,
]));

const sourceHash = "6f918fd722d64e084009bf3efd1ea3de03f2aad4b1afea3236c7a1b27befafbf";
if (digest(readFileSync(masterFile)) !== sourceHash) throw new Error("V3 原速母带和审定时轴不匹配");

// presentation-production v1.0.0 1.0x L0–L6 停顿表
const pauseMap = { L0: 0, L1: 0.4, L2: 0.6, L3: 0.45, L4: 1.0, L5: 1.8 };
const pauseSeconds = value => {
  if (typeof value === "number") return value;
  return pauseMap[value] ?? 0.4;
};

// 对应 i/126 的 869c743 及已验收的 1160 秒原速母带。
const sourceAnchors = [
  [0, 0], [168, 252], [180, 270], [473, 709.5], [480, 720],
  [951, 1129.69], [960.4, 1139.088], [971.8, 1150.502], [981, 1160],
];
function rawTime(source) {
  const index = sourceAnchors.findLastIndex(point => point[0] <= source);
  const point = sourceAnchors[index];
  const next = sourceAnchors[index + 1];
  if (!next) return point[1];
  return point[1] + (source - point[0]) * (next[1] - point[1]) / (next[0] - point[0]);
}

function decode(file, filter) {
  return execFileSync("ffmpeg", [
    "-v", "error", "-nostdin", "-i", file, "-af", filter,
    "-ar", String(rate), "-ac", "1", "-f", "s16le", "-",
  ], { maxBuffer: toSamples(1300) * bytesPerSample });
}

function fadeEdges(audio) {
  const samples = audio.length / bytesPerSample;
  const edge = Math.min(toSamples(0.015), Math.floor(samples / 2));
  for (let i = 0; i < edge; i++) {
    for (const offset of [i * bytesPerSample, (samples - 1 - i) * bytesPerSample]) {
      audio.writeInt16LE(Math.round(audio.readInt16LE(offset) * i / edge), offset);
    }
  }
  return audio;
}

const spec = JSON.parse(readFileSync(specFile, "utf8"));
const processSlides = spec.slides.filter(slide => slide.section_id === "S01");
const recapSlides = spec.slides.filter(slide => slide.section_id === "S02");
if (processSlides.length !== 4 || recapSlides.length !== 4) {
  throw new Error("四轨定稿须包含 4 页开发过程（S01）与 4 页项目复盘（S02）");
}
const processBeats = processSlides.flatMap(slide => slide.beats);
const recapBeats = recapSlides.flatMap(slide => slide.beats);
if (processBeats.length !== 12 || recapBeats.length !== 12) {
  throw new Error("两章各须包含 12 条逐句配音（B001–B024）");
}

const master = decode(masterFile, "volume=2.8dB,alimiter=limit=0.81:level=false:attack=5:release=50");
const parts = [];
const cueStarts = [];
let samplesTotal = 0;
const nowSec = () => Math.round((samplesTotal / rate) * 1000) / 1000;
function add(audio) {
  parts.push(audio);
  samplesTotal += audio.length / bytesPerSample;
}

function addClip(file, pauseAfterSec, { headSilence = 0, minimumTotal = 0 } = {}) {
  const fullPath = join(voiceDir, file);
  if (!existsSync(fullPath)) throw new Error("缺少 Cola 音频文件：" + fullPath);
  const rawDuration = secondsAt(fullPath);
  const clip = decode(
    fullPath,
    "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-15.0:TP=-1.8:LRA=9",
  );
  const clipSec = clip.length / (rate * bytesPerSample);
  if (clipSec < Math.max(0.8, rawDuration - 0.9) || !clip.some(Boolean)) {
    throw new Error(`裁剪后音轨异常：${file}（原始 ${rawDuration.toFixed(2)}s，裁剪后 ${clipSec.toFixed(2)}s）`);
  }
  cueStarts.push(nowSec());
  if (headSilence > 0) add(silence(headSilence));
  add(fadeEdges(clip));
  const used = headSilence + clipSec;
  const tail = Math.max(pauseAfterSec, minimumTotal - used);
  if (tail > 0) add(silence(tail));
}

// 1. 开发过程（P01–P04，B001–B012）
for (const [i, beat] of processBeats.entries()) {
  const file = `claimagent-v4-${beat.id.toLowerCase()}.mp3`;
  addClip(file, pauseSeconds(beat.pause_after), { headSilence: i === 0 ? 0.4 : 0 });
}

// 2. 理赔演练（沿用 V3 原速母带 180..466 四角色真声 + V4 合成回执 466 + 新衔接桥 473）
const demoBase = nowSec();
const demoScenes = originalScenes.slice(4, 12);
const demoPre466 = demoScenes.flatMap(scene =>
  scene.lines.map(([offset]) => scene.start + offset).filter(at => at < 466),
);
for (const demoAt of demoPre466) {
  cueStarts.push(Math.round((demoBase + (rawTime(demoAt) - rawTime(180))) * 1000) / 1000);
}
const demoSliceFrom = toSamples(rawTime(180));
const demoSliceUntil = toSamples(rawTime(466));
add(fadeEdges(Buffer.from(master.subarray(demoSliceFrom * bytesPerSample, demoSliceUntil * bytesPerSample))));

addClip("claimagent-v4-receipt.mp3", 0.6);
addClip("claimagent-v4-demo-bridge.mp3", 1.8);

// 3. 项目复盘（P05–P08，B013–B024）
for (const beat of recapBeats) {
  const file = `claimagent-v4-${beat.id.toLowerCase()}.mp3`;
  addClip(file, pauseSeconds(beat.pause_after));
}

// 4. 制作彩蛋（约 30 秒，沿用 claimagent-v4-bonus.mp3 + V3 母带 960.4..981）
const bonusStart = nowSec();
addClip("claimagent-v4-bonus.mp3", 0.25, { minimumTotal: rawTime(960.4) - rawTime(951) });
const bonusTailBase = nowSec();
cueStarts.push(bonusTailBase);
cueStarts.push(Math.round((bonusTailBase + (rawTime(971.8) - rawTime(960.4))) * 1000) / 1000);
const bonusFrom = toSamples(rawTime(960.4));
const bonusUntil = toSamples(rawTime(981));
add(fadeEdges(Buffer.from(master.subarray(bonusFrom * bytesPerSample, bonusUntil * bytesPerSample))));

if (cueStarts.length !== 65) throw new Error("预期 65 条字幕起点，实际 " + cueStarts.length);
for (let i = 1; i < cueStarts.length; i++) {
  if (cueStarts[i] <= cueStarts[i - 1]) {
    throw new Error("重排后的字幕时间轴不递增：index=" + i);
  }
}

const duration = Math.ceil(nowSec());
add(silence(duration - samplesTotal / rate));

execFileSync("ffmpeg", [
  "-v", "error", "-n", "-ar", String(rate), "-ac", "1", "-f", "s16le", "-i", "-",
  "-map_metadata", "-1", "-b:a", "128k", audioPath,
], { input: Buffer.concat(parts) });

const probed = secondsAt(audioPath);
if (Math.abs(probed - duration) > 0.05) {
  throw new Error(`V4 音轨时长不符：预期 ${duration}s，实测 ${probed}s`);
}
const bonusLength = duration - bonusStart;
if (Math.abs(bonusLength - 30) >= 2) {
  throw new Error(`制作彩蛋时长偏离 30 秒目标：实测 ${bonusLength.toFixed(3)}s`);
}
const audioHash = digest(readFileSync(audioPath));

writeFileSync(mediaPath, [
  "// 由 scripts/build-v4-roadshow-voice.mjs 生成。坐标为 V4 全部 65 条台词的原速音轨起点（秒）。",
  "export const v4AudioFile = " + JSON.stringify(audioName) + ";",
  "export const v4CueStarts = " + JSON.stringify(cueStarts) + ";",
  "export const v4BonusStart = " + JSON.stringify(bonusStart) + ";",
  "export const v4Duration = " + JSON.stringify(duration) + ";",
  "export const v4AudioSha256 = " + JSON.stringify(audioHash) + ";",
  "",
].join("\n"), { flag: "wx" });

console.log(JSON.stringify({
  audioPath,
  mediaPath,
  cues: cueStarts.length,
  duration,
  probed,
  bonusStart,
  bonusLength: Number(bonusLength.toFixed(3)),
  audioHash,
}, null, 2));
