// storage.js — filesystem-backed persistence. No external DB, per spec.
// All alert/false-alarm metadata lives as one JSON file per record, next to
// its PNG screenshot. heatmap.json and events.json are single append-only
// JSON documents guarded by a simple in-process write queue (queueWrite)
// so two concurrent requests never interleave a read-modify-write.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
export const ALERTS_DIR = path.join(DATA_DIR, "alerts");
export const FALSE_ALARMS_DIR = path.join(DATA_DIR, "false_alarms");
export const HEATMAP_FILE = path.join(DATA_DIR, "heatmap.json");
export const HEATMAP_BG_FILE = path.join(DATA_DIR, "heatmap-background.jpg");
export const EVENTS_FILE = path.join(DATA_DIR, "events.json");

export async function ensureDataDirs() {
  await fs.mkdir(ALERTS_DIR, { recursive: true });
  await fs.mkdir(FALSE_ALARMS_DIR, { recursive: true });
  try {
    await fs.access(HEATMAP_FILE);
  } catch {
    await fs.writeFile(HEATMAP_FILE, JSON.stringify({ points: [], updatedAt: new Date().toISOString() }, null, 2));
  }
  try {
    await fs.access(EVENTS_FILE);
  } catch {
    await fs.writeFile(EVENTS_FILE, JSON.stringify([], null, 2));
  }
}

// --- tiny write queue so concurrent requests to the same JSON file serialize ---
const queues = new Map();
export function queueWrite(key, fn) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn).finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
  queues.set(key, next);
  return next;
}

export async function readJSON(file, fallback) {
  try {
    const raw = await fs.readFile(file, "utf-8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export async function writeJSON(file, data) {
  await fs.writeFile(file, JSON.stringify(data, null, 2));
}

// --- alerts ---
export async function listAlertMetas(dir = ALERTS_DIR) {
  const files = await fs.readdir(dir).catch(() => []);
  const jsonFiles = files.filter((f) => f.endsWith(".json"));
  const metas = await Promise.all(
    jsonFiles.map((f) => readJSON(path.join(dir, f), null))
  );
  const sortKey = (m) => new Date(m.timestamp || m.markedAt || 0).getTime();
  return metas.filter(Boolean).sort((a, b) => sortKey(b) - sortKey(a));
}

export async function saveAlert({ id, timestamp, confidence, bbox, zone, pngBuffer }) {
  const pngPath = path.join(ALERTS_DIR, `${id}.png`);
  const jsonPath = path.join(ALERTS_DIR, `${id}.json`);
  await fs.writeFile(pngPath, pngBuffer);
  const meta = {
    id,
    timestamp,
    confidence,
    bbox,
    zone,
    imagePath: `/data/alerts/${id}.png`,
    falseAlarm: false,
  };
  await writeJSON(jsonPath, meta);
  return meta;
}

export async function markFalseAlarm(alertId, pngBuffer) {
  const srcJson = path.join(ALERTS_DIR, `${alertId}.json`);
  const meta = await readJSON(srcJson, null);
  const markedAt = new Date().toISOString();

  if (meta) {
    meta.falseAlarm = true;
    await writeJSON(srcJson, meta);
  }

  const faPngPath = path.join(FALSE_ALARMS_DIR, `${alertId}.png`);
  const faJsonPath = path.join(FALSE_ALARMS_DIR, `${alertId}.json`);
  if (pngBuffer) {
    await fs.writeFile(faPngPath, pngBuffer);
  } else {
    // no fresh image posted — copy the original alert screenshot if it exists
    try {
      await fs.copyFile(path.join(ALERTS_DIR, `${alertId}.png`), faPngPath);
    } catch {
      /* no source screenshot available — metadata is still saved */
    }
  }
  const faMeta = { alertId, markedAt };
  await writeJSON(faJsonPath, faMeta);
  return faMeta;
}

// --- events ---
export async function appendEvent(event) {
  return queueWrite("events", async () => {
    const events = await readJSON(EVENTS_FILE, []);
    events.push({ ...event, id: event.id || `evt_${Date.now()}`, at: event.at || new Date().toISOString() });
    await writeJSON(EVENTS_FILE, events);
    return events;
  });
}

// --- storage usage / data management (Settings page) ---
export async function dirUsage(dir) {
  const files = await fs.readdir(dir).catch(() => []);
  let bytes = 0;
  let count = 0;
  for (const f of files) {
    if (f === ".gitkeep") continue;
    if (f.endsWith(".json")) count += 1; // one metadata JSON per record
    const stat = await fs.stat(path.join(dir, f)).catch(() => null);
    if (stat) bytes += stat.size;
  }
  return { count, bytes };
}

export async function clearDir(dir) {
  const files = await fs.readdir(dir).catch(() => []);
  await Promise.all(
    files.filter((f) => f !== ".gitkeep").map((f) => fs.unlink(path.join(dir, f)).catch(() => {}))
  );
}

// --- heatmap ---
export async function appendHeatmapPoint(point) {
  return queueWrite("heatmap", async () => {
    const data = await readJSON(HEATMAP_FILE, { points: [], updatedAt: null });
    data.points.push(point);
    data.updatedAt = new Date().toISOString();
    await writeJSON(HEATMAP_FILE, data);
    return data;
  });
}

// A single replaceable photo (a screenshot of the live/cropped camera or
// screen-share view, taken from Live Monitor's "Use for Heatmap") that Pool
// Map can show instead of the abstract top-down schematic — future detection
// points then get pinned onto it at their actual on-screen position rather
// than only feeding the blurred zone heatmap.
export async function setHeatmapBackground(jpegBuffer) {
  return queueWrite("heatmap", async () => {
    await fs.writeFile(HEATMAP_BG_FILE, jpegBuffer);
    const data = await readJSON(HEATMAP_FILE, { points: [], updatedAt: null });
    data.background = { path: "/data/heatmap-background.jpg", capturedAt: new Date().toISOString() };
    await writeJSON(HEATMAP_FILE, data);
    return data;
  });
}

// Perspective calibration for the current background photo: a reference
// rectangle (4 clicked points + its real size), the pool outline (any number
// of points, optional) and the depths; see PUT /api/heatmap/calibration. Stored on the background object itself, so taking a
// new background photo automatically drops a calibration that no longer fits.
export async function setHeatmapCalibration(calibration) {
  return queueWrite("heatmap", async () => {
    const data = await readJSON(HEATMAP_FILE, { points: [], updatedAt: null });
    if (!data.background) throw new Error("No heatmap background to calibrate.");
    data.background.calibration = calibration;
    await writeJSON(HEATMAP_FILE, data);
    return data;
  });
}

export async function clearHeatmapBackground() {
  return queueWrite("heatmap", async () => {
    await fs.unlink(HEATMAP_BG_FILE).catch(() => {});
    const data = await readJSON(HEATMAP_FILE, { points: [], updatedAt: null });
    data.background = null;
    await writeJSON(HEATMAP_FILE, data);
    return data;
  });
}
