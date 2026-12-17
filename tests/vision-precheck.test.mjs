import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { reviewSyntheticPhoto } from "../src/group/vision-precheck";
import { fixture } from "../scripts/v3-fixture.mjs";
import { syntheticVisionPhoto } from "../src/group/vision-samples";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("只将仓内合成样例发往模型网关，意外结果交查勘岗复核", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claimagent-model-test-"));
  const key = join(dir, "key");
  writeFileSync(key, "fixture");
  vi.stubEnv("CLAIM_KNOWLEDGE_KEY_FILE", key);
  vi.stubEnv("CLAIM_KNOWLEDGE_BASE", "https://model.invalid");
  vi.stubEnv("CLAIM_KNOWLEDGE_MODEL", "deepseek-flash");
  const respond = vi.fn().mockResolvedValue(Response.json({
    choices: [{ message: { content: '{"result":"unexpected","body":"可直接承诺赔款"}' } }],
  }));
  vi.stubGlobal("fetch", respond);
  const unknownImage = syntheticVisionPhoto("clear");
  try {
    expect(await reviewSyntheticPhoto(unknownImage)).toMatchObject({ result: "manual", source: "fallback" });
    expect(respond).not.toHaveBeenCalled();
    expect(await reviewSyntheticPhoto("glare")).toMatchObject({ result: "manual", source: "fallback" });
    expect(respond).toHaveBeenCalledOnce();
    const payload = JSON.parse(respond.mock.calls[0][1].body);
    expect(payload.messages[1].content[1]).toEqual({ type: "image_url", image_url: { url: syntheticVisionPhoto("glare") } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("原有上传入口按视觉结果推进流程，结果与案型预设无关", async () => {
  const app = await fixture({ vision: true });
  try {
    async function client(seat) {
      const sessionHeaders = { cookie: "demoSeat=" + seat };
      async function request(path, token, body) {
        const response = await fetch(app.base + path, {
          method: body ? "POST" : "GET",
          headers: { ...sessionHeaders, ...(token ? { authorization: "Bearer " + token } : {}),
            ...(body ? { "content-type": "application/json" } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        expect(response.ok, "HTTP " + response.status).toBe(true);
        return response.json();
      }
      const { rooms: [room] } = await request("api/v3/rooms");
      const { token } = await request("api/v3/rooms/" + room.roomId + "/session", null, {});
      return (action, extra) => request("api/journeys/" + room.roomId + "/actions", token,
        { action, requestId: crypto.randomUUID(), ...extra });
    }
    for (const [pack, image, needsRephoto] of [["01", "glare", true], ["02", "clear", false]]) {
      const [customer, advisor] = await Promise.all([client("c" + pack), client("a" + pack)]);
      await customer("contacted");
      await advisor("groupCreated");
      await customer("joined");
      await advisor("firstReply", { note: "我来核对查勘照片和后续安排。" });
      await customer("self");
      const outcome = await customer("photo", { visionSample: image });
      expect(outcome.needsRephoto).toBe(needsRephoto);
      expect(outcome.actions.some(action => action.id === "rephoto")).toBe(needsRephoto);
      expect(outcome.messages.some(message => message.body.includes("DeepSeek Flash 预检"))).toBe(true);
    }
  } finally {
    await app.stop();
  }
});
