// Lets an iPhone (or any phone) act as a camera over the local Wi-Fi: the
// phone opens https://<mac-ip>:<PHONE_PORT>/phone?k=<token> in Safari and
// sends JPEG frames over a WebSocket; Live Monitor receives them through
// /ws/phone-view on the normal backend port. Frames never leave this Mac.
//
// Safari only allows camera access on HTTPS, so this runs its own small HTTPS
// server with a self-signed certificate. It serves nothing but the phone page
// and the sender socket, so the rest of the API is not exposed over HTTPS.
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CERT_DIR = path.resolve(__dirname, "..", "certs");
const PHONE_PAGE = path.resolve(__dirname, "..", "public", "phone.html");
const MAX_FRAME_BYTES = 2 * 1024 * 1024;

// Random per server start: only someone who sees the URL in Live Monitor can send frames.
const token = crypto.randomBytes(9).toString("base64url");

// iPhone Personal Hotspot hands out 172.20.10.x. When the Mac is on the
// iPhone's hotspot (the setup for a pool without usable Wi-Fi), that address
// is the one the phone can reach, so it goes first.
const HOTSPOT_PREFIX = "172.20.10.";

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a.address)
    .sort((a, b) => Number(b.startsWith(HOTSPOT_PREFIX)) - Number(a.startsWith(HOTSPOT_PREFIX)));
}

function ensureCert() {
  const keyPath = path.join(CERT_DIR, "phone.key");
  const certPath = path.join(CERT_DIR, "phone.crt");
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    fs.mkdirSync(CERT_DIR, { recursive: true });
    const san = ["DNS:localhost", "IP:127.0.0.1", ...lanAddresses().map((ip) => `IP:${ip}`)].join(",");
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes",
      "-keyout", keyPath, "-out", certPath, "-days", "825",
      "-subj", "/CN=AquaGuard local", "-addext", `subjectAltName=${san}`,
    ], { stdio: "ignore" });
  }
  return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}

export function createPhoneRelay({ port }) {
  const senders = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  const viewers = new WebSocketServer({ noServer: true });

  const status = () => JSON.stringify({ type: "status", phones: senders.clients.size });
  const broadcastStatus = () => {
    for (const v of viewers.clients) if (v.readyState === v.OPEN) v.send(status());
  };

  senders.on("connection", (ws) => {
    broadcastStatus();
    ws.on("message", (data, isBinary) => {
      if (!isBinary) return;
      for (const v of viewers.clients) {
        // Skip a viewer that is still busy with earlier frames instead of queueing.
        if (v.readyState === v.OPEN && v.bufferedAmount < MAX_FRAME_BYTES) v.send(data, { binary: true });
      }
    });
    ws.on("close", broadcastStatus);
  });
  viewers.on("connection", (ws) => ws.send(status()));

  const server = https.createServer(ensureCert(), (req, res) => {
    const url = new URL(req.url, "https://localhost");
    if (url.pathname === "/phone") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      fs.createReadStream(PHONE_PAGE).pipe(res);
      return;
    }
    res.writeHead(404).end();
  });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "https://localhost");
    if (url.pathname !== "/ws/phone" || url.searchParams.get("k") !== token) {
      socket.destroy();
      return;
    }
    senders.handleUpgrade(req, socket, head, (ws) => senders.emit("connection", ws, req));
  });
  server.listen(port, "0.0.0.0");

  return {
    viewers,
    // Addresses are read on every call: in the pool the Mac may switch to the
    // iPhone's hotspot while AquaGuard is already running.
    info: async () => {
      const urls = lanAddresses().map((ip) => `https://${ip}:${port}/phone?k=${token}`);
      const qrSvg = urls.length ? await QRCode.toString(urls[0], { type: "svg", margin: 1, width: 138 }) : null;
      return { urls, qrSvg, hotspot: urls.some((u) => u.includes(HOTSPOT_PREFIX)), phones: senders.clients.size };
    },
  };
}
