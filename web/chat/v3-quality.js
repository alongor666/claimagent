import { el } from "./client.js";

const dimensions = ["关怀", "掌控感", "速度", "便捷"];
const has = (s, key) => s.events.find(e => e.key === key);
const time = ms => (ms / 1000).toFixed(1) + " 秒";
const p95 = list => list.length ? time([...list].sort((a, b) => a - b)[Math.ceil(list.length * .95) - 1]) : "暂无样本";
const ratio = (a, b) => b ? a + " / " + b + " · " + (100 * a / b).toFixed(1) + "%" : "暂无样本";

export function measureCases(cases, now = Date.now()) {
  const turns = cases.flatMap(s => {
    const request = has(s, "human");
    if (!request) return [];
    const claim = has(s, "humanClaim"), reply = has(s, "humanReply");
    const assisted = [request, claim, reply].some(e => e?.simulatedBy);
    const ms = (reply?.at ?? now) - request.at;
    return [{ s, request, claim, reply, ms, assisted }];
  });
  const due = turns.flatMap(({ s, request, claim, reply }) => [30, 60, 120].flatMap(seconds => {
    const stop = seconds === 30 ? claim : reply;
    const at = request.at + seconds * 1000;
    if (now < at || stop && stop.at <= at) return [];
    const step = s.escalations.find(e => e.seconds === seconds);
    return [{ at, delivered: step?.at }];
  }));
  const genuine = turns.filter(t => !t.assisted && !t.s.standIn);
  const resolved = genuine.filter(t => t.reply);
  const duePromises = cases.flatMap(s => s.promises ?? []).filter(p => p.sentAt != null || p.dueAt <= now);
  const reviewed = cases.filter(s => has(s, "good") || has(s, "low"));
  const rephotos = cases.filter(s => has(s, "rephoto"));
  const samples = cases.flatMap(s => s.answerStats.samples ?? []);
  const ratings = cases.flatMap(s => s.ratings ? [s.ratings] : []);
  return {
    turns,
    scores: dimensions.map((name, i) => [name, ratings.length
      ? (ratings.reduce((n, row) => n + row[i], 0) / ratings.length).toFixed(2) + " / 5 · " + ratings.length + " 份"
      : "暂无评分"]),
    metrics: [
      ["入群仍等顾问首回", cases.filter(s => has(s, "joined") && !has(s, "firstReply")).length + " 个群"],
      ["转人工等待有效回复", turns.filter(t => !t.reply).length + " 个群"],
      ["未关闭的回访问题", cases.filter(s => s.feedback && s.feedback !== "closed").length + " 件"],
      ["60 秒内有效回复 · 无代演", ratio(resolved.filter(t => t.ms <= 60000).length,
        genuine.filter(t => t.reply || t.ms >= 60000).length)],
      ["有效回复用时 · 第 95 百分位", p95(resolved.map(t => t.ms)) + " · " + resolved.length + " 件"],
      ["交接升级及时率 · 允许 1 秒巡检间隔", ratio(due.filter(d => d.delivered >= d.at && d.delivered <= d.at + 1000).length, due.length)],
      ["按约主动反馈", ratio(duePromises.filter(p => p.sentAt <= p.dueAt).length, duePromises.length)],
      ["补拍案件 / 已交照片", ratio(rephotos.length, cases.filter(s => has(s, "photo")).length)],
      ["自愿评分 / 已回访", ratio(ratings.length, reviewed.length)],
      ["知识处理用时 · 第 95 百分位", p95(samples.map(q => q.elapsedMs)) + " · " + samples.length + " 次"],
      ["知识答复 · 已发送 / 岗位草稿 / 降级 / 过期", ["delivered", "draft", "fallback", "expired"].map(
        key => cases.reduce((total, s) => total + s.answerStats[key], 0)).join(" / ")],
    ],
  };
}

