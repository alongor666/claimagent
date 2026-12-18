const clockFmt = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dayFmt = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const GROUP_GAP_MS = 5 * 60_000;
const PHOTO_UPLOAD_EDGE = 1600;
const PHOTO_MAX_BYTES = 5_000_000;

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function fmtMoney(n) {
  return `¥${Number(n || 0).toLocaleString("zh-CN")}`;
}

export function dividerLabel(at, now = Date.now()) {
  const d = new Date(at);
  const t = new Date(now);
  const time = clockFmt.format(d);
  if (d.toDateString() === t.toDateString()) return time;
  return `${dayFmt.format(d)} ${time}`;
}

export function baseDirectoryUrl() {
  const u = new URL(window.location.href);
  u.search = "";
  u.hash = "";
  if (!u.pathname.endsWith("/")) {
    const idx = u.pathname.lastIndexOf("/");
    u.pathname = u.pathname.slice(0, idx + 1);
  }
  return u;
}

export function apiUrl(relPath) {
  return new URL(relPath.replace(/^\/+/, ""), baseDirectoryUrl()).toString();
}

export function wsUrl() {
  const u = new URL("ws", baseDirectoryUrl());
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  return u.toString();
}

export function toast(message) {
  const node = document.getElementById("toast");
  if (!node) return;
  node.textContent = message;
  node.classList.add("toast--on");
  clearTimeout(node._timer);
  node._timer = setTimeout(() => node.classList.remove("toast--on"), 1800);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = el("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      /* ignore */
    }
    area.remove();
    return ok;
  }
}

export function createApiClient(getToken) {
  return async function api(relPath, { method = "GET", json, blob = false, signal } = {}) {
    const headers = new Headers();
    const token = getToken?.();
    // Keep the room role credential separate from the gateway’s platform session.
    if (token) headers.set("X-Claim-Token", token);
    if (json !== undefined) headers.set("Content-Type", "application/json");

    const response = await fetch(apiUrl(relPath), {
      method,
      headers,
      cache: "no-store",
      body: json !== undefined ? JSON.stringify(json) : undefined,
      signal,
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const err = new Error(payload.error || `请求失败（${response.status}）`);
      err.status = response.status;
      err.code = payload.code;
      err.ruleId = payload.ruleId;
      err.matched = payload.matched;
      throw err;
    }

    if (blob) return response.blob();
    if (response.status === 204) return {};
    return response.json();
  };
}

export function connectRealtime({ api, onChanged, onStatus }) {
  let socket = null;
  let closed = false;
  let reconnectTimer = null;
  let pollTimer = null;
  let wsFailures = 0;

  function startFallbackPolling() {
    if (pollTimer || closed) return;
    onStatus?.("实时通道已切换为兼容轮询");
    pollTimer = setInterval(() => {
      if (!document.hidden && !closed) onChanged?.();
    }, 2500);
  }

  function stopFallbackPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function open() {
    if (closed) return;
    try {
      const { ticket } = await api("api/ws-ticket", { method: "POST" });
      if (closed) return;
      const ws = new WebSocket(wsUrl(), ["claimagent-v1", ticket]);
      socket = ws;
      ws.addEventListener("open", () => {
        wsFailures = 0;
        stopFallbackPolling();
        onStatus?.("");
        onChanged?.();
      });
      ws.addEventListener("message", (event) => {
        try {
          const data = JSON.parse(String(event.data));
          if (data?.type === "room-changed") onChanged?.();
        } catch {
          /* ignore */
        }
      });
      ws.addEventListener("close", (ev) => {
        if (socket === ws) socket = null;
        if (closed) return;
        if (ev.code === 4001 || ev.code === 4003) {
          stopFallbackPolling();
          onStatus?.("当前角色口令已失效或被理赔岗吊销，请重新加入。");
          closed = true;
          return;
        }
        wsFailures += 1;
        if (wsFailures >= 2) startFallbackPolling();
        reconnectTimer = setTimeout(open, Math.min(8000, 1200 * wsFailures));
      });
      ws.addEventListener("error", () => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      });
    } catch (err) {
      if (closed) return;
      if (err.status === 401 || err.status === 403) {
        stopFallbackPolling();
        onStatus?.(err.message || "会话已失效，请重新加入。");
        closed = true;
        return;
      }
      wsFailures += 1;
      startFallbackPolling();
      reconnectTimer = setTimeout(open, 4000);
    }
  }

  void open();

  return {
    close() {
      closed = true;
      clearTimeout(reconnectTimer);
      stopFallbackPolling();
      try {
        socket?.close();
      } catch {
        /* ignore */
      }
      socket = null;
    },
  };
}

