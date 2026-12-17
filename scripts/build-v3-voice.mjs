// 仅在制作机运行。原速配音按角色和台词摘要命名，文件本身不入仓。
// 浏览器以 1.5 倍播放；单一音轨覆盖全部章节，跳转时不重新请求音频。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { originalScenes } from "../web/chat/v3-show-scenes.js";
import { mobileCoordination, productionBonus, recap, walkthrough } from "../web/chat/v3-show-extension.js";
import { duration, masterDuration, recordedPauses, retainedPause, sourceDuration, tempo } from "../web/chat/v3-show-timing.js";

const rate = 48000;
const speed = 1.5;
const readDuration = file => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries",
  "format=duration", "-of", "csv=p=0", file]));

if (process.argv[2] === "--compact") {
  const voiceDir = process.argv[3] || ".local/v3-extra-voices";
  const source = process.argv[4] || "web/chat/v3-show-15.local.mp3";
  const result = process.argv[5] || "web/chat/v3-show-10.local.mp3";
  if (Math.abs(readDuration(source) - masterDuration * speed) > .1) {
    throw new Error("压缩版需要原十五分钟音轨");
  }
  const toSample = seconds => Math.round(seconds * speed * rate);
  const master = execFileSync("ffmpeg", ["-v","error","-nostdin","-i",source,
    "-ar",String(rate),"-ac","1","-f","s16le","-"], {maxBuffer: toSample(masterDuration) * 2 + 10000});
  function chapterTrack(chapter, prefix) {
    const track = Buffer.alloc(toSample(chapter.duration) * 2);
    for (const [i, [at]] of chapter.lines.entries()) {
      const file = resolve(voiceDir, prefix + String(i + 1).padStart(2, "0") + ".mp3");
      const slot = (chapter.lines[i + 1]?.[0] ?? chapter.duration) - at;
      const fit = Math.max(1, readDuration(file) / (slot - .6));
      if (fit > 1.25) throw new Error("新增台词超出时段：" + file);
      const clip = execFileSync("ffmpeg", ["-v","error","-nostdin","-i",file,
        "-af","atempo=" + (fit / speed) + ",loudnorm=I=-17:TP=-2:LRA=9",
        "-ar",String(rate),"-ac","1","-f","s16le","-"], {maxBuffer:8000000});
      if (clip.length > toSample(slot) * 2 || !clip.some(value => value)) {
        throw new Error("新增音频超出时段或为空：" + file);
      }
      clip.copy(track, toSample(at) * 2);
    }
    return track;
  }
  const mobileTrack = chapterTrack(mobileCoordination, "claimagent-v3-mobile-");
  const bonusTrack = chapterTrack(productionBonus, "claimagent-v3-bonus-");
  const insertion = toSample(mobileCoordination.start) * 2;
  const pcm = Buffer.concat([master.subarray(0, insertion), mobileTrack, master.subarray(insertion), bonusTrack]);
  if (Math.abs(pcm.length / 2 - toSample(sourceDuration)) > .1 * rate) {
    throw new Error("新版母带时长不符");
  }
  const edge = retainedPause / 2;
  const segments = [];
  let previous = 0;
  for (const [start, end] of recordedPauses) {
    // 只剪已确认的无声区间，给两端留呼吸余量。接点淡出淡入，避免伴奏出现爆音。
    const left = toSample(start + edge);
    const right = toSample(end - edge);
    const fade = Math.round(rate * .012);
    for (let i = 0; i < fade; i++) {
      const before = (left - i - 1) * 2;
      pcm.writeInt16LE(Math.round(pcm.readInt16LE(before) * i / fade), before);
      if (right + i < pcm.length / 2) {
        const after = (right + i) * 2;
        pcm.writeInt16LE(Math.round(pcm.readInt16LE(after) * i / fade), after);
      }
    }
    segments.push(pcm.subarray(previous * 2, left * 2));
    previous = right;
  }
  segments.push(pcm.subarray(previous * 2));
  execFileSync("ffmpeg", ["-v","error","-n","-ar",String(rate),"-ac","1","-f","s16le","-i","-",
    "-af", "atempo=" + tempo + ",apad,atrim=end_sample=" + toSample(duration),
    "-map_metadata","-1","-b:a","128k",result], {input: Buffer.concat(segments)});
  const actual = readDuration(result) / speed;
  if (Math.abs(actual - duration) > .03) throw new Error("十分钟音轨时长不符");
  console.log(result, actual, createHash("sha256").update(readFileSync(result)).digest("hex"));
  process.exit(0);
}

