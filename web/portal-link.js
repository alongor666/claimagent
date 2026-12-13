// 门户独立维护。仅在当前访问环境确有入口时显示，不跟随登录跳转。
const link = document.querySelector("[data-portal]");
if (link) {
  fetch(link.href, { method: "HEAD", redirect: "error", cache: "no-store" })
    .then(response => { link.hidden = response.status !== 200; })
    .catch(() => { link.hidden = true; });
}
