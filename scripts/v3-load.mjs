// 合成身份与模型均由子进程提供，限定本机，不接受外部目标地址。
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";
import { fixture, seats, sampleAnswer } from "./v3-fixture.mjs";

const option = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
if (process.argv.includes("--serve")) {
  const server = await fixture({ port: Number(option("--serve")), shared: process.argv.includes("--shared"), simulate: option("--simulate") });
  console.log(server.base, "合成登录请在本机设置 Cookie demoSeat=c01 或 a01");
  const close = () => void server.stop().then(() => process.exit());
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
} else {
  const seconds = Number(option("--seconds") || 1800);
  assert(Number.isFinite(seconds) && seconds > 0 && seconds <= 3600);
  await Promise.all([run(false, seconds), run(true, seconds)]);
}

async function run(shared, seconds) {
  const server = await fixture({ shared });
  const sockets = [];
  const testSockets = process.argv.includes("--sockets");
  const tag = shared ? "一对十" : "十组独立";
  try {
    const call = async (id, path, json, token) => {
      const response = await fetch(server.base + "api/" + path, {
        redirect: "error", signal: AbortSignal.timeout(10_000),
        method: json ? "POST" : "GET",
        headers: { Cookie: "demoSeat=" + id, "Content-Type": "application/json", "X-Claim-Token": token ?? "" },
        body: JSON.stringify(json),
      });
      const data = await response.json();
      assert(response.ok, id + " " + path + " " + response.status + " " + data.error);
      return data;
    };
    const connect = async (id, roomId) => {
      const { token, role } = await call(id, "v3/rooms/" + roomId + "/session", {});
      assert.equal(role, id.startsWith("c") ? "customer" : "adjuster");
      const request = (suffix = "", body) => call(id, "journeys/" + roomId + suffix,
        body && { requestId: crypto.randomUUID(), ...body }, token);
      if (testSockets) {
        const { ticket } = await call(id, "ws-ticket", {}, token);
        const socket = new WebSocket(server.base.replace("http:", "ws:") + "ws", ["claimagent-v1", ticket],
          { handshakeTimeout: 5000 });
        sockets.push(socket);
        const changes = [];
        socket.on("message", data => changes.push(JSON.parse(data)));
        await once(socket, "open");
        request.socket = socket;
        request.changes = changes;
      }
      return request;
    };
    const groups = await Promise.all(seats.map(async packId => {
      const id = "c" + packId;
      const staff = shared ? "a01" : "a" + packId;
      const { rooms } = await call(id, "v3/rooms");
      assert.equal(rooms.length, 1);
      const { roomId } = rooms[0];
      const assigned = (await call(staff, "v3/rooms")).rooms;
      assert.equal(assigned.length, shared ? 10 : 1);
      assert(assigned.some(r => r.roomId === roomId));
      const customer = await connect(id, roomId);
      const advisor = await connect(staff, roomId);
      await customer("/actions", { action: "contacted" });
      await advisor("/actions", { action: "groupCreated" });
      await customer("/actions", { action: "joined" });
      return { customer, advisor, id, roomId, packId };
    }));
    assert.equal(new Set(groups.map(g => g.roomId)).size, 10);
    if (testSockets) {
      assert.equal(sockets.length, 20);
      assert(sockets.every(s => s.readyState === WebSocket.OPEN));
      await Promise.all(groups.map(async ({ customer, advisor, packId, roomId, id }) => {
        const { handover } = await advisor();
        if (handover) await advisor("/actions", { action: "humanClaim" });
        await advisor("/actions", { action: handover ? "humanReply" : "firstReply", note: "我来核对查勘安排并跟进。" });
        const message = { text: "演练独立问句" + packId, requestId: crypto.randomUUID() };
        await Promise.all([customer("/talk", message), customer("/talk", message)]);
        const verify = snapshot => {
          assert(snapshot.messages.every(m => m.roomId === roomId));
          assert.equal(snapshot.messages.filter(m => m.body === message.text).length, 1);
        };
        verify(await advisor());
        for (const actor of [customer, advisor]) {
          assert(actor.changes.length >= 3);
          assert(actor.changes.every(e => e.roomId === roomId && e.type === "room-changed"));
        }
        customer.socket.terminate();
        verify(await (await connect(id, roomId))());
      }));
      assert.equal(sockets.length, 30);
      const quality = await call("a01", "v3/quality");
      assert.equal(quality.cases.length, shared ? 10 : 1);
      console.log(JSON.stringify({ tag, opened: 20, reconnected: 10, deduped: 10, qualityCases: quality.cases.length }));
      return;
    }
    const started = Date.now();
    let round = 0;
    let answers = 0;
    const elapsed = [];
    do {
      const start = Date.now();
      await Promise.all(groups.map(async ({customer, advisor, packId, roomId, id}) => {
        const text = "演练第" + packId + "组第" + round + "轮";
        const sent = await customer("/talk", { text });
        assert.equal(sent.roomId, roomId);
        assert(sent.messages.every(m => m.visibility === "all" && m.roomId === roomId));
        const state = await advisor();
        assert.equal(state.messages.filter(m => m.body === text).length, 1);
        assert(state.messages.every(m => m.roomId === roomId));
        if (round % 4 === 0 && !state.handover) {
          const t0 = Date.now();
          await customer("/talk", { text: "照片怎么拍" });
          for (;;) {
            await wait(100);
            const latest = await advisor();
            if (latest.answerStats.delivered === state.answerStats.delivered + 1) break;
            assert(Date.now() - t0 <= 8000, "合成模型答复超时 " + packId);
          }
          assert.equal((await customer()).messages.at(-1).body, sampleAnswer);
          elapsed.push(Date.now() - t0);
          answers++;
        }
        if (round === 1 && packId === "08") await customer("/talk", { text: "请转人工" });
        if (round % 8 === 4) assert.equal((await (await connect(id, roomId))()).roomId, roomId);
      }));
      round++;
      if (round === 1 || !(round % 10)) console.log(tag, round, "轮", answers, "次合成模型回复");
      await wait(Math.max(0, Math.min(start + 15000, started + seconds * 1000) - Date.now()));
    } while (Date.now() < started + seconds * 1000);
    for (const { advisor, packId } of groups) {
      const end = await advisor();
      assert.equal(end.answerStats.fallback, 0);
      if (packId === "08" && seconds > 145) assert.equal(end.escalations.length, 3);
    }
    const p95 = elapsed.sort((a,b) => a-b)[Math.ceil(elapsed.length * .95)-1];
    console.log(JSON.stringify({ tag, seconds: (Date.now()-started)/1000, round, messages: round * 10, answers, p95 }));
  } finally {
    for (const socket of sockets) socket.terminate();
    await server.stop();
  }
}
