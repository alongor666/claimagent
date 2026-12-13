import express from "express";
import path from "node:path";
import { orchestrate } from "./agents/orchestrator";
import {
  checkAssessmentLock,
  checkAcceptance,
  checkPhoto,
  fuseLevel,
  lowCarbonDecision,
} from "./rules/engine";
import { getCase, initStore, listCases } from "./store";
import type { CaseFacts, PhotoMeta } from "./types";

const PORT = Number(process.env.PORT ?? 8790);
/** 部署在子路径时设置，例如 /demos/claimagent */
const BASE = (process.env.BASE_PATH ?? "").replace(/\/$/, "");

initStore();

const app = express();
app.use(express.json({ limit: "1mb" }));

const router = express.Router();

router.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "claimagent", base: BASE || "/", now: new Date().toISOString() });
});

router.get("/api/cases", (_req, res) => {
  res.json({ cases: listCases() });
});

router.get("/api/cases/:id", (req, res) => {
  const found = getCase(req.params.id);
  if (!found) {
    res.status(404).json({ error: "case not found" });
    return;
  }
  res.json(found);
});

router.post("/api/route", (req, res) => {
  const facts = req.body as CaseFacts;
  if (!facts || typeof facts.estimatedAmount !== "number") {
    res.status(400).json({ error: "invalid facts payload" });
    return;
  }
  res.json(orchestrate(facts));
});

router.post("/api/guardrails/assessment", (req, res) => {
  res.json(checkAssessmentLock(Boolean((req.body as { approved?: boolean }).approved)));
});

router.post("/api/guardrails/photo", (req, res) => {
  res.json(checkPhoto(req.body as PhotoMeta));
});

router.post("/api/guardrails/acceptance", (req, res) => {
  const body = req.body as {
    lossAssessorId?: string;
    acceptorId?: string;
    amount?: number;
    onsite?: boolean;
  };
  res.json(
    checkAcceptance(
      body.lossAssessorId ?? "",
      body.acceptorId ?? "",
      Number(body.amount ?? 0),
      Boolean(body.onsite),
    ),
  );
});

router.get("/api/fuse/:hours", (req, res) => {
  res.json({ hours: Number(req.params.hours), level: fuseLevel(Number(req.params.hours)) });
});

router.get("/api/metrics", (_req, res) => {
  const cases = listCases();
  let preventedLoss = 0;
  for (const c of cases) {
    const lc = c.facts.demoLowCarbon;
    if (lc) {
      const r = lowCarbonDecision(lc);
      if (r.action === "repair") preventedLoss += r.savedAmount ?? 0;
    }
  }
  res.json({
    cases: cases.length,
    preventedLoss,
    generatedAt: new Date().toISOString(),
  });
});

app.use(BASE || "/", router);
app.use(BASE || "/", express.static(path.join(process.cwd(), "web")));

app.listen(PORT, () => {
  console.log(`ClaimAgent skeleton listening on http://127.0.0.1:${PORT}${BASE || "/"}`);
});
