import { Router } from "express";
import { listAlertMetas, ALERTS_DIR, FALSE_ALARMS_DIR, dirUsage } from "../lib/storage.js";

const router = Router();

// GET /api/stats — aggregated stats over all alert metadata
router.get("/", async (_req, res) => {
  try {
    const alerts = await listAlertMetas(ALERTS_DIR);
    const total = alerts.length;
    const falseAlarms = alerts.filter((a) => a.falseAlarm).length;
    const falseAlarmRate = total > 0 ? falseAlarms / total : 0;

    const byHour = Array.from({ length: 24 }, () => 0);
    const byZone = {};
    for (const a of alerts) {
      const hour = new Date(a.timestamp).getHours();
      if (!Number.isNaN(hour)) byHour[hour] += 1;
      const zone = a.zone || "unknown";
      byZone[zone] = (byZone[zone] || 0) + 1;
    }

    const [alertsUsage, falseAlarmsUsage] = await Promise.all([dirUsage(ALERTS_DIR), dirUsage(FALSE_ALARMS_DIR)]);

    res.json({
      totalAlerts: total,
      falseAlarms,
      confirmedAlerts: total - falseAlarms,
      falseAlarmRate,
      alertsByHour: byHour,
      alertsByZone: byZone,
      storage: { alerts: alertsUsage, falseAlarms: falseAlarmsUsage },
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to compute stats.", detail: String(err) });
  }
});

export default router;
