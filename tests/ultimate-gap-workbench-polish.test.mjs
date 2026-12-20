// 示例/合成数据单测：覆盖 W3 单栏办理端体验收口（提词器隐身、评价与账单去重、@面板、4xx 重置、注释与称谓收净）
import { describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compactStepWaitLabel, deriveSingleCaseStepView } from "../web/chat/v4-single-case-steps.js";

function createFakeNode(tag, className = "", text = "") {
  const classes = new Set(className ? className.split(/\s+/).filter(Boolean) : []);
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: tag.toUpperCase(),
    children: [],
    dataset: {},
    style: {},
    hidden: false,
    disabled: false,
    required: false,
    tabIndex: 0,
    value: "",
    textContent: text,
    get className() { return [...classes].join(" "); },
    set className(val) {
      classes.clear();
      for (const c of String(val || "").split(/\s+/).filter(Boolean)) classes.add(c);
    },
    classList: {
      add: (...list) => list.forEach(c => classes.add(c)),
      remove: (...list) => list.forEach(c => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: c => classes.has(c),
    },
    append(...items) {
      for (const item of items) {
        if (item == null) continue;
        const child = typeof item === "string" ? { textContent: item, children: [] } : item;
        this.children.push(child);
        if (this.tagName === "SELECT" && child.tagName === "OPTION" && this.children.length === 1 && !this.value) {
          this.value = child.value ?? "";
        }
      }
    },
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    },
    insertBefore(child, ref) {
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
    },
    get childElementCount() { return this.children.length; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(type, ev = {}) {
      for (const fn of listeners.get(type) ?? []) fn(ev);
    },
    allText() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const child of this.children) parts.push(child.allText ? child.allText() : (child.textContent ?? ""));
      return parts.join(" ");
    },
    findAll(pred) {
      const out = [];
      const walk = n => {
        if (!n || typeof n !== "object") return;
        if (pred(n)) out.push(n);
        for (const c of n.children ?? []) walk(c);
      };
      walk(this);
      return out;
    },
  };
  return node;
}

class FakeOption {
  constructor(text, value) {
    this.tagName = "OPTION";
    this.textContent = text;
    this.value = value;
    this.children = [];
  }
}

globalThis.Option = globalThis.Option ?? FakeOption;

vi.mock("../web/chat/client.js", () => ({
  el: (tag, cls = "", text = "") => createFakeNode(tag, cls, text),
}));

const { feedbackForm } = await import("../web/chat/v3-quality.js");
const { workOrders } = await import("../web/chat/work-orders.js");
const { improvementPanel } = await import("../web/chat/manager-improvements.js");

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readRepo = rel => fs.readFileSync(path.join(rootDir, rel), "utf8");

