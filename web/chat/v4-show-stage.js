import { el, generateSyntheticClaimPhoto } from "./client.js";

export function renderV4Story(stage, chapter) {
  const panel = el("article", "show-panel v4-story");
  panel.append(el("p", "eyebrow", chapter.group), el("h1", "", chapter.title),
    el("p", "footnote", chapter.note));
  const cards = el("div", "show-cards");
  for (const [index, [title, detail]] of chapter.cards.entries()) {
    const card = el("section", "show-card");
    card.append(el("h2", "", title), el("p", "", detail));
    if (chapter.photo) {
      const img = el("img");
      img.alt = title + "合成示意";
      const view = index === 0 ? "现场全景" : "模拟反光";
      generateSyntheticClaimPhoto({ view }).then(photo => { img.src = photo; }).catch(() => img.remove());
      card.append(img);
    }
    cards.append(card);
  }
  panel.append(cards);
  stage.replaceChildren(panel);
}
