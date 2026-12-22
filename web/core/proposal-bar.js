const LEVEL_LABEL = {
  L1_AUTO: "低风险事实提案",
  L2_COPILOT: "二级副驾提案",
  L3_TAKEOVER: "人工接管简报",
};

const CATEGORY_LABEL = {
  progress: "进度答复",
  rephoto: "定向补拍",
  assessment_dispute: "修换复核",
  bill_dispute: "账单核对",
  repair_referral: "推返修推荐（含自主选择权）",
  handover: "人工接管",
  proactive_followup: "主动跟进",
  knowledge: "知识答疑",
  takeover_assist: "接管后辅助",
  repair_guidance: "维修办理指引",
  subrogation: "车损代位求偿指引（零拒绝）",
};

const STYLE_OPTIONS = [
  ["original", "原稿"],
  ["polish", "专业稳重"],
  ["warmer", "温暖安抚"],
  ["shorter", "简明直接"],
];

// 按钮级幂等 requestId 缓存（重试复用，成功或确定性 4xx 清除）。
const pendingRequestIds = new Map();
const rewriteCache = new Map();
const selectedStyleByProposal = new Map();
const statusByProposal = new Map();

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function stableRequestId(key) {
  let id = pendingRequestIds.get(key);
  if (!id) {
    id = crypto.randomUUID();
    pendingRequestIds.set(key, id);
  }
  return id;
}

export function proposalCategoryLabel(category) {
  return CATEGORY_LABEL[category] ?? category ?? "协同提案";
}

/**
 * 共享 L2 协同提案秒批条（ADR 0016 / 0017 / 0018 / 0036）：
 * 支持 AI 三风格改写分段切换、驳回二次确认与按钮级幂等 requestId。
 */
