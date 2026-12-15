import { useRef, useState } from "react";
import { nearestEdge } from "../utils/homography.js";

// The saved camera photo with the calibration drawn on top: the reference
// rectangle (dashed, corners 1-4) and the pool outline (solid, any number of
// points). In edit mode, `step` decides which of the two clicks edit:
//   - "reference": click 4 corners in order, then drag them to fine-tune.
//   - "outline": click to add points along the water's edge; clicking close
//     to an existing edge inserts a point there; drag points to move them.
// Outside edit mode it also shows a pin for every alarm at its original
// on-screen position.

const VB_W = 1000;
const INSERT_DIST = 0.012; // normalized; how close to an edge a click inserts

export default function CameraCalibration({
  imageUrl,
  aspect,
  reference,
  outline,
  editing,
  step,
  onReferenceChange,
  onOutlineChange,
  markers = [],
}) {
  const svgRef = useRef(null);
  const [drag, setDrag] = useState(null); // { layer: "ref" | "outline", index }
  const vbH = VB_W / (aspect || 4 / 3);
  const ref = reference || [];
  const out = outline || [];

  const toNorm = (e) => {
    const r = svgRef.current.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    ];
  };

  const onPointerDown = (e) => {
    if (!editing) return;
    const { layer, index } = e.target.dataset || {};
    if (layer) {
      e.preventDefault();
      svgRef.current.setPointerCapture(e.pointerId);
      setDrag({ layer, index: Number(index) });
      return;
    }
    const p = toNorm(e);
    if (step === "reference") {
      if (ref.length < 4) onReferenceChange([...ref, p]);
      return;
    }
    if (out.length >= 3) {
      // Aspect-correct distance, so "close to an edge" means the same in x and y.
      const scaled = (q) => [q[0], q[1] / (aspect || 4 / 3)];
      const near = nearestEdge(scaled(p), out.map(scaled));
      if (near.dist < INSERT_DIST) {
        const next = out.slice();
        next.splice(near.index + 1, 0, p);
        onOutlineChange(next);
        return;
      }
    }
    onOutlineChange([...out, p]);
  };
  const onPointerMove = (e) => {
    if (!drag) return;
    const p = toNorm(e);
    if (drag.layer === "ref") {
      const next = ref.slice();
      next[drag.index] = p;
      onReferenceChange(next);
    } else {
      const next = out.slice();
      next[drag.index] = p;
      onOutlineChange(next);
    }
  };
  const endDrag = (e) => {
    if (!drag) return;
    svgRef.current.releasePointerCapture?.(e.pointerId);
    setDrag(null);
  };

  const P = (c) => [c[0] * VB_W, c[1] * vbH];
  const pts = (list) => list.map((c) => P(c).join(",")).join(" ");
  const mid = (a, b) => [(P(a)[0] + P(b)[0]) / 2, (P(a)[1] + P(b)[1]) / 2];
  const editRef = editing && step === "reference";
  const editOutline = editing && step === "outline";

  return (
    <div className="pm-camera" style={{ aspectRatio: aspect || 4 / 3 }}>
      <img src={imageUrl} alt="Saved camera view of the pool" draggable={false} />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB_W} ${vbH}`}
        preserveAspectRatio="none"
        className={editing ? "pm-camera-svg editing" : "pm-camera-svg"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {/* pool outline */}
        {out.length >= 2 &&
          (out.length >= 3 ? (
            <polygon
              points={pts(out)}
              className={editOutline ? "pm-shape active" : "pm-shape"}
              vectorEffect="non-scaling-stroke"
            />
          ) : (
            <polyline points={pts(out)} className="pm-shape active" vectorEffect="non-scaling-stroke" />
          ))}

        {/* reference rectangle */}
        {ref.length >= 2 && (
          <polygon
            points={pts(ref)}
            className={`pm-outline ${ref.length === 4 ? "closed" : ""} ${editing && !editRef ? "dim" : ""}`}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {(editRef || !out.length) && ref.length >= 2 && (
          <text className="pm-edge-label" x={mid(ref[0], ref[1])[0]} y={mid(ref[0], ref[1])[1] - 14}>
            length
          </text>
        )}
        {(editRef || !out.length) && ref.length >= 3 && (
          <text className="pm-edge-label" x={mid(ref[1], ref[2])[0] + 14} y={mid(ref[1], ref[2])[1]}>
            width
          </text>
        )}

        {!editing &&
          markers.map((m, i) => (
            <circle key={i} cx={m.localX * VB_W} cy={m.localY * vbH} r={7} className="pm-pin">
              <title>{`Alarm · ${new Date(m.timestamp).toLocaleString()}`}</title>
            </circle>
          ))}

        {out.map((c, i) => {
          const [x, y] = P(c);
          return (
            <circle
              key={`o${i}`}
              cx={x}
              cy={y}
              r={editOutline ? 9 : 4}
              className="pm-shape-point"
              data-layer={editOutline ? "outline" : undefined}
              data-index={editOutline ? i : undefined}
            />
          );
        })}
        {ref.map((c, i) => {
          const [x, y] = P(c);
          return (
            <g key={`r${i}`} className={editing && !editRef ? "pm-dim" : ""}>
              <circle
                cx={x}
                cy={y}
                r={editRef ? 15 : 9}
                className="pm-corner"
                data-layer={editRef ? "ref" : undefined}
                data-index={editRef ? i : undefined}
              />
              <text x={x} y={y + 1} className="pm-corner-num" pointerEvents="none">
                {i + 1}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
