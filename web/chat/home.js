const { searchParams, search, hash } = new URL(location.href);
// 旧二维码、未完成案件和旧版角色链接仍直达对应页面。
if (["join", "case", "view", "role"].some(key => searchParams.has(key)) ||
    new URLSearchParams(hash.slice(1)).has("join")) {
  location.replace("live.html" + search + hash);
} else {
  const card = document.querySelector("#simulation");
  const label = card.querySelector("b");
  async function checkMovie() {
    const path = "series.local.html";
    try {
      const [page, movie] = await Promise.all([path, "story.local.mp4"].map(file =>
        fetch(file, { method: "HEAD", redirect: "error" })));
      if (page.ok && movie.ok && movie.headers.get("content-type")?.startsWith("video/mp4")) {
        card.href = path;
        card.removeAttribute("aria-disabled");
        label.textContent = "连播与选段";
        return;
      }
      label.textContent = (page.status === 404 || movie.status === 404) ? "本环境未安装短片" : "短片暂不可用，请刷新重试";
    } catch {
      label.textContent = "短片暂不可用，请刷新重试";
    }
  }
  void checkMovie();
}
