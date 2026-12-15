import { useEffect, useMemo, useState } from "react";
import { format, eachDayOfInterval, subDays, isSameDay } from "date-fns";
import { api } from "../api/client.js";
import ChartPanel from "../components/ChartPanel.jsx";
import { ALL_ZONES, zoneLabel } from "../utils/zonemap.js";

const HOUR_LABELS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}h`);

export default function Analytics() {
  const [stats, setStats] = useState(null);
  const [events, setEvents] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    (async () => {
      const [s, e] = await Promise.all([api.getStats(), api.getEvents()]);
      if (s.error || e.error) setError(s.error || e.error);
      setStats(s.data);
      setEvents(e.data);
    })();
  }, []);

  const loading = !stats || !events;

  // --- Panel 1: alerts by hour, colored by percentile ---
  const byHour = stats?.alertsByHour || Array(24).fill(0);
  const sortedDesc = [...byHour].sort((a, b) => b - a);
  const top25Threshold = sortedDesc[Math.max(0, Math.floor(24 * 0.25) - 1)] || Infinity;
  const nonZero = byHour.filter((v) => v > 0);
  const average = nonZero.length ? nonZero.reduce((a, b) => a + b, 0) / nonZero.length : 0;
  const hourColors = byHour.map((v) => {
    if (v === 0) return "#2a2a2a";
    if (v >= top25Threshold && v > 0) return "#ff4444";
    if (v >= average) return "#f59e0b";
    return "#555555";
  });
  const peakHour = byHour.indexOf(Math.max(...byHour));
  const hasHourData = byHour.some((v) => v > 0);

  const hourData = {
    labels: HOUR_LABELS,
    datasets: [{ label: "Alerts", data: byHour, backgroundColor: hourColors, borderRadius: 3, barPercentage: 0.7 }],
  };

  // --- Panel 2: 30-day rolling line ---
  const last30 = useMemo(() => eachDayOfInterval({ start: subDays(new Date(), 29), end: new Date() }), []);
  const dailyCounts = useMemo(() => {
    if (!events) return { total: [], confirmed: [] };
    const total = last30.map((day) => events.filter((e) => e.type === "alert" && isSameDay(new Date(e.at), day)).length);
    const falseAlarmIds = new Set(events.filter((e) => e.type === "false-alarm").map((e) => e.alertId));
    const confirmed = last30.map(
      (day) =>
        events.filter((e) => e.type === "alert" && isSameDay(new Date(e.at), day) && !falseAlarmIds.has(e.alertId))
          .length
    );
    return { total, confirmed };
  }, [events, last30]);

  const lineData = {
    labels: last30.map((d) => format(d, "MMM d")),
    datasets: [
      { label: "Total alerts", data: dailyCounts.total, borderColor: "#5b6eff", backgroundColor: "transparent", tension: 0.3 },
      { label: "Confirmed", data: dailyCounts.confirmed, borderColor: "#ff4444", backgroundColor: "transparent", tension: 0.3 },
    ],
  };

  // --- Panel 3: false alarm donut ---
  const total = stats?.totalAlerts || 0;
  const falseAlarms = stats?.falseAlarms || 0;
  const confirmed = stats?.confirmedAlerts || 0;
  const falseAlarmRate = stats?.falseAlarmRate ?? 0;
  // With zero alerts logged, a [1, 0] fallback would render as a solid red
  // ring — visually indistinguishable from "100% confirmed". Render a flat
  // neutral-gray ring instead so an empty state can't be misread as data.
  const donutData = {
    labels: ["Confirmed", "False alarms"],
    datasets: total
      ? [{ data: [confirmed, falseAlarms], backgroundColor: ["#ff4444", "#555555"], borderWidth: 0 }]
      : [{ data: [1], backgroundColor: ["#2a2a2a"], borderWidth: 0 }],
  };

  // --- Panel 4: zone matrix ---
  const byZone = stats?.alertsByZone || {};
  const maxZoneCount = Math.max(1, ...ALL_ZONES.map((z) => byZone[z] || 0));

  // --- Pattern detection (rule-based, derived at render time) ---
  const insights = useMemo(() => {
    const list = [];
    if (hasHourData) {
      list.push(`Peak drowning risk detected around ${String(peakHour).padStart(2, "0")}:00–${String((peakHour + 1) % 24).padStart(2, "0")}:00.`);
    }
    const deepCount = (byZone["deep-a"] || 0) + (byZone["deep-b"] || 0);
    if (total > 0 && deepCount > 0) {
      list.push(`Deep end accounts for ${Math.round((deepCount / total) * 100)}% of all alerts.`);
    }
    if (events?.length) {
      const alertEvents = events.filter((e) => e.type === "alert");
      const weekend = alertEvents.filter((e) => [0, 6].includes(new Date(e.at).getDay())).length;
      const weekday = alertEvents.length - weekend;
      const weekendAvg = weekend / 2;
      const weekdayAvg = weekday / 5;
      if (weekdayAvg > 0 && weekend > 0) {
        list.push(`Weekend alerts are ${(weekendAvg / weekdayAvg).toFixed(1)}× the per-day weekday rate.`);
      }
    }
    if (list.length === 0) list.push("Not enough alert history yet to identify patterns.");
    return list;
  }, [hasHourData, peakHour, byZone, total, events]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Analytics</h1>
          <p className="page-subtitle">Aggregated patterns across all logged alerts</p>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {loading ? (
        <div className="grid-2col">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="card skeleton" style={{ height: 260 }} />
          ))}
        </div>
      ) : (
        <>
          <div className="grid-2col">
            <div className="card">
              <div className="card-title">Alerts by hour of day</div>
              <ChartPanel type="bar" data={hourData} options={{ plugins: { legend: { display: false } } }} />
              {hasHourData && (
                <div className="hint" style={{ marginTop: 8 }}>
                  Peak risk: {String(peakHour).padStart(2, "0")}:00–{String((peakHour + 1) % 24).padStart(2, "0")}:00
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-title">Alerts over time (30 days)</div>
              <ChartPanel type="line" data={lineData} />
            </div>

            <div className="card">
              <div className="card-title">False alarm rate</div>
              <div style={{ position: "relative" }}>
                <ChartPanel type="doughnut" data={donutData} options={{ cutout: "72%" }} />
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexDirection: "column",
                    pointerEvents: "none",
                  }}
                >
                  {total ? (
                    <>
                      <div style={{ fontSize: 22, fontWeight: 600 }}>{Math.round(falseAlarmRate * 100)}%</div>
                      <div className="text-secondary" style={{ fontSize: 11 }}>
                        false alarm rate
                      </div>
                    </>
                  ) : (
                    <div className="text-secondary" style={{ fontSize: 12 }}>
                      No alerts yet
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-title">Zone risk matrix</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                {ALL_ZONES.map((zone) => {
                  const count = byZone[zone] || 0;
                  const intensity = count / maxZoneCount;
                  return (
                    <div
                      key={zone}
                      title={`${zoneLabel(zone)}: ${count} alerts (${total ? Math.round((count / total) * 100) : 0}%)`}
                      style={{
                        aspectRatio: "1.4",
                        borderRadius: "var(--radius-sm)",
                        background: `rgba(255,68,68,${0.08 + intensity * 0.6})`,
                        border: "1px solid var(--border)",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 11,
                        gap: 2,
                      }}
                    >
                      <span className="text-secondary" style={{ fontSize: 10 }}>
                        {zoneLabel(zone)}
                      </span>
                      <span style={{ fontWeight: 600 }}>{count}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="card" style={{ marginTop: 20 }}>
            <div className="card-title">Identified Patterns</div>
            <ul style={{ paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
              {insights.map((text, i) => (
                <li key={i} style={{ fontSize: 12.5 }}>
                  {text}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
