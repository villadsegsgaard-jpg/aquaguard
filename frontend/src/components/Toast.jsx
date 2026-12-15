import { useEffect } from "react";

export default function Toast({ toast, onDismiss, durationMs = 3000 }) {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(onDismiss, durationMs);
    return () => clearTimeout(t);
  }, [toast, onDismiss, durationMs]);

  if (!toast) return null;

  return (
    <div
      style={{
        position: "fixed",
        bottom: 24,
        left: "50%",
        transform: "translateX(-50%)",
        background: "var(--bg-selected)",
        border: "1px solid var(--border-hover)",
        borderRadius: "var(--radius-md)",
        padding: "10px 18px",
        fontSize: 12.5,
        boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
        zIndex: 200,
      }}
      role="status"
    >
      {toast.text}
    </div>
  );
}
