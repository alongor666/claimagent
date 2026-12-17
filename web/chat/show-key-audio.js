// 键音只在连续播放时由本地音频上下文产生。
export function playKeyTap(ctx) {
  if (ctx?.state !== "running") return;
  for (const [offset, hz] of [[0, 740], [.08, 930], [.17, 650]]) {
    const t = ctx.currentTime + offset;
    const sound = ctx.createOscillator();
    sound.frequency.setValueAtTime(hz, t);
    sound.frequency.exponentialRampToValueAtTime(220, t + .04);
    const volume = ctx.createGain();
    volume.gain.setValueAtTime(.026, t);
    volume.gain.exponentialRampToValueAtTime(.0001, t + .05);
    sound.connect(volume).connect(ctx.destination);
    sound.start(t);
    sound.stop(t + .05);
  }
}
