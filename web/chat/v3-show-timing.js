import { mobileCoordination, productionBonus } from "./v3-show-extension.js";

// 停顿由已验收的十五分钟母带测得。
const masterPauses = [
  [5.212903, 9.133041], [13.407431, 17.151945], [22.810583, 26.149431],
  [31.445861, 35.126278], [40.802903, 44.116486], [50.22, 53.148222],
  [58.060555, 61.125528], [67.119458, 70.131291], [75.430972, 78.156014],
  [82.634611, 85.126708], [90.672417, 94.125847], [99.522347, 103.141472],
  [108.713347, 112.139778], [119.401445, 121.158931], [128.132278, 130.116778],
  [135.681805, 140.143319], [146.311472, 150.106042], [156.719653, 159.136542],
  [165.213791, 168.129972], [175.502569, 180.138014], [184.079069, 188.109486],
  [192.157153, 196.13525], [199.139014, 202.128195], [205.590722, 210.042903],
  [214.872014, 220.163667], [224.105709, 229.136847], [232.337139, 236.042305],
  [242.345014, 245.125195], [247.722195, 250.126625], [253.815222, 257.137445],
  [258.735111, 262.047055], [267.773722, 270.136403], [272.615653, 276.139445],
  [280.347458, 283.141959], [286.469167, 290.150305], [296.441681, 300.140403],
  [304.278055, 308.139069], [312.083583, 317.139347], [320.610972, 325.137805],
  [329.596889, 333.04575], [338.599361, 341.136542], [346.762875, 350.144805],
  [355.513139, 360.118055], [365.654555, 369.147931], [375.346972, 378.099875],
  [384.143264, 387.046875], [390.639403, 395.133541], [401.342945, 405.155681],
  [410.807264, 414.126], [418.474611, 422.135889], [426.692083, 430.142041],
  [436.00825, 439.124541], [441.786139, 445.114959], [449.269417, 453.137917],
  [456.236014, 459.136069], [462.786653, 466.138903], [471.167069, 473.127791],
  [478.107347, 480.0], [497.528764, 510.188709], [527.491875, 540.205],
  [555.651764, 570.211361], [588.739069, 600.180958], [653.777472, 655.147611],
  [708.731305, 710.191917], [781.840569, 785.170041], [835.547236, 845.131917],
  [890.532083, 900.0],
];

export const masterDuration = 900;
export const sourceDuration = productionBonus.start + productionBonus.duration;
export const duration = 600;
export const trackSpeed = 1.5;
export const retainedPause = .30;
export const recordedPauses = masterPauses.map(([start, end]) => start < mobileCoordination.start
  ? [start, Math.min(end, mobileCoordination.start)]
  : [start + mobileCoordination.duration, end + mobileCoordination.duration]);
const removed = recordedPauses.reduce((sum, [start, end]) => sum + end - start - retainedPause, 0);
export const tempo = (sourceDuration - removed) / duration;

let offset = 0;
const pauseMap = recordedPauses.map(([start, end]) => {
  const shortenedStart = start - offset;
  offset += end - start - retainedPause;
  return { start, end, shortenedStart, shortenedEnd: end - offset, offset };
});

// 画面动作、字幕和章节保留原时间坐标。停顿仍为正时长，允许双向定位。
export function toPlaybackTime(source) {
  const pause = pauseMap.findLast(({ start }) => start <= source);
  if (!pause) return source / tempo;
  const shortened = source < pause.end
    ? pause.shortenedStart + (source - pause.start) * retainedPause / (pause.end - pause.start)
    : source - pause.offset;
  return shortened / tempo;
}

export function toSourceTime(playback) {
  const shortened = playback * tempo;
  const pause = pauseMap.findLast(({ shortenedStart }) => shortenedStart <= shortened);
  if (!pause) return shortened;
  return shortened < pause.shortenedEnd
    ? pause.start + (shortened - pause.shortenedStart) * (pause.end - pause.start) / retainedPause
    : shortened + pause.offset;
}

export function originalPlayback(anchors) {
  function map(time, from, to) {
    const index = anchors.findLastIndex(point => point[from] <= time);
    if (index < 0) return anchors[0][to];
    const point = anchors[index];
    const next = anchors[index + 1];
    if (!next) return point[to];
    const fraction = (time - point[from]) / (next[from] - point[from]);
    return point[to] + fraction * (next[to] - point[to]);
  }
  return {
    duration: anchors.at(-1)[1],
    trackSpeed: 1,
    toPlaybackTime: time => map(time, 0, 1),
    toSourceTime: time => map(time, 1, 0),
  };
}
