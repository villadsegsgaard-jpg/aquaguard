// Alert + false-alarm endpoints. All images travel as base64 PNG strings in
// JSON (kept consistent with /api/infer's base64-JPEG convention, rather
// than mixing in multipart/form-data for just this one route).
import { Router } from "express";
import archiver from "archiver";
import {
  listAlertMetas,
  saveAlert,
  markFalseAlarm,
  appendEvent,
  clearDir,
  ALERTS_DIR,
  FALSE_ALARMS_DIR,
} from "../lib/storage.js";
import { bus } from "../lib/bus.js";

const router = Router();

// Roboflow returns predictions with pixel-space, CENTER-anchored x/y and
// width/height, relative to whatever dimensions the submitted image had.
// The frontend always captures at 640x480 (per the capture spec), so that's
// the default reference frame; the frontend may override it explicitly.
function topDrowningPrediction(predictions = [], frameWidth = 640, frameHeight = 480) {
  const drowning = predictions
    .filter((p) => (p.class || "").toLowerCase() === "drowning")
    .sort((a, b) => b.confidence - a.confidence);
  const top = drowning[0];
  if (!top) return null;
  return {
    confidence: top.confidence,
    bbox: {
      x: (top.x - top.width / 2) / frameWidth,
      y: (top.y - top.height / 2) / frameHeight,
      width: top.width / frameWidth,
      height: top.height / frameHeight,
    },
  };
}

function base64ToBuffer(image) {
  const base64 = image.includes(",") ? image.split(",", 2)[1] : image;
  return Buffer.from(base64, "base64");
}

// POST /api/alert — { image, predictions, timestamp, zone, frameWidth?, frameHeight? }
router.post("/alert", async (req, res) => {
  const { image, predictions, timestamp, zone, frameWidth, frameHeight } = req.body || {};
  if (!image) return res.status(400).json({ error: "Missing 'image' (base64 PNG)." });

  const top = topDrowningPrediction(predictions, frameWidth, frameHeight) || {
    confidence: null,
    bbox: null,
  };
  const id = `alert_${Date.now()}`;
  const ts = timestamp || new Date().toISOString();

  try {
    const meta = await saveAlert({
      id,
      timestamp: ts,
      confidence: top.confidence,
      bbox: top.bbox,
      zone: zone || null,
      pngBuffer: base64ToBuffer(image),
    });
    await appendEvent({ type: "alert", alertId: id, timestamp: ts, zone: zone || null, confidence: top.confidence });
    bus.emit("event", { type: "alert", data: meta });
    res.status(201).json(meta);
  } catch (err) {
    res.status(500).json({ error: "Failed to save alert.", detail: String(err) });
  }
});

// POST /api/false-alarm — { alertId, image? }
router.post("/false-alarm", async (req, res) => {
  const { alertId, image } = req.body || {};
  if (!alertId) return res.status(400).json({ error: "Missing 'alertId'." });

  try {
    const faMeta = await markFalseAlarm(alertId, image ? base64ToBuffer(image) : null);
    await appendEvent({ type: "false-alarm", alertId, timestamp: faMeta.markedAt });
    bus.emit("event", { type: "false-alarm", data: faMeta });
    res.status(201).json(faMeta);
  } catch (err) {
    res.status(500).json({ error: "Failed to record false alarm.", detail: String(err) });
  }
});

// GET /api/alerts — all alert metadata, newest first
router.get("/alerts", async (_req, res) => {
  try {
    res.json(await listAlertMetas(ALERTS_DIR));
  } catch (err) {
    res.status(500).json({ error: "Failed to list alerts.", detail: String(err) });
  }
});

// GET /api/false-alarms — all false-alarm metadata
router.get("/false-alarms", async (_req, res) => {
  try {
    res.json(await listAlertMetas(FALSE_ALARMS_DIR));
  } catch (err) {
    res.status(500).json({ error: "Failed to list false alarms.", detail: String(err) });
  }
});

// DELETE /api/alerts — Settings: "Clear alert log"
router.delete("/alerts", async (_req, res) => {
  try {
    await clearDir(ALERTS_DIR);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to clear alert log.", detail: String(err) });
  }
});

// DELETE /api/false-alarms — Settings: "Clear false alarm log"
router.delete("/false-alarms", async (_req, res) => {
  try {
    await clearDir(FALSE_ALARMS_DIR);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to clear false alarm log.", detail: String(err) });
  }
});

// GET /api/export — Settings: "Export all data as ZIP" (alerts + false_alarms,
// screenshots and metadata as they sit on disk)
router.get("/export", (_req, res) => {
  res.attachment(`aquaguard-export-${Date.now()}.zip`);
  const archive = archiver("zip", { zlib: { level: 9 } });
  archive.on("error", (err) => res.status(500).end(String(err)));
  archive.pipe(res);
  archive.directory(ALERTS_DIR, "alerts");
  archive.directory(FALSE_ALARMS_DIR, "false_alarms");
  archive.finalize();
});

export default router;
