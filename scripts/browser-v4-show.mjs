// 本机合成授权、三个独立会话与真实项目服务。不会调用生产或外部业务系统。
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";
import { scenes } from "../web/chat/v3-show-scenes.js";
import { walkthrough } from "../web/chat/v3-show-extension.js";
import { v4Anchors, v4AudioFile, v4Duration, v4Narration, v4SourceDuration } from "../web/chat/v4-show-media.js";

const vision = process.env.V4_VISION_DEMO === "1";
const app = await fixture({ experience: true, vision, liveStage: true });
const liveOnly = process.env.V4_LIVE_ONLY === "1";
const playbackOnly = !liveOnly && process.env.V4_PLAYBACK_ONLY === "1";
let browser;
const path = app.base + "v4-show.html";
const origin = new URL(app.base).origin;
const isLive = url => url.pathname.includes("/api/v4/live-stage/");
const isCurrentUser = url => url.origin === origin && url.pathname === "/api/auth/me" && !url.search;
const isHealth = url => url.origin === origin && url.pathname === new URL("api/health", app.base).pathname && !url.search;
const isSingleHealth = url => url.origin === origin && url.pathname.endsWith("/claimagent-v4-single/api/health") && !url.search;
const isInjuryHealth = url => url.origin === origin && url.pathname.endsWith("/claimagent-v4-injury/api/health") && !url.search;
const isCapabilities = url => url.origin === origin && url.pathname === new URL("api/v3/quality", app.base).pathname && url.search === "?view=capabilities";
const isSnapshot = url => url.pathname.endsWith("/api/v4/live-stage/snapshot");
const errors = [];
const viewport = { width: 430, height: 844 };
const result = page => page.locator(".claim-live-grid");
const pane = (page, role) => result(page).locator('[data-pane="' + role + '"]');
const snapshotStatus = page => page.locator(".claim-live-status");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const waitText = (locator, expected) => locator.getByText(expected, { exact: true }).waitFor({ timeout: 8000 });
const headings = ["开发过程", "理赔演练", "开发复盘", "制作彩蛋"];

