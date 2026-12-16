// 使用已合成的成片时间轴。第 05 段的分镜在原速下编写，只转换时间点。
export function readFive(script) {
  const roles = { narrator: "n", customer: "c", staff: "w", ai: "a" };
  const speed = Number(script.match(/const speed = ([\d.]+);/)?.[1]);
  const duration = Number(script.match(/const duration = ([\d.]+);/)?.[1]);
  const timeline = JSON.parse(script.match(/const timeline = (\[[\s\S]*?\]);/)?.[1] ?? "null");
  if (speed !== 1.5 || !Array.isArray(timeline)) throw Error("第 05 段分镜或倍速异常");
  return { id: "05", duration: duration / speed, lines: timeline.map(([at, role, text]) => [at / speed, roles[role], text]) };
}

export function checkCues(cues, id, seconds) {
  if (cues?.id !== id || cues.duration !== seconds || !Array.isArray(cues.lines)) throw Error("段号或时长不符");
  const voices = new Set(["n", "c", "w", "a"]);
  const lines = cues.lines.map(([start, role, text], index) => {
    const end = cues.lines[index + 1]?.[0] ?? seconds;
    if (!Number.isFinite(start) || (index === 0 && start !== 0) || start >= end || end > seconds ||
        !["n", "c", "w", "a"].includes(role) || typeof text !== "string" || !text.trim()) {
      throw Error("第 " + (index + 1) + " 句错序或角色、台词异常");
    }
    voices.delete(role);
    return { start, end, role, text };
  });
  if (voices.size) throw Error("四角色不齐");
  return lines;
}

// 检查 8 kHz 单声道 PCM。连续两秒低于约 -40 dBFS 或整句无声需要复听。
export function checkSound(samples, seconds, lines) {
  const hz = 8000;
  if (Math.abs(samples.length / hz - seconds) > 0.1) throw Error("音轨时长异常");
  const issues = [];
  let quiet = 0;
  for (const [i, line] of lines.entries()) {
    let voiced = false;
    for (let j = Math.round(line.start * hz); j < Math.min(samples.length, Math.round(line.end * hz)); j++) {
      if (Math.abs(samples[j]) >= 328) {
        voiced = true;
        quiet = 0;
      } else if (++quiet === 2 * hz) {
        issues.push((j / hz - 2 + 1 / hz).toFixed(2) + " 秒起静音至少 2 秒");
      }
    }
    if (!voiced) issues.push("第 " + (i + 1) + " 句静音");
  }
  return issues;
}
