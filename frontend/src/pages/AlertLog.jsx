import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { api } from "../api/client.js";
import { ALL_ZONES, zoneLabel } from "../utils/zonemap.js";
import AlertModal from "../components/AlertModal.jsx";

const PAGE_SIZE = 20;

export default function AlertLog() {
  const [alerts, setAlerts] = useState(null);
  const [error, setError] = useState(null);
  const [modalAlert, setModalAlert] = useState(null);

  const [zoneFilter, setZoneFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [minConfidence, setMinConfidence] = useState(0);
  const [sort, setSort] = useState({ key: "timestamp", dir: "desc" });
  const [page, setPage] = useState(1);

  const load = async () => {
    setError(null);
    const { data, error: err } = await api.getAlerts();
    if (err) setError(err);
    else setAlerts(data);
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    if (!alerts) return [];
    return alerts.filter((a) => {
      if (zoneFilter !== "all" && a.zone !== zoneFilter) return false;
      const status = a.falseAlarm ? "false-alarm" : "confirmed";
      if (statusFilter !== "all" && status !== statusFilter) return false;
      if ((a.confidence ?? 0) < minConfidence) return false;
      const ts = new Date(a.timestamp).getTime();
      if (dateFrom && ts < new Date(dateFrom).getTime()) return false;
      if (dateTo && ts > new Date(dateTo).getTime() + 86400000) return false;
      return true;
    });
  }, [alerts, zoneFilter, statusFilter, minConfidence, dateFrom, dateTo]);

  const sorted = useMemo(() => {
    const rows = [...filtered];
    rows.sort((a, b) => {
      let av = a[sort.key];
      let bv = b[sort.key];
      if (sort.key === "timestamp") {
        av = new Date(av).getTime();
        bv = new Date(bv).getTime();
      }
      if (av == null) av = -Infinity;
      if (bv == null) bv = -Infinity;
      if (av < bv) return sort.dir === "asc" ? -1 : 1;
      if (av > bv) return sort.dir === "asc" ? 1 : -1;
      return 0;
    });
    return rows;
  }, [filtered, sort]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageRows = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const toggleSort = (key) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }));

  const handleMarkFalseAlarm = async (alert) => {
    const { error: err } = await api.markFalseAlarm(alert.id);
    if (err) {
      setError(err);
      return;
    }
    load();
  };

  const exportCSV = () => {
    const header = ["id", "timestamp", "confidence", "zone", "status"];
    const rows = sorted.map((a) => [
      a.id,
      a.timestamp,
      a.confidence ?? "",
      a.zone ?? "",
      a.falseAlarm ? "false-alarm" : "confirmed",
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aquaguard-alerts-${format(new Date(), "yyyy-MM-dd")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Alert Log</h1>
          <p className="page-subtitle">{alerts ? `${sorted.length} of ${alerts.length} alerts` : "Loading…"}</p>
        </div>
        <button className="btn btn-ghost" onClick={exportCSV} disabled={!alerts?.length}>
          Export CSV
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="field-row" style={{ flexWrap: "wrap" }}>
          <div className="field" style={{ minWidth: 140 }}>
            <label>From</label>
            <input type="date" className="input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div className="field" style={{ minWidth: 140 }}>
            <label>To</label>
            <input type="date" className="input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
          <div className="field" style={{ minWidth: 160 }}>
            <label>Zone</label>
            <select className="input" value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value)}>
              <option value="all">All zones</option>
              {ALL_ZONES.map((z) => (
                <option key={z} value={z}>
                  {zoneLabel(z)}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ minWidth: 160 }}>
            <label>Status</label>
            <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option>
              <option value="confirmed">Confirmed</option>
              <option value="false-alarm">False Alarm</option>
            </select>
          </div>
          <div className="field" style={{ minWidth: 180 }}>
            <label>Min. confidence ({Math.round(minConfidence * 100)}%)</label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={minConfidence}
              onChange={(e) => setMinConfidence(parseFloat(e.target.value))}
            />
          </div>
        </div>
      </div>

      <div className="card" style={{ padding: 0 }}>
        {!alerts ? (
          <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 32 }} />
            ))}
          </div>
        ) : sorted.length === 0 ? (
          <div style={{ padding: 32, textAlign: "center" }} className="text-secondary">
            No alerts match the current filters.
          </div>
        ) : (
          <>
            <table className="data-table">
              <thead>
                <tr>
                  <th onClick={() => toggleSort("timestamp")}>Timestamp {sort.key === "timestamp" ? (sort.dir === "asc" ? "▲" : "▼") : ""}</th>
                  <th onClick={() => toggleSort("confidence")}>Confidence {sort.key === "confidence" ? (sort.dir === "asc" ? "▲" : "▼") : ""}</th>
                  <th onClick={() => toggleSort("zone")}>Zone</th>
                  <th>Screenshot</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((a) => (
                  <tr key={a.id}>
                    <td>{format(new Date(a.timestamp), "yyyy-MM-dd HH:mm:ss")}</td>
                    <td>{a.confidence != null ? `${(a.confidence * 100).toFixed(0)}%` : "—"}</td>
                    <td>{zoneLabel(a.zone)}</td>
                    <td>
                      {a.imagePath && (
                        <img src={a.imagePath} alt="" className="thumb" onClick={() => setModalAlert(a)} />
                      )}
                    </td>
                    <td>
                      <span className={`badge ${a.falseAlarm ? "badge-muted" : "badge-danger"}`}>
                        {a.falseAlarm ? "False Alarm" : "Confirmed"}
                      </span>
                    </td>
                    <td>
                      {!a.falseAlarm && (
                        <button className="btn btn-sm btn-ghost" onClick={() => handleMarkFalseAlarm(a)}>
                          Mark as False Alarm
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: 12 }}>
              <span className="text-secondary">
                Page {page} of {totalPages}
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-sm btn-ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </button>
                <button className="btn btn-sm btn-ghost" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <AlertModal alert={modalAlert} onClose={() => setModalAlert(null)} />
    </div>
  );
}
