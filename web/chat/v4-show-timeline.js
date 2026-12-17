import { originalScenes } from "./v3-show-scenes.js";
import { productionBonus, walkthrough } from "./v3-show-extension.js";
import { bonusClosing, demoClosing, development, retrospective } from "./v4-show-content.js";

const compactSource = source => source < walkthrough.start ? source : source - walkthrough.duration;

const demo = originalScenes.flatMap((chapter, index) => {
  if (chapter.start < 180) return [];
  if (chapter.start === 445) {
    return [{ ...chapter, index, title: "到账回执与回访", lines: [...chapter.lines.slice(0, 3), ...demoClosing] }];
  }
  return [{ ...chapter, index }];
});
const bonus = {
  ...productionBonus,
  group: "制作彩蛋",
  note: "静态制作分镜 · 播完后同页进入现场互动",
  cards: [
    ["制作台", "定稿 → 网页分镜 → 同步字幕"],
    ["录音轨", "角色分句 → 原速拼接"],
  ],
  lines: [
    [0, "n", "再看制作台。Antigravity 整理复盘稿，Codex 把脚本做成网页分镜、动效和字幕。"],
    productionBonus.lines[1],
    bonusClosing,
  ],
};
export const chapters = [
  ...development.map(chapter => ({ ...chapter, group: "开发过程" })),
  ...demo,
  ...retrospective.map(chapter => ({ ...chapter, group: "项目复盘" })),
  bonus,
].map(chapter => ({ ...chapter, source: compactSource(chapter.start) }));
export const cues = chapters.flatMap(({ start, lines }) => lines.map(([offset, role, text], index) => ({
  at: start + offset, source: compactSource(start + offset), role, index, text,
})));
