import { test, expect } from "vitest";
import { fixture } from "../scripts/v3-fixture.mjs";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

test("项目超管一次绑定跨场次看三端，历史快照保留回执且不读原话", async () => {
  const app = await fixture({ liveStage: true, v5: true });
  const root = app.base + "api/v4/live-stage/";
  const admitted = { "x-claim-platform-mode": "regular" };
  const projection = (session, pack) => root + "snapshot?" + new URLSearchParams({ session, pack });
  const read = (url, seat = app.liveStageLogin, extra = {}) => fetch(url, {
    ...extra, headers: { ...admitted, ...(seat ? { cookie: "demoSeat=" + seat } : {}), ...extra.headers },
  });
  async function json(response, expected = 200) {
    expect(response.status).toBe(expected);
    return response.json();
  }
  async function role(seat) {
    const { rooms } = await json(await read(app.base + "api/v3/rooms", seat));
    const { roomId } = rooms.find(row => row.packId === "02");
    const post = (url, body, token) => read(app.base + url, seat, {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    });
    const { token } = await json(await post("api/v3/rooms/" + roomId + "/session", {}));
    return (action, fields = {}) => post("api/journeys/" + roomId + "/actions",
      { action, requestId: crypto.randomUUID(), ...fields }, token).then(response => json(response));
  }
  function totals() {
    const db = new DatabaseSync(app.liveStageDb, { readOnly: true });
    try {
      return ["group_messages", "group_v3_seen", "group_reads", "group_message_feedback", "group_journeys",
        "domain_events", "group_audit_logs"].map(table => db.prepare("SELECT count(*) AS count FROM " + table).get().count);
    } finally {
      db.close();
    }
  }
  try {
    for (const seat of ["manager", "a02", "c02"]) expect((await read(root + "sessions", seat)).status).toBe(403);
    expect((await read(root + "sessions", null)).status).toBe(401);
    expect((await read(root + "sessions", app.liveStageLogin, { headers: { "x-claim-platform-mode": "experience" } })).status)
      .toBe(403);
    // The deployed gateway verifies the regular session cookie but does not
    // populate the old manager-mode header for these dedicated routes.
    expect((await fetch(root + "sessions", { headers: { cookie: "demoSeat=" + app.liveStageLogin } })).status).toBe(200);
    expect((await read(root + "sessions", app.liveStageLogin, { method: "POST" })).status).toBe(405);
    expect((await read(root + "sessions?extra=1")).status).toBe(400);
    expect((await read(projection("fixture", "02") + "&pack=02")).status).toBe(400);
    expect((await read(projection("undeclared", "02"))).status).toBe(403);

    const customer = await role("c02");
    const staff = await role("a02");
    await customer("contacted");
    await staff("groupCreated");
    await customer("joined");
    await staff("firstReply", { note: "示例：我会跟进本案，下一步核对查勘和车辆资料。" });
    await customer("self");
    const material = await customer("photo");
    const mediaId = material.intakeMaterials.panorama.mediaId;
    const { promises } = await staff("promise", { seconds: 60 });
    const text = "示例：已核对查勘进度，下一步联系定损人员。";
    await staff("fulfillPromise", { dueAt: promises[0].dueAt, message: text });
    const before = totals();
    const live = await json(await read(projection("fixture", "02")));
    expect(live).toMatchObject({ session: "fixture", pack: "02", active: true });
    const sent = live.mirror.customerPane.messages.find(item => item.body === "跟进反馈：" + text);
    expect(sent?.id).toBeTruthy();
    expect(live.mirror.staffPane.messages.find(item => item.id === sent.id)?.body).toBe(sent.body);
    expect(live.evidence.promises).toContainEqual(expect.objectContaining({
      dueAt: promises[0].dueAt, sentAt: expect.any(Number), receiptId: sent.id,
    }));
    expect(live.mirror.customerPane.messages.flatMap(item => item.mediaIds)).toContain(mediaId);
    const media = await read(root + "media/" + mediaId + "?session=fixture&pack=02");
    expect(media.status).toBe(200);
    expect(media.headers.get("x-content-type-options")).toBe("nosniff");
    expect(media.headers.get("cache-control")).toContain("no-store");
    expect((await read(root + "media/" + mediaId + "?session=fixture&pack=01")).status).toBe(404);
    expect(totals()).toEqual(before);
    const alt = app.base.replace("/demos/chat/", "/demos/claimagent/chat/");
    expect((await read(alt + "api/v4/live-stage/sessions")).status).toBe(200);
    expect((await read(alt + "api/v4/live-stage/media/not-a-media?session=fixture&pack=02")).status).toBe(404);
    expect((await read(alt + "v4-live-stage.html", null)).status).toBe(401);
    expect((await read(alt + "v4-live-stage.html")).status).toBe(200);

    const paused = app.pauseNextLiveStageIdentity();
    try {
      const pending = read(projection("fixture", "02"));
      await paused.arrived;
      app.revokeLiveStage();
      paused.release();
      expect((await pending).status).toBe(403);
      expect((await read(root + "sessions")).status).toBe(403);
    } finally {
      paused.release();
      app.restoreLiveStage();
    }

    await app.activateLiveStageBatch("fixture-next", ["03"]);
    const { sessions } = await json(await read(root + "sessions"));
    expect(sessions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "fixture", active: false }),
      expect.objectContaining({ id: "fixture-next", active: true, cases: [expect.objectContaining({ pack: "03" })] }),
    ]));
    expect((await read(projection("fixture-next", "02"))).status).toBe(403);
    expect((await read(projection("fixture-next", "03"))).status).toBe(200);
    expect((await read(root + "media/" + mediaId + "?session=fixture&pack=02")).status).toBe(404);
    const past = await json(await read(projection("fixture", "02")));
    expect(past.active).toBe(false);
    expect(past.evidence.promises[0].sentAt).toBe(live.evidence.promises[0].sentAt);
    expect(past.mirror.customerPane.messages.find(item => item.id === sent.id)).toMatchObject({
      body: null, mediaIds: [], redactedReason: "retention_expired",
    });
    expect(JSON.stringify(past)).not.toContain(text);
  } finally {
    await app.stop();
  }
}, 25_000);
