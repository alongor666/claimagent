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
};

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

/**
 * 共享 L2 协同提案秒批条（ADR 0016 / 0017 / 0018）：
 * 零壳依赖，同时挂载到演练页 v3.html、生产企微侧边栏 wecom-sidebar.html 与桌面统筹台 workbench.html。
 */
export function renderProposalBar(container, options) {
  const {
    proposal,
    deliveryMode = "direct",
    allowSimulatedCallback = false,
    allowPrefill = false,
    onCopy,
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
  head.append(
    node("span", "proposal-bar__badge", LEVEL_LABEL[proposal.hitlLevel] ?? "协同提案"),
    node("span", "proposal-bar__category", CATEGORY_LABEL[proposal.category] ?? proposal.category),
    proposal.status === "awaiting_callback"
      ? node("span", "proposal-bar__pending", "已回填 · 等待企微入群回调确认")
      : node("span", "proposal-bar__trace", "依据可溯源"),
  );

  const summary = node("p", "proposal-bar__summary", proposal.intentSummary);
  const body = node("blockquote", "proposal-bar__body", proposal.suggestedBody);
  card.append(head, summary, body);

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

  let busy = Boolean(externalBusy);
  async function runAction(payload, triggerBtn) {
    if (busy) return;
    busy = true;
    const allButtons = [...controls.querySelectorAll("button")];
    allButtons.forEach((b) => { b.disabled = true; });
    statusLine.textContent = "正在提交…";
    try {
      await onResolve(proposal, payload);
    } catch (error) {
      const isStale = error?.code === "PROPOSAL_STALE" || error?.status === 409;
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
    prefillBtn.onclick = () => runAction({ action: "prefill", requestId: crypto.randomUUID() }, prefillBtn);
    controls.append(prefillBtn);
  } else if (proposal.status === "awaiting_callback") {
    if (allowSimulatedCallback) {
      const confirmBtn = node("button", "proposal-btn proposal-btn--primary", "确认演练回执");
      confirmBtn.type = "button";
      confirmBtn.onclick = () => runAction({ action: "confirm_callback", externalMessageId: crypto.randomUUID(), requestId: crypto.randomUUID() }, confirmBtn);
      controls.append(confirmBtn);
    } else {
      controls.append(node("small", "proposal-bar__pending", "已回填至企微输入框，等待企业微信入群回调确认后自动落库"));
    }
  } else {
    const approveBtn = node("button", "proposal-btn proposal-btn--primary", "一键发送并执行");
    approveBtn.type = "button";
    approveBtn.dataset.proposalAction = "approve";
    approveBtn.onclick = () => runAction({ action: "approve", requestId: crypto.randomUUID() }, approveBtn);
    controls.append(approveBtn);
  }

  if (allowPrefill && deliveryMode === "direct" && proposal.status === "pending") {
    const prefill = node("button", "proposal-btn proposal-btn--secondary", "回填并等待回执");
    prefill.type = "button";
    prefill.onclick = () => runAction({ action: "prefill", requestId: crypto.randomUUID() }, prefill);
    controls.append(prefill);
  }
  if (typeof onCopy === "function") {
    const copy = node("button", "proposal-btn proposal-btn--quiet", "复制建议");
    copy.type = "button";
    copy.onclick = () => onCopy(proposal.suggestedBody);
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
    editBtn.onclick = () => onEditLoad(proposal);
    controls.append(editBtn);
  }

  const rejectBtn = node("button", "proposal-btn proposal-btn--quiet", "驳回");
  rejectBtn.type = "button";
  rejectBtn.dataset.proposalAction = "reject";
  rejectBtn.onclick = () => runAction({ action: "reject", rejectReason: "policy_mismatch", requestId: crypto.randomUUID() }, rejectBtn);
  controls.append(rejectBtn);

  if (busy) {
    for (const btn of controls.querySelectorAll("button")) btn.disabled = true;
    statusLine.textContent = "正在提交…";
  }

  card.append(controls, statusLine);
  container.append(card);
}
