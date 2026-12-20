import {
  baseDirectoryUrl,
  connectRealtime,
  copyText,
  createApiClient,
  createTimelineController,
  el,
  fmtMoney,
  generateSyntheticClaimPhoto,
  preparePhotoAsBase64,
  toast,
} from "./client.js";

const APP = document.getElementById("app");
const MODAL = document.getElementById("modal-host");

const STAGE_LABEL = {
  reported: "已报案",
  routed: "已分流定轨",
  survey: "查勘取照中",
  assessment: "定损核价中",
  settled: "已核损结案",
};

const ADJUSTER_AGENTS = [
  { id: "care", name: "@关心Agent", hint: "起草 L2 对客安抚/解释草稿" },
  { id: "orchestrator", name: "@统筹Agent", hint: "查看路径状态机、SLA 与财务汇总" },
  { id: "survey", name: "@查勘Agent", hint: "核查取照完整度与 14 类风控清单" },
  { id: "repair", name: "@维修Agent", hint: "执行 R9 低碳修复核价并起草解释" },
];

function sessionKey(roomId, role) {
  return `claimagent.chat.${roomId}.${role}`;
}

function saveSession(roomId, role, payload) {
  try {
    sessionStorage.setItem(sessionKey(roomId, role), JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

function loadSession(roomId, role) {
  try {
    const raw = sessionStorage.getItem(sessionKey(roomId, role));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function makeJoinLink(joinCode) {
  const u = new URL("classic.html", baseDirectoryUrl());
  u.hash = new URLSearchParams({ join: joinCode }).toString();
  return u.toString();
}

function makeRoleLink(roomId, role, embedded = false) {
  const u = new URL("classic.html", baseDirectoryUrl());
  u.searchParams.set("role", role);
  u.searchParams.set("room", roomId);
  if (embedded) u.searchParams.set("embedded", "1");
  return u.toString();
}

function makeStageLink(roomId) {
  const u = new URL("classic.html", baseDirectoryUrl());
  u.searchParams.set("view", "stage");
  u.searchParams.set("room", roomId);
  return u.toString();
}

function openQrModal({ title, joinCode, roleLabel }) {
  const link = makeJoinLink(joinCode);
  const wrap = el("div");
  const head = el("div", "draft-head");
  head.append(el("strong", "", title));
  const closeBtn = el("button", "btn btn--sm", "关闭");
  closeBtn.type = "button";
  closeBtn.onclick = () => MODAL.close();
  head.append(closeBtn);

  const box = el("div", "qr-box");
  box.style.marginTop = "12px";
  const img = el("img");
  void createApiClient()("api/qr", { method: "POST", json: { text: link }, blob: true }).then((blob) => {
    const imageUrl = URL.createObjectURL(blob);
    img.onload = img.onerror = () => URL.revokeObjectURL(imageUrl);
    img.src = imageUrl;
  }).catch(() => img.remove());
  img.alt = `${roleLabel}入群二维码`;
  const codeNode = el("div", "join-code-big", joinCode);
  const tip = el(
    "p",
    "cockpit-kv",
    `请在另一台设备登录平台后扫码，或在群聊大厅输入口令，以「${roleLabel}」身份加入。`,
  );
  tip.style.textAlign = "center";

  const btnRow = el("div", "cockpit-btn-grid");
  const copyLinkBtn = el("button", "btn btn--primary btn--sm", "复制直达链接");
  copyLinkBtn.type = "button";
  copyLinkBtn.onclick = async () => {
    toast((await copyText(link)) ? "已复制角色直达链接" : "复制失败");
  };
  const copyCodeBtn = el("button", "btn btn--sm", "复制 6 位口令");
  copyCodeBtn.type = "button";
  copyCodeBtn.onclick = async () => {
    toast((await copyText(joinCode)) ? "已复制加入口令" : "复制失败");
  };
  const openTabBtn = el("a", "btn btn--wx btn--sm", "新窗口打开");
  openTabBtn.href = link;
  openTabBtn.target = "_blank";
  openTabBtn.rel = "noopener";
  btnRow.append(copyLinkBtn, copyCodeBtn, openTabBtn);

  box.append(img, codeNode, tip, btnRow);
  wrap.append(head, box);
  MODAL.replaceChildren(wrap);
  MODAL.showModal();
}

/* ============================================================================
 * 1. LOBBY VIEW
 * ========================================================================== */
async function mountLobby(initialError = "") {
  document.title = "ClaimAgent · 三方理赔专项群体验";
  const api = createApiClient();
  const root = el("main", "lobby");

  const head = el("header", "lobby-head");
  const titleWrap = el("div", "lobby-title");
  titleWrap.append(
    el("h1", "", "ClaimAgent · 理赔岗 + 客户 + 理赔 Agent 专项群体验"),
    el(
      "p",
      "",
      "在同一笔合成理赔案件群内，真实体验企业微信（理赔岗）、个人微信（客户）与理赔 Agent（L1 自动服务 / L2 草稿审改 / L3 人工接管）实时互动。",
    ),
  );
  const links = el("div", "lobby-links");
  links.append(el("span", "pill-badge pill-badge--ok", "合成示例数据 · 无阅后即焚"));
  const backLink = el("a", "link-btn", "返回双屏骨架");
  backLink.href = "../";
  fetch(new URL("../claimagent/", baseDirectoryUrl()), { method: "HEAD", redirect: "error" })
    .then((r) => {
      if (r.status === 200) backLink.href = "../claimagent/";
    })
    .catch(() => {
      backLink.href = "/";
    });
  links.append(backLink);
  head.append(titleWrap, links);

  const grid = el("section", "lobby-grid");
  grid.append(el("p", "cockpit-kv", "正在加载示例剧本…"));

  const panels = el("section", "lobby-panels");

  // Join by code panel
  const joinPanel = el("div", "panel-box");
  joinPanel.append(
    el("h3", "", "凭 6 位加入口令进入专项群"),
    el("p", "", "理赔岗建群后会生成限时可吊销的 6 位客户/理赔岗口令，受邀体验者登录既有平台会话后，可扫码或凭限时口令进入对应演练群。"),
  );
  const joinForm = el("form", "join-row");
  const codeInput = el("input", "text-input");
  codeInput.placeholder = "输入 6 位口令（例如 K7M3P9）";
  codeInput.maxLength = 12;
  codeInput.autocomplete = "off";
  const joinBtn = el("button", "btn btn--wx", "口令进群");
  joinBtn.type = "submit";
  joinForm.append(codeInput, joinBtn);
  const joinErr = el("p", "form-error", initialError);
  joinErr.hidden = !initialError;

  joinForm.onsubmit = async (ev) => {
    ev.preventDefault();
    const code = codeInput.value.trim().toUpperCase();
    if (!code) {
      joinErr.textContent = "请输入 6 位加入口令";
      joinErr.hidden = false;
      return;
    }
    joinErr.hidden = true;
    joinBtn.disabled = true;
    try {
      const res = await api("api/join", { method: "POST", json: { joinCode: code } });
      saveSession(res.roomId, res.role, {
        token: res.token,
        joinCode: res.joinCode,
        displayName: res.displayName,
        expiresAt: res.expiresAt,
      });
      window.location.href = makeRoleLink(res.roomId, res.role);
    } catch (err) {
      joinErr.textContent = err.message;
      joinErr.hidden = false;
    } finally {
      joinBtn.disabled = false;
    }
  };
  joinPanel.append(joinForm, joinErr);

  // Role boundary panel
  const infoPanel = el("div", "panel-box");
  infoPanel.append(el("h3", "", "三方权限与信息边界设计"));
  const ul = el("ul", "role-compare");
  for (const text of [
    "客户（个人微信风）：仅见对客白名单进度、正式定损单与专属顾问；可自主切换自助/到场、上传查勘照（实时触发 R8）、一键转人工。",
    "理赔岗（企业微信风）：见完整群聊 + 内部风险/护栏卡片 + L2 待审草稿（支持编辑与 AI 改写）+ 右侧规则/熔断/财务硬账驾驶舱。",
    "理赔 Agent：前台仅以唯一「理赔服务助理」身份服务客户，后台统筹/查勘/维修 Agent 协同；出站消息强制经过独立黑名单过滤器。",
  ]) {
    ul.append(el("li", "", text));
  }
  infoPanel.append(ul);

  panels.append(joinPanel, infoPanel);
  root.append(head, grid, panels);
  APP.replaceChildren(root);

  try {
    const data = await api("api/scenarios");
    grid.replaceChildren();
    if (data.aiAvailable) {
      links.prepend(el("span", "pill-badge", "DeepSeek 在线模式可用"));
    } else {
      links.prepend(el("span", "pill-badge pill-badge--warn", "默认离线确定性模式"));
    }

    for (const sc of data.scenarios) {
      const card = el("article", "scenario-card");
      card.append(el("h2", "", sc.label));
      const meta = el("div", "scenario-meta");
      meta.append(
        el("span", "pill-badge", `轨道：${sc.track}`),
        el("span", "pill-badge pill-badge--warn", `内部估损示例 ${fmtMoney(sc.estimatedAmount)}`),
      );
      card.append(meta, el("p", "", sc.narrative || "点击开启合成理赔专项群体验。"));

      const btnRow = el("div", "cockpit-btn-grid");
      const stageBtn = el("button", "btn btn--primary", "开启同屏双端体验");
      stageBtn.type = "button";
      stageBtn.dataset.launchScenario = sc.id;
      stageBtn.onclick = () => void launchScenario(sc.id, "stage", stageBtn);

      const adjBtn = el("button", "btn", "仅开理赔岗（企微）");
      adjBtn.type = "button";
      adjBtn.onclick = () => void launchScenario(sc.id, "adjuster", adjBtn);

      btnRow.append(stageBtn, adjBtn);
      card.append(btnRow);
      grid.append(card);
    }
  } catch (err) {
    grid.replaceChildren(el("p", "form-error", `加载剧本失败：${err.message}`));
  }

  async function launchScenario(scenarioKey, mode, triggerBtn) {
    triggerBtn.disabled = true;
    try {
      const created = await api("api/rooms", {
        method: "POST",
        json: { scenarioKey },
      });
      const roomId = created.room.id;
      saveSession(roomId, "adjuster", {
        token: created.adjuster.token,
        joinCode: created.adjuster.joinCode,
        expiresAt: created.adjuster.expiresAt,
      });
      saveSession(roomId, "customer", {
        token: created.customer.token,
        joinCode: created.customer.joinCode,
        expiresAt: created.customer.expiresAt,
      });
      if (mode === "stage") {
        window.location.href = makeStageLink(roomId);
      } else {
        window.location.href = makeRoleLink(roomId, "adjuster");
      }
    } catch (err) {
      toast(err.message);
      triggerBtn.disabled = false;
    }
  }
}

/* ============================================================================
 * 2. DUAL STAGE VIEW (Left = Customer WeChat iframe, Right = Adjuster WeCom iframe)
 * ========================================================================== */
function mountStage(roomId) {
  const adj = loadSession(roomId, "adjuster");
  const cus = loadSession(roomId, "customer");
  if (!adj || !cus) {
    void mountLobby("当前浏览器未找到该专项群双端会话，请重新建群或用口令进入。");
    return;
  }

  document.title = `ClaimAgent · 同屏演练台 (${roomId})`;
  const shell = el("div", "stage-shell");

  const bar = el("header", "stage-bar");
  const left = el("div", "stage-bar-left");
  left.append(
    el("span", "stage-brand", `同屏双端演练台 · 专项群 ${roomId}`),
    el("span", "stage-code", `客户口令：${cus.joinCode}`),
  );

  const right = el("div", "stage-bar-right");
  const qrBtn = el("button", "stage-btn stage-btn--wx", "客户扫码 / 独立手机入群");
  qrBtn.type = "button";
  qrBtn.onclick = () =>
    openQrModal({
      title: "邀请外部体验者扮演「客户（微信端）」",
      joinCode: cus.joinCode,
      roleLabel: "客户（个人微信）",
    });

  const openCus = el("a", "stage-btn", "新窗口开客户微信端");
  openCus.href = makeJoinLink(cus.joinCode);
  openCus.target = "_blank";
  openCus.rel = "noopener";

  const openAdj = el("a", "stage-btn stage-btn--wecom", "新窗口开理赔岗企微端");
  openAdj.href = makeJoinLink(adj.joinCode);
  openAdj.target = "_blank";
  openAdj.rel = "noopener";

  const lobbyLink = el("a", "stage-btn", "切换剧本 / 大厅");
  lobbyLink.href = new URL("classic.html", baseDirectoryUrl()).toString();

  right.append(qrBtn, openCus, openAdj, lobbyLink);
  bar.append(left, right);

  const grid = el("div", "stage-grid");

  const wxWrap = el("section", "stage-frame-wrap");
  const wxCap = el("div", "stage-frame-cap stage-frame-cap--wx");
  wxCap.append(el("span", "", "左端 · 客户视角（个人微信 · 仅白名单可见）"), el("span", "", `口令 ${cus.joinCode}`));
  const wxFrame = el("iframe", "stage-frame");
  wxFrame.title = "客户个人微信端";
  wxFrame.src = makeRoleLink(roomId, "customer", true);
  wxWrap.append(wxCap, wxFrame);

  const wecomWrap = el("section", "stage-frame-wrap");
  const wecomCap = el("div", "stage-frame-cap stage-frame-cap--wecom");
  wecomCap.append(
    el("span", "", "右端 · 理赔岗视角（企业微信 + 后台规则/L2审改/熔断驾驶舱）"),
    el("span", "", "WebSocket 实时同步"),
  );
  const wecomFrame = el("iframe", "stage-frame");
  wecomFrame.title = "理赔岗企业微信端";
  wecomFrame.src = makeRoleLink(roomId, "adjuster", true);
  wecomWrap.append(wecomCap, wecomFrame);

  grid.append(wxWrap, wecomWrap);
  shell.append(bar, grid);
  APP.replaceChildren(shell);
}

/* ============================================================================
 * 3. CUSTOMER WECHAT VIEW
 * ========================================================================== */
function mountCustomerView(roomId, session) {
  document.title = "专属理赔服务群 · 微信视角";
  const api = createApiClient(() => session.token);
  const shell = el("div", "role-shell role-shell--customer");

  const topbar = el("header", "chat-topbar");
  const topInfo = el("div", "topbar-info");
  const titleEl = el("h1", "topbar-title", "专属理赔服务群 (3)");
  const subEl = el("p", "topbar-sub", "李顾问 · 理赔服务助理 · 我");
  topInfo.append(titleEl, subEl);

  const topActions = el("div", "topbar-actions");
  const humanBtn = el("button", "topbar-chip", "转人工顾问");
  humanBtn.type = "button";
  humanBtn.onclick = async () => {
    try {
      await api(`api/rooms/${encodeURIComponent(roomId)}/card-action`, {
        method: "POST",
        json: { action: "request_human" },
      });
      toast("已通知专属顾问接管");
      void refresh();
    } catch (err) {
      toast(err.message);
    }
  };
  topActions.append(humanBtn);
  topbar.append(topInfo, topActions);

  const boundary = el("div", "boundary-strip");
  const boundaryText = el("span", "", "对客透明保护：未核损预估金额 / 内部折扣 / 风控标签已物理屏蔽");
  const stageBadge = el("span", "pill-badge pill-badge--ok", "连接中…");
  boundary.append(boundaryText, stageBadge);

  const connBanner = el("div", "conn-banner");
  connBanner.hidden = true;

  const stream = el("ol", "stream");
  stream.setAttribute("aria-label", "客户微信群消息");

  const dock = el("div", "dock");

  // Quick customer experience chips
  const chipsRow = el("div", "quick-chips");
  for (const [label, text] of [
    ["查当前进度", "请问我的理赔现在进展到哪一步了？"],
    ["问修换方案", "修理厂说前保险杠要换新，为什么不给换？"],
    ["问代位求偿", "对方全责一直不配合，我想申请代位求偿可以吗？"],
    ["要求到场查勘", "我不习惯自助拍照，请安排查勘员到场办理。"],
    ["转人工", "请帮我转人工专属顾问处理。"],
  ]) {
    const chip = el("button", "quick-chip", label);
    chip.type = "button";
    chip.onclick = () => {
      textarea.value = text;
      textarea.focus();
      growInput();
    };
    chipsRow.append(chip);
  }

  // Reply quote target bar
  const replyBar = el("div", "target-bar");
  replyBar.hidden = true;
  let replyTo = null;
  function setReply(msg) {
    replyTo = msg;
    if (!msg) {
      replyBar.hidden = true;
      replyBar.replaceChildren();
      return;
    }
    const cancel = el("button", "btn btn--sm", "取消");
    cancel.type = "button";
    cancel.onclick = () => setReply(null);
    replyBar.replaceChildren(el("span", "", `引用 ${msg.senderName}：${String(msg.body ?? "").slice(0, 32) || "[非文本消息]"}`), cancel);
    replyBar.hidden = false;
  }

  // R8 Photo Survey Drawer (hidden until "+" or card action clicked)
  const surveyDrawer = el("div", "survey-drawer");
  surveyDrawer.hidden = true;
  const surveyRow1 = el("div", "survey-drawer-row");
  surveyRow1.append(el("strong", "", "查勘照片演练（模拟来源与位置偏差）"));
  const closeDrawer = el("button", "btn btn--sm", "收起");
  closeDrawer.type = "button";
  closeDrawer.onclick = () => {
    surveyDrawer.hidden = true;
  };
  surveyRow1.append(closeDrawer);

  const surveyRow2 = el("div", "survey-drawer-row");
  const sourceSelect = el("select");
  sourceSelect.setAttribute("aria-label", "照片来源");
  sourceSelect.append(
    new Option("模拟现场相机拍摄", "camera"),
    new Option("模拟相册导入", "gallery"),
  );
  const gpsSelect = el("select");
  gpsSelect.setAttribute("aria-label", "GPS 位置偏差");
  gpsSelect.append(
    new Option("GPS 偏差 0.2 km（现场一致）", "0.2"),
    new Option("GPS 偏差 4.2 km（测试 R8 偏离升级）", "4.2"),
  );
  surveyRow2.append(el("span", "", "来源："), sourceSelect, el("span", "", "定位："), gpsSelect);

  const surveyRow3 = el("div", "survey-drawer-row");
  const synthBtn = el("button", "btn btn--wx btn--sm", "一键生成合成车损照并提交");
  synthBtn.type = "button";
  const fileLabel = el("label", "btn btn--sm", "发送本地合成图片");
  const fileInput = el("input");
  fileInput.type = "file";
  fileInput.accept = "image/jpeg,image/png,image/webp,image/gif";
  fileInput.hidden = true;
  fileLabel.append(fileInput);
  surveyRow3.append(synthBtn, fileLabel);
  surveyDrawer.append(surveyRow1, surveyRow2, surveyRow3);

  let pendingSurvey = null;
  synthBtn.onclick = async () => {
    synthBtn.disabled = true;
    try {
      const source = sourceSelect.value === "gallery" ? "gallery" : "camera";
      const gpsKm = Number(gpsSelect.value);
      if (pendingSurvey?.meta.source !== source || pendingSurvey?.meta.gpsKm !== gpsKm) {
        pendingSurvey = {
          dataBase64: await generateSyntheticClaimPhoto({ source, gpsKm }),
          survey: true,
          clientTxnId: crypto.randomUUID(),
          caption: source === "gallery" ? "合成查勘照 · 模拟相册导入" : "合成查勘照 · 模拟现场拍摄",
          meta: { source, gpsKm, takenAt: new Date().toISOString() },
        };
      }

      await api(`api/rooms/${encodeURIComponent(roomId)}/media`, { method: "POST", json: pendingSurvey });
      pendingSurvey = null;
      surveyDrawer.hidden = true;
      toast("查勘照片已发送");
      await refresh();
    } catch (err) {
      toast(err.message);
    } finally {
      synthBtn.disabled = false;
    }
  };

  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const dataUrl = await preparePhotoAsBase64(file);
      const { id } = await api(`api/rooms/${encodeURIComponent(roomId)}/media`, {
        method: "POST",
        json: { dataBase64: dataUrl },
      });
      await api(`api/rooms/${encodeURIComponent(roomId)}/messages`, {
        method: "POST",
        json: { mediaIds: [id], clientTxnId: crypto.randomUUID() },
      });
      surveyDrawer.hidden = true;
      await refresh();
    } catch (err) {
      toast(err.message);
    }
  };

  const feedbackEl = el("p", "send-feedback");
  feedbackEl.hidden = true;

  const form = el("form", "composer");
  const plusBtn = el("button", "composer-icon", "＋");
  plusBtn.type = "button";
  plusBtn.title = "拍照 / 上传查勘照";
  plusBtn.setAttribute("aria-label", "上传查勘照片");
  plusBtn.onclick = () => {
    surveyDrawer.hidden = !surveyDrawer.hidden;
  };
  const textarea = el("textarea");
  textarea.rows = 1;
  textarea.placeholder = "发消息给专属顾问或理赔助理…";
  textarea.setAttribute("aria-label", "客户输入消息");
  const sendBtn = el("button", "composer-send", "发送");
  sendBtn.type = "submit";
  form.append(plusBtn, textarea, sendBtn);

  function growInput() {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(124, textarea.scrollHeight + 2)}px`;
  }
  textarea.addEventListener("input", growInput);
  textarea.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      form.requestSubmit();
    }
  });

  dock.append(chipsRow, replyBar, surveyDrawer, feedbackEl, form);
  shell.append(topbar, boundary, connBanner, stream, dock);
  APP.replaceChildren(shell);

  let outbox = [];
  let latestMessages = [];

  const timeline = createTimelineController({
    list: stream,
    api,
    roomId,
    myRole: "customer",
    onQuote: (msg) => setReply(msg),
    onRecall: async (msg) => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(msg.id)}`, {
          method: "DELETE",
        });
        toast("已撤回");
        await refresh();
      } catch (err) {
        toast(err.message);
      }
    },
    onRetryOutbox: (entry) => void deliverOutbox(entry),
    onCardAction: async (action) => {
      if (action === "open_photo_survey") {
        surveyDrawer.hidden = false;
        return;
      }
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/card-action`, {
          method: "POST",
          json: { action },
        });
        toast("已更新您的办理选择");
        await refresh();
      } catch (err) {
        toast(err.message);
      }
    },
  });

  async function deliverOutbox(entry) {
    entry.failed = null;
    timeline.render(latestMessages, outbox);
    try {
      await api(`api/rooms/${encodeURIComponent(roomId)}/messages`, {
        method: "POST",
        json: {
          body: entry.body,
          clientTxnId: entry.clientTxnId,
          replyToId: entry.replyToId,
        },
      });
      entry.sent = true;
      outbox = outbox.filter((item) => item !== entry);
      await refresh();
    } catch (err) {
      entry.failed = err.message || "未送出";
      timeline.render(latestMessages, outbox);
    }
  }

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const text = textarea.value.trim();
    if (!text) return;
    feedbackEl.hidden = true;
    const txnId = crypto.randomUUID();
    const entry = {
      clientTxnId: txnId,
      body: text,
      replyToId: replyTo?.id ?? null,
      sent: false,
      failed: null,
      localMessage: {
        id: `local-${txnId}`,
        senderRole: "customer",
        senderName: "我",
        visibility: "all",
        kind: "text",
        body: text,
        replyToId: replyTo?.id ?? null,
        mediaIds: [],
        recalledAt: null,
        createdAt: Date.now(),
        readBy: {},
        local: true,
      },
    };
    outbox.push(entry);
    textarea.value = "";
    setReply(null);
    growInput();
    await deliverOutbox(entry);
  };

  let inFlight = false;
  let queued = false;
  async function refresh() {
    if (inFlight) {
      queued = true;
      return;
    }
    inFlight = true;
    try {
      const snap = await api(`api/rooms/${encodeURIComponent(roomId)}/snapshot`);
      titleEl.textContent = `${snap.title.replace(/ · 1V1 理赔专项群$/, "")} (3)`;
      subEl.textContent = `${snap.adjusterName} · ${snap.agentMode === "human_takeover" ? "专属顾问亲自服务中" : "理赔服务助理在线"}`;
      stageBadge.textContent = STAGE_LABEL[snap.stage] || snap.stage;
      latestMessages = snap.messages;
      timeline.render(latestMessages, outbox);
    } catch (err) {
      connBanner.textContent = err.message || "连接异常";
      connBanner.hidden = false;
    } finally {
      inFlight = false;
      if (queued) {
        queued = false;
        void refresh();
      }
    }
  }

  const rt = connectRealtime({
    api,
    onChanged: () => void refresh(),
    onStatus: (msg) => {
      connBanner.textContent = msg;
      connBanner.hidden = !msg;
    },
  });

  window.addEventListener("beforeunload", () => {
    rt.close();
    timeline.destroy();
  });

  void refresh();
}

/* ============================================================================
 * 4. ADJUSTER WECOM VIEW + COCKPIT + @AGENT + L2 REWRITE
 * ========================================================================== */
function mountAdjusterView(roomId, session) {
  document.title = "企业微信 · 理赔岗专项群工作台";
  const api = createApiClient(() => session.token);
  const shell = el("div", "role-shell role-shell--adjuster");

  // Topbar
  const topbar = el("header", "chat-topbar");
  const topInfo = el("div", "topbar-info");
  const titleEl = el("h1", "topbar-title", "企业微信 · 理赔专项群");
  const subEl = el("p", "topbar-sub", "加载中…");
  topInfo.append(titleEl, subEl);

  const topActions = el("div", "topbar-actions");
  const moneyChip = el("span", "topbar-chip topbar-chip--money", "累计减损 ¥0");
  const aiModeBtn = el("button", "topbar-chip", "离线引擎");
  aiModeBtn.type = "button";
  const inviteBtn = el("button", "topbar-chip", "邀请客户扫码");
  inviteBtn.type = "button";
  const cockpitToggleBtn = el("button", "topbar-chip", "后台驾驶舱");
  cockpitToggleBtn.type = "button";
  topActions.append(moneyChip, aiModeBtn, inviteBtn, cockpitToggleBtn);
  topbar.append(topInfo, topActions);

  const connBanner = el("div", "conn-banner");
  connBanner.hidden = true;

  // Main split: Left = chat + L2 draft tray + composer; Right = Rule/Guardrail Cockpit
  const workspace = el("div", "adjuster-workspace");
  const chatCol = el("section", "chat-column");
  const stream = el("ol", "stream");
  stream.setAttribute("aria-label", "理赔岗群消息流");

  const draftTray = el("section", "draft-tray");
  draftTray.setAttribute("aria-label", "L2 待审草稿区");
  draftTray.hidden = true;

  // Dock + @Agent mention picker
  const dock = el("div", "dock");
  const modeRow = el("div", "composer-mode-row");
  const modeSwitch = el("div", "mode-switch");
  const pubBtn = el("button", "", "发给客户（过出站过滤器）");
  pubBtn.type = "button";
  pubBtn.setAttribute("aria-pressed", "true");
  const intBtn = el("button", "", "仅内部备注（客户不可见）");
  intBtn.type = "button";
  intBtn.setAttribute("aria-pressed", "false");
  modeSwitch.append(pubBtn, intBtn);

  const mentionTriggerBtn = el("button", "btn btn--sm", "@ 调度后台 Agent");
  mentionTriggerBtn.type = "button";
  modeRow.append(modeSwitch, mentionTriggerBtn);

  let sendVisibility = "all";
  pubBtn.onclick = () => {
    sendVisibility = "all";
    pubBtn.setAttribute("aria-pressed", "true");
    intBtn.setAttribute("aria-pressed", "false");
    textarea.placeholder = "回复客户（自动经过对客边界过滤器），输入 @ 可呼出后台 Agent…";
  };
  intBtn.onclick = () => {
    sendVisibility = "internal";
    pubBtn.setAttribute("aria-pressed", "false");
    intBtn.setAttribute("aria-pressed", "true");
    textarea.placeholder = "写内部备注（仅理赔岗可见，绝不发给客户）…";
  };

  // Agent mention state (borrowed from chat.isony.cc/web/v2/agent-mention.js)
  let selectedAgent = null;
  let activeOptionIdx = 0;
  const agentTargetBar = el("div", "target-bar");
  agentTargetBar.hidden = true;
  const agentPicker = el("div", "agent-picker");
  agentPicker.setAttribute("role", "listbox");
  agentPicker.hidden = true;

  function renderAgentTarget() {
    if (!selectedAgent) {
      agentTargetBar.hidden = true;
      agentTargetBar.replaceChildren();
      return;
    }
    const found = ADJUSTER_AGENTS.find((a) => a.id === selectedAgent);
    const clearBtn = el("button", "btn btn--sm", "取消");
    clearBtn.type = "button";
    clearBtn.onclick = () => {
      selectedAgent = null;
      renderAgentTarget();
    };
    agentTargetBar.replaceChildren(
      el("span", "", `已选定内部协同：${found.name}（${found.hint}）`),
      clearBtn,
    );
    agentTargetBar.hidden = false;
  }

  function openAgentPicker(options = ADJUSTER_AGENTS) {
    if (!options.length) {
      agentPicker.hidden = true;
      return;
    }
    activeOptionIdx = Math.min(activeOptionIdx, options.length - 1);
    const buttons = options.map((agent, idx) => {
      const btn = el("button", "agent-option");
      btn.type = "button";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(idx === activeOptionIdx));
      btn.append(el("strong", "", agent.name), el("span", "", agent.hint));
      btn.onmousedown = (e) => e.preventDefault();
      btn.onclick = () => pickAgent(agent);
      return btn;
    });
    agentPicker.replaceChildren(...buttons);
    agentPicker.hidden = false;
  }

  function pickAgent(agent) {
    selectedAgent = agent.id;
    agentPicker.hidden = true;
    textarea.value = textarea.value.replace(/@[^\s@]*$/, "").trimStart();
    renderAgentTarget();
    textarea.focus();
  }

  mentionTriggerBtn.onclick = () => {
    if (agentPicker.hidden) openAgentPicker(ADJUSTER_AGENTS);
    else agentPicker.hidden = true;
  };

  const replyBar = el("div", "target-bar");
  replyBar.hidden = true;
  let replyTo = null;
  function setReply(msg) {
    replyTo = msg;
    if (!msg) {
      replyBar.hidden = true;
      replyBar.replaceChildren();
      return;
    }
    const cancel = el("button", "btn btn--sm", "取消");
    cancel.type = "button";
    cancel.onclick = () => setReply(null);
    replyBar.replaceChildren(el("span", "", `引用 ${msg.senderName}：${String(msg.body ?? "").slice(0, 32) || "[非文本消息]"}`), cancel);
    replyBar.hidden = false;
  }

  const sendFeedback = el("p", "send-feedback");
  sendFeedback.hidden = true;

  const form = el("form", "composer");
  const textarea = el("textarea");
  textarea.rows = 1;
  textarea.placeholder = "回复客户（自动经过对客边界过滤器），输入 @ 可呼出后台 Agent…";
  textarea.setAttribute("aria-label", "理赔岗输入消息");
  const sendBtn = el("button", "composer-send", "发送");
  sendBtn.type = "submit";
  form.append(textarea, sendBtn);

  function growInput() {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(124, textarea.scrollHeight + 2)}px`;
  }

  textarea.addEventListener("input", () => {
    growInput();
    const match = textarea.value.match(/(?:^|\s)@([^\s@]*)$/);
    if (match) {
      const q = match[1].toLowerCase();
      const filtered = ADJUSTER_AGENTS.filter(
        (a) => a.name.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q) || a.id.includes(q),
      );
      openAgentPicker(filtered);
    } else {
      agentPicker.hidden = true;
    }
  });

  textarea.addEventListener("keydown", (ev) => {
    if (!agentPicker.hidden) {
      const opts = [...agentPicker.querySelectorAll(".agent-option")];
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        activeOptionIdx = (activeOptionIdx + 1) % opts.length;
        opts.forEach((o, i) => o.setAttribute("aria-selected", String(i === activeOptionIdx)));
        return;
      }
      if (ev.key === "ArrowUp") {
        ev.preventDefault();
        activeOptionIdx = (activeOptionIdx - 1 + opts.length) % opts.length;
        opts.forEach((o, i) => o.setAttribute("aria-selected", String(i === activeOptionIdx)));
        return;
      }
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        opts[activeOptionIdx]?.click();
        return;
      }
      if (ev.key === "Escape") {
        agentPicker.hidden = true;
        return;
      }
    }
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      form.requestSubmit();
    }
  });

  dock.append(modeRow, agentTargetBar, agentPicker, replyBar, sendFeedback, form);
  chatCol.append(stream, draftTray, dock);

  // Right Cockpit
  const cockpit = el("aside", "cockpit");
  cockpit.setAttribute("aria-label", "后台中枢与护栏驾驶舱");
  cockpitToggleBtn.onclick = () => cockpit.classList.toggle("cockpit--open");

  workspace.append(chatCol, cockpit);
  shell.append(topbar, connBanner, workspace);
  APP.replaceChildren(shell);

  // Persistent draft edits in browser memory so refresh doesn't wipe adjuster typing
  const draftEditMap = new Map();
  const draftRewritePreview = new Map();
  const draftRewriteTargets = new Map();
  const draftRewriteRequests = new Map();

  let latestSnapshot = null;
  let outbox = [];

  const timeline = createTimelineController({
    list: stream,
    api,
    roomId,
    myRole: "adjuster",
    onQuote: (msg) => setReply(msg),
    onRecall: async (msg) => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(msg.id)}`, {
          method: "DELETE",
        });
        toast("已撤回");
        await refresh();
      } catch (err) {
        toast(err.message);
      }
    },
    onRetryOutbox: (entry) => void deliverOutbox(entry),
    onCardAction: async (action) => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/card-action`, {
          method: "POST",
          json: { action },
        });
        toast("操作已生效");
        await refresh();
      } catch (err) {
        toast(err.message);
      }
    },
  });

  function renderDraftTray(drafts) {
    const pending = (drafts || []).filter((d) => d.status === "pending");
    draftRewriteTargets.clear();
    if (!pending.length) {
      draftTray.hidden = true;
      draftTray.replaceChildren();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const draft of pending) {
      const card = el("article", "draft-item");
      card.dataset.draftId = draft.id;

      const head = el("div", "draft-head");
      head.append(
        el("strong", "", `L2 待审草稿 · ${draft.ruleId}`),
        el("span", "pill-badge pill-badge--warn", "确认后发给客户"),
      );
      const basis = el("p", "draft-basis", `依据：${draft.basis}`);
      const editor = el("textarea", "draft-editor");
      editor.value = draftEditMap.has(draft.id) ? draftEditMap.get(draft.id) : draft.editedBody;
      editor.addEventListener("input", () => {
        draftEditMap.set(draft.id, editor.value);
      });

      const rewriteHost = el("div");
      function renderRewriteBox() {
        const preview = draftRewritePreview.get(draft.id);
        if (!preview) {
          rewriteHost.replaceChildren();
          return;
        }
        const box = el("div", "rewrite-preview-box");
        box.append(
          el("strong", "", `AI 改写预览（${preview.engine === "online" ? "DeepSeek" : "离线引擎"}）`),
          el("div", "", preview.text),
          el("div", "rewrite-diff-note", preview.summary),
        );
        const row = el("div", "cockpit-btn-grid");
        const applyBtn = el("button", "btn btn--primary btn--sm", "替换草稿");
        applyBtn.type = "button";
        applyBtn.onclick = () => {
          preview.beforeApply = editor.value;
          editor.value = preview.text;
          draftEditMap.set(draft.id, preview.text);
          toast("已替换为改写版本（可随时恢复原文）");
        };
        const restoreBtn = el("button", "btn btn--sm", "恢复原文");
        restoreBtn.type = "button";
        restoreBtn.onclick = () => {
          editor.value = draft.originalBody;
          draftEditMap.set(draft.id, draft.originalBody);
          draftRewriteRequests.delete(draft.id);
          draftRewritePreview.delete(draft.id);
          renderRewriteBox();
          toast("已恢复原文");
        };
        const closePv = el("button", "btn btn--sm", "关闭预览");
        closePv.type = "button";
        closePv.onclick = () => {
          draftRewriteRequests.delete(draft.id);
          draftRewritePreview.delete(draft.id);
          renderRewriteBox();
        };
        row.append(applyBtn, restoreBtn, closePv);
        box.append(row);
        rewriteHost.replaceChildren(box);
      }
      draftRewriteTargets.set(draft.id, renderRewriteBox);
      renderRewriteBox();

      const actions = el("div", "draft-actions");
      const rwRow = el("div", "draft-rewrite-row");
      for (const [style, label] of [
        ["warmer", "AI 更温和"],
        ["polish", "AI 更专业"],
        ["shorter", "AI 精简"],
      ]) {
        const btn = el("button", "btn btn--sm", label);
        btn.type = "button";
        btn.onclick = async () => {
          const request = Symbol();
          draftRewriteRequests.set(draft.id, request);
          btn.disabled = true;
          try {
            const res = await api(`api/rooms/${encodeURIComponent(roomId)}/rewrite`, {
              method: "POST",
              json: { text: editor.value, style },
            });
            // Realtime snapshots may have replaced this draft card while the rewrite ran.
            const renderCurrent = draftRewriteTargets.get(draft.id);
            if (draftRewriteRequests.get(draft.id) !== request || !draftTray.isConnected || !renderCurrent) return;
            draftRewritePreview.set(draft.id, res);
            renderCurrent();
          } catch (err) {
            if (draftRewriteRequests.get(draft.id) === request && draftTray.isConnected && draftRewriteTargets.has(draft.id)) {
              toast(err.message);
            }
          } finally {
            if (draftRewriteRequests.get(draft.id) === request) draftRewriteRequests.delete(draft.id);
            btn.disabled = false;
          }
        };
        rwRow.append(btn);
      }

      const decisionRow = el("div", "draft-rewrite-row");
      const rejectBtn = el("button", "btn btn--sm", "驳回");
      rejectBtn.type = "button";
      rejectBtn.onclick = async () => {
        try {
          await api(`api/rooms/${encodeURIComponent(roomId)}/drafts/${encodeURIComponent(draft.id)}/reject`, {
            method: "POST",
          });
          draftEditMap.delete(draft.id);
          draftRewriteRequests.delete(draft.id);
          draftRewritePreview.delete(draft.id);
          toast("草稿已驳回");
          await refresh();
        } catch (err) {
          toast(err?.message || "操作失败，请重试");
        }
      };
      const approveSendBtn = el("button", "btn btn--primary btn--sm", "确认发给客户");
      approveSendBtn.type = "button";
      approveSendBtn.dataset.sendDraft = draft.id;
      approveSendBtn.onclick = async () => {
        approveSendBtn.disabled = true;
        try {
          await api(`api/rooms/${encodeURIComponent(roomId)}/drafts/${encodeURIComponent(draft.id)}/send`, {
            method: "POST",
            json: { body: editor.value },
          });
          draftEditMap.delete(draft.id);
          draftRewriteRequests.delete(draft.id);
          draftRewritePreview.delete(draft.id);
          toast("已发送至客户微信群");
          await refresh();
        } catch (err) {
          toast(`出站拦截：${err.message}`);
          await refresh();
        } finally {
          approveSendBtn.disabled = false;
        }
      };
      decisionRow.append(rejectBtn, approveSendBtn);
      actions.append(rwRow, decisionRow);

      card.append(head, basis, editor, rewriteHost, actions);
      frag.append(card);
    }

    draftTray.replaceChildren(frag);
    draftTray.hidden = false;
  }

  function renderCockpit(snap) {
    const activeCusToken = (snap.tokens || []).find((t) => t.role === "customer" && !t.revokedAt);

    const frag = document.createDocumentFragment();

    // 1. Dynamic Route State Machine Card
    const routeCard = el("section", "cockpit-card");
    const routeHead = el("h3", "", "动态路径状态机");
    routeHead.append(el("span", "pill-badge", `${snap.track} · ${STAGE_LABEL[snap.stage] || snap.stage}`));
    const kv = el("div", "cockpit-kv");
    kv.append(
      el("div", "", `命中规则：${snap.decision.ruleId}`),
      el("div", "", `判定依据：${snap.decision.reason}`),
      el("div", "", `内部估损（对客屏蔽）：${fmtMoney(snap.facts.estimatedAmount)}`),
      el("div", "", `人机协同态：${snap.agentMode === "human_takeover" ? "L3 真人接管（Agent 静默）" : "L1/L2 助理协同中"}`),
    );
    const stepsOl = el("ol", "cockpit-steps");
    for (const st of snap.steps || []) stepsOl.append(el("li", "", st));

    const hitlRow = el("div", "cockpit-btn-grid");
    const toggleHitl = el(
      "button",
      snap.agentMode === "human_takeover" ? "btn btn--primary btn--sm" : "btn btn--danger btn--sm",
      snap.agentMode === "human_takeover" ? "恢复 Agent 前台辅助" : "切换 L3 真人接管",
    );
    toggleHitl.type = "button";
    toggleHitl.onclick = async () => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/agent-mode`, {
          method: "POST",
          json: { mode: snap.agentMode === "human_takeover" ? "active" : "human_takeover" },
        });
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };
    hitlRow.append(toggleHitl);
    routeCard.append(routeHead, kv, stepsOl, hitlRow);
    frag.append(routeCard);

    // 2. Guardrail Interactive Panel (R9 / R4 / R3)
    const guardCard = el("section", "cockpit-card");
    guardCard.append(el("h3", "", "理赔护栏演练台"));

    const gBtns = el("div", "cockpit-btn-grid");
    const r9Btn = el("button", "btn btn--sm", "R9 低碳修复核价");
    r9Btn.type = "button";
    r9Btn.dataset.cockpitAction = "r9";
    r9Btn.onclick = async () => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/guardrails/low-carbon`, { method: "POST" });
        toast("已执行 R9 低碳核价并生成 L2 解释草稿");
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };

    const r4TryBtn = el("button", "btn btn--danger btn--sm", "测试未核损发定损单 (R4)");
    r4TryBtn.type = "button";
    r4TryBtn.dataset.cockpitAction = "r4-try";
    r4TryBtn.onclick = async () => {
      try {
        const res = await api(`api/rooms/${encodeURIComponent(roomId)}/guardrails/assessment`, {
          method: "POST",
          json: { action: "try_send_formal" },
        });
        toast(res.decision.effect === "deny" ? "R4 核损锁已拦截未通过定损单" : "核损已通过并下发");
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };

    const r4ApproveBtn = el("button", "btn btn--primary btn--sm", "核损终审通过并推定损单");
    r4ApproveBtn.type = "button";
    r4ApproveBtn.dataset.cockpitAction = "r4-approve";
    r4ApproveBtn.onclick = async () => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/guardrails/assessment`, {
          method: "POST",
          json: { action: "approve_and_send" },
        });
        toast("正式电子定损单已推送至客户微信群");
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };

    const payoutBtn = el("button", "btn btn--wx btn--sm", "L1 赔款到账播报（结案）");
    payoutBtn.type = "button";
    payoutBtn.dataset.cockpitAction = "payout";
    payoutBtn.onclick = async () => {
      try {
        const res = await api(`api/rooms/${encodeURIComponent(roomId)}/guardrails/assessment`, {
          method: "POST",
          json: { action: "send_payout" },
        });
        toast(res.decision.effect === "deny" ? "请先完成核损终审通过" : "赔款到账播报已发出，案件结案");
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };

    const r3SameBtn = el("button", "btn btn--danger btn--sm", "R3 同人验收拦截测试");
    r3SameBtn.type = "button";
    r3SameBtn.dataset.cockpitAction = "r3-same";
    r3SameBtn.onclick = async () => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/guardrails/acceptance`, {
          method: "POST",
          json: { lossAssessorId: "ASSESSOR-01", acceptorId: "ASSESSOR-01", onsite: false },
        });
        toast("R3 回避校验已拦截同人验收");
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };

    const r3DiffBtn = el("button", "btn btn--sm", "R3 异人验收放行");
    r3DiffBtn.type = "button";
    r3DiffBtn.dataset.cockpitAction = "r3-diff";
    r3DiffBtn.onclick = async () => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/guardrails/acceptance`, {
          method: "POST",
          json: { lossAssessorId: "ASSESSOR-01", acceptorId: "ACCEPTOR-02", onsite: true },
        });
        toast("R3 回避校验通过");
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };

    if (snap.facts.demoLowCarbon) gBtns.append(r9Btn);
    gBtns.append(r4TryBtn, r4ApproveBtn, payoutBtn, r3SameBtn, r3DiffBtn);
    guardCard.append(gBtns);
    frag.append(guardCard);

    // 3. SLA 3h / 18h / 24h Fuse Slider
    const fuseCard = el("section", "cockpit-card");
    const fuseHead = el("h3", "", "三级熔断时间轴");
    fuseHead.append(
      el(
        "span",
        `pill-badge ${snap.fuseLevel === "L3" ? "pill-badge--danger" : snap.fuseLevel === "L1" || snap.fuseLevel === "L2" ? "pill-badge--warn" : ""}`,
        `${snap.fuseHours}h · ${snap.fuseLevel}`,
      ),
    );
    const slider = el("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "30";
    slider.value = String(snap.fuseHours);
    slider.setAttribute("aria-label", "在途停滞小时数");
    slider.onchange = async () => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/fuse`, {
          method: "POST",
          json: { hours: Number(slider.value) },
        });
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };
    const quickFuse = el("div", "cockpit-btn-grid");
    for (const [h, lbl] of [
      [3, "3 小时"],
      [18, "18 小时"],
      [25, "25 小时"],
    ]) {
      const b = el("button", "btn btn--sm", lbl);
      b.type = "button";
      b.onclick = async () => {
        try {
          await api(`api/rooms/${encodeURIComponent(roomId)}/fuse`, {
            method: "POST",
            json: { hours: h },
          });
          await refresh();
        } catch (err) {
          toast(err?.message || "操作失败，请重试");
        }
      };
      quickFuse.append(b);
    }
    fuseCard.append(fuseHead, slider, quickFuse);
    frag.append(fuseCard);

    // 4. Customer Join Code / QR / Revoke Control
    const tokenCard = el("section", "cockpit-card");
    tokenCard.append(el("h3", "", "客户演示口令与权限管控"));
    const tkInfo = el(
      "div",
      "cockpit-kv",
      activeCusToken
        ? `当前有效客户口令：${activeCusToken.joinCode}（单案绑定、4h 过期、仅客户白名单权限）`
        : "当前无有效客户口令（已吊销），点击轮换可签发新口令。",
    );
    const tkBtns = el("div", "cockpit-btn-grid");
    const showQrBtn = el("button", "btn btn--wx btn--sm", "展示扫码二维码");
    showQrBtn.type = "button";
    showQrBtn.disabled = !activeCusToken;
    showQrBtn.onclick = () => {
      if (activeCusToken) {
        openQrModal({
          title: "客户（个人微信）扫码入群",
          joinCode: activeCusToken.joinCode,
          roleLabel: "客户（个人微信）",
        });
      }
    };
    const rotateBtn = el("button", "btn btn--sm", "轮换客户口令");
    rotateBtn.type = "button";
    rotateBtn.onclick = async () => {
      try {
        const res = await api(`api/rooms/${encodeURIComponent(roomId)}/tokens/rotate`, {
          method: "POST",
          json: { role: "customer" },
        });
        toast(`已签发新客户口令 ${res.joinCode}，旧口令已立即失效`);
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };
    const revokeBtn = el("button", "btn btn--danger btn--sm", "立即吊销客户权限");
    revokeBtn.type = "button";
    revokeBtn.onclick = async () => {
      try {
        await api(`api/rooms/${encodeURIComponent(roomId)}/tokens/revoke`, {
          method: "POST",
          json: { role: "customer" },
        });
        toast("已吊销本案所有客户口令并断开其连接");
        await refresh();
      } catch (err) {
        toast(err?.message || "操作失败，请重试");
      }
    };
    tkBtns.append(showQrBtn, rotateBtn, revokeBtn);
    tokenCard.append(tkInfo, tkBtns);
    frag.append(tokenCard);

    // 5. Finance Hard Ledger + Audit Log
    const finCard = el("section", "cockpit-card");
    const finHead = el("h3", "", "财务硬账与规则审计日志");
    finHead.append(el("span", "pill-badge pill-badge--ok", `累计 ${fmtMoney(snap.preventedLoss)}`));
    finCard.append(finHead);
    if (snap.financeItems?.length) {
      for (const f of snap.financeItems) {
        finCard.append(el("div", "cockpit-kv", `+${fmtMoney(f.amount)} · ${f.label}（${f.ruleId}）`));
      }
    }
    const ul = el("ul", "audit-list");
    for (const log of (snap.auditLogs || []).slice(0, 15)) {
      const li = el(
        "li",
        `audit-item ${log.effect === "deny" ? "audit-item--deny" : log.effect === "escalate" || log.effect === "require_human" ? "audit-item--escalate" : ""}`,
      );
      const h = el("div", "audit-item-head");
      h.append(el("span", "", log.ruleId), el("span", "", log.effect));
      li.append(h, el("div", "", log.summary));
      ul.append(li);
    }
    finCard.append(ul);
    frag.append(finCard);

    cockpit.replaceChildren(frag);
  }

  aiModeBtn.onclick = async () => {
    if (!latestSnapshot) return;
    const next = latestSnapshot.aiMode === "online" ? "offline" : "online";
    try {
      await api(`api/rooms/${encodeURIComponent(roomId)}/ai-mode`, {
        method: "POST",
        json: { mode: next },
      });
      toast(next === "online" ? "已切换为 DeepSeek 在线增强模式（8秒超时自动降级）" : "已切换为离线确定性模式");
      await refresh();
    } catch (err) {
      toast(err.message);
    }
  };

  inviteBtn.onclick = () => {
    const activeCus = (latestSnapshot?.tokens || []).find((t) => t.role === "customer" && !t.revokedAt);
    if (!activeCus) {
      toast("客户口令已吊销，请先在右侧驾驶舱轮换口令");
      return;
    }
    openQrModal({
      title: "邀请客户（个人微信）扫码进群",
      joinCode: activeCus.joinCode,
      roleLabel: "客户（个人微信）",
    });
  };

  async function deliverOutbox(entry) {
    entry.failed = null;
    if (latestSnapshot) timeline.render(latestSnapshot.messages, outbox);
    try {
      await api(`api/rooms/${encodeURIComponent(roomId)}/messages`, {
        method: "POST",
        json: {
          body: entry.body,
          clientTxnId: entry.clientTxnId,
          replyToId: entry.replyToId,
          visibility: entry.visibility,
          mentionAgent: entry.mentionAgent,
        },
      });
      entry.sent = true;
      outbox = outbox.filter((o) => o !== entry);
      sendFeedback.hidden = true;
      await refresh();
    } catch (err) {
      if (err.status === 422) {
        // 被出站过滤器拦截：从发送队列移除并在原位给出拦截说明
        outbox = outbox.filter((o) => o !== entry);
        sendFeedback.textContent = `对客边界过滤器拦截（${err.ruleId || "OB"}）：${err.message}`;
        sendFeedback.hidden = false;
        await refresh();
        return;
      }
      entry.failed = err.message || "未送出";
      if (latestSnapshot) timeline.render(latestSnapshot.messages, outbox);
    }
  }

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const text = textarea.value.trim();
    if (!text) return;
    agentPicker.hidden = true;
    sendFeedback.hidden = true;

    const mention = selectedAgent;
    const visibility = mention ? "internal" : sendVisibility;
    const txnId = crypto.randomUUID();
    const entry = {
      clientTxnId: txnId,
      body: text,
      replyToId: replyTo?.id ?? null,
      visibility,
      mentionAgent: mention,
      sent: false,
      failed: null,
      localMessage: {
        id: `local-${txnId}`,
        senderRole: "adjuster",
        senderName: latestSnapshot?.adjusterName || "李顾问",
        visibility,
        kind: "text",
        body: mention ? `@${mention} ${text}` : text,
        replyToId: replyTo?.id ?? null,
        mediaIds: [],
        recalledAt: null,
        createdAt: Date.now(),
        readBy: {},
        local: true,
      },
    };
    outbox.push(entry);
    textarea.value = "";
    selectedAgent = null;
    renderAgentTarget();
    setReply(null);
    growInput();
    await deliverOutbox(entry);
  };

  let inFlight = false;
  let queued = false;
  async function refresh() {
    if (inFlight) {
      queued = true;
      return;
    }
    inFlight = true;
    try {
      const snap = await api(`api/rooms/${encodeURIComponent(roomId)}/snapshot`);
      latestSnapshot = snap;
      titleEl.textContent = `企业微信 · ${snap.title}`;
      subEl.textContent = `案件 ${snap.caseId} · 轨道 ${snap.track} · ${STAGE_LABEL[snap.stage] || snap.stage}`;
      moneyChip.textContent = `累计减损 ${fmtMoney(snap.preventedLoss)}`;
      aiModeBtn.textContent = snap.aiMode === "online" ? "DeepSeek 在线" : snap.aiAvailable ? "离线模式（可切在线）" : "离线确定性模式";
      timeline.render(snap.messages, outbox);
      renderDraftTray(snap.drafts);
      renderCockpit(snap);
    } catch (err) {
      connBanner.textContent = err.message || "加载失败";
      connBanner.hidden = false;
    } finally {
      inFlight = false;
      if (queued) {
        queued = false;
        void refresh();
      }
    }
  }

  const rt = connectRealtime({
    api,
    onChanged: () => void refresh(),
    onStatus: (msg) => {
      connBanner.textContent = msg;
      connBanner.hidden = !msg;
    },
  });

  window.addEventListener("beforeunload", () => {
    rt.close();
    timeline.destroy();
  });

  void refresh();
}

