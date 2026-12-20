import { el } from "./client.js";

const focusable = "button, input, select, textarea, a[href], summary, [tabindex]";

function controlKey(node) {
  const identity = node.getAttribute("data-overlay-focus") || node.id || node.getAttribute("data-action")
    || node.getAttribute("data-material") || node.getAttribute("name") || node.getAttribute("href");
  return identity ? JSON.stringify([node.tagName, node.getAttribute("type"), identity]) : null;
}

function uniqueControl(content, key) {
  if (!key) return null;
  const matches = [...content.querySelectorAll(focusable)].filter(node => controlKey(node) === key);
  return matches.length === 1 ? matches[0] : null;
}

export function createClaimOverlay(dialog, { background, fallbackFocus }) {
  const layers = [];
  const initialInert = new Map();
  const headingId = dialog.getAttribute("aria-labelledby") || dialog.id + "-title";
  dialog.classList.add("claim-overlay");
  dialog.setAttribute("aria-labelledby", headingId);

  function render(layer) {
    const head = el("header", "claim-overlay-head");
    const grabber = el("span", "claim-overlay-grabber");
    grabber.setAttribute("aria-hidden", "true");
    const heading = el("h2", "", layer.title);
    heading.id = headingId;
    heading.tabIndex = -1;
    const controls = el("div", "claim-overlay-controls");
    if (layers.length > 1) {
      const previous = el("button", "claim-overlay-button", "返回");
      previous.type = "button";
      previous.onclick = back;
      controls.append(previous);
    }
    const end = el("button", "claim-overlay-button", "关闭");
    end.type = "button";
    end.onclick = close;
    controls.append(end);
    head.append(grabber, heading, controls);
    dialog.dataset.view = layer.view || "";
    dialog.replaceChildren(head, layer.content);
    dialog.scrollTop = layer.scroll ?? 0;
    (layer.focus?.isConnected ? layer.focus : heading).focus({ preventScroll: true });
  }

  function cleanup() {
    if (dialog.open || !layers.length) return;
    const original = layers[0].opener;
    const opener = typeof original === "function" ? original() : original;
    for (const [node, wasInert] of initialInert) {
      node.inert = wasInert;
      node.classList.remove("claim-overlay-underlay");
    }
    initialInert.clear();
    layers.length = 0;
    delete dialog.dataset.view;
    dialog.replaceChildren();
    const target = opener?.isConnected && opener.getClientRects().length ? opener : fallbackFocus?.(opener);
    target?.focus({ preventScroll: true });
  }
  dialog.addEventListener("close", cleanup);

  function open({ title, content, opener = document.activeElement, push = false, view, resumeContent }) {
    cleanup();
    const previous = layers.at(-1);
    if (previous && push) {
      previous.scroll = dialog.scrollTop;
      previous.focus = document.activeElement;
    } else if (previous) {
      layers.pop();
    }
    layers.push({ title, content, opener: previous && !push ? previous.opener : opener, view, resumeContent });
    if (!dialog.open) {
      for (const node of background) {
        initialInert.set(node, node.inert);
        node.inert = true;
        node.classList.add("claim-overlay-underlay");
      }
      dialog.show();
    }
    render(layers.at(-1));
  }

  function close() {
    dialog.close();
    cleanup();
  }

  function back() {
    if (layers.length <= 1) return close();
    layers.pop();
    const layer = layers.at(-1);
    if (layer.resumeContent) layer.content = layer.resumeContent();
    render(layer);
  }

  function replaceContent(content) {
    const layer = layers.at(-1);
    if (!layer || !dialog.open) return;
    const previous = layer.content;
    const active = document.activeElement;
    const hadFocus = previous.contains(active);
    const key = hadFocus ? controlKey(active) : null;
    const sameControl = uniqueControl(previous, key) === active ? uniqueControl(content, key) : null;
    previous.replaceWith(content);
    layer.content = content;
    if (hadFocus) {
      const visible = sameControl && !sameControl.matches(":disabled, [aria-disabled='true']")
        && sameControl.getClientRects().length;
      (visible ? sameControl : dialog.querySelector("h2"))?.focus({ preventScroll: true });
    }
  }

  dialog.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      back();
    }
  });

  // 栏内点击模糊遮罩关闭单层 Sheet（仅拦截当前栏内区域，绝不影响其它栏）。
  const host = dialog.parentElement;
  host?.addEventListener("pointerdown", event => {
    if (!dialog.open || event.target === dialog || dialog.contains(event.target)) return;
    if (!host.contains(event.target)) return;
    event.preventDefault();
    back();
  }, true);

  return { open, close, back, replaceContent };
}
