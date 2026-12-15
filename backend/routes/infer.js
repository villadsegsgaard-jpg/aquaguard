// POST /api/infer — forwards a base64 JPEG to a Roboflow-compatible inference
// endpoint and returns the raw predictions. The Roboflow API key never
// leaves the backend (read from process.env, never sent to the browser).
//
// NOTE (2026-09-13): confirmed working combination, verified with a real
// prediction (`class: "drowning"`, real confidence) via a direct test outside
// this codebase before landing it here:
//   - host: detect.roboflow.com (NOT serverless.roboflow.com — a 3-segment
//     workspace/project/version path on either host hits Roboflow's
//     DATA-MANAGEMENT API, which is GET-only and 405s a POST)
//   - ROBOFLOW_MODEL_ID is the BARE project slug (no workspace prefix — the
//     key itself scopes which workspace's project you mean) and NOT the full
//     trained-model id either (that already bakes in the version)
//   - api_key as a query param
//   - THE KEY MISTAKE THAT COST THE MOST TIME: the body must be the RAW
//     base64 string on its own — NOT wrapped as an `image=<base64>` form
//     field. Roboflow's "application/x-www-form-urlencoded" content-type
//     here is a historical convention, not literal form encoding; wrapping
//     it in a form field (or letting anything percent-encode it) produces
//     "Malformed base64 input image" even for a perfectly valid image.
//
// NOTE (2026-09-20): ROBOFLOW_API_URL makes the host configurable — defaults
// to Roboflow's cloud (detect.roboflow.com), but can point at a locally-run
// `inference` server (see ../../../local-inference/) instead, e.g.
// http://127.0.0.1:9001. Both speak the exact same request format (same
// path shape, same raw-base64 body), confirmed by direct testing — no other
// code needs to change to switch between them. Measured trade-off (this
// model, this machine): cloud ~200ms mean, local ~450ms mean (RF-DETR-large
// only gets partial CoreML acceleration on Apple Silicon today — see
// reports/training/2026-09-14_maturv3-rfdetr-large-full-eval.md) — local is
// slower but has no internet dependency, no Roboflow usage cost, and
// footage never leaves the machine.
import { Router } from "express";
import { isApiKeyConfigured } from "../lib/envConfig.js";

const router = Router();
const DEFAULT_API_URL = "https://detect.roboflow.com";

router.post("/", async (req, res) => {
  const { image } = req.body || {};
  if (!image || typeof image !== "string") {
    return res.status(400).json({ error: "Missing 'image' (base64 JPEG string) in request body." });
  }

  const { ROBOFLOW_API_KEY, ROBOFLOW_MODEL_ID, ROBOFLOW_MODEL_VERSION, ROBOFLOW_API_URL } = process.env;
  if (!isApiKeyConfigured()) {
    return res.status(503).json({
      error: "ROBOFLOW_API_KEY is not configured. Set it in Settings, or in backend/.env (see .env.example).",
    });
  }

  // Strip an optional data URL prefix ("data:image/jpeg;base64,...") — the
  // frontend is expected to send the raw base64 payload, but this guards
  // against either form being posted.
  const base64 = image.includes(",") ? image.split(",", 2)[1] : image;

  const apiBase = (ROBOFLOW_API_URL || DEFAULT_API_URL).replace(/\/+$/, "");
  const url = `${apiBase}/${ROBOFLOW_MODEL_ID}/${ROBOFLOW_MODEL_VERSION}?api_key=${encodeURIComponent(ROBOFLOW_API_KEY)}`;
  const started = Date.now();
  try {
    const rfRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: base64, // raw base64 as the entire body — see the note above
    });
    const latencyMs = Date.now() - started;

    if (!rfRes.ok) {
      const text = await rfRes.text().catch(() => "");
      return res.status(rfRes.status).json({
        error: `Roboflow inference request failed (${rfRes.status}).`,
        detail: text.slice(0, 500),
      });
    }

    const data = await rfRes.json();
    return res.json({ ...data, latencyMs });
  } catch (err) {
    return res.status(502).json({ error: "Could not reach Roboflow inference API.", detail: String(err) });
  }
});

export default router;