/* ============================================================================
 * ENTRY ROUTER
 * ========================================================================== */
async function bootstrap() {
  const params = new URLSearchParams(window.location.search);
  const joinCode = new URLSearchParams(window.location.hash.slice(1)).get("join") || params.get("join");
  const view = params.get("view");
  const role = params.get("role");
  const roomId = params.get("room");

  if (joinCode) {
    window.history.replaceState({}, "", new URL("classic.html", baseDirectoryUrl()));
    const api = createApiClient();
    try {
      const res = await api("api/join", { method: "POST", json: { joinCode } });
      saveSession(res.roomId, res.role, {
        token: res.token,
        joinCode: res.joinCode,
        displayName: res.displayName,
        expiresAt: res.expiresAt,
      });
      // 立即把口令从地址栏洗掉，防止浏览器历史/截图留存口令
      window.history.replaceState({}, "", makeRoleLink(res.roomId, res.role));
      if (res.role === "customer") {
        mountCustomerView(res.roomId, { token: res.token, role: res.role });
      } else {
        mountAdjusterView(res.roomId, { token: res.token, role: res.role });
      }
      return;
    } catch (err) {
      void mountLobby(err.message);
      return;
    }
  }

  if (view === "stage" && roomId) {
    mountStage(roomId);
    return;
  }

  if ((role === "customer" || role === "adjuster") && roomId) {
    const session = loadSession(roomId, role);
    if (!session?.token) {
      void mountLobby("该角色的本地会话不存在或已清空，请重新输入加入口令或从大厅开群。");
      return;
    }
    if (role === "customer") mountCustomerView(roomId, session);
    else mountAdjusterView(roomId, session);
    return;
  }

  void mountLobby();
}

void bootstrap();
