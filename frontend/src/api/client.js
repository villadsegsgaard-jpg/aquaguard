// Thin fetch wrappers for every backend endpoint. Every call surfaces a
// consistent { data, error } shape rather than throwing, so components can
// always render an explicit error state instead of an unhandled rejection.

async function request(path, options = {}) {
  try {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const isJson = res.headers.get("content-type")?.includes("application/json");
    const body = isJson ? await res.json() : await res.text();
    if (!res.ok) {
      const message = (isJson && body?.error) || `Request failed (${res.status})`;
      return { data: null, error: message };
    }
    return { data: body, error: null };
  } catch (err) {
    return { data: null, error: err.message || "Network error — is the backend running?" };
  }
}

export const api = {
  infer: (imageBase64) =>
    request("/api/infer", { method: "POST", body: JSON.stringify({ image: imageBase64 }) }),

  createAlert: (payload) => request("/api/alert", { method: "POST", body: JSON.stringify(payload) }),

  markFalseAlarm: (alertId, imageBase64) =>
    request("/api/false-alarm", { method: "POST", body: JSON.stringify({ alertId, image: imageBase64 }) }),

  getAlerts: () => request("/api/alerts"),
  getFalseAlarms: () => request("/api/false-alarms"),

  getHeatmap: () => request("/api/heatmap"),
  postHeatmapPoint: (point) => request("/api/heatmap", { method: "POST", body: JSON.stringify(point) }),
  resetHeatmap: () => request("/api/heatmap", { method: "DELETE" }),
  setHeatmapBackground: (imageBase64) =>
    request("/api/heatmap/background", { method: "PUT", body: JSON.stringify({ image: imageBase64 }) }),
  clearHeatmapBackground: () => request("/api/heatmap/background", { method: "DELETE" }),
  setHeatmapCalibration: (calibration) =>
    request("/api/heatmap/calibration", { method: "PUT", body: JSON.stringify(calibration) }),

  getEvents: () => request("/api/events"),
  getStats: () => request("/api/stats"),

  clearAlerts: () => request("/api/alerts", { method: "DELETE" }),
  clearFalseAlarms: () => request("/api/false-alarms", { method: "DELETE" }),
  exportZipUrl: () => "/api/export",

  health: () => request("/api/health"),
  phoneInfo: () => request("/api/phone/info"),

  getRoboflowSettings: () => request("/api/settings/roboflow"),
  saveRoboflowSettings: (payload) =>
    request("/api/settings/roboflow", { method: "PUT", body: JSON.stringify(payload) }),
};

export function wsURL() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/ws`;
}
