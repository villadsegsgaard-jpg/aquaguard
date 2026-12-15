import { Routes, Route, useLocation } from "react-router-dom";
import Sidebar from "./components/Sidebar.jsx";
import { AppStatusProvider } from "./AppStatusContext.jsx";
import { SettingsProvider } from "./SettingsContext.jsx";

import LiveMonitor from "./pages/LiveMonitor.jsx";
import AlertLog from "./pages/AlertLog.jsx";
import PoolMap from "./pages/PoolMap.jsx";
import Analytics from "./pages/Analytics.jsx";
import Settings from "./pages/Settings.jsx";

// Live Monitor owns real hardware/media state (webcam or screen-share
// stream, the inference polling loop, sustained-detection timers) that
// would otherwise die the moment its route unmounts — <Routes> below
// normally unmounts a page entirely when you navigate away from it, which
// used to mean switching to Settings silently killed an active screen
// share. This keeps Live Monitor mounted permanently and just hides it with
// CSS while another page is showing, so a running feed/recording keeps
// monitoring in the background no matter which page you're looking at. The
// other pages hold no hardware state, so they keep their normal
// mount-on-visit behavior (via <Routes> below) — including refetching their
// data fresh every time you navigate to them.
function PersistentLiveMonitor() {
  const location = useLocation();
  const isActive = location.pathname === "/";
  return (
    <div style={{ display: isActive ? "block" : "none" }}>
      <LiveMonitor />
    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <AppStatusProvider>
        <div className="app-shell">
          <Sidebar />
          <main className="main-content">
            <PersistentLiveMonitor />
            <Routes>
              <Route path="/" element={null} />
              <Route path="/alerts" element={<AlertLog />} />
              <Route path="/map" element={<PoolMap />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/settings" element={<Settings />} />
            </Routes>
          </main>
        </div>
      </AppStatusProvider>
    </SettingsProvider>
  );
}
