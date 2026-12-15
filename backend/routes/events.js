import { Router } from "express";
import { readJSON, EVENTS_FILE } from "../lib/storage.js";

const router = Router();

// GET /api/events — full event log (alerts + false alarms + dismissals),
// newest first
router.get("/", async (_req, res) => {
  const events = await readJSON(EVENTS_FILE, []);
  res.json([...events].sort((a, b) => new Date(b.at) - new Date(a.at)));
});

export default router;
