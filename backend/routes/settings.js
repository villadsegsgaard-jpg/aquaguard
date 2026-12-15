import { Router } from "express";
import { updateEnvFile, isApiKeyConfigured } from "../lib/envConfig.js";

const router = Router();
const CLOUD_API_URL = "https://detect.roboflow.com";
const LOCAL_API_URL = "http://127.0.0.1:9001";

// GET /api/settings/roboflow — status only. The API key itself is NEVER
// returned here (write-only from the browser's point of view), only
// whether one is currently configured, plus the non-secret model fields.
router.get("/roboflow", (_req, res) => {
  res.json({
    hasApiKey: isApiKeyConfigured(),
    modelId: process.env.ROBOFLOW_MODEL_ID || "",
    modelVersion: process.env.ROBOFLOW_MODEL_VERSION || "",
    apiUrl: process.env.ROBOFLOW_API_URL || CLOUD_API_URL,
  });
});

// PUT /api/settings/roboflow — { apiKey?, modelId?, modelVersion?, apiUrl? }
// Persists into backend/.env and applies immediately to this process.
// apiKey is optional per-request so the model/version can be updated
// without having to resubmit the key (and the frontend never has the
// current key to resubmit anyway). apiUrl switches between Roboflow's
// cloud and a locally-run inference server (see ../../local-inference/) —
// both speak the same request format, see routes/infer.js.
router.put("/roboflow", async (req, res) => {
  const { apiKey, modelId, modelVersion, apiUrl } = req.body || {};
  const updates = {};

  if (apiKey !== undefined) {
    if (typeof apiKey !== "string" || !apiKey.trim()) {
      return res.status(400).json({ error: "apiKey must be a non-empty string." });
    }
    updates.ROBOFLOW_API_KEY = apiKey.trim();
  }
  if (modelId !== undefined) {
    if (typeof modelId !== "string" || !modelId.trim()) {
      return res.status(400).json({ error: "modelId must be a non-empty string." });
    }
    updates.ROBOFLOW_MODEL_ID = modelId.trim();
  }
  if (modelVersion !== undefined) {
    const v = String(modelVersion).trim();
    if (!v || !/^\d+$/.test(v)) {
      return res.status(400).json({ error: "modelVersion must be a positive integer." });
    }
    updates.ROBOFLOW_MODEL_VERSION = v;
  }
  if (apiUrl !== undefined) {
    if (typeof apiUrl !== "string" || !/^https?:\/\/.+/.test(apiUrl.trim())) {
      return res.status(400).json({ error: "apiUrl must be a valid http(s) URL." });
    }
    updates.ROBOFLOW_API_URL = apiUrl.trim().replace(/\/+$/, "");
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: "Nothing to update — provide apiKey, modelId, modelVersion and/or apiUrl." });
  }

  try {
    await updateEnvFile(updates);
    res.json({
      ok: true,
      hasApiKey: isApiKeyConfigured(),
      modelId: process.env.ROBOFLOW_MODEL_ID,
      modelVersion: process.env.ROBOFLOW_MODEL_VERSION,
      apiUrl: process.env.ROBOFLOW_API_URL || CLOUD_API_URL,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to save settings to backend/.env.", detail: String(err) });
  }
});

// GET /api/settings/roboflow/presets — the two known-good URLs, so the
// frontend doesn't need to hardcode them separately from this file.
router.get("/roboflow/presets", (_req, res) => {
  res.json({ cloud: CLOUD_API_URL, local: LOCAL_API_URL });
});

export default router;