export function renderProposalBar(container, options) {
  const {
    proposal,
    deliveryMode = "direct",
    allowSimulatedCallback = false,
    allowPrefill = false,
    onCopy,
    onRewrite,
    busy: externalBusy = false,
    editing = false,
    onResolve,
    onEditLoad,
    onCancelEdit,
    onStatus,
  } = options;

  container.replaceChildren();
  if (!proposal || !["pending", "awaiting_callback"].includes(proposal.status)) {
    container.hidden = true;
    return;
  }
  container.hidden = false;

  const card = node("div", `proposal-bar proposal-bar--${proposal.hitlLevel.toLowerCase()}`);
  card.dataset.proposalId = proposal.id;
  card.setAttribute("role", "region");
  card.setAttribute("aria-label", "协同建议提案");

  const head = node("div", "proposal-bar__head");
  const ruleBadgeText = proposal.guardrailVerdict?.ruleIds?.length
    ? `规则 ${proposal.guardrailVerdict.ruleIds.join("、")}`
    : proposal.guardrailVerdict?.allowed === false
      ? "规则拦截提示"
      : Array.isArray(proposal.evidence) && proposal.evidence.length
        ? `依据 ${proposal.evidence.length} 条 · 出站放行`
        : "规则门禁已校验";
  head.append(
    node("span", "proposal-bar__badge", LEVEL_LABEL[proposal.hitlLevel] ?? "协同提案"),
    node("span", "proposal-bar__category", proposalCategoryLabel(proposal.category)),
    proposal.status === "awaiting_callback"
      ? node("span", "proposal-bar__pending", "已回填 · 等待企微入群回调确认")
      : node("span", "proposal-bar__trace", ruleBadgeText),
  );

  const summary = node("p", "proposal-bar__summary", proposal.intentSummary);
  let activeStyle = selectedStyleByProposal.get(proposal.id) || "original";
  const getActiveText = () => {
    if (activeStyle === "original") return proposal.suggestedBody;
    return rewriteCache.get(`${proposal.id}:${activeStyle}`) || proposal.suggestedBody;
  };
  const body = node("blockquote", "proposal-bar__body", getActiveText());
  card.append(head, summary);

  let styleRow;
  if (typeof onRewrite === "function" && proposal.status === "pending" && !editing) {
    styleRow = node("div", "proposal-styles");
    styleRow.setAttribute("role", "group");
    styleRow.setAttribute("aria-label", "AI 改写风格");
    for (const [styleKey, label] of STYLE_OPTIONS) {
      const btn = node("button", "proposal-styles__btn", label);
      btn.type = "button";
      btn.dataset.rewriteStyle = styleKey;
      btn.setAttribute("aria-pressed", String(activeStyle === styleKey));
      btn.onclick = async () => {
        if (busy) return;
        const buttons = [...styleRow.querySelectorAll("button")];
        if (styleKey === "original") {
          activeStyle = "original";
          selectedStyleByProposal.set(proposal.id, activeStyle);
          statusByProposal.delete(proposal.id);
          buttons.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.rewriteStyle === activeStyle)));
          body.textContent = proposal.suggestedBody;
          statusLine.textContent = "";
          return;
        }
        const cacheKey = `${proposal.id}:${styleKey}`;
        if (rewriteCache.has(cacheKey)) {
          const nextStatus = `已切换至「${label}」草稿`;
          activeStyle = styleKey;
          selectedStyleByProposal.set(proposal.id, activeStyle);
          statusByProposal.set(proposal.id, nextStatus);
          buttons.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.rewriteStyle === activeStyle)));
          body.textContent = rewriteCache.get(cacheKey);
          statusLine.textContent = nextStatus;
          return;
        }
        buttons.forEach(b => { b.disabled = true; });
        statusLine.textContent = `正在生成「${label}」改写…`;
        const resolveLiveCard = () => card.isConnected
          ? card
          : [...container.querySelectorAll(".proposal-bar")].find(el => el.dataset.proposalId === proposal.id);
        try {
          const rewritten = await onRewrite(proposal, styleKey);
          if (typeof rewritten !== "string" || !rewritten.trim()) throw new Error("改写结果为空");
          const trimmed = rewritten.trim();
          const nextStatus = `已生成「${label}」改写，点击发送将记录为改写采纳`;
          rewriteCache.set(cacheKey, trimmed);
          activeStyle = styleKey;
          selectedStyleByProposal.set(proposal.id, activeStyle);
          statusByProposal.set(proposal.id, nextStatus);
          const liveCard = resolveLiveCard();
          const liveBody = liveCard?.querySelector(".proposal-bar__body");
          const liveStatus = liveCard?.querySelector(".proposal-bar__status");
          if (liveBody) liveBody.textContent = trimmed;
          if (liveStatus) liveStatus.textContent = nextStatus;
        } catch (error) {
          const liveStatus = resolveLiveCard()?.querySelector(".proposal-bar__status");
          if (liveStatus) liveStatus.textContent = error?.message || "改写失败，已保留当前草稿";
        } finally {
          const liveCard = resolveLiveCard();
          const liveButtons = liveCard?.querySelectorAll(".proposal-styles__btn") ?? [];
          const pressedStyle = selectedStyleByProposal.get(proposal.id) || "original";
          liveButtons.forEach(b => {
            b.disabled = false;
            b.setAttribute("aria-pressed", String(b.dataset.rewriteStyle === pressedStyle));
          });
        }
      };
      styleRow.append(btn);
    }
    card.append(styleRow);
  }

  card.append(body);

  if (proposal.guardrailVerdict && !proposal.guardrailVerdict.allowed) {
    card.append(node("p", "proposal-bar__warn", "出站门禁提示：" + proposal.guardrailVerdict.notes.join("；")));
  }

  if (Array.isArray(proposal.bundledActions) && proposal.bundledActions.length) {
    const actionsRow = node("div", "proposal-bar__bundles");
    actionsRow.append(node("small", "", "原子附带动作："));
    for (const item of proposal.bundledActions) {
      actionsRow.append(node("span", "proposal-bar__chip", item.label));
    }
    card.append(actionsRow);
  }

  if (Array.isArray(proposal.evidence) && proposal.evidence.length) {
    const details = node("details", "proposal-bar__evidence");
    details.append(node("summary", "", `查看核验依据（${proposal.evidence.length} 条）`));
    const list = node("ul");
    for (const item of proposal.evidence) {
      const li = node("li");
      const title = item.ref ? `${item.title} [${item.ref}]` : String(item.title ?? "依据");
      li.append(node("strong", "", title), node("span", "", item.excerpt));
      list.append(li);
    }
    details.append(list);
    card.append(details);
  }

  const controls = node("div", "proposal-bar__actions");
  const statusLine = node("small", "proposal-bar__status");
  statusLine.setAttribute("role", "status");
  const savedStatus = statusByProposal.get(proposal.id);
  if (savedStatus && activeStyle !== "original" && rewriteCache.has(`${proposal.id}:${activeStyle}`)) {
    statusLine.textContent = savedStatus;
  }

  let busy = Boolean(externalBusy);
  async function runAction(actionKey, payloadBuilder) {
    if (busy) return;
    busy = true;
    const allButtons = [...controls.querySelectorAll("button")];
    allButtons.forEach((b) => { b.disabled = true; });
    statusLine.textContent = "正在提交…";
    const key = `${proposal.id}:${actionKey}`;
    const requestId = stableRequestId(key);
    try {
      await onResolve(proposal, payloadBuilder(requestId));
      pendingRequestIds.delete(key);
      statusByProposal.delete(proposal.id);
    } catch (error) {
      const isStale = error?.code === "PROPOSAL_STALE" || error?.status === 409;
      if (error?.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)) {
        pendingRequestIds.delete(key);
      }
      const msg = isStale
        ? "客户已有新消息，该提案已过期，正在刷新最新建议。"
        : (error?.message || "提案提交失败，请重试");
      statusLine.textContent = msg;
      onStatus?.(msg, { stale: isStale, status: error?.status });
      allButtons.forEach((b) => { b.disabled = false; });
      busy = false;
    }
  }

  if (deliveryMode === "wecom_prefill" && proposal.status === "pending") {
    const prefillBtn = node("button", "proposal-btn proposal-btn--primary", "回填至企微输入框");
    prefillBtn.type = "button";
    prefillBtn.onclick = () => runAction("prefill", requestId => ({ action: "prefill", requestId }));
    controls.append(prefillBtn);
  } else if (proposal.status === "awaiting_callback") {
    if (allowSimulatedCallback) {
      const confirmBtn = node("button", "proposal-btn proposal-btn--primary", "确认演练回执");
      confirmBtn.type = "button";
      confirmBtn.onclick = () => runAction("confirm_callback", requestId => ({
        action: "confirm_callback", externalMessageId: requestId, requestId,
      }));
      controls.append(confirmBtn);
    } else {
      controls.append(node("small", "proposal-bar__pending", "已回填至企微输入框，等待企业微信入群回调确认后自动落库"));
    }
  } else {
    const approveBtn = node("button", "proposal-btn proposal-btn--primary", "采纳并发送给客户");
    approveBtn.type = "button";
    approveBtn.dataset.proposalAction = "approve";
    approveBtn.onclick = () => {
      if (activeStyle !== "original" && rewriteCache.has(`${proposal.id}:${activeStyle}`)) {
        const editedBody = getActiveText();
        return runAction(`edit_send:${activeStyle}`, requestId => ({ action: "edit_send", editedBody, requestId }));
      }
      return runAction("approve", requestId => ({ action: "approve", requestId }));
    };
    controls.append(approveBtn);
  }

  if (allowPrefill && deliveryMode === "direct" && proposal.status === "pending") {
    const prefill = node("button", "proposal-btn proposal-btn--secondary", "回填并等待回执");
    prefill.type = "button";
    prefill.onclick = () => runAction("prefill", requestId => ({ action: "prefill", requestId }));
    controls.append(prefill);
  }
  if (typeof onCopy === "function") {
    const copy = node("button", "proposal-btn proposal-btn--quiet", "复制建议");
    copy.type = "button";
    copy.onclick = () => onCopy(getActiveText());
    controls.append(copy);
  }

  if (editing && typeof onCancelEdit === "function") {
    const cancelBtn = node("button", "proposal-btn proposal-btn--secondary", "退出微调");
    cancelBtn.type = "button";
    cancelBtn.dataset.proposalAction = "cancel-edit";
    cancelBtn.onclick = () => onCancelEdit();
    controls.append(cancelBtn);
  } else if (typeof onEditLoad === "function" && proposal.status === "pending") {
    const editBtn = node("button", "proposal-btn proposal-btn--secondary", "载入微调");
    editBtn.type = "button";
    editBtn.dataset.proposalAction = "edit";
    editBtn.onclick = () => onEditLoad({ ...proposal, suggestedBody: getActiveText() });
    controls.append(editBtn);
  }

  const rejectBtn = node("button", "proposal-btn proposal-btn--quiet", "驳回");
  rejectBtn.type = "button";
  rejectBtn.dataset.proposalAction = "reject";
  let confirmTimer;
  const resetReject = () => {
    clearTimeout(confirmTimer);
    confirmTimer = undefined;
    delete rejectBtn.dataset.confirmReject;
    rejectBtn.textContent = "驳回";
  };
  rejectBtn.addEventListener("blur", resetReject);
  rejectBtn.onclick = () => {
    if (rejectBtn.dataset.confirmReject !== "1") {
      rejectBtn.dataset.confirmReject = "1";
      rejectBtn.textContent = "确认驳回";
      statusLine.textContent = "再次点击确认驳回此提案";
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(resetReject, 4000);
      return;
    }
    resetReject();
    void runAction("reject", requestId => ({ action: "reject", rejectReason: "policy_mismatch", requestId }));
  };
  controls.append(rejectBtn);

  if (busy) {
    for (const btn of controls.querySelectorAll("button")) btn.disabled = true;
    statusLine.textContent = "正在提交…";
  }

  card.append(controls, statusLine);
  container.append(card);
}
