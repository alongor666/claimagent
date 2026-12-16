// 每群最多一个在途调用和一个待处理问题。新问题替换同群排队项并移至队尾。
type Pending = {
  start: (signal: AbortSignal) => Promise<string | null>;
  resolve: (text: string | null) => void;
  deadline: number;
  timer: ReturnType<typeof setTimeout>;
};

export function createAnswerQueue() {
  const running = new Set<string>();
  const waiting = new Map<string, Pending>();
  let minute = -1;
  let calls = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;

  function drain() {
    if (wake) clearTimeout(wake);
    for (const [roomId, task] of waiting) {
      if (running.size >= 3) break;
      if (running.has(roomId)) continue;
      const now = Date.now();
      const window = Math.floor(now / 60_000);
      if (minute !== window) { minute = window; calls = 0; }
      if (calls >= 20) {
        wake = setTimeout(drain, (minute + 1) * 60_000 - now);
        wake.unref();
        break;
      }
      waiting.delete(roomId);
      if (now >= task.deadline) {
        clearTimeout(task.timer);
        task.resolve(null);
        continue;
      }
      running.add(roomId);
      calls++;
      const signal = AbortSignal.timeout(task.deadline - now);
      void task.start(signal).then(
        text => task.resolve(Date.now() < task.deadline ? text : null),
        () => task.resolve(null),
      ).finally(() => {
        clearTimeout(task.timer);
        running.delete(roomId);
        drain();
      });
    }
  }

  return (roomId: string, start: Pending["start"]) => new Promise<string | null>(resolve => {
    const prior = waiting.get(roomId);
    if (prior) {
      clearTimeout(prior.timer);
      prior.resolve(null);
      waiting.delete(roomId);
    }
    const timer = setTimeout(() => {
      if (waiting.get(roomId)?.timer === timer) waiting.delete(roomId);
      resolve(null);
    }, 8000);
    waiting.set(roomId, { start, resolve, deadline: Date.now() + 8000, timer });
    drain();
  });
}