/** 借鉴 chat.isony.cc：前端图片缩放压缩（长边 ≤ 1600px）并输出 base64 */
export async function preparePhotoAsBase64(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error("图片无法解析");
    const edge = Math.max(w, h);
    const scale = Math.min(1, PHOTO_UPLOAD_EDGE / edge);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob || blob.size > PHOTO_MAX_BYTES) throw new Error("图片压缩后仍超出 5MB 上限");
    return await blobToDataUrl(blob);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 生成一张 100% 合成演示车损现场照（零外部图片依赖，方便无图设备立即演练 R8） */
export async function generateSyntheticClaimPhoto({ source = "camera", gpsKm = 0.2, label = "前保险杠轻微刮擦", view } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 480;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 720, 480);
  grad.addColorStop(0, source === "gallery" ? "#3b2329" : "#1b2e3c");
  grad.addColorStop(1, source === "gallery" ? "#5c2a34" : "#2e4b60");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 720, 480);

  // 简笔示意车头与受损区
  ctx.save();
  if (view === "现场全景") {
    ctx.strokeStyle = "#7297a9";
    for (const x of [80,285,490]) ctx.strokeRect(x,120,185,234);
    ctx.translate(172,112);
    ctx.scale(.55,.55);
  }
  ctx.strokeStyle = "rgba(255,255,255,0.28)";
  ctx.lineWidth = 4;
  ctx.strokeRect(110, 120, 500, 220);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fillRect(110, 120, 500, 220);

  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(210, 250);
  ctx.lineTo(310, 232);
  ctx.lineTo(340, 260);
  ctx.stroke();

  if (view === "模拟反光") {
    const glare = ctx.createRadialGradient(286,236,5,286,236,100);
    glare.addColorStop(0, "white");
    glare.addColorStop(1, "transparent");
    ctx.fillStyle = glare;
    ctx.fillRect(176,130,220,220);
  }
  ctx.restore();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 28px sans-serif";
  ctx.fillText("ClaimAgent 合成演示车损照", 42, 68);

  ctx.font = "20px sans-serif";
  ctx.fillStyle = "#fde68a";
  ctx.fillText(`示例部位：${label}（6cm 裂纹示例）`, 140, 195);

  ctx.fillStyle = "rgba(0,0,0,0.48)";
  ctx.fillRect(36, 376, 648, 76);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "16px monospace";
  const nowStr = new Date().toLocaleString("zh-CN", { hour12: false });
  const srcText = source === "gallery" ? "SOURCE: GALLERY (相册导入示例)" : "SOURCE: LIVE CAMERA (实时拍摄示例)";
  ctx.fillText(`${srcText}  |  GPS 偏差: ${Number(gpsKm).toFixed(1)} km`, 52, 408);
  ctx.fillText(`时间: ${nowStr}  |  仅限合成演示，不含真实车辆/客户信息`, 52, 436);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  return await blobToDataUrl(blob);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}