export function qualityView(cases, asOf, select, extras = {}) {
  const view = el("div", "sheet-content kit");
  const { metrics, scores, turns } = measureCases(cases, asOf);
  view.append(
    el("small", "", "合成演练 · 当前获授权的 " + cases.length + " 起案件 · 截至 " + new Date(asOf).toLocaleTimeString("zh-CN")),
    el("p", "", "实时时钟从请求开始计算。未满 60 秒的待回复不进入达标率，超时仍未回复计为未达标。代演独立标注。"),
  );
  if (extras.ledgerNode) view.append(extras.ledgerNode);
  for (const [title, rows] of [["服务跟进", metrics], ["客户自愿评分", scores]]) {
    view.append(el("strong", "", title));
    const list = el("dl");
    for (const [label, value] of rows) list.append(el("dt", "", label), el("dd", "", value));
    view.append(list);
  }
  view.append(el("strong", "", "逐案核对 · 点击进入服务群"));
  for (const s of cases) {
    const turn = turns.find(t => t.s === s);
    const button = el("button", "btn btn--secondary", s.packId + " · " + s.title + " ›");
    button.onclick = () => select(s.roomId);
    view.append(button);
    if (turn) view.append(el("small", "", (turn.assisted ? "有代演 · " : "") + (turn.reply ? "已回应" : turn.claim ? "已认领" : "未认领") + " · " + time(turn.ms)));
    for (const p of s.promises ?? []) view.append(el("small", "",
      "约定反馈 " + new Date(p.dueAt).toLocaleTimeString("zh-CN") + " · " +
      (p.sentAt ? p.sentAt <= p.dueAt ? "按时反馈" : "逾期补发" : p.dueAt <= asOf ? "已到期" : "待反馈")));
    if (s.ratings) view.append(el("small", "", dimensions.join(" / ") + "　" + s.ratings.join(" / ")));
    for (const step of s.escalations) view.append(el("p", "flag", step.seconds + " 秒 · 已提醒" + step.target + " · " + new Date(step.at).toLocaleTimeString("zh-CN")));
  }
  return view;
}

export function feedbackForm(submit) {
  const form = el("form", "sheet-content kit");
  form.append(el("p", "", "自愿评价 · 每项 1 至 5 星。任一项低于 3 星将创建回访待办。"));
  const quickFill = el("button", "btn btn--secondary", "一键填入五星示例");
  quickFill.type = "button";
  const setters = [];
  const inputs = dimensions.map(text => {
    const field = el("div", "rating-field");
    const label = el("label", "", text);
    const select = el("select", "rating-select sr-only");
    select.required = true;
    select.tabIndex = -1;
    select.setAttribute("aria-label", text + "评分");
    select.append(new Option("请选择", ""));
    for (let i = 5; i > 0; i--) select.append(new Option("★".repeat(i) + "　" + i + " 星", String(i)));
    const stars = el("div", "rating-stars");
    stars.setAttribute("role", "group");
    stars.setAttribute("aria-label", text + "星级选择");
    const buttons = [1, 2, 3, 4, 5].map(score => {
      const star = el("button", "rating-star", "★");
      star.type = "button";
      star.dataset.score = String(score);
      star.setAttribute("aria-label", `${text} ${score} 星`);
      star.setAttribute("aria-pressed", "false");
      star.onclick = () => {
        select.value = String(score);
        sync(score);
      };
      stars.append(star);
      return star;
    });
    const sync = value => {
      const num = Number(value) || 0;
      buttons.forEach((btn, idx) => {
        const active = idx < num;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(idx + 1 === num));
      });
    };
    select.addEventListener("change", () => sync(select.value));
    setters.push(score => {
      select.value = String(score);
      sync(score);
    });
    label.append(select);
    field.append(label, stars);
    form.append(field);
    return select;
  });
  quickFill.onclick = () => setters.forEach(set => set(5));
  form.insertBefore(quickFill, form.children[1]);
  const note = el("textarea");
  note.placeholder = "还有哪些问题需要专属理赔管家跟进？选填，仅用合成信息";
  note.maxLength = 500;
  note.setAttribute("aria-label", "待跟进事项");
  const send = el("button", "btn btn--primary", "提交评价");
  const status = el("small");
  form.append(note, send, status);
  const requestId = crypto.randomUUID();
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    const ratings = inputs.map(input => Number(input.value));
    if (ratings.some(score => !score)) {
      status.textContent = "请为四项体验分别点选星级。";
      return;
    }
    const issues = dimensions.filter((_, i) => ratings[i] <= 2);
    const low = issues.length || note.value.trim();
    send.disabled = true;
    try {
      await submit({
        action: low ? "low" : "good",
        ratings,
        requestId,
        note: note.value.trim() || (low ? "请专属理赔管家跟进以下低分项目：" + issues.join("、") : ""),
      });
    } catch (error) { status.textContent = error.message; send.disabled = false; }
  };
  return form;
}