async function desktopLayout(page) {
  const toggle = page.locator(".claim-live-toggle");
  const chrome = page.locator(".claim-live-chrome");
  await page.locator(".seat-identity").getByText("当前登录 · 合成观察员", { exact: true }).waitFor();
  await page.locator(".seat-identity").getByText(/超管只读观察席/).waitFor();
  for (const size of [
    { width: 1280, height: 654 }, { width: 1280, height: 720 },
    { width: 1440, height: 900 }, { width: 1920, height: 1080 },
    { width: 1024, height: 576 },
  ]) {
    await page.setViewportSize(size);
    assert.equal(await chrome.isVisible(), false, "三端展示时顶部自动隐藏");
    assert.equal(await toggle.isVisible(), true, "保留浮窗折叠按钮");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    const { columns, identityBox, toggleBox, shellTopbarH, documentWidth, documentHeight } = await page.locator(".claim-live-mirror").evaluate(root => {
      const rectangle = node => node.getBoundingClientRect().toJSON();
      const isCodex = document.body.classList.contains("has-codex-shell");
      const topbarH = isCodex
        ? (parseFloat(getComputedStyle(document.body).getPropertyValue("--ca-shell-topbar-h")) || 36)
        : 0;
      return {
        columns: [...root.querySelectorAll(".claim-live-grid [data-pane]")].map(column => ({
          box: rectangle(column), role: column.dataset.pane,
          actions: [...column.querySelectorAll(".claim-frame-actions button:not([hidden])")].map(rectangle),
        })),
        identityBox: rectangle(root.querySelector(".seat-identity")),
        toggleBox: rectangle(root.querySelector(".claim-live-toggle")),
        shellTopbarH: topbarH,
        documentWidth: document.documentElement.scrollWidth,
        documentHeight: document.documentElement.scrollHeight,
      };
    });
    assert.deepEqual(columns.map(column => column.role), ["customer", "desk", "manager"], "三栏业务顺序一致");
    const [client, staff, observer] = columns.map(column => column.box);
    const contained = (inner, outer) => inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1 &&
      inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
    assert.ok(documentWidth <= size.width + 1 && documentHeight <= size.height + 1);
    assert.ok(toggleBox.top >= shellTopbarH - 1 && toggleBox.bottom <= client.top + 1 && toggleBox.right <= size.width - 28, "折叠按钮留在顶部留白处且不遮挡三栏");
    assert.ok(identityBox.height > 0 && identityBox.top >= shellTopbarH - 1 && identityBox.bottom <= client.top + 1 && identityBox.right < toggleBox.left,
      "观察人身份完整留在投屏顶部，不遮挡控制按钮或三栏");
    for (const { box: panel, role, actions } of columns) {
      assert.ok(Math.abs(panel.width - (size.width - 120) / 3) <= 1 &&
        Math.abs(panel.height - (size.height - shellTopbarH - 60)) <= 1,
        `${size.width}×${size.height} ${role} 栏实测 ${panel.width}×${panel.height}，顶部 ${panel.top}，底部 ${panel.bottom}`);
      assert.ok(Math.abs(panel.width - client.width) <= 1 &&
        Math.abs(panel.top - client.top) <= 1 && Math.abs(panel.bottom - client.bottom) <= 1, "三栏等宽且上下对齐");
      assert.ok(Math.abs(panel.top - (shellTopbarH + 30)) <= 1 && Math.abs(size.height - panel.bottom - 30) <= 1, "三栏上下均留 30px 全屏展示");
      assert.ok(actions.length && actions.every(action => contained(action, panel)),
        `${size.width}×${size.height} ${role} 栏的底部操作留在框内`);
    }
    const gaps = [client.left, staff.left - client.right, observer.left - staff.right, size.width - observer.right];
    assert.ok(gaps.every(gap => Math.abs(gap - 30) <= 1), "两侧和栏间均为 30px");

    await toggle.click();
    assert.equal(await chrome.isVisible(), true);
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const expanded = await page.locator(".claim-live-mirror").evaluate(root => {
      const rectangle = node => node.getBoundingClientRect().toJSON();
      const title = root.querySelector(".claim-live-case");
      const textRange = document.createRange();
      textRange.selectNodeContents(title);
      return {
        chrome: rectangle(root.querySelector(".claim-live-chrome")),
        toggleBox: rectangle(root.querySelector(".claim-live-toggle")),
        heading: rectangle(title),
        toolbar: rectangle(root.querySelector(".claim-live-toolbar")),
        textLines: [...textRange.getClientRects()].map(rect => rect.toJSON()),
      };
    });
    assert.ok(expanded.toggleBox.bottom <= expanded.chrome.top + 1 &&
      expanded.heading.right <= expanded.toolbar.left + 1 &&
      expanded.textLines.length && expanded.textLines.every(line => contained(line, expanded.heading)),
    "展开浮窗内案标完整显示并与控件及折叠按钮分开");
    await toggle.click();
    assert.equal(await chrome.isVisible(), false);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function handsetLayout() {
  const page = await open(app.liveStageLogin, { width: 390, height: 844 });
  try {
    for (const size of [{ width: 390, height: 844 }, { width: 932, height: 430 }]) {
      await page.setViewportSize(size);
      await page.goto(app.base + "v4-live-stage.html");
      await choose(page);
      await result(page).waitFor();
      const toggle = page.locator(".claim-live-toggle");
      const chrome = page.locator(".claim-live-chrome");
      assert.equal(await chrome.isVisible(), false, "手机展示时顶部自动隐藏");
      assert.equal(await toggle.isVisible(), true, "手机保留浮窗折叠按钮");
      const picker = page.getByRole("group", { name: "切换展示端" });
      for (const [role, label] of [["customer", "客户端"], ["desk", "员工端"], ["manager", "管理端"]]) {
        await button(picker, label).click();
        assert.equal(await button(picker, label).getAttribute("aria-pressed"), "true");
        assert.equal(await result(page).locator(".claim-frame:visible").count(), 1);
        const box = await pane(page, role).boundingBox();
        const toggleBox = await toggle.boundingBox();
        assert.equal(box.width, size.width);
        assert.ok(toggleBox.y + toggleBox.height <= box.y + 1, "手机折叠按钮与切换栏同列不遮挡内容");
        assert.ok(Math.abs(box.y + box.height - size.height) <= 1, "单栏填满手机浏览器剩余高度");
      }
      await toggle.click();
      assert.equal(await chrome.isVisible(), true);
      await toggle.click();
      assert.equal(await chrome.isVisible(), false);
    }
  } finally {
    await page.close();
  }
}

async function standaloneRoleLayout() {
  for (const [seat, entry, selector] of [
    ["c02", "live.html", ".claim-live-shell"],
    ["a02", "v3.html", ".claim-role-shell"],
    ["manager", "manager.html", ".claim-manager-page > .claim-frame"],
  ]) {
    const page = await open(seat);
    try {
      await page.goto(app.base + entry);
      for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(size);
        const metrics = await page.evaluate(() => {
          const isCodex = document.body.classList.contains("has-codex-shell");
          const cs = getComputedStyle(document.body);
          return {
            isCodex,
            sidebarW: isCodex ? (parseFloat(cs.getPropertyValue("--ca-shell-sidebar-w")) || 0) : 0,
            topbarH: isCodex ? (parseFloat(cs.getPropertyValue("--ca-shell-topbar-h")) || 0) : 0,
            sw: document.documentElement.scrollWidth,
            iw: window.innerWidth,
          };
        });
        const box = await page.locator(selector).boundingBox();
        const desktop = size.width > 900;
        assert.ok(metrics.sw <= metrics.iw + 1, `${entry} ${size.width}×${size.height} 不得横向溢出`);
        if (metrics.isCodex) {
          if (desktop) {
            const availW = size.width - metrics.sidebarW;
            const expectedW = entry === "manager.html" ? Math.min(440, availW - 32) : (size.width - 120) / 3;
            assert.ok(Math.abs(box.width - expectedW) <= 2, `${entry} width=${box.width} expected=${expectedW}`);
            assert.ok(box.x >= metrics.sidebarW - 1 && box.y >= metrics.topbarH - 1 &&
              box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1,
            `${entry} 须位于应用壳内容区内: ${JSON.stringify({ box, metrics })}`);
            assert.ok(Math.abs((box.x - metrics.sidebarW) + (box.x + box.width) - size.width) <= 2, `${entry} 在工作区水平居中`);
          } else {
            assert.ok(Math.abs(box.width - size.width) <= 1);
            assert.ok(Math.abs(box.y - metrics.topbarH) <= 1);
            assert.ok(Math.abs(box.height - (size.height - metrics.topbarH)) <= 1);
          }
        } else {
          assert.ok(Math.abs(box.width - (desktop ? (size.width - 120) / 3 : size.width)) <= 1);
          assert.ok(Math.abs(box.height - (desktop ? size.height - 60 : size.height)) <= 1);
          assert.ok(Math.abs(2 * box.x + box.width - size.width) <= 1 &&
            Math.abs(2 * box.y + box.height - size.height) <= 1, "独立角色页居中");
        }
      }
    } finally {
      await page.close();
    }
  }
}

async function open(who, size, base = app.base) {
  const page = await browser.newPage({
    viewport: size ?? { width: 1440, height: 900 },
    isMobile: Boolean(size),
    hasTouch: Boolean(size),
  });
  page.setDefaultTimeout(12_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const createOscillator = AudioContext.prototype.createOscillator;
    window.keyTaps = 0;
    AudioContext.prototype.createOscillator = function () {
      window.keyTaps++;
      return createOscillator.call(this);
    };
  });
  if (who === app.liveStageLogin) {
    await page.route(isCurrentUser, route => route.fulfill({ json: {
      success: true,
      data: { displayName: "合成观察员", tokenType: "session", mustChangePassword: false },
    } }));
  }
  if (who) await page.context().addCookies([{ name: "demoSeat", value: who, url: base }]);
  return page;
}
const move = (page, seconds) => page.locator("#seek").evaluate((node, value) => {
  node.value = String(value);
  node.dispatchEvent(new Event("input"));
}, seconds);
const assetWait = page => page.waitForFunction(() => (
  document.querySelector("#status").textContent === "录制配音 · 1× 原速"
));
const choose = async (page, group = "02", session = app.liveStageSession) => {
  await page.locator(".claim-live-session").selectOption(session);
  await page.locator(".claim-live-pack").selectOption(group);
  await button(page, "确认同案并展示").click();
};
const expectCleared = async page => {
  await result(page).waitFor({ state: "hidden" });
  assert.equal(await result(page).locator("[data-message-id],[data-event],img").count(), 0);
};
const proxyHeaders = route => ({ ...route.request().headers(), "x-claim-platform-mode": "regular" });
const withProxy = route => route.continue({ headers: proxyHeaders(route) });

