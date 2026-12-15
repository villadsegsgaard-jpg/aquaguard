export default function StatusDot({ on, label }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className={`status-dot ${on ? "on" : "off"}`} />
      {label && <span>{label}</span>}
    </span>
  );
}