// 把原四声音轨、双端四段新解说和已定稿的五分钟音轨装到同一时钟。
if (process.argv[2] === "--extend") {
  const [original, bridgeDir, ending] = process.argv.slice(3);
  if (!original || !bridgeDir || !ending) {
    throw new Error("用法：node scripts/build-v3-voice.mjs --extend <原四声音轨> <双端解说目录> <五分钟音轨>");
  }
  const endingLength = masterDuration - recap[0].start;
  const originalLength = walkthrough.start * speed;
  if (Math.abs(readDuration(original) - originalLength) > .1 || Math.abs(readDuration(ending) - endingLength) > .1) {
    throw new Error("原四声音轨或五分钟音轨的时长不符");
  }
  const bridge = Buffer.alloc(walkthrough.duration * rate * speed * 2);
  for (const [i, [at]] of walkthrough.lines.entries()) {
    const file = resolve(bridgeDir, "claimagent-v3-15-bridge-" + (i + 1) + ".mp3");
    const slot = (walkthrough.lines[i + 1]?.[0] ?? walkthrough.duration) - at;
    const fit = Math.max(1, readDuration(file) / (slot - 1));
    if (fit > 1.25) throw new Error("双端台词过长：" + file);
    const clip = execFileSync("ffmpeg", ["-v","error","-nostdin","-i",file,
      "-af", "atempo=" + (fit / speed) + ",loudnorm=I=-17:TP=-2:LRA=9",
      "-ar", String(rate), "-ac", "1", "-f", "s16le", "-"], {maxBuffer: 8000000});
    if (clip.length > slot * rate * speed * 2 || !clip.some(value => value)) {
      throw new Error("双端台词超过时段或为空：" + file);
    }
    clip.copy(bridge, at * rate * speed * 2);
  }
  const result = "web/chat/v3-show-15.local.mp3";
  const mono = "aformat=sample_rates=" + rate + ":channel_layouts=mono";
  execFileSync("ffmpeg", ["-v","error","-n","-i",original,
    "-ar",String(rate),"-ac","1","-f","s16le","-i","-", "-i",ending,
    "-filter_complex", "[0:a]" + mono + ",apad,atrim=duration=" + originalLength + "[original];[2:a]atempo="
      + (1 / speed) + "," + mono + ",apad,atrim=duration=" + endingLength * speed
      + "[ending];[original][1:a][ending]concat=n=3:v=0:a=1",
    "-map_metadata","-1","-b:a","128k",result], {input: bridge});
  const actual = readDuration(result) / speed;
  const expected = walkthrough.start + walkthrough.duration + endingLength;
  if (Math.abs(actual - expected) > .1) throw new Error("十五分钟音轨时长不符");
  console.log(result, actual, createHash("sha256").update(readFileSync(result)).digest("hex"));
  process.exit(0);
}

const cues = originalScenes.flatMap(({ start, lines }) => lines.map(([at, role, text]) => ({
  start: Math.round((at+start)*rate*speed), role,
  file: "v3clm_" + role + createHash("sha256").update(text).digest("hex").slice(0,10) + ".mp3",
})));
const total = rate*speed*walkthrough.start;
const audio = Buffer.alloc(total*2);
const dir = process.argv[2] || ".local/v3-voices";
const missing = cues.filter(cue => !existsSync(resolve(dir, cue.file)));
if (missing.length) throw new Error("配音缺失：" + missing.map(cue=>cue.file).join("、"));
const count = {};
for (const [i,cue] of cues.entries()) {
  const limit = (cues[i+1]?.start ?? total) - cue.start;
  const input = resolve(dir, cue.file);
  const pcm = filters => execFileSync("ffmpeg", ["-v","error","-nostdin","-i",input,
    "-af",filters,"-ar",String(rate),"-ac","1","-f","s16le","-"],{maxBuffer:8000000});
  // 仅压缩超出本句时段的录音，禁止切断台词或盖住下一句。
  const filter = "loudnorm=I=-17:TP=-2:LRA=9";
  let samples = pcm(filter);
  if (samples.length/2 > limit) {
    const factor = samples.length/2/(limit-rate*.1);
    if (factor>1.3) throw new Error("台词过长，请缩短：" + cue.file);
    samples = pcm("atempo="+factor+","+filter);
  }
  if (samples.length/2 > limit || samples.length<rate || !samples.some(value=>value)) {
    throw new Error("配音时长或内容异常：" + cue.file);
  }
  count[cue.role]=(count[cue.role]??0)+1;
  samples.copy(audio,cue.start*2);
}
// 原创轻伴奏。播放时每分钟 90 拍，解说下压低，留给观众读图的空拍轻轻抬起。
const harmony = [[48,55,64,71],[43,55,62,69],[45,52,60,67],[41,53,60,69],
  [50,57,65,72],[40,52,59,67],[41,53,60,69],[43,55,62,71]];
const mix = new Int16Array(audio.buffer,audio.byteOffset,total);
const bed = new Float32Array(total);
function note(start,key,length,level) {
  const omega = 2*Math.PI*440*Math.pow(2,(key-69)/12);
  const at = Math.round(start*rate);
  for (let i=0;i<length*rate && at+i<total;i++) {
    const t = i/rate;
    const envelope = Math.min(1,t/.07,(length-t)/.55)*Math.exp(-2*t/length);
    bed[at+i] += level*envelope*(Math.sin(omega*t)+.16*Math.sin(2.001*omega*t));
  }
}
for (let beat=0;beat<total/rate;beat+=4) {
  const chord = harmony[beat/4%harmony.length];
  chord.forEach((key,i)=>note(beat+i*.06,key,6,440-i*45));
  const pattern = beat%16 === 12 ? [2,1] : [1,2,3,2];
  pattern.forEach((i,j)=>note(beat+j+.4,chord[i]+12,2.2,260));
}
let level = 0;
for (let i=0;i<total;i++) {
  level = Math.max(Math.abs(mix[i]),level*.99993);
  const gain = Math.min(1,i/rate,(total-i)/(3*rate)) * (1-.62*Math.min(1,level/2000));
  mix[i] = Math.max(-32767,Math.min(32767,Math.round(mix[i]+bed[i]*gain)));
}
const result = "web/chat/v3-show.local.mp3";
execFileSync("ffmpeg", ["-v","error","-y","-ar",String(rate),"-ac","1","-f","s16le","-i","-",
  "-map_metadata","-1","-b:a","128k",result], {input: audio});
const seconds = readDuration(result);
if (Math.abs(seconds/speed - walkthrough.start) > .1) throw new Error("整轨时长不符");
console.log(count, seconds, createHash("sha256").update(readFileSync(result)).digest("hex"));
