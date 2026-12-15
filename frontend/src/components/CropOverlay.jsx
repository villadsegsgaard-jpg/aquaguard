import { useRef } from "react";

const HANDLE_SIZE = 12;
const MIN_SIZE = 0.08;

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

// Draws the "detection area" rectangle over a video/image preview.
// `editable` makes it draggable (move) and resizable — 4 corner handles for
// the usual diagonal resize, plus 4 edge (midpoint) handles that adjust only
// width or only height, so a deliberately non-square crop (a wide strip
// along one lane, say) is one straight drag rather than a fiddly diagonal
// one. Read-only mode just shows a static outline of the region actually
// being sent for inference. Coordinates are normalized (0-1) relative to
// the preview box, matching the shape stored in LiveMonitor's crop state.
const CORNER_HANDLES = ["nw", "ne", "sw", "se"];
const EDGE_HANDLES = ["n", "s", "e", "w"];

export default function CropOverlay({ rect, onChange, editable = false }) {
  const containerRef = useRef(null);
  const dragRef = useRef(null); // { mode: "move"|"nw"|"ne"|"sw"|"se"|"n"|"s"|"e"|"w", start: {x,y}, startRect }

  const toNorm = (clientX, clientY) => {
    const box = containerRef.current.getBoundingClientRect();
    return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
  };

  const handlePointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;
    const cur = toNorm(e.clientX, e.clientY);
    const dx = cur.x - drag.start.x;
    const dy = cur.y - drag.start.y;
    let { x, y, width, height } = drag.startRect;

    if (drag.mode === "move") {
      x = clamp(x + dx, 0, 1 - width);
      y = clamp(y + dy, 0, 1 - height);
    } else {
      if (drag.mode.includes("w")) {
        const newX = clamp(x + dx, 0, x + width - MIN_SIZE);
        width = x + width - newX;
        x = newX;
      }
      if (drag.mode.includes("e")) {
        width = clamp(width + dx, MIN_SIZE, 1 - x);
      }
      if (drag.mode.includes("n")) {
        const newY = clamp(y + dy, 0, y + height - MIN_SIZE);
        height = y + height - newY;
        y = newY;
      }
      if (drag.mode.includes("s")) {
        height = clamp(height + dy, MIN_SIZE, 1 - y);
      }
    }
    onChange({ x, y, width, height });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
    window.removeEventListener("pointermove", handlePointerMove);
    window.removeEventListener("pointerup", handlePointerUp);
  };

  const beginDrag = (mode) => (e) => {
    if (!editable) return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = { mode, start: toNorm(e.clientX, e.clientY), startRect: { ...rect } };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
  };

  if (!rect) return null;
  const pct = (v) => `${(v * 100).toFixed(3)}%`;

  return (
    <div ref={containerRef} style={{ position: "absolute", inset: 0, pointerEvents: editable ? "auto" : "none" }}>
      <div
        onPointerDown={beginDrag("move")}
        style={{
          position: "absolute",
          left: pct(rect.x),
          top: pct(rect.y),
          width: pct(rect.width),
          height: pct(rect.height),
          border: `2px ${editable ? "dashed" : "solid"} #5b6eff`,
          boxShadow: editable ? "0 0 0 9999px rgba(0,0,0,0.55)" : "none",
          cursor: editable ? "move" : "default",
        }}
      >
        {editable &&
          CORNER_HANDLES.map((corner) => (
            <div
              key={corner}
              onPointerDown={beginDrag(corner)}
              style={{
                position: "absolute",
                width: HANDLE_SIZE,
                height: HANDLE_SIZE,
                background: "#5b6eff",
                border: "2px solid #fff",
                borderRadius: 2,
                cursor: `${corner}-resize`,
                top: corner.includes("n") ? -HANDLE_SIZE / 2 : "auto",
                bottom: corner.includes("s") ? -HANDLE_SIZE / 2 : "auto",
                left: corner.includes("w") ? -HANDLE_SIZE / 2 : "auto",
                right: corner.includes("e") ? -HANDLE_SIZE / 2 : "auto",
              }}
            />
          ))}

        {editable &&
          EDGE_HANDLES.map((edge) => {
            const vertical = edge === "n" || edge === "s"; // resizes height only
            return (
              <div
                key={edge}
                onPointerDown={beginDrag(edge)}
                style={{
                  position: "absolute",
                  width: vertical ? 28 : HANDLE_SIZE,
                  height: vertical ? HANDLE_SIZE : 28,
                  background: "#5b6eff",
                  border: "2px solid #fff",
                  borderRadius: 3,
                  cursor: vertical ? "ns-resize" : "ew-resize",
                  top: edge === "n" ? -HANDLE_SIZE / 2 : edge === "s" ? "auto" : "50%",
                  bottom: edge === "s" ? -HANDLE_SIZE / 2 : "auto",
                  left: edge === "w" ? -HANDLE_SIZE / 2 : edge === "e" ? "auto" : "50%",
                  right: edge === "e" ? -HANDLE_SIZE / 2 : "auto",
                  transform: vertical ? "translateX(-50%)" : "translateY(-50%)",
                }}
              />
            );
          })}
      </div>
    </div>
  );
}
