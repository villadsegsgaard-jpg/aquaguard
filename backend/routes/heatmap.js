import { Router } from "express";
import {
  readJSON,
  writeJSON,
  appendHeatmapPoint,
  setHeatmapBackground,
  clearHeatmapBackground,
  setHeatmapCalibration,
  HEATMAP_FILE,
} from "../lib/storage.js";

const router = Router();

// GET /api/heatmap — { points, updatedAt, background: {path, capturedAt} | null }
router.get("/", async (_req, res) => {
  res.json(await readJSON(HEATMAP_FILE, { points: [], updatedAt: null, background: null }));
});

// POST /api/heatmap — { x, y, timestamp, zone, weight?, localX?, localY? }
// x/y are normalized (0-1) over the WHOLE pool frame, for the schematic
// heatmap/zone stats. localX/localY (also 0-1, optional) are normalized over
// whatever detection-area crop was active on Live Monitor at the moment of
// this detection — that's the same crop a saved heatmap background photo was
// captured from, so they're what places a pin at the right spot on it.
router.post("/", async (req, res) => {
  const { x, y, timestamp, zone, weight, localX, localY, class: cls } = req.body || {};
  if (typeof x !== "number" || typeof y !== "number") {
    return res.status(400).json({ error: "'x' and 'y' (normalized 0-1) are required." });
  }
  const point = {
    x,
    y,
    timestamp: timestamp || new Date().toISOString(),
    zone: zone || null,
    weight: weight ?? 1,
    localX: typeof localX === "number" ? localX : null,
    localY: typeof localY === "number" ? localY : null,
    class: cls || null,
  };
  try {
    const data = await appendHeatmapPoint(point);
    res.status(201).json(data);
  } catch (err) {
    res.status(500).json({ error: "Failed to append heatmap point.", detail: String(err) });
  }
});

// DELETE /api/heatmap — reset (used by Settings "Reset heatmap data").
// Deliberately leaves any saved background photo in place — that's a
// separate "what the map looks like" choice from "what data it's showing".
router.delete("/", async (req, res) => {
  const existing = await readJSON(HEATMAP_FILE, { points: [], updatedAt: null, background: null });
  const fresh = { points: [], updatedAt: new Date().toISOString(), background: existing.background || null };
  await writeJSON(HEATMAP_FILE, fresh);
  res.json(fresh);
});

// PUT /api/heatmap/background — { image: base64 JPEG }. Sets the Pool Map
// background photo (a Live Monitor screenshot, cropped to the active
// detection area if one was set) in place of the schematic pool diagram.
router.put("/background", async (req, res) => {
  const { image } = req.body || {};
  if (!image || typeof image !== "string") {
    return res.status(400).json({ error: "Missing 'image' (base64 JPEG)." });
  }
  const base64 = image.includes(",") ? image.split(",", 2)[1] : image;
  try {
    const data = await setHeatmapBackground(Buffer.from(base64, "base64"));
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: "Failed to save heatmap background.", detail: String(err) });
  }
});

// PUT /api/heatmap/calibration — { corners: [[x,y] x4], length, width,
// outline?: [[x,y] x3..100] | null, depthShallow, depthDeep }. `corners` are
// four points of a reference rectangle on the water whose real size is
// `length` x `width` (meters), clicked 1 -> 2 along its length, then 3 and 4.
// `outline` is the pool's edge as any number of points (omitted/null: the
// pool is the reference rectangle itself). All points are normalized (0-1)
// on the background photo. Lets Pool Map turn the oblique camera photo into a
// true-to-scale top-down / 3D view and place every detection at its real
// position in the pool.
router.put("/calibration", async (req, res) => {
  const { corners, outline, length, width, depthShallow, depthDeep } = req.body || {};
  const okPoint = (c) => Array.isArray(c) && c.length === 2 && c.every((v) => typeof v === "number" && v >= -0.5 && v <= 1.5);
  const okCorners = Array.isArray(corners) && corners.length === 4 && corners.every(okPoint);
  const okOutline =
    outline == null || (Array.isArray(outline) && outline.length >= 3 && outline.length <= 100 && outline.every(okPoint));
  const okNum = (v, max) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max;
  if (!okCorners || !okOutline || !okNum(length, 200) || !okNum(width, 200) || !okNum(depthShallow, 20) || !okNum(depthDeep, 20)) {
    return res.status(400).json({ error: "Invalid calibration (4 reference corners, optional outline of 3-100 points, positive sizes in meters)." });
  }
  try {
    res.json(
      await setHeatmapCalibration({
        corners,
        outline: outline || null,
        length,
        width,
        depthShallow,
        depthDeep,
        updatedAt: new Date().toISOString(),
      })
    );
  } catch (err) {
    res.status(400).json({ error: String(err.message || err) });
  }
});

// DELETE /api/heatmap/background — revert to the schematic pool diagram.
router.delete("/background", async (_req, res) => {
  try {
    res.json(await clearHeatmapBackground());
  } catch (err) {
    res.status(500).json({ error: "Failed to clear heatmap background.", detail: String(err) });
  }
});

export default router;
