export default function AlertModal({ alert, onClose }) {
  if (!alert) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="page-header" style={{ marginBottom: 12 }}>
          <div>
            <h3>Alert {alert.id}</h3>
            <div className="page-subtitle">
              {new Date(alert.timestamp).toLocaleString()} · {((alert.confidence ?? 0) * 100).toFixed(0)}% ·{" "}
              {alert.zone || "unknown zone"}
            </div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        {alert.imagePath && (
          <img
            src={alert.imagePath}
            alt={`Alert ${alert.id}`}
            style={{ maxWidth: "70vw", maxHeight: "70vh", borderRadius: "var(--radius-md)", display: "block" }}
          />
        )}
      </div>
    </div>
  );
}
