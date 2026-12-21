// 门户与方案收集均按需启用。优先读取同源 api/health 返回的只读能力字段，避免未启用时产生 503/404 控制台报错；字段缺失时降级为 HEAD 探测。
function toggleByHead(selector) {
  for (const link of document.querySelectorAll(selector)) {
    if (!link.getAttribute("href")) continue;
    fetch(link.href, { method: "HEAD", redirect: "error", cache: "no-store" })
      .then(response => { link.hidden = response.status !== 200; })
      .catch(() => { link.hidden = true; });
  }
}

function applyToggle(selector, enabled) {
  for (const link of document.querySelectorAll(selector)) {
    if (!link.getAttribute("href")) continue;
    link.hidden = !enabled;
  }
}

async function syncOptionalLinks() {
  const portalLinks = document.querySelectorAll("[data-portal]");
  const planLinks = document.querySelectorAll("[data-plan-link]");
  if (!portalLinks.length && !planLinks.length) return;

  if (location.protocol !== "file:") {
    try {
      const healthUrl = new URL("api/health", import.meta.url);
      const response = await fetch(healthUrl, { cache: "no-store", credentials: "same-origin", redirect: "error" });
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      if (response.ok && contentType.includes("application/json")) {
        const data = await response.json();
        const hasPortal = typeof data?.portalEnabled === "boolean";
        const hasPlan = typeof data?.planEnabled === "boolean";
        if (portalLinks.length) {
          if (hasPortal) applyToggle("[data-portal]", data.portalEnabled);
          else toggleByHead("[data-portal]");
        }
        if (planLinks.length) {
          if (hasPlan) applyToggle("[data-plan-link]", data.planEnabled);
          else toggleByHead("[data-plan-link]");
        }
        return;
      }
    } catch {
      // 健康端点不可用或缺少能力字段时降级至 HEAD 探测。
    }
  }

  toggleByHead("[data-portal]");
  toggleByHead("[data-plan-link]");
}

void syncOptionalLinks();