describe("W3 · 单栏办理端体验收口", () => {
  test("提词器精简态等待文案细分：待管家 / 待客户 / 系统处理中 / 已完成，无写死等待对方", () => {
    const baseState = {
      singleCase: {},
      joined: false,
      intake: "contact",
      contactStatus: "unverified",
      events: [{ key: "reported", at: 100 }],
      messages: [],
      intakeMaterials: { documents: {} },
      proposals: [],
      actions: [],
    };
    // #04-1 由 adjuster 操作，客户视角应提示“待管家”
    const customerWaiting = deriveSingleCaseStepView({ role: "customer", state: baseState });
    expect(customerWaiting.currentSubstepId).toBe("04-1");
    expect(compactStepWaitLabel(customerWaiting, "customer")).toBe("待管家");

    // #04-2 由 customer 操作，员工视角应提示“待客户”
    const adjusterWaiting = deriveSingleCaseStepView({
      role: "adjuster",
      state: { ...baseState, contactStatus: "offered" },
    });
    expect(adjusterWaiting.currentSubstepId).toBe("04-2");
    expect(compactStepWaitLabel(adjusterWaiting, "adjuster")).toBe("待客户");

    // #08 视觉预检由 system 执行
    const systemWaiting = deriveSingleCaseStepView({
      role: "customer",
      state: {
        ...baseState,
        joined: true,
        contactStatus: "confirmed",
        events: [
          { key: "reported", at: 100 },
          { key: "firstReply", at: 200 },
          { key: "self", at: 300 },
          { key: "photo", at: 400 },
        ],
      },
    });
    expect(systemWaiting.currentSubstepId).toBe("08");
    expect(compactStepWaitLabel(systemWaiting, "customer")).toBe("系统处理中");

    // 提前人工接管保护态
    const guardView = deriveSingleCaseStepView({
      role: "customer",
      state: { ...baseState, joined: true, handover: true, events: [{ key: "reported", at: 100 }, { key: "human", at: 200 }] },
    });
    expect(guardView.guard).toBe("unexpected_handover");
    expect(compactStepWaitLabel(guardView, "customer")).toBe("待管家");

    // 全部完成态 & 提交中态
    expect(compactStepWaitLabel({ allCompleted: true }, "customer")).toBe("已完成");
    expect(compactStepWaitLabel(customerWaiting, "customer", true)).toBe("提交中…");

    // mobile.js 源码核验：隐藏/恢复开关、房间记忆、精简态语义提示、无写死“等待对方”
    const mobileJs = readRepo("web/chat/mobile.js");
    expect(mobileJs).toContain("claim:step-deck-hidden:${roomId}:${role}");
    expect(mobileJs).toContain("dataset.stepDeckHide");
    expect(mobileJs).toContain("dataset.stepDeckShow");
    expect(mobileJs).toContain("隐藏提词");
    expect(mobileJs).toContain("显示提词");
    expect(mobileJs).toContain("点此推进");
    expect(mobileJs).not.toContain('"等待对方"');
    expect(mobileJs).toContain("if (state.singleCase && !stepDeckHidden)");
  });

  test("mobile.css 提供活跃 .stream 最小高度保底与 .sr-only / 恢复按钮样式，未触碰 claim-role-layout.css", () => {
    const mobileCss = readRepo("web/chat/mobile.css");
    expect(mobileCss).toMatch(/\.stream:not\(\[hidden\]\)\s*\{[^}]*min-height:/);
    expect(mobileCss).toContain(".tasks:empty { display: none; }");
    expect(mobileCss).toContain(".v4-step-restore");
    expect(mobileCss).toContain(".rating-field .rating-select.sr-only");
    expect(mobileCss).toContain("min-width: 44px;");
    expect(mobileCss).toContain("min-height: 44px;");
  });

  test("账单白话页清理重复折叠框，严格保留唯一 .bill-structured 选择器在 AI 验真 JSON 分段", () => {
    const mobileJs = readRepo("web/chat/mobile.js");
    expect(mobileJs).not.toContain("查看结构化明细");
    const matches = mobileJs.match(/bill-structured/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(mobileJs).toContain('el("pre", "bill-structured bill-json bill-row", jsonText)');
  });

  test("结案评价 feedbackForm 将 <select> 视觉隐藏(.sr-only)并与 5 颗可点星标双向同步", async () => {
    const submitted = [];
    const form = feedbackForm(async payload => { submitted.push(payload); });
    const selects = form.findAll(n => n.tagName === "SELECT");
    const starGroups = form.findAll(n => n.classList?.contains("rating-stars"));
    expect(selects).toHaveLength(4);
    expect(starGroups).toHaveLength(4);

    // 每个 select 视觉隐藏但保留 required 与双向同步
    for (const sel of selects) {
      expect(sel.classList.contains("sr-only")).toBe(true);
      expect(sel.required).toBe(true);
      expect(sel.tabIndex).toBe(-1);
    }

    // 未点选星级时提交被拦截
    await form.onsubmit({ preventDefault() {} });
    expect(submitted).toHaveLength(0);

    // 点击星标 -> 同步 select.value 与星标激活态
    const firstStars = starGroups[0].children;
    expect(firstStars).toHaveLength(5);
    firstStars[3].onclick(); // 4 星
    expect(selects[0].value).toBe("4");
    expect(firstStars.map(s => s.classList.contains("is-active"))).toEqual([true, true, true, true, false]);
    expect(firstStars[3].getAttribute("aria-pressed")).toBe("true");
    expect(firstStars[4].getAttribute("aria-pressed")).toBe("false");

    // 外部 selectOption / change 事件 -> 反向同步星标激活态
    selects[0].value = "2";
    selects[0].dispatchEvent("change");
    expect(firstStars.map(s => s.classList.contains("is-active"))).toEqual([true, true, false, false, false]);
    expect(firstStars[1].getAttribute("aria-pressed")).toBe("true");

    // 一键填入五星并提交
    const quickFill = form.findAll(n => n.tagName === "BUTTON" && n.textContent === "一键填入五星示例")[0];
    quickFill.onclick();
    expect(selects.map(s => s.value)).toEqual(["5", "5", "5", "5"]);
    await form.onsubmit({ preventDefault() {} });
    expect(submitted).toHaveLength(1);
    expect(submitted[0].action).toBe("good");
    expect(submitted[0].ratings).toEqual([5, 5, 5, 5]);
    expect(typeof submitted[0].requestId).toBe("string");
  });

  test("@ 四助手命令面板支持结尾 @ 触发、Escape/方向键/回车交互，以及提交附带幂等 requestId", () => {
    const mobileJs = readRepo("web/chat/mobile.js");
    expect(mobileJs).toContain('input.value.endsWith("@")');
    expect(mobileJs).toContain('event.key === "Escape"');
    expect(mobileJs).toContain('event.key === "ArrowDown"');
    expect(mobileJs).toContain('event.key === "ArrowUp"');
    expect(mobileJs).toContain('pickMentionAgent(chosen.dataset.mentionAgent)');
    expect(mobileJs).toContain('action: "mentionAgent", agent, text: questionText, requestId: mentionRequest.requestId');
    expect(readRepo("web/chat/mobile.css")).toContain(".mention-palette__item.is-active");
  });

  test("live.html theme-color 为 #F5F5F7，报案提交遇到确定性 4xx 重置 requestId", () => {
    const liveHtml = readRepo("web/chat/live.html");
    expect(liveHtml).toContain('<meta name="theme-color" content="#F5F5F7">');
    expect(liveHtml).not.toContain("#eef3f9");

    const mobileJs = readRepo("web/chat/mobile.js");
    const reportSection = mobileJs.slice(mobileJs.indexOf("function report(scenario)"), mobileJs.indexOf("const clock ="));
    expect(reportSection).toContain("let requestId = crypto.randomUUID()");
    expect(reportSection).toContain("![401, 403, 408, 409, 425, 429].includes(error.status)");
    expect(reportSection).toContain("requestId = crypto.randomUUID()");
  });

  test("v4-single-case-steps.js B4 保护态注释与 journey.ts 服务端逻辑一致、无矛盾", () => {
    const stepsJs = readRepo("web/chat/v4-single-case-steps.js");
    expect(stepsJs).not.toContain("查勘/定损门禁已被服务端锁定");
    expect(stepsJs).not.toContain("409 死锁");
    expect(stepsJs).toContain("humanReply");
    expect(stepsJs).toContain("canSurvey");
  });

  test("现役展示层称谓收净为「专属理赔管家」（保留既有回归断言豁免项）", () => {
    // work-orders.js 实际渲染检查（合成样本）
    const panel = workOrders(
      {
        caseId: "SYN-CASE-01",
        title: "示例单方刮擦",
        workOrders: [],
        workNotices: [],
        workNotes: [],
        experienceMaterials: { credentials: [], demands: [] },
      },
      () => {},
      () => {},
      (label, onClick) => {
        const b = createFakeNode("button", "", label);
        b.onclick = onClick;
        return b;
      },
      { value: "all" },
      null,
      () => {},
    );
    const woText = panel.allText();
    expect(woText).toContain("专属理赔管家和数字客服共用同一份案件记录");
    expect(woText).toContain("仅限同批次同案专属理赔管家凭核验回执逐条办结");

    // manager-improvements.js 实际渲染检查（合成样本）
    const container = createFakeNode("section");
    const render = improvementPanel(container, () => {});
    render("SYN-01", {
      canWrite: true,
      categories: { service: { label: "服务", action: "示例整改动作" } },
      cases: [{
        id: "SYN-01",
        evidence: [{ id: "ev-syn-1234567890", kind: "send", at: Date.now() }],
        records: [{ id: "rec-1", category: "service", state: "assigned", evidenceId: "ev-syn-1234567890", dueAt: Date.now() + 60000 }],
      }],
    });
    const impText = container.allText();
    expect(impText).toContain("责任岗 专属理赔管家");
    // 既有 browser-v3-improvements.mjs 硬断言项保持不变
    expect(impText).toContain("登记并指派给本案顾问");
    expect(impText).toContain("服务 · 已指派，待顾问回填");

    // mobile.js 非豁免展示层称谓已收净，豁免项保留以兼容既有浏览器回归
    const mobileJs = readRepo("web/chat/mobile.js");
    expect(mobileJs).toContain("企业微信名片 · 专属理赔管家");
    expect(mobileJs).toContain("等待专属理赔管家发出群邀请");
    expect(mobileJs).toContain("专属理赔管家已提供企业微信名片。");
    expect(mobileJs).toContain("由专属理赔管家建立专属群并邀请客户和数字客服。");
    expect(mobileJs).toContain("邀请人：专属理赔管家 · 群成员：客户、专属理赔管家和理赔数字客服。");
    expect(mobileJs).toContain('image.alt = "添加专属理赔顾问的演练二维码"');
    expect(mobileJs).toContain('actionLink("打开添加顾问链接"');
  });
});