async function stopBeforeReport() {
  const rehearsal = await fixture({ liveStage: true, singleCaseRehearsal: true });
  const longBase = new URL("/demos/claimagent/chat/", rehearsal.base).href;
  const pages = [];
  const observers = [];
  try {
    for (const [base, entry] of [[rehearsal.base, "v4-live-stage.html"], [longBase, "v4-show.html"]]) {
      const observer = await open(rehearsal.liveStageLogin, undefined, base);
      pages.push(observer);
      observers.push(observer);
      await observer.goto(base + entry);
      if (entry === "v4-show.html") await button(observer, "进入现场互动").click();
      await choose(observer, "02", rehearsal.liveStageSession);
      await waitText(snapshotStatus(observer), "已验权 · 等待客户提交合成报案");
      await expectCleared(observer);
      await button(observer, "停止展示").click({ timeout: 3000 });
      await waitText(snapshotStatus(observer), "已停止展示");
      assert.equal(await button(observer, "停止展示").isVisible(), false);
    }

    const customer = await open("c02", viewport, rehearsal.base);
    pages.push(customer);
    await customer.goto(rehearsal.base + "v3.html");
    await customer.getByRole("checkbox", { name: /确认现场安全/ }).check();
    const submitted = customer.waitForResponse(response =>
      response.url().endsWith("/single-case/report") && response.request().method() === "POST");
    await button(customer, "提交合成报案").click();
    const response = await submitted;
    assert.equal(response.status(), 201);
    const { caseId } = await response.json();
    // Stop must leave no background polling after the customer publishes the report.
    await Promise.all(observers.map(observer => assert.rejects(
      observer.waitForRequest(request => isSnapshot(new URL(request.url())), { timeout: 2500 }),
      { name: "TimeoutError" },
    )));
    for (const observer of observers) {
      await expectCleared(observer);
      await choose(observer, "02", rehearsal.liveStageSession);
      await result(observer).waitFor();
      await observer.locator(".claim-live-toggle").click();
      await observer.locator(".claim-live-case").filter({ hasText: caseId }).waitFor();
      await observer.locator(".claim-live-toggle").click();
    }
    console.log("待报案时两挂载均可停止。实际提交后未重新轮询，重新确认才显示同案。");
  } finally {
    await Promise.all(pages.map(page => page.close()));
    await rehearsal.stop();
  }
}

async function retryStageCatalog() {
  const rehearsal = await fixture({ liveStage: true, singleCaseRehearsal: true });
  const longBase = new URL("/demos/claimagent/chat/", rehearsal.base).href;
  try {
    for (const [base, entry] of [[rehearsal.base, "v4-live-stage.html"], [longBase, "v4-show.html"]]) {
      const observer = await open(rehearsal.liveStageLogin, undefined, base);
      const retry = button(observer, "重新读取场次");
      const connect = button(observer, "确认同案并展示");
      const catalog = base + "api/v4/live-stage/sessions";
      const loginTarget = base + "synthetic-login-redirect";
      let reads = 0;
      let snapshots = 0;
      let loginRequests = 0;
      let release;
      const hold = new Promise(resolve => { release = resolve; });
      try {
        observer.on("request", request => {
          if (isSnapshot(new URL(request.url()))) snapshots++;
          if (request.url() === loginTarget) loginRequests++;
        });
        await observer.route(catalog, async route => {
          reads++;
          if (reads === 1) return route.fulfill({ status: 503, json: { error: "合成网络故障" } });
          if (reads === 2) await hold;
          if (reads === 4) return route.fulfill({ status: 302, headers: { location: loginTarget } });
          return route.continue();
        });
        await observer.goto(base + entry);
        if (entry === "v4-show.html") await button(observer, "进入现场互动").click();
        await waitText(snapshotStatus(observer), "场次目录暂时不可用，请重新读取。");
        assert.equal(await connect.isDisabled(), true);
        assert.equal(snapshots, 0);

        rehearsal.revokeLiveStage();
        const denied = observer.waitForResponse(response => response.url() === catalog && response.status() === 403);
        await retry.focus();
        await observer.keyboard.press("Enter");
        await waitText(snapshotStatus(observer), "正在核验场次访问权限…");
        assert.equal(await retry.isDisabled(), true);
        assert.equal(await retry.evaluate(node => node === document.activeElement), true);
        await retry.evaluate(button => button.click());
        release();
        await denied;
        await waitText(snapshotStatus(observer), "当前会话没有项目超管权限，请核对后重新读取场次。");
        assert.equal(reads, 2, "等待期间不得重复读取目录");
        assert.equal(await connect.isDisabled(), true);
        assert.equal(await retry.evaluate(node => node === document.activeElement), true);
        assert.equal(snapshots, 0);
        await expectCleared(observer);

        rehearsal.restoreLiveStage();
        await observer.context().clearCookies();
        await observer.keyboard.press("Enter");
        await waitText(snapshotStatus(observer), "平台登录失效，请登录后重新读取场次。");
        assert.equal(await connect.isDisabled(), true);
        assert.equal(snapshots, 0);
        await observer.context().addCookies([{ name: "demoSeat", value: rehearsal.liveStageLogin, url: base }]);
        // Chromium exposes a manually handled redirect to fetch as an opaque response.
        const redirected = observer.waitForRequest(request => request.url() === catalog);
        await observer.keyboard.press("Enter");
        await redirected;
        await waitText(snapshotStatus(observer), "平台登录失效，请登录后重新读取场次。");
        assert.equal(reads, 4);
        assert.equal(await retry.evaluate(node => node === document.activeElement), true);
        assert.equal(await connect.isDisabled(), true);
        assert.equal(loginRequests, 0, "目录登录重定向不得请求跳转地址");
        assert.equal(snapshots, 0);
        await observer.keyboard.press("Enter");
        await waitText(snapshotStatus(observer), "请与两部手机核对场次和案件");
        assert.equal(await retry.isVisible(), false);
        assert.equal(await observer.getByRole("combobox", { name: "场次" })
          .evaluate(node => node === document.activeElement), true);
        assert.equal(reads, 5);
        assert.equal(snapshots, 0, "目录恢复不得自动读取案件");
        await expectCleared(observer);
        await choose(observer, "02", rehearsal.liveStageSession);
        await waitText(snapshotStatus(observer), "已验权 · 等待客户提交合成报案");
        assert.ok(snapshots > 0);
      } finally {
        release();
        await observer.close();
      }
    }
    console.log("两挂载目录失败后可原地重试，真实失权保持清屏，恢复后仍须确认才读取同案。");
  } finally {
    await rehearsal.stop();
  }
}

