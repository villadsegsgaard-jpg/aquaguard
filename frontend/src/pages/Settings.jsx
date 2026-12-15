import { useEffect, useState } from "react";
import { useSettings } from "../SettingsContext.jsx";
import { useAudioAlarm } from "../hooks/useAudioAlarm.js";
import { api } from "../api/client.js";

function blankFrameBase64() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 64, 64);
  return canvas.toDataURL("image/jpeg", 0.8);
}

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Must match backend/routes/settings.js's CLOUD_API_URL/LOCAL_API_URL.
const CLOUD_API_URL = "https://detect.roboflow.com";
const LOCAL_API_URL = "http://127.0.0.1:9001";

export default function Settings() {
  const { settings, update, reset } = useSettings();
  const { play } = useAudioAlarm(settings.alarmVolume);

  const [health, setHealth] = useState(null);
  const [testResult, setTestResult] = useState(null);
  const [testing, setTesting] = useState(false);
  const [storage, setStorage] = useState(null);
  const [confirmClear, setConfirmClear] = useState(null); // "alerts" | "falseAlarms" | null

  // Roboflow config form — apiKey is write-only: the backend never sends the
  // current key back, so this field starts blank even when one is already
  // configured (see the "API key configured" hint instead).
  const [rfModelId, setRfModelId] = useState("");
  const [rfModelVersion, setRfModelVersion] = useState("");
  const [rfApiKey, setRfApiKey] = useState("");
  const [rfKeyVisible, setRfKeyVisible] = useState(false);
  const [rfApiUrl, setRfApiUrl] = useState(CLOUD_API_URL);
  const [rfSaving, setRfSaving] = useState(false);
  const [rfSaveResult, setRfSaveResult] = useState(null);

  const loadHealth = () => api.health().then(({ data }) => setHealth(data));

  useEffect(() => {
    loadHealth();
    api.getStats().then(({ data }) => setStorage(data?.storage));
    api.getRoboflowSettings().then(({ data }) => {
      if (data) {
        setRfModelId(data.modelId || "");
        setRfModelVersion(data.modelVersion || "");
        setRfApiUrl(data.apiUrl || CLOUD_API_URL);
      }
    });
  }, []);

  const saveRoboflowSettings = async (e) => {
    e.preventDefault();
    setRfSaving(true);
    setRfSaveResult(null);
    const payload = { modelId: rfModelId, modelVersion: rfModelVersion, apiUrl: rfApiUrl };
    if (rfApiKey.trim()) payload.apiKey = rfApiKey.trim();
    const { data, error } = await api.saveRoboflowSettings(payload);
    setRfSaving(false);
    if (error) {
      setRfSaveResult({ ok: false, message: error });
      return;
    }
    setRfApiKey(""); // never keep the typed key around in state longer than needed
    setRfSaveResult({ ok: true, message: "Saved to backend/.env — applied immediately, no restart needed." });
    setHealth((h) => ({ ...h, modelId: data.modelId, hasApiKey: data.hasApiKey }));
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    const started = performance.now();
    const { data, error } = await api.infer(blankFrameBase64());
    const roundTrip = Math.round(performance.now() - started);
    setTesting(false);
    setTestResult(
      error
        ? { ok: false, message: error }
        : { ok: true, message: `Connected — ${data.latencyMs ?? roundTrip} ms inference latency (${roundTrip} ms round-trip).` }
    );
  };

  const clearData = async (which) => {
    if (confirmClear !== which) {
      setConfirmClear(which);
      return;
    }
    setConfirmClear(null);
    if (which === "alerts") await api.clearAlerts();
    else await api.clearFalseAlarms();
    const { data } = await api.getStats();
    setStorage(data?.storage);
  };

  return (
    <div>
      <div className="page-header">
        <h1>Settings</h1>
      </div>

      <div className="grid-2col">
        <div className="card">
          <div className="card-title">
            Roboflow Configuration
            <span className={`badge ${health?.hasApiKey ? "badge-success" : "badge-warning"}`}>
              {health?.hasApiKey ? "API key configured" : "No API key set"}
            </span>
          </div>
          <div className="hint" style={{ marginBottom: 12 }}>
            Saving here writes to <code>backend/.env</code> on this machine and applies immediately — the
            key is write-only: once saved, it's never sent back to the browser, this field just goes blank
            again.
          </div>
          <form onSubmit={saveRoboflowSettings}>
            <div className="field">
              <label>API key</label>
              <div className="input-with-icon">
                <input
                  className="input"
                  type={rfKeyVisible ? "text" : "password"}
                  placeholder={health?.hasApiKey ? "•••••••••••••••••••• (leave blank to keep current)" : "rf_..."}
                  value={rfApiKey}
                  onChange={(e) => setRfApiKey(e.target.value)}
                  style={{ flex: 1 }}
                  autoComplete="off"
                />
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRfKeyVisible((v) => !v)}>
                  {rfKeyVisible ? "Hide" : "Show"}
                </button>
              </div>
            </div>
            <div className="field">
              <label>Inference source</label>
              <div className="radio-group">
                <div className={`radio-pill ${rfApiUrl === CLOUD_API_URL ? "active" : ""}`} onClick={() => setRfApiUrl(CLOUD_API_URL)}>
                  Roboflow Cloud
                </div>
                <div className={`radio-pill ${rfApiUrl === LOCAL_API_URL ? "active" : ""}`} onClick={() => setRfApiUrl(LOCAL_API_URL)}>
                  Local Server
                </div>
              </div>
              <div className="hint">
                {rfApiUrl === LOCAL_API_URL ? (
                  <>
                    Uses a self-hosted <code>inference</code> server running on this machine (
                    <code>local-inference/start.sh</code>) instead of Roboflow's cloud — no internet
                    dependency, no usage cost, footage never leaves the machine. Measured trade-off on this
                    setup: ~450ms mean vs. cloud's ~200ms (RF-DETR-large only gets partial CoreML
                    acceleration on Apple Silicon today — see{" "}
                    <code>local-inference/README.md</code>). Start it first, or Test Connection below will
                    fail.
                  </>
                ) : (
                  "Roboflow's hosted inference — the default, and currently the faster option for this model."
                )}
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label>Model ID (bare project slug — no workspace prefix)</label>
                <input className="input" value={rfModelId} onChange={(e) => setRfModelId(e.target.value)} placeholder="villads-matur-v1" />
              </div>
              <div className="field">
                <label>Version</label>
                <input
                  className="input"
                  type="number"
                  min="1"
                  value={rfModelVersion}
                  onChange={(e) => setRfModelVersion(e.target.value)}
                  placeholder="2"
                />
              </div>
            </div>
            <div className="hint" style={{ marginTop: -8, marginBottom: 12 }}>
              The inference URL is built as &#123;source above&#125;/&#123;Model ID&#125;/&#123;Version&#125; — same format
              whether cloud or local — so just the bare project slug, e.g. "villads-matur-v1", not
              workspace-qualified ("matur-kjjly/villads-matur-v1") and not the full trained-model id
              ("villads-matur-v1-2-rfdetr-small-t1", which already bakes in the version).
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn btn-primary" type="submit" disabled={rfSaving}>
                {rfSaving ? "Saving…" : "Save"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={testConnection} disabled={testing}>
                {testing ? "Testing…" : "Test Connection"}
              </button>
            </div>
          </form>
          {rfSaveResult && (
            <div
              className={rfSaveResult.ok ? "hint" : "error-banner"}
              style={{ marginTop: 10, color: rfSaveResult.ok ? "var(--success)" : undefined }}
            >
              {rfSaveResult.message}
            </div>
          )}
          {testResult && (
            <div className={testResult.ok ? "hint" : "error-banner"} style={{ marginTop: 10, color: testResult.ok ? "var(--success)" : undefined }}>
              {testResult.message}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">Detection Settings</div>
          <div className="field">
            <label>Confidence threshold ({settings.confidenceThreshold.toFixed(2)})</label>
            <input
              type="range"
              min="0.05"
              max="0.95"
              step="0.01"
              value={settings.confidenceThreshold}
              onChange={(e) => update({ confidenceThreshold: parseFloat(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>Inference interval</label>
            <div className="radio-group">
              {[10, 50, 150, 250, 500, 1000, 2000, 5000].map((ms) => (
                <div
                  key={ms}
                  className={`radio-pill ${settings.inferenceIntervalMs === ms ? "active" : ""}`}
                  onClick={() => update({ inferenceIntervalMs: ms })}
                >
                  {ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`}
                </div>
              ))}
            </div>
            <div className="hint">
              How often a frame is sent for detection. A shorter interval keeps the box tracking closer to
              a moving person — at 2s (the old default), a box can trail well behind by the time it's
              drawn, since the person keeps moving during both the wait between frames and the ~0.2–0.8s
              Roboflow round-trip itself. Below that round-trip time (10ms/50ms included), a tick just
              fires again the instant the previous response comes back — it can't go faster than the real
              network/inference time, but nothing breaks either: requests never pile up, since a tick that
              starts before the previous one has returned is simply skipped.
            </div>
          </div>
          <div className="field">
            <label>Alert cooldown ({settings.alertCooldownSec}s between successive alerts)</label>
            <input
              type="range"
              min="0"
              max="60"
              step="1"
              value={settings.alertCooldownSec}
              onChange={(e) => update({ alertCooldownSec: parseInt(e.target.value, 10) })}
            />
          </div>
          <div className="field">
            <label>
              Sustained detection before alarm (
              {settings.sustainedThresholdRounds === 0
                ? "instant"
                : `${settings.sustainedThresholdRounds} round${settings.sustainedThresholdRounds === 1 ? "" : "s"}`}
              )
            </label>
            <input
              type="range"
              min="0"
              max="20"
              step="1"
              value={settings.sustainedThresholdRounds}
              onChange={(e) => update({ sustainedThresholdRounds: parseInt(e.target.value, 10) })}
            />
            <div className="hint">
              A detection shows as an amber warning box first; the siren only fires once someone reads as
              drowning for this many consecutive inference rounds in the same zone — a round count rather
              than seconds, so it means the same thing regardless of the inference interval above (e.g. 5
              rounds is ~0.75s at 150ms, but ~10s at 2s). 0 = alarm on the very first round.
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-title">Pool Configuration</div>
          <div className="field">
            <label>Pool name</label>
            <input className="input" value={settings.poolName} onChange={(e) => update({ poolName: e.target.value })} />
          </div>
          <div className="field">
            <label>Number of lanes ({settings.laneCount})</label>
            <input
              type="range"
              min="2"
              max="10"
              step="1"
              value={settings.laneCount}
              onChange={(e) => update({ laneCount: parseInt(e.target.value, 10) })}
            />
          </div>
        </div>

        <div className="card">
          <div className="card-title">Notifications</div>
          <div className="field">
            <label>Audio alarm</label>
            <div className={`toggle ${settings.audioEnabled ? "on" : ""}`} onClick={() => update({ audioEnabled: !settings.audioEnabled })}>
              <div className="knob" />
            </div>
          </div>
          <div className="field">
            <label>Alarm volume ({Math.round(settings.alarmVolume * 100)}%)</label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={settings.alarmVolume}
              onChange={(e) => update({ alarmVolume: parseFloat(e.target.value) })}
            />
          </div>
          <button className="btn btn-ghost" onClick={play}>
            Test alarm sound
          </button>
        </div>

        <div className="card" style={{ gridColumn: "1 / -1" }}>
          <div className="card-title">Data Management</div>
          <div className="hint" style={{ marginBottom: 12 }}>
            {storage
              ? `${storage.alerts.count} alerts (${formatBytes(storage.alerts.bytes)}) · ${storage.falseAlarms.count} false alarms (${formatBytes(storage.falseAlarms.bytes)})`
              : "Loading storage usage…"}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <a className="btn btn-ghost" href={api.exportZipUrl()}>
              Export all data as ZIP
            </a>
            <button className="btn btn-outline-danger" onClick={() => clearData("alerts")}>
              {confirmClear === "alerts" ? "Click again to confirm" : "Clear alert log"}
            </button>
            <button className="btn btn-outline-danger" onClick={() => clearData("falseAlarms")}>
              {confirmClear === "falseAlarms" ? "Click again to confirm" : "Clear false alarm log"}
            </button>
            <button className="btn btn-ghost" onClick={reset} style={{ marginLeft: "auto" }}>
              Reset settings to defaults
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
