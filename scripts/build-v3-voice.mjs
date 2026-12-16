// 仅在制作机运行。原速配音按角色和台词摘要命名，文件本身不入仓。
// 浏览器以 1.5 倍播放；单一音轨覆盖全部章节，跳转时不重新请求音频。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { scenes } from "../web/chat/v3-show-scenes.js";

const rate = 48000;
const speed = 1.5;
const cues = scenes.flatMap(({ start, lines }) => lines.map(([at, role, text]) => ({
  start: Math.round((at+start)*rate*speed), role,
  file: "v3clm_" + role + createHash("sha256").update(text).digest("hex").slice(0,10) + ".mp3",
})));
const total = rate*speed*480;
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
const seconds = Number(execFileSync("ffprobe",["-v","error","-show_entries","format=duration","-of","csv=p=0",result]));
if (Math.abs(seconds/speed - 480) > .1) throw new Error("整轨时长不符");
console.log(count, seconds, createHash("sha256").update(readFileSync(result)).digest("hex"));
