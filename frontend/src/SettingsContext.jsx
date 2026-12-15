import { createContext, useContext, useEffect, useState } from "react";

// User-adjustable settings, persisted to localStorage so they survive a
// reload. NOTE: the Roboflow API key/model id/version are NOT stored here —
// they live only in the backend's .env file (readable/writable from the
// Settings page's "Roboflow Configuration" form, but via its own dedicated
// backend endpoint, never through this client-side settings store).
const DEFAULTS = {
  confidenceThreshold: 0.55,
  inferenceIntervalMs: 2000,
  alertCooldownSec: 10,
  // How many CONSECUTIVE inference rounds (not seconds — independent of
  // whatever inferenceIntervalMs is set to) a drowning detection must
  // persist in the same pool zone before the real alarm fires. Below that,
  // it only shows as a pending "warning" box — this is what keeps a single
  // flickery frame from setting off the siren. 0 = alarm on the first round.
  sustainedThresholdRounds: 3,
  audioEnabled: true,
  alarmVolume: 0.8,
  poolName: "Hallenbad",
  laneCount: 6,
};

const KEY = "aquaguard.settings.v1";

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

const SettingsContext = createContext(null);

export function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* storage unavailable (private mode etc.) — settings just won't persist */
    }
  }, [settings]);

  const update = (patch) => setSettings((s) => ({ ...s, ...patch }));
  const reset = () => setSettings(DEFAULTS);

  return <SettingsContext.Provider value={{ settings, update, reset }}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used within SettingsProvider");
  return ctx;
}
