// 先在受控构建目录准备 .local/public12/01.local.mp4 至 12.local.mp4。
// 全部媒体校验通过后再生成入口。合成视频已按 1.5 倍速制作。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const chapters = [
  ["报案时先问什么", 21, "ce116dd4abedc2ff9f30c91cea71d5fcc9cd6724f87ff8d315d95a9e496f9bcf"],
  ["进群后谁来跟进", 19, "c9628456f11cb8eeebe9d4008a1bf3448dd7a5bd94268abe5974cf622392deb2"],
  ["自助还是现场查勘", 22, "91b26e8c05c3221b953a5ea22bcd71955dd5a62c0d7a34a4e344209318f2ae3c"],
  ["补拍一张近照", 20, "9ff2fc9afb4759efde440ccb3ddf460adaff97028019512b313b082af5e089f3"],
  ["投诉与人工接手", 31, "2c94c0aedf459c45f03ba7d3659538d128da20651bb63acad16e2c54468272bb"],
  ["账单扣减与复核", 20, "404bb305d04ccb2d1c999693e82140cf8c419b29a53ecf6db066319428a4a547"],
  ["付款与到账回执", 19, "f4245da837139db4eb035f95e8de058db753b0bd262b5f61e6f3b68087acdef8"],
  ["对客消息拦截", 20, "e69cacae61de9319c7c97017025a6cf9de11be141d2d684a59f4b6a315f46aac"],
  ["一元之差如何分流", 21, "e4ff12c36ba2e46e816a8447d7a7dfc79e24693c545001e0d81915e41e34b49f"],
  ["夜间人工救援", 21, "ef6c9c321ed2944320c2b80a71c5905db8e335e24175cff64f3c361c124ef984"],
  ["差额与实际收益", 23, "bdad3dfc45c10a70638660df09b1ef7ef6b6ad1ea8952509fb99e1cdeae6ba2c"],
  ["如何扩大试点", 20, "a63c19a8a865173c729f723df17ae4f4f44ee96b9926624f4d3c8a8328dad686"]
];
const acts = new Map([[1, "第一幕　接报案"], [3, "第二幕　查勘与赔付"],
  [8, "第三幕　风险与接管"], [11, "第四幕　测算与试点"]]);
const clock = t => Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
const clips = chapters.map(([title, seconds, hash], index) => {
  const id = String(index + 1).padStart(2, "0");
  const file = id + ".local.mp4";
  const bytes = readFileSync(".local/public12/" + file);
  if (createHash("sha256").update(bytes).digest("hex") !== hash) {
    throw new Error("第 " + id + " 段合成视频校验失败");
  }
  const act = acts.get(index + 1);
  const row = (act ? `<h2>${act}</h2>` : "") +
    `<button data-id="${id}" data-file="${file}"><b>${id}</b><span>${title}</span><small>${clock(seconds)}</small></button>`;
  return { file, bytes, row, seconds };
});

const page = readFileSync("roadshow/series.html", "utf8")
  .replace("<!-- chapters -->", clips.map(clip => clip.row).join("\n"))
  .replace("<!-- duration -->", clock(clips.reduce((sum, clip) => sum + clip.seconds, 0)));
for (const clip of clips) writeFileSync("web/chat/" + clip.file, clip.bytes);
writeFileSync("web/chat/series.local.html", page);
console.log("已校验并打包", clips.length, "段合成视频");