async function enterLive(page) {
  if (liveOnly) {
    await button(page, "进入现场互动").click();
    await page.getByRole("heading", { name: "三端同案实操" }).waitFor();
    return;
  }
  if (await button(page, "暂停").isVisible()) await button(page, "暂停").click();
  await move(page, v4Duration - .6);
  assert.equal(await page.locator("#live-stage").isVisible(), false);
  await button(page, "继续").click();
  await page.getByRole("heading", { name: "三端同案实操" }).waitFor({ timeout: 8000 });
  await waitText(page.locator("#live-stage"), "客户与顾问用各自账号办理同一合成案。项目超管只读观察消息、节点和回执。");
  assert.equal(page.url(), path);
  assert.equal(await page.locator("iframe").count(), 0);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
}

async function longLabelLayout() {
  const batch = "W".repeat(64);
  const caseId = "SIM-01234567-89AB-4DEF-ABCD-0123456789AB";
  app.restoreLiveStage();
  await app.activateLiveStageBatch(batch);
  const db = new DatabaseSync(app.liveStageDb);
  try {
    const room = db.prepare("SELECT room_id FROM group_v3_rooms WHERE batch = ? AND pack_id = '02'").get(batch);
    assert.ok(room);
    db.prepare("UPDATE group_rooms SET case_id = ? WHERE id = ?").run(caseId, room.room_id);
  } finally {
    db.close();
  }
  for (const standalone of [false, true]) {
    const manager = await open(app.liveStageLogin);
    try {
      await manager.goto(standalone ? app.base + "v4-live-stage.html" : path);
      if (!standalone) await button(manager, "进入现场互动").click();
      await choose(manager, "02", batch);
      await result(manager).waitFor();
      const heading = manager.locator(".claim-live-case");
      await manager.locator(".claim-live-toggle").click();
      await heading.filter({ hasText: caseId }).waitFor();
      assert.ok((await heading.textContent()).includes(batch));
      await manager.locator(".claim-live-toggle").click();
      await desktopLayout(manager);
    } finally {
      await manager.close();
    }
  }
}

const point = source => {
  const right = v4Anchors.findIndex(anchor => anchor[0] > source);
  const [from, to] = v4Anchors.slice(right - 1, right + 1);
  return from[1] + (source - from[0]) * (to[1] - from[1]) / (to[0] - from[0]);
};
const soundPosition = page => page.locator("#cast").evaluate(audio => audio.currentTime);

