// 门户与方案收集均按需启用。仅在当前访问环境确有可用入口（200）时显示，不跟随登录跳转。
function toggleByHead(selector) {
  for (const link of document.querySelectorAll(selector)) {
    if (!link.getAttribute("href")) continue;
    fetch(link.href, { method: "HEAD", redirect: "error", cache: "no-store" })
      .then(response => { link.hidden = response.status !== 200; })
      .catch(() => { link.hidden = true; });
  }
}

toggleByHead("[data-portal]");
toggleByHead("[data-plan-link]");
