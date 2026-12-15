import { createContext, useContext, useMemo, useState } from "react";

// Small shared bit of state so the Sidebar's "Inference: Active" indicator
// reflects whatever Live Monitor is doing, even though they're siblings in
// the route tree rather than parent/child.
const AppStatusContext = createContext(null);

export function AppStatusProvider({ children }) {
  const [monitoringActive, setMonitoringActive] = useState(false);
  const [modelLabel, setModelLabel] = useState("RF-DETR");
  const value = useMemo(
    () => ({ monitoringActive, setMonitoringActive, modelLabel, setModelLabel }),
    [monitoringActive, modelLabel]
  );
  return <AppStatusContext.Provider value={value}>{children}</AppStatusContext.Provider>;
}

export function useAppStatus() {
  const ctx = useContext(AppStatusContext);
  if (!ctx) throw new Error("useAppStatus must be used within AppStatusProvider");
  return ctx;
}