async function hostControls(page) {
  const rate = page.locator("#rate");
  const audio = page.locator("#cast");
  const caption = page.locator("#line");
  const captionAt = (scene, index) => {
    const [offset, , text] = scenes[scene].lines[index];
    return v4Narration.get(scenes[scene].start + offset) ?? text;
  };
  const expectCue = async (scene, index, paused) => {
    const target = point(scenes[scene].start + scenes[scene].lines[index][0]);
    assert.equal(await caption.textContent(), captionAt(scene, index));
    await page.waitForFunction(([at, stopped]) => {
      const cast = document.getElementById("cast");
      return cast.paused === stopped && Math.abs(cast.currentTime - at) < (stopped ? .06 : 1);
    }, [target, paused]);
  };

  assert.equal(await rate.inputValue(), "1");
  await page.locator("#catalog").click();
  await page.locator("#chapters button").nth(3).click();
  await expectCue(3, 0, true);
  await button(page, "倍速").click();
  for (const [value, total] of [["0.8", "22:50"], ["1.5", "12:10"], ["2", "09:08"]]) {
    await rate.selectOption(value);
    assert.equal(await page.locator("#total").textContent(), total);
    assert.equal(await audio.evaluate(node => node.playbackRate), Number(value));
    await expectCue(3, 0, true);
  }
  await rate.selectOption("auto");
  await page.locator("#targetMinutes").fill("12");
  await page.locator("#targetMinutes").press("Tab");
  assert.equal(await page.locator("#total").textContent(), "12:00");
  assert.equal(await page.locator("#actualRate").textContent(), "1.522×");
  await rate.selectOption("1");
  await button(page, "关闭倍速设置").click();

  await button(page, "步进").click();
  assert.equal(await page.locator("#presenterTip").isVisible(), true);
  await button(page, "下一句 ▶").click();
  await expectCue(3, 1, true);
  await button(page, "本段重播").click();
  await expectCue(3, 0, true);
  await button(page, "退出步进").click();
  assert.equal(await page.locator("#presenterTip").isVisible(), false);

  await move(page, point(140));
  await button(page, "本段重播").click();
  await expectCue(3, 0, false);
  await move(page, point(140));
  await button(page, "本段重播").click();
  await expectCue(3, 0, false);

  await button(page, "配音开").click();
  assert.equal(await audio.evaluate(node => node.muted), true);
  assert.match(await page.locator("#status").textContent(), /仅字幕/);
  await page.waitForFunction(at => document.getElementById("cast").currentTime > at + .15, point(130));
  await button(page, "配音关").click();
  assert.equal(await audio.evaluate(node => node.muted), false);
  await page.waitForFunction(at => document.getElementById("cast").currentTime > at + .25, point(130));
  await button(page, "键音开").click();
  assert.equal(await button(page, "键音关").getAttribute("aria-pressed"), "false");
  await button(page, "键音关").click();

  await button(page, "看板").click();
  const saved = await soundPosition(page);
  const savedCaption = await caption.textContent();
  assert.equal(await audio.evaluate(node => node.paused), true);
  await button(page, "近 7 日").click();
  assert.match(await page.locator("#summaryKpis").textContent(), /68 件/);
  await button(page, "本月").click();
  assert.match(await page.locator("#summaryKpis").textContent(), /280 件/);
  await button(page, "关闭看板").click();
  assert.equal(await soundPosition(page), saved);
  assert.equal(await caption.textContent(), savedCaption);
  await button(page, "继续").click();
  await page.waitForFunction(at => document.getElementById("cast").currentTime > at + .2, saved);
  await button(page, "暂停").click();

  await page.locator("#line").click();
  await page.keyboard.press("ArrowRight");
  await expectCue(4, 0, true);
  await page.keyboard.press("ArrowLeft");
  await expectCue(3, 0, true);
  await page.keyboard.press("Space");
  await expectCue(3, 0, false);
  await page.keyboard.press("Space");
  assert.equal(await audio.evaluate(node => node.paused), true);
  await button(page, "全屏").click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  await page.keyboard.press("f");
  await page.waitForFunction(() => !document.fullscreenElement);
  const keyCue = point(188);
  const taps = await page.evaluate(() => window.keyTaps);
  for (const [name, count] of [["键音开", 0], ["键音关", 3]]) {
    await button(page, name).click();
    await move(page, keyCue - .7);
    assert.equal(await page.evaluate(() => window.keyTaps), taps, "手动跳转不补播键音");
    await button(page, "继续").click();
    await page.waitForFunction(at => document.getElementById("cast").currentTime >= at, keyCue);
    await button(page, "暂停").click();
    assert.equal(await page.evaluate(() => window.keyTaps), taps + count);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function resumeLateTrack() {
  const page = await open(undefined, viewport);
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route(url => url.pathname.endsWith("/" + v4AudioFile), async route => {
    await hold;
    await route.continue();
  });
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await button(page, "配音开").click();
    await move(page, point(140));
    await button(page, "继续").click();
    await page.waitForFunction(at => document.getElementById("seek").valueAsNumber > at + .2, point(140));
  } finally { release(); }
  await page.waitForFunction(() => document.getElementById("cast").readyState >= HTMLMediaElement.HAVE_FUTURE_DATA);
  const loadedAt = await soundPosition(page);
  await page.waitForFunction(at => document.getElementById("seek").valueAsNumber > at + 1, loadedAt);
  const mutedAt = await page.locator("#seek").evaluate(node => node.valueAsNumber);
  await button(page, "配音关").click();
  await page.waitForFunction(() => {
    const audio = document.getElementById("cast");
    return !audio.paused && !audio.seeking && !audio.muted;
  });
  const resumedAt = await soundPosition(page);
  assert.ok(resumedAt >= mutedAt - .05 && resumedAt < mutedAt + .8, "启用配音时不会回跳或跳过当前字幕");
  assert.equal(await page.locator("#line").textContent(), v4Narration.get(140) ?? scenes[3].lines[1][2]);
  await page.close();
}

async function silentWithoutTrack() {
  const page = await open(undefined, viewport);
  const writes = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (request.method() !== "GET" || (url.pathname.includes("/api/") && !isHealth(url))) writes.push(request.url());
  });
  await page.route(url => url.pathname.endsWith("/" + v4AudioFile), route => route.fulfill({ status: 404 }));
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => /录制配音(?:不可用|未安装)/.test(document.getElementById("status")?.textContent || ""));
  assert.equal(await button(page, "开始路演").isDisabled(), true);
  await button(page, "配音开").click();
  await button(page, "开始路演").click();
  await page.waitForFunction(() => document.getElementById("seek").valueAsNumber > .2);
  await button(page, "暂停").click();
  assert.deepEqual(writes, []);
  await page.close();
}

async function playback(page) {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route(url => url.pathname.endsWith("/" + v4AudioFile), async route => {
    await hold;
    await route.continue();
  });
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    assert.deepEqual(await page.locator("header.show-header nav button").allTextContents(), headings);
    assert.equal(await page.locator("#chapters button").count(), 19);
    assert.equal(await page.locator("#live-stage").isVisible(), false);
    await button(page, "开始路演").click();
    await page.waitForTimeout(4400);
    assert.equal(await page.locator("#status").textContent(), "正在加载配音…");
    assert.equal(await page.locator("#elapsed").textContent(), "00:00");
  } finally { release(); }
  await assetWait(page);
  await page.waitForFunction(() => document.querySelector("#cast").currentTime > .2);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
  await button(page, "暂停").click();
  await button(page, "选段").click();
  await page.getByRole("button", { name: /从需求走到可操作的原型/ }).click();
  assert.equal(await page.locator("#line").textContent(), v4Narration.get(130));
  const photoScene = (await page.locator("#chapters button").allTextContents()).findIndex(text => text.includes(scenes[6].title));
  assert.ok(photoScene >= 0);
  await button(page, "选段").click();
  await page.locator("#chapters button").nth(photoScene).click();
  await waitText(page.locator("#stage"), "未接入公司业务系统，案情、资料与回执均为合成。");
  await move(page, point(270));
  await waitText(page.locator("#stage"), "合成全景示意 · 未实际提交");
  await move(page, point(284));
  await waitText(page.locator("#stage"), "后台模拟查勘确认，继续核对维修项目。");
  await button(page, "制作彩蛋").click();
  await page.getByRole("heading", { name: /这场演示是怎么做出来的/ }).waitFor();
  assert.equal(await page.locator("#line").textContent(), v4Narration.get(951));
  assert.equal(await page.locator("#live-stage").isVisible(), false);
  await hostControls(page);
  await enterLive(page);
}

