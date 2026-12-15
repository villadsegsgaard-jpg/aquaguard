import { useEffect, useId, useRef } from "react";

// True-to-scale top view of the calibrated pool: the rectified photo (or
// plain water) with the heat layer, a 1 m / 5 m grid and a pin per alarm.
// The SVG overlay works directly in meters (viewBox = pool size), so grid
// lines and pins sit exactly where they are on the real pool.

export default function PoolTopView({ textureCanvas, textureVersion, dims, markers, showMarkers }) {
  const canvasRef = useRef(null);
  const clipId = useId();
  const { length: L, width: W, outline } = dims;
  // SVG y grows downward; pool v = 0 (camera side) is drawn at the bottom.
  const outlinePts = outline.map(([u, v]) => `${u},${W - v}`).join(" ");

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !textureCanvas) return;
    c.width = textureCanvas.width;
    c.height = textureCanvas.height;
    // Texture row 0 is pool v = 0, the camera's side; draw it at the bottom
    // so this view has the same orientation as the camera photo and 3D view.
    const ctx = c.getContext("2d");
    ctx.setTransform(1, 0, 0, -1, 0, c.height);
    ctx.drawImage(textureCanvas, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }, [textureCanvas, textureVersion]);

  const lines = [];
  for (let u = 1; u < L; u++) lines.push(["u", u]);
  for (let v = 1; v < W; v++) lines.push(["v", v]);
  const ticks = [];
  for (let u = 0; u <= L + 1e-6; u += 5) ticks.push(u);
  if (ticks[ticks.length - 1] < L - 0.5) ticks.push(L);

  return (
    <div className="pm-top">
      <div className="pm-top-pool" style={{ aspectRatio: `${L} / ${W}` }}>
        <canvas ref={canvasRef} />
        <svg viewBox={`0 0 ${L} ${W}`} preserveAspectRatio="none">
          <defs>
            <clipPath id={clipId}>
              <polygon points={outlinePts} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            {lines.map(([axis, m]) =>
              axis === "u" ? (
                <line
                  key={`u${m}`}
                  x1={m}
                  y1={0}
                  x2={m}
                  y2={W}
                  className={m % 5 === 0 ? "pm-grid major" : "pm-grid"}
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <line
                  key={`v${m}`}
                  x1={0}
                  y1={W - m}
                  x2={L}
                  y2={W - m}
                  className={m % 5 === 0 ? "pm-grid major" : "pm-grid"}
                  vectorEffect="non-scaling-stroke"
                />
              )
            )}
          </g>
          <polygon points={outlinePts} className="pm-top-outline" vectorEffect="non-scaling-stroke" />
          {showMarkers &&
            markers.map((m, i) => (
              <circle key={i} cx={m.u} cy={W - m.v} r={Math.max(L, W) / 90} className="pm-pin">
                <title>{`Alarm · ${new Date(m.timestamp).toLocaleString()} · ${m.u.toFixed(1)} m from shallow end, ${m.v.toFixed(1)} m from near side`}</title>
              </circle>
            ))}
        </svg>
      </div>
      <div className="pm-top-axis" style={{ fontSize: 11 }}>
        {ticks.map((u) => (
          <span key={u} style={{ left: `${(u / L) * 100}%` }}>
            {Number.isInteger(u) ? u : u.toFixed(1)} m
          </span>
        ))}
      </div>
      <div className="pm-top-ends">
        <span>Shallow end</span>
        <span>Deep end</span>
      </div>
    </div>
  );
}
