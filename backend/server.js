import "dotenv/config";
import express from "express";
import cors from "cors";
import http from "node:http";
import { WebSocketServer } from "ws";

import { ensureDataDirs, DATA_DIR } from "./lib/storage.js";
import { bus } from "./lib/bus.js";
import { isApiKeyConfigured } from "./lib/envConfig.js";
import inferRouter from "./routes/infer.js";
import alertsRouter from "./routes/alerts.js";
import heatmapRouter from "./routes/heatmap.js";
import eventsRouter from "./routes/events.js";
import statsRouter from "./routes/stats.js";
import settingsRouter from "./routes/settings.js";
import { createPhoneRelay } from "./lib/phoneRelay.js";

const PORT = process.env.PORT || 3001;
const PHONE_PORT = Number(process.env.PHONE_PORT) || 3443;

await ensureDataDirs();

const app = express();
app.use(cors());
// Screenshots travel as base64 PNG/JPEG in JSON bodies — raise the default
// 100kb limit so a single video frame doesn't get rejected.
app.use(express.json({ limit: "15mb" }));

// Serve saved screenshots directly, so an alert's `imagePath`
// ("/data/alerts/alert_....png") resolves against this same origin.
app.use("/data", express.static(DATA_DIR));

app.use("/api/infer", inferRouter);
app.use("/api", alertsRouter); // exposes /api/alert, /api/false-alarm, /api/alerts, /api/false-alarms
app.use("/api/heatmap", heatmapRouter);
app.use("/api/events", eventsRouter);
app.use("/api/stats", statsRouter);
app.use("/api/settings", settingsRouter);

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, modelId: process.env.ROBOFLOW_MODEL_ID, hasApiKey: isApiKeyConfigured() })
);

const phoneRelay = createPhoneRelay({ port: PHONE_PORT });
app.get("/api/phone/info", async (_req, res) => res.json(await phoneRelay.info()));

// centralized error handler — never let a thrown error surface as a raw
// stack trace or a silent connection drop
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error.", detail: String(err?.message || err) });
});

const server = http.createServer(app);

// --- WebSocket push: broadcast new alerts/false-alarms to every connected
// client (e.g. a second monitoring screen) the moment they happen. The
// frontend also works via plain polling/fetch if WS is unavailable. ---
const wss = new WebSocketServer({ noServer: true });
// Two socket paths share this port, so upgrades are routed by hand.
server.on("upgrade", (req, socket, head) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const target = pathname === "/ws" ? wss : pathname === "/ws/phone-view" ? phoneRelay.viewers : null;
  if (!target) {
    socket.destroy();
    return;
  }
  target.handleUpgrade(req, socket, head, (ws) => target.emit("connection", ws, req));
});
function broadcast(event) {
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(payload);
  }
}
bus.on("event", broadcast);
wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "connected" }));
});

server.listen(PORT, () => {
  console.log(`AquaGuard backend listening on http://localhost:${PORT}`);
  console.log(`  Model: ${process.env.ROBOFLOW_MODEL_ID || "(unset)"} v${process.env.ROBOFLOW_MODEL_VERSION || "?"}`);
});