/** 共享的灯箱预览 */
export function openPhotoViewer(urls, startIndex = 0) {
  const viewer = document.getElementById("photo-viewer");
  const stage = document.getElementById("viewer-stage");
  const count = document.getElementById("viewer-count");
  const closeBtn = document.getElementById("viewer-close");
  if (!viewer || !urls.length) return;

  let index = Math.max(0, Math.min(startIndex, urls.length - 1));
  const show = () => {
    const img = el("img");
    img.src = urls[index];
    img.alt = "理赔图片预览";
    stage.replaceChildren(img);
    count.textContent = urls.length > 1 ? `${index + 1} / ${urls.length}` : "";
  };

  let startX;
  stage.onpointerdown = (e) => {
    startX = e.clientX;
  };
  stage.onpointerup = (e) => {
    if (startX === undefined) return;
    const dx = e.clientX - startX;
    startX = undefined;
    if (Math.abs(dx) < 40) return;
    const next = index + (dx < 0 ? 1 : -1);
    if (next >= 0 && next < urls.length) {
      index = next;
      show();
    }
  };

  const close = () => {
    if (viewer.open) viewer.close();
  };
  closeBtn.onclick = close;
  viewer.onclick = (e) => {
    if (e.target === viewer || e.target === stage) close();
  };

  show();
  if (!viewer.open) viewer.showModal();
}

/** 共享气泡菜单（复制 / 引用 / 撤回二次确认） */
export function hideBubbleMenu() {
  const menu = document.getElementById("bubble-menu");
  if (!menu) return;
  menu.hidden = true;
  menu.replaceChildren();
  document.querySelector(".bubble--picked")?.classList.remove("bubble--picked");
}

document.addEventListener(
  "pointerdown",
  (event) => {
    const menu = document.getElementById("bubble-menu");
    if (menu && !menu.hidden && !menu.contains(event.target)) {
      hideBubbleMenu();
    }
  },
  { capture: true },
);

export function showBubbleMenu({ anchor, msg, mine, onQuote, onRecall }) {
  const menu = document.getElementById("bubble-menu");
  if (!menu || msg.recalledAt) return;
  hideBubbleMenu();
  const buttons = [];

  if (msg.body) {
    const copyBtn = el("button", "", "复制");
    copyBtn.type = "button";
    copyBtn.onclick = async () => {
      hideBubbleMenu();
      toast((await copyText(msg.body)) ? "已复制" : "复制失败");
    };
    buttons.push(copyBtn);

    if (onQuote) {
      const quoteBtn = el("button", "", "引用");
      quoteBtn.type = "button";
      quoteBtn.onclick = () => {
        hideBubbleMenu();
        onQuote(msg);
      };
      buttons.push(quoteBtn);
    }
  }

  if (mine && !msg.local && onRecall) {
    const recallBtn = el("button", "", "撤回");
    recallBtn.type = "button";
    recallBtn.onclick = () => {
      const confirmBtn = el("button", "danger", "确认撤回");
      confirmBtn.type = "button";
      confirmBtn.onclick = () => {
        hideBubbleMenu();
        onRecall(msg);
      };
      const cancelBtn = el("button", "", "取消");
      cancelBtn.type = "button";
      cancelBtn.onclick = hideBubbleMenu;
      menu.replaceChildren(confirmBtn, cancelBtn);
    };
    buttons.push(recallBtn);
  }

  if (!buttons.length) return;
  menu.replaceChildren(...buttons);
  anchor.classList.add("bubble--picked");
  menu.hidden = false;

  const rect = anchor.getBoundingClientRect();
  const w = menu.offsetWidth;
  const left = Math.min(Math.max(8, rect.left + rect.width / 2 - w / 2), window.innerWidth - w - 8);
  const above = rect.top - menu.offsetHeight - 8;
  menu.style.left = `${left}px`;
  menu.style.top = `${above > 48 ? above : rect.bottom + 8}px`;
}

