import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fixture } from "./v3-fixture.mjs";

const contractFile = new URL("../deploy/mirror-access-contract.json", import.meta.url);
const contract = JSON.parse(await readFile(contractFile, "utf8"));
assert.equal(contract.schema, 1);

async function verify(base, route, expected, observer) {
  const url = new URL(route.replace(/^chat\//, ""), base);
  for (const [account, status] of [[null, expected.anonymousStatus], ["c02", expected.ordinarySeatStatus],
    [observer, expected.observerStatus]]) {
    const response = await fetch(url, { redirect: "manual", headers: account ? { Cookie: `demoSeat=${account}` } : {} });
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, `${url.pathname} ${account ?? "anonymous"}`);
    if (account === null) {
      assert.match(response.headers.get("content-type") ?? "", /application\/json/);
      assert.equal(createHash("sha256").update(body).digest("hex"), expected.anonymousBodySha256,
        `${url.pathname} 匿名拒绝响应摘要`);
    }
  }
}

for (const mode of ["enabled", "disabled"]) {
  const app = await fixture({ experience: true, v5: mode === "enabled", liveStage: true });
  try {
    const bases = [app.base, new URL("/demos/claimagent/chat/", app.base)];
    for (const base of bases) {
      await verify(base, "chat/v4-live-stage.html", contract.routes["chat/v4-live-stage.html"].enabled, app.liveStageLogin);
      await verify(base, "chat/v5-show.html", contract.routes["chat/v5-show.html"][mode], "manager");
    }
    console.log(`双挂载访问契约通过，V5 ${mode === "enabled" ? "开启" : "关闭"}，已核对三类会话与匿名正文摘要`);
  } finally {
    await app.stop();
  }
}
