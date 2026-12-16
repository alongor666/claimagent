import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { checkCues, checkSound, readFive } from "../scripts/studio-check.mjs";
import { chapters } from "../scripts/series-catalog.mjs";

const sample = { id: "10", duration: 4, lines: [[0, "n", "解说"], [1, "a", "助手"], [2, "c", "客户"], [3, "w", "顾问"]] };

it("四声分镜按 1.5 倍成片时间核对，不再次加速", () => {
  const cues = readFive(readFileSync("roadshow/chapters/05.js", "utf8"));
  expect(checkCues(cues, "05", chapters[4][1]).at(-1).end).toBe(31);
  expect(cues.lines[1][0]).toBeCloseTo(3.25 / 1.5);
});

it("段号需完全匹配，十至十二段独立校验", () => {
  expect(chapters).toHaveLength(12);
  for (const id of ["10", "11", "12"]) {
    expect(() => checkCues({ ...sample, id }, "01", 4)).toThrow("段号");
    expect(checkCues({ ...sample, id }, id, 4)).toHaveLength(4);
  }
});

it("拒绝倒序、角色缺漏和空台词", () => {
  const copy = structuredClone(sample);
  copy.lines[1][0] = 2.5;
  expect(() => checkCues(copy, "10", 4)).toThrow("错序");
  expect(() => checkCues({ ...sample, lines: sample.lines.slice(0, 3) }, "10", 4)).toThrow("四角色");
  copy.lines[1] = [1, "a", "  "];
  expect(() => checkCues(copy, "10", 4)).toThrow("台词");
});

it("空轨、过长静音和逐句静音分开提示", () => {
  const lines = checkCues(sample, "10", 4);
  const sound = new Int16Array(32000).fill(1500);
  expect(checkSound(sound, 4, lines)).toEqual([]);
  expect(() => checkSound(new Int16Array(), 4, lines)).toThrow("音轨");
  sound.fill(0, 8000, 24000);
  expect(checkSound(sound, 4, lines)).toEqual(["第 2 句静音", "1.00 秒起静音至少 2 秒", "第 3 句静音"]);
});
