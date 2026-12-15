import { zoneLabel } from "../utils/zonemap.js";

const STAGE_COPY = {
  warning: { label: null, color: "var(--danger)" },
  escalating: { label: "ESCALATING — RESPOND NOW", color: "var(--warning)" },
  critical: { label: "CRITICAL — UNACKNOWLEDGED", color: "var(--danger)" },
};

export default function AlertPanel({ alert, pendingCount, busy, onConfirm, onFalseAlarm, error, unacknowledgedSec = 0, escalationStage = "warning" }) {
  if (!alert) {
    return (
      <div className="card" style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: 320, gap: 8 }}>
        <div className="status-dot on" />
        <div className="text-secondary" style={{ marginTop: 8 }}>No active alerts</div>
        <div className="text-muted" style={{ fontSize: 12 }}>Monitoring will surface a panel here the moment a drowning is detected.</div>
      </div>
    );
  }

  const stage = STAGE_COPY[escalationStage] || STAGE_COPY.warning;

  return (
    <div
      className="card"
      style={{
        borderColor: escalationStage === "warning" ? "rgba(255,68,68,0.5)" : stage.color,
        background: "linear-gradient(180deg, rgba(255,68,68,0.08), var(--bg-card) 40%)",
        position: "relative",
        animation: escalationStage !== "warning" ? "aquaguard-pulse-border 1s ease-in-out infinite" : undefined,
      }}
    >
      {pendingCount > 0 && (
        <span className="badge badge-danger" style={{ position: "absolute", top: 14, right: 14 }}>
          {pendingCount + 1} alerts pending
        </span>
      )}

      <h2 style={{ color: "var(--danger)", fontSize: 20, marginBottom: 4 }}>⚠ DROWNING DETECTED</h2>
      <div className="text-secondary" style={{ marginBottom: 4 }}>
        {new Date(alert.timestamp).toLocaleTimeString()} · {(alert.confidence * 100).toFixed(0)}% confidence ·{" "}
        {zoneLabel(alert.zone)}
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 14 }}>
        <span style={{ fontVariantNumeric: "tabular-nums", fontSize: 13, color: stage.color, fontWeight: escalationStage !== "warning" ? 700 : 400 }}>
          Unacknowledged {unacknowledgedSec.toFixed(0)}s
        </span>
        {stage.label && (
          <span className="badge" style={{ background: stage.color, color: "#0a0a0a", fontWeight: 700 }}>
            {stage.label}
          </span>
        )}
      </div>

      {alert.imageDataUrl && (
        <img
          src={alert.imageDataUrl}
          alt="Captured alert frame"
          style={{
            width: "100%",
            maxHeight: "50vh", // portrait frames would otherwise push the buttons off screen
            objectFit: "contain",
            background: "#000",
            display: "block",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--border)",
            marginBottom: 14,
          }}
        />
      )}

      {error && <div className="error-banner">{error}</div>}

      <div style={{ display: "flex", gap: 10 }}>
        <button className="btn btn-danger" style={{ flex: 1 }} disabled={busy} onClick={onConfirm}>
          Confirm Alert
        </button>
        <button className="btn btn-outline-danger" style={{ flex: 1 }} disabled={busy} onClick={onFalseAlarm}>
          False Alarm
        </button>
      </div>
    </div>
  );
}