async function act(page, action, note) {
  const control = page.locator('[data-action="' + action + '"]').first();
  const response = page.waitForResponse(reply => reply.url().endsWith("/actions") && reply.ok() &&
    reply.request().postDataJSON()?.action === action);
  await control.click();
  if (note) {
    await page.locator("dialog textarea").fill(note);
    await button(page, "提交").click();
  }
  await response;
  const serverAccepted = performance.now();
  await control.waitFor({ state: "hidden" });
  return serverAccepted;
}

async function pairedPhones(manager) {
  const [customer, advisor] = await Promise.all([open("c02", viewport), open("a02", viewport)]);
  for (const page of [customer, advisor]) await page.goto(app.base + "v3.html");
  const actualRooms = await Promise.all([customer, advisor].map(async page => {
    const response = await page.request.get(app.base + "api/v3/rooms");
    assert.equal(response.status(), 200);
    return (await response.json()).rooms[0];
  }));
  assert.equal(actualRooms[0].caseId, actualRooms[1].caseId);
  assert.equal(actualRooms[0].roomId, actualRooms[1].roomId);
  assert.deepEqual(actualRooms.map(room => [room.role, room.packId]), [["customer", "02"], ["adjuster", "02"]]);

  await act(customer, "contacted");
  await act(advisor, "groupCreated");
  await act(customer, "joined");
  await act(advisor, "firstReply", "我来核对查勘安排。");
  await act(customer, "self");

  for (const page of [customer, advisor]) {
    for (const size of [{ width: 1920, height: 1080 }, { width: 440, height: 956 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      const layout = await page.locator("#mobile").evaluate(phone => ({
        headerActions: phone.querySelector(".stage-bar").querySelectorAll("button").length,
        shortcutBottom: phone.querySelector(".shortcuts").getBoundingClientRect().bottom,
        composerBottom: phone.querySelector(".composer").getBoundingClientRect().bottom,
        screenBottom: innerHeight,
        pageFits: document.documentElement.scrollWidth === innerWidth,
      }));
      assert.equal(layout.headerActions, 0, "快捷动作已移出节点栏");
      assert.ok(layout.pageFits && layout.shortcutBottom >= layout.composerBottom &&
        layout.shortcutBottom <= layout.screenBottom + 1, JSON.stringify(layout));
    }
    await page.setViewportSize(viewport);
  }

  const exerciseStarted = performance.now();
  // 等一轮查询结束再发动作，覆盖接近完整刷新周期。
  await manager.waitForResponse(response => isSnapshot(new URL(response.url())) && response.ok());
  const accepted = await act(customer, "photo");
  const check = pane(manager, "manager").locator("[data-event=photoCheck]").first();
  await check.waitFor({ timeout: 6000 });
  const elapsed = Math.round(performance.now() - accepted);
  assert.ok(elapsed <= 6000, "真实合成事件在六秒内显示，实际 " + elapsed + " ms");
  await customer.getByText(vision ? /DeepSeek Flash 预检发现受损近照有明显反光/ : /示例预检发现这张车损照片反光/).waitFor();
  if (vision) assert.match(await check.innerText(), /DeepSeek Flash/);
  assert.equal(await customer.locator('[data-action="rephoto"]').count(), 1);
  const openPhotoOrder = async () => {
    await advisor.getByRole("button", { name: /^案件工单/ }).click();
    return advisor.getByRole("dialog", { name: "案件工单" }).locator('[data-order="photos"]');
  };
  await waitText(await openPhotoOrder(), "等待前置动作");
  await button(advisor, "关闭").click();
  await act(customer, "rephoto");
  await pane(manager, "manager").locator("[data-event=rephoto]").first().waitFor({ timeout: 6000 });
  await waitText(await openPhotoOrder(), "已完成");
  await button(advisor, "关闭").click();
  await customer.getByText(/后台模拟.*查勘员已确认材料齐全/).waitFor();
  await button(customer, "转人工").click();
  await act(advisor, "humanClaim");
  const nextStep = "我已接手，下一步核对查勘进度。";
  await act(advisor, "humanReply", nextStep);
  await customer.getByText(nextStep, { exact: true }).waitFor();
  await button(advisor, "约定下次反馈").click();
  await button(advisor, "发送反馈约定").click();
  await customer.getByText("下次反馈约定", { exact: false }).first().waitFor();
  const supervisor = pane(manager, "manager");
  await supervisor.getByText("等待反馈", { exact: false }).first().waitFor({ timeout: 6000 });
  await pane(manager, "customer").getByText(nextStep, { exact: true }).first().waitFor();
  await pane(manager, "desk").getByText(nextStep, { exact: true }).first().waitFor();
  assert.ok(performance.now() - exerciseStarted < 240_000, "两段必演操作未在四分钟内完成");
  const followup = "我已核对本次合成近照，查勘已确认材料齐全，下一步联系定损人员。";
  await advisor.getByRole("button", { name: /^反馈进展/ }).click();
  await advisor.locator("dialog textarea").fill(followup);
  await button(advisor, "发送跟进结果").click();
  await customer.getByText("跟进反馈：" + followup, { exact: true }).waitFor();
  await supervisor.getByText("按约发送", { exact: false }).first().waitFor({ timeout: 6000 });
  await pane(manager, "customer").getByText("跟进反馈：" + followup, { exact: true }).first().waitFor();
  await button(supervisor, "查看完整证据").click();
  const drill = supervisor.locator("[data-event=humanClaim]").first();
  await drill.waitFor();
  assert.match(await drill.innerText(), /\d\d:\d\d:\d\d/);
  await manager.keyboard.press("Escape");
  await Promise.all([customer.close(), advisor.close()]);
  console.log("Chrome 三会话同案补拍、查勘、人工接手和反馈通过。提交至大屏 " + elapsed + " ms");
}

async function natural() {
  const page = await open();
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await assetWait(page);
  await page.locator("#line").evaluate(node => {
    const cast = document.getElementById("cast");
    const read = () => ({ text: node.textContent, at: cast.currentTime, rate: cast.playbackRate });
    window.v4PlaybackProof = [read()];
    const watch = new MutationObserver(() => window.v4PlaybackProof.push(read()));
    watch.observe(node, { childList: true });
  });
  await button(page, "开始路演").click();
  await page.getByRole("heading", { name: "三端同案实操" }).waitFor({ timeout: (v4Duration + 45) * 1000 });
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.ended), true);
  assert.equal(page.url(), path);
  const proof = await page.evaluate(() => window.v4PlaybackProof);
  const cues = scenes.filter(scene => scene !== walkthrough).flatMap(({ start, lines }) =>
    lines.map(([offset, , text]) => {
      const raw = start + offset;
      const source = raw < walkthrough.start ? raw : raw - walkthrough.duration;
      const i = v4Anchors.findLastIndex(([logical]) => logical <= source);
      const [[a, startAt], [b, stopAt]] = v4Anchors.slice(i, i + 2);
      const at = startAt + (source - a) * (stopAt - startAt) / (b - a);
      return { at, text: v4Narration.get(raw) ?? text };
    }));
  assert.deepEqual(proof.map(cue => cue.text), cues.map(cue => cue.text));
  assert.ok(proof.every(cue => cue.rate === 1));
  const drift = Math.max(...proof.map((cue, i) => Math.abs(cue.at - cues[i].at)));
  assert.ok(drift < 2, "原速字幕最大偏差 " + drift + " 秒");
  await page.close();
  console.log("完整原速实播与彩蛋后同页切换通过。字幕 " + cues.length + " 条，最大偏差 " + drift.toFixed(3) + " 秒。");
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? {} : { channel: "chrome" }) });
  assert.deepEqual(v4Anchors[0], [0, 0]);
  assert.deepEqual(v4Anchors.at(-1), [v4SourceDuration, v4Duration]);
  assert.ok(v4Anchors.every(([source, media], i) => i === 0 ||
    (source > v4Anchors[i - 1][0] && media > v4Anchors[i - 1][1])));
  const bonusLength = v4Duration - v4Anchors.find(([source]) => source === v4SourceDuration - 30)[1];
  assert.ok(Math.abs(bonusLength - 30) < 2);

  if (playbackOnly) {
    const player = await open();
    await playback(player);
    await button(player, "返回路演").click();
    assert.equal(await player.locator("#elapsed").textContent(), "00:00");
    await player.close();
    await silentWithoutTrack();
    await resumeLateTrack();
    console.log("Chrome V4 原速、彩蛋转入同页、退出返回、音轨缺失与迟到场景通过。");
  } else {
    const manager = await open(app.liveStageLogin);
    const outbound = [];
    manager.on("request", request => {
      const url = new URL(request.url());
      if (url.origin !== new URL(app.base).origin) errors.push("发现外部请求");
      if (request.method() !== "GET" || url.pathname.includes("/api/")) outbound.push(request);
    });
    let intercept;
    await manager.route(isLive, route => {
      if (isSnapshot(new URL(route.request().url())) && intercept) return intercept(route);
      return withProxy(route);
    });

    if (liveOnly) {
      await manager.goto(path);
      assert.equal(await manager.locator("#live-stage").isVisible(), false);
      // P1-3 回归锁：v4-show.html 放映态在桌面与移动端左右内边距对称且 > 0，不被应用壳覆写归零
      for (const vp of [
        { width: 1440, height: 900 },
        { width: 1280, height: 800 },
        { width: 1024, height: 768 },
        { width: 390, height: 844 },
      ]) {
        await manager.setViewportSize(vp);
        const pad = await manager.evaluate(() => {
          const cs = getComputedStyle(document.body);
          return {
            padL: parseFloat(cs.paddingLeft),
            padR: parseFloat(cs.paddingRight),
            sw: document.documentElement.scrollWidth,
            iw: window.innerWidth,
          };
        });
        assert.ok(pad.padL > 0 && Math.abs(pad.padL - pad.padR) <= 1,
          `v4-show.html ${vp.width}×${vp.height} 左右边距应非零且对称: ${JSON.stringify(pad)}`);
        assert.ok(pad.sw <= pad.iw + 1, `v4-show.html ${vp.width}×${vp.height} 不得横向溢出: ${JSON.stringify(pad)}`);
        if (vp.width <= 500) {
          // P3-3 回归锁：390×844 顶部栏左侧保留紧凑 ClaimAgent V4 品牌，与右侧 [选段] 平衡呈现
          const headerBalance = await manager.evaluate(() => {
            const brand = document.querySelector("header.show-header .brand");
            const catalog = document.getElementById("catalog");
            if (!brand || !catalog) return null;
            const br = brand.getBoundingClientRect();
            const cr = catalog.getBoundingClientRect();
            return {
              text: brand.textContent?.trim(),
              fontSize: parseFloat(getComputedStyle(brand).fontSize),
              brandLeft: Math.round(br.left),
              brandRight: Math.round(br.right),
              brandWidth: Math.round(br.width),
              catalogLeft: Math.round(cr.left),
              catalogRight: Math.round(cr.right),
              vw: window.innerWidth,
            };
          });
          assert.ok(headerBalance && headerBalance.fontSize >= 14 && headerBalance.brandWidth >= 60,
            `v4-show.html ${vp.width}px 顶部品牌不可见或被隐藏: ${JSON.stringify(headerBalance)}`);
          assert.ok(headerBalance.brandLeft >= 0 && headerBalance.brandRight < headerBalance.catalogLeft && headerBalance.catalogRight <= headerBalance.vw + 1,
            `v4-show.html ${vp.width}px 顶部品牌与 [选段] 按钮布局失衡或重叠: ${JSON.stringify(headerBalance)}`);
        }
      }
      await manager.setViewportSize({ width: 1440, height: 900 });
      await move(manager, 120);
      await enterLive(manager);
      await button(manager, "返回路演").click();
      assert.equal(await manager.locator("#elapsed").textContent(), "02:00");
      await enterLive(manager);
    } else {
      await playback(manager);
    }
    assert.equal(new URL(await manager.locator("#open-direct-mirror").getAttribute("href")).pathname,
      new URL("v4-live-stage.html", app.base).pathname);
    assert.equal(await manager.locator("iframe").count(), 0);
    assert.equal(await result(manager).isVisible(), false);
    await choose(manager);
    await result(manager).waitFor();
    await desktopLayout(manager);
    const direct = await open(app.liveStageLogin);
    await direct.goto(app.base + "v4-live-stage.html");
    await choose(direct);
    await result(direct).waitFor();
    await desktopLayout(direct);
    await direct.close();
    await handsetLayout();
    await standaloneRoleLayout();
    console.log("大屏三栏、手机角色切换及三端独立页同尺寸通过 Chrome 核验。");
    await pairedPhones(manager);

    let requestSeen;
    let release;
    const pending = new Promise(resolve => { requestSeen = resolve; });
    const hold = new Promise(resolve => { release = resolve; });
    intercept = async route => {
      const response = await route.fetch({ headers: proxyHeaders(route) });
      requestSeen();
      await hold;
      await route.fulfill({ response }).catch(() => {});
    };
    try {
      await pending;
      await manager.locator(".claim-live-toggle").click();
      await button(manager, "返回路演").click();
      await expectCleared(manager);
    } finally { release(); }
    intercept = undefined;
    await enterLive(manager);
    await expectCleared(manager);
    await choose(manager);
    await result(manager).waitFor();

    await manager.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expectCleared(manager);
    await manager.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await choose(manager);
    await result(manager).waitFor();
    intercept = route => route.fulfill({ status: 503, json: { error: "合成不可用" } });
    await expectCleared(manager);
    intercept = undefined;
    await choose(manager);
    await result(manager).waitFor();
    app.revokeLiveStage();
    await expectCleared(manager);
    assert.ok(outbound.every(request => {
      const url = new URL(request.url());
      return request.method() === "GET" && url.origin === origin &&
        (isLive(url) || isCurrentUser(url) || isHealth(url) || isSingleHealth(url) || isInjuryHealth(url) || isCapabilities(url));
    }));
    assert.ok(outbound.some(request => isSnapshot(new URL(request.url()))));

    const unauthorized = await open("c02", viewport);
    await unauthorized.route(isLive, withProxy);
    await unauthorized.goto(path);
    if (!liveOnly) {
      await assetWait(unauthorized);
      const requests = [];
      unauthorized.on("request", request => { if (request.method() !== "GET" || request.url().includes("/api/")) requests.push(request.url()); });
      await hostControls(unauthorized);
      assert.deepEqual(requests, []);
      await silentWithoutTrack();
      await resumeLateTrack();
    }
    assert.equal(await unauthorized.locator("body").evaluate(node => node.scrollWidth > innerWidth), false);
    await enterLive(unauthorized);
    await snapshotStatus(unauthorized).waitFor();
    await unauthorized.waitForFunction(() => /授权|权限|超管/.test(
      document.querySelector(".claim-live-status")?.textContent
    ));
    await expectCleared(unauthorized);
    await Promise.all([manager.close(), unauthorized.close()]);

    // 回归锁（#410 P1-1）：超管进入互动 → 返回路演 → 切无权账号再进入（顶栏与返回按钮完好且零 403）→ 切回超管再进入（工具栏恢复挂载）
    app.restoreLiveStage();
    const switcher = await open(app.liveStageLogin);
    try {
      await switcher.goto(path);
      await enterLive(switcher);
      await switcher.locator(".claim-live-toolbar").waitFor({ state: "visible" });
      await button(switcher, "返回路演").click();
      await switcher.locator("#stage").waitFor({ state: "visible" });

      const deniedLiveRequests = [];
      const trackDenied = request => {
        if (new URL(request.url()).pathname.includes("/api/v4/live-stage/")) deniedLiveRequests.push(request.url());
      };
      switcher.on("request", trackDenied);
      await switcher.context().clearCookies();
      await switcher.context().addCookies([{ name: "demoSeat", value: "c02", url: app.base }]);
      await enterLive(switcher);
      await switcher.locator('.claim-live-status[data-live-permission-denied="true"]').waitFor({ state: "visible" });
      assert.equal(await switcher.locator(".v4-live-denied-card").isVisible(), true, "失权态应展示居中权限引导卡片（R2-P3-2）");
      assert.equal(await switcher.locator(".live-context").isVisible(), false, "失权态应隐藏重复的顶栏常驻介绍（R2-P3-2）");
      assert.equal(await switcher.locator("#open-live-workbench").isVisible(), false, "失权态顶栏应隐藏重复办理端入口");
      assert.equal(await switcher.locator(".live-heading").count(), 1, "失权再进入时 .live-heading 不得被销毁");
      assert.equal(await switcher.locator("#leave-live").isVisible(), true, "失权再进入时 #leave-live 必须可见");
      assert.equal(await switcher.locator(".live-role-badge").isVisible(), false, "失权时必须隐藏超管只读徽章");
      assert.deepEqual(deniedLiveRequests, [], "失权前置门控生效后不得再请求 /api/v4/live-stage/*");
      switcher.off("request", trackDenied);
      await button(switcher, "返回路演").click();
      await switcher.locator("#stage").waitFor({ state: "visible" });

      await switcher.context().clearCookies();
      await switcher.context().addCookies([{ name: "demoSeat", value: app.liveStageLogin, url: app.base }]);
      await enterLive(switcher);
      await switcher.locator(".claim-live-toolbar").waitFor({ state: "visible" });
      assert.equal(await switcher.locator(".live-role-badge").isVisible(), true, "恢复超管后徽章应重新显示");
      assert.equal(await switcher.locator(".live-context").isVisible(), true, "恢复超管后顶栏实操指引应恢复展示");
      assert.equal(await switcher.locator("#leave-live").isVisible(), true, "恢复超管后返回按钮仍可用");
      await button(switcher, "返回路演").click();
      await switcher.locator("#stage").waitFor({ state: "visible" });
    } finally {
      await switcher.close();
    }

    await longLabelLayout();
    console.log("两个入口的长场次名和案号通过四种原型窗口及 125% 缩放等效尺寸核验，三栏底部操作完整。");
    await stopBeforeReport();
    await retryStageCatalog();
  }
  if (process.env.V4_NATURAL === "1") await natural();
  assert.deepEqual(errors, []);
  if (!playbackOnly) console.log(liveOnly ? "Chrome V4 现场快捷入口、同案实操、权限及清屏通过。"
    : "Chrome V4 原速、选段、冷启动、同页实操、权限及清屏通过。");
} finally {
  try {
    await browser?.close();
  } finally {
    await app.stop();
  }
}