/** 共享消息流渲染器（借鉴 chat.isony.cc：时间分组、连续气泡贴合、图片懒加载鉴权、滚动锚点保护、诚实已读） */
export function createTimelineController({
  list,
  api,
  roomId,
  myRole,
  onCardAction,
  onQuote,
  onRecall,
  onRetryOutbox,
}) {
  const peerRole = myRole === "customer" ? "adjuster" : "customer";
  const mediaUrlCache = new Map();
  const reportedRead = new Set();
  let readQueue = new Set();
  let readFlushTimer = null;

  async function loadMediaObjectUrl(mediaId) {
    if (mediaUrlCache.has(mediaId)) return mediaUrlCache.get(mediaId);
    const blob = await api(`api/rooms/${encodeURIComponent(roomId)}/media/${encodeURIComponent(mediaId)}`, {
      blob: true,
    });
    const url = URL.createObjectURL(blob);
    mediaUrlCache.set(mediaId, url);
    return url;
  }

  function queueMarkRead(messageId) {
    if (reportedRead.has(messageId)) return;
    reportedRead.add(messageId);
    readQueue.add(messageId);
    if (!readFlushTimer) {
      readFlushTimer = setTimeout(async () => {
        readFlushTimer = null;
        if (document.hidden || !readQueue.size) return;
        const batch = [...readQueue];
        readQueue = new Set();
        try {
          await api(`api/rooms/${encodeURIComponent(roomId)}/read`, {
            method: "POST",
            json: { messageIds: batch },
          });
        } catch {
          for (const id of batch) reportedRead.delete(id);
        }
      }, 220);
    }
  }

  const readObserver = new IntersectionObserver(
    (entries) => {
      if (document.hidden) return;
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          const id = entry.target.dataset.messageId;
          if (id) queueMarkRead(id);
          readObserver.unobserve(entry.target);
        }
      }
    },
    { root: list, threshold: [0.5] },
  );

  function renderCard(card, msg) {
    const box = el("article", "claim-card");
    const head = el("div", `claim-card-head claim-card-head--${card.tone || "info"}`);
    head.append(el("h4", "claim-card-title", card.title));
    if (card.badge) {
      head.append(el("span", `pill-badge pill-badge--${card.tone === "danger" ? "danger" : card.tone === "ok" ? "ok" : card.tone === "warn" ? "warn" : ""}`, card.badge));
    }
    box.append(head);
    if (card.subtitle) box.append(el("p", "claim-card-sub", card.subtitle));

    if (Array.isArray(card.rows) && card.rows.length) {
      const rowsWrap = el("div", "claim-card-rows");
      for (const r of card.rows) {
        const row = el("div", "claim-card-row");
        row.append(el("span", "", r.label), el("span", "", r.value));
        rowsWrap.append(row);
      }
      box.append(rowsWrap);
    }

    if (card.note) box.append(el("p", "claim-card-note", card.note));

    if (Array.isArray(card.actions) && card.actions.length) {
      const actWrap = el("div", "claim-card-actions");
      for (const act of card.actions) {
        const cls =
          act.style === "primary"
            ? myRole === "customer"
              ? "btn btn--wx btn--sm"
              : "btn btn--primary btn--sm"
            : act.style === "danger"
              ? "btn btn--danger btn--sm"
              : "btn btn--sm";
        const btn = el("button", cls, act.label);
        btn.type = "button";
        btn.dataset.cardAction = act.action;
        btn.onclick = () => onCardAction?.(act.action, msg);
        actWrap.append(btn);
      }
      box.append(actWrap);
    }

    return box;
  }

  function render(messages, outbox = []) {
    const nearEnd = list.scrollHeight - list.clientHeight - list.scrollTop < 90;
    const prevCount = list.childElementCount;
    const msgById = new Map(messages.map((m) => [m.id, m]));
    const combined = [
      ...messages,
      ...outbox.filter((o) => !o.sent).map((o) => o.localMessage),
    ];

    readObserver.disconnect();
    const frag = document.createDocumentFragment();
    let prev = null;
    const lastMine = [...combined].reverse().find((m) => m.senderRole === myRole && !m.recalledAt && m.visibility !== "internal");

    for (const msg of combined) {
      if (!prev || msg.createdAt - prev.createdAt > GROUP_GAP_MS) {
        frag.append(el("li", "msg-divider", dividerLabel(msg.createdAt)));
      }

      const mine = msg.senderRole === myRole && msg.visibility !== "internal";
      const isInternal = msg.visibility === "internal";
      const joined =
        prev &&
        prev.senderRole === msg.senderRole &&
        prev.senderName === msg.senderName &&
        prev.visibility === msg.visibility &&
        msg.createdAt - prev.createdAt <= GROUP_GAP_MS;

      const li = el(
        "li",
        `msg ${isInternal ? "msg--internal" : mine ? "msg--mine" : "msg--peer"}${joined ? " msg--joined" : ""}`,
      );
      li.dataset.messageId = msg.id;

      if (!joined && (!mine || isInternal)) {
        const head = el("div", "msg-sender");
        head.append(el("span", "", msg.senderName));
        if (isInternal) {
          head.append(el("span", "role-tag role-tag--internal", "仅理赔岗可见"));
        } else if (msg.senderRole === "adjuster") {
          head.append(el("span", "role-tag role-tag--adjuster", "企微专属顾问"));
        } else if (msg.senderRole === "agent") {
          head.append(el("span", "role-tag role-tag--agent", "理赔助理"));
        }
        li.append(head);
      }

      if (msg.recalledAt) {
        li.append(el("div", "bubble bubble--recalled", `${mine ? "你" : msg.senderName} 撤回了一条消息`));
      } else if (msg.card) {
        li.append(renderCard(msg.card, msg));
      } else {
        const bubble = el("div", "bubble");
        if (msg.replyToId) {
          const ref = msgById.get(msg.replyToId);
          const quoteText = ref && !ref.recalledAt
            ? `${ref.senderName}：${(ref.body || ref.card?.title || "[图片]").slice(0, 44)}`
            : "原消息已撤回";
          bubble.append(el("div", "bubble-reply-quote", quoteText));
        }

        if (Array.isArray(msg.mediaIds) && msg.mediaIds.length) {
          const gallery = el("div", `bubble-photos bubble-photos--${Math.min(3, msg.mediaIds.length)}`);
          const loadedUrls = [];
          msg.mediaIds.forEach((mid, idx) => {
            const cell = el("button", "bubble-photo", "加载图片…");
            cell.type = "button";
            void loadMediaObjectUrl(mid)
              .then((url) => {
                loadedUrls[idx] = url;
                const img = el("img");
                img.src = url;
                img.alt = "理赔图片";
                cell.replaceChildren(img);
              })
              .catch(() => {
                cell.textContent = "图片加载失败";
              });
            cell.onclick = (ev) => {
              ev.stopPropagation();
              const ready = loadedUrls.filter(Boolean);
              if (ready.length) openPhotoViewer(ready, Math.min(idx, ready.length - 1));
            };
            gallery.append(cell);
          });
          bubble.append(gallery);
        }

        if (msg.body) {
          bubble.append(el("div", "bubble-text", msg.body));
        }

        bubble.addEventListener("contextmenu", (ev) => {
          ev.preventDefault();
          showBubbleMenu({ anchor: bubble, msg, mine, onQuote, onRecall });
        });
        bubble.addEventListener("click", () => {
          showBubbleMenu({ anchor: bubble, msg, mine, onQuote, onRecall });
        });
        li.append(bubble);
      }

      // 状态条：本地 Outbox 或最后一条本人已发送消息的已送达 / 已读状态
      const outEntry = outbox.find((o) => o.localMessage === msg);
      if (outEntry?.failed) {
        const line = el("p", "msg-status msg-status--failed", outEntry.failed);
        const retry = el("button", "msg-retry", "重试");
        retry.type = "button";
        retry.onclick = () => onRetryOutbox?.(outEntry);
        line.append(retry);
        li.append(line);
      } else if (outEntry) {
        li.append(el("p", "msg-status", "发送中…"));
      } else if (msg === lastMine) {
        const readAt = msg.readBy?.[peerRole];
        li.append(el("p", "msg-status", readAt ? "对方已读" : "已送达"));
      }

      // 对方发来的未读消息登记诚实已读观察
      if (
        !msg.local &&
        !msg.recalledAt &&
        msg.senderRole !== myRole &&
        !msg.readBy?.[myRole] &&
        !reportedRead.has(msg.id)
      ) {
        readObserver.observe(li);
      }

      frag.append(li);
      prev = msg;
    }

    list.replaceChildren(frag);
    if (nearEnd || prevCount === 0) {
      list.scrollTop = list.scrollHeight;
    }
  }

  return {
    render,
    destroy() {
      readObserver.disconnect();
      clearTimeout(readFlushTimer);
      for (const url of mediaUrlCache.values()) URL.revokeObjectURL(url);
      mediaUrlCache.clear();
    },
  };
}
