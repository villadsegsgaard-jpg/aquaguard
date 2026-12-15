import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { useAudioAlarm, ESCALATE_AT_SEC, CONTINUOUS_AT_SEC } from "./useAudioAlarm.js";

// Owns the "active alert" panel + a FIFO queue for any further drowning
// detections that fire while one is already being reviewed (badge count),
// plus the unacknowledged-alarm escalation: a fresh alert chimes once: left
// unacknowledged, it starts repeating faster from ESCALATE_AT_SEC and
// becomes a continuous tone at CONTINUOUS_AT_SEC — see useAudioAlarm.js for
// the actual timeline. `unacknowledgedSec`/`escalationStage` track that same
// timeline for the UI (AlertPanel's timer + urgency styling).
export function useAlerts({ alarmVolume = 0.8, audioEnabled = true } = {}) {
  const [activeAlert, setActiveAlert] = useState(null);
  const [queue, setQueue] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [lastToast, setLastToast] = useState(null);
  const [unacknowledgedSec, setUnacknowledgedSec] = useState(0);
  const { startLoop, stopLoop } = useAudioAlarm(alarmVolume);
  const activeAlertStartedAtRef = useRef(null);

  // Drives the visual timer (independent of whether audio is enabled — you
  // should still see how long something has gone unacknowledged even muted).
  useEffect(() => {
    if (!activeAlert) {
      setUnacknowledgedSec(0);
      return undefined;
    }
    const startedAt = activeAlertStartedAtRef.current ?? Date.now();
    const tick = () => setUnacknowledgedSec((Date.now() - startedAt) / 1000);
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [activeAlert]);

  const activateAlert = useCallback(
    (candidate) => {
      activeAlertStartedAtRef.current = Date.now();
      setActiveAlert(candidate);
      if (audioEnabled) startLoop(activeAlertStartedAtRef.current);
    },
    [audioEnabled, startLoop]
  );

  const pushDetection = useCallback(
    (candidate) => {
      setActiveAlert((current) => {
        if (current) {
          setQueue((q) => [...q, candidate]);
          return current;
        }
        activateAlert(candidate);
        return candidate;
      });
    },
    [activateAlert]
  );

  const advanceQueue = useCallback(() => {
    stopLoop();
    setQueue((q) => {
      if (q.length === 0) {
        activeAlertStartedAtRef.current = null;
        setActiveAlert(null);
        return q;
      }
      const [next, ...rest] = q;
      activateAlert(next);
      return rest;
    });
  }, [activateAlert, stopLoop]);

  const confirm = useCallback(async () => {
    if (!activeAlert) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await api.createAlert({
      image: activeAlert.imageDataUrl,
      predictions: activeAlert.predictions,
      timestamp: activeAlert.timestamp,
      zone: activeAlert.zone,
    });
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setLastToast({ id: Date.now(), text: `Alert confirmed and logged (${data.id}).` });
    advanceQueue();
  }, [activeAlert, advanceQueue]);

  const markFalseAlarm = useCallback(async () => {
    if (!activeAlert) return;
    setBusy(true);
    setError(null);
    const alertId = activeAlert.id || `alert_${Date.parse(activeAlert.timestamp) || Date.now()}`;
    const { error: err } = await api.markFalseAlarm(alertId, activeAlert.imageDataUrl);
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setLastToast({ text: "Logged as false alarm — screenshot saved for retraining.", id: Date.now() });
    advanceQueue();
  }, [activeAlert, advanceQueue]);

  const dismissToast = useCallback(() => setLastToast(null), []);

  // "warning" (just appeared) -> "escalating" (repeating faster, past
  // ESCALATE_AT_SEC) -> "critical" (continuous tone, past CONTINUOUS_AT_SEC).
  const escalationStage =
    unacknowledgedSec >= CONTINUOUS_AT_SEC ? "critical" : unacknowledgedSec >= ESCALATE_AT_SEC ? "escalating" : "warning";

  return {
    activeAlert,
    pendingCount: queue.length,
    busy,
    error,
    toast: lastToast,
    unacknowledgedSec,
    escalationStage,
    pushDetection,
    confirm,
    markFalseAlarm,
    dismissToast,
  };
}
