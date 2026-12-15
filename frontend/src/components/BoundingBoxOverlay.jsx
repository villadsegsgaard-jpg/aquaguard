import { useEffect, useRef } from "react";

const COLORS = {
  drowning: { stroke: "#ff4444", fill: "rgba(255,68,68,0.18)", glow: "rgba(255,68,68,0.9)" },
  swimming: { stroke: "#5b6eff", fill: "rgba(91,110,255,0.12)", glow: "transparent" },
  "non-drowning": { stroke: "#5b6eff", fill: "rgba(91,110,255,0.12)", glow: "transparent" },
  "out of water": { stroke: "#555555", fill: "rgba(85,85,85,0.10)", glow: "transparent" },
};
// A drowning detection that hasn't yet persisted long enough to alarm (see
// LiveMonitor's sustained-detection tracking) is shown amber instead of red
// — a pending warning, not yet a confirmed alarm.
const WARNING_COLOR = { stroke: "#f59e0b", fill: "rgba(245,158,11,0.16)", glow: "rgba(245,158,11,0.85)" };
const DEFAULT_COLOR = { stroke: "#888888", fill: "rgba(136,136,136,0.10)", glow: "transparent" };

function colorFor(prediction) {
  if (prediction.displayState === "warning") return WARNING_COLOR;
  return COLORS[(prediction.class || "").toLowerCase()] || DEFAULT_COLOR;
}

// Transparent canvas drawn on top of the <video>. Predictions arrive in the
// pixel space of the captured frame (captureWidth x captureHeight, 640x480
// by default) and are rescaled to whatever size the canvas is actually
// rendered at, so boxes stay aligned regardless of the video's display size.
//
// `cropRect` (normalized {x,y,width,height}, or null/undefined for the full
// frame) is passed through whenever a detection-area crop is active: the
// preview still shows the *whole*, uncropped source, but captureWidth/Height
// only cover the cropped sub-rectangle that was actually sent for inference
// — so boxes need to be scaled into that smaller region and offset to its
// position, not stretched across the full preview.
// `mediaAspect` (width/height of the displayed source, optional): when the
// source is shown with object-fit: contain (image sequence), it is letterboxed
// inside the preview — boxes must be mapped into that visible image area, not
// across the whole preview including the black bars.
export default function BoundingBoxOverlay({ predictions, captureWidth, captureHeight, cropRect, mediaAspect }) {
  const canvasRef = useRef(null);
  const frameRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ro = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = canvas;
      canvas.width = clientWidth;
      canvas.height = clientHeight;
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const region = cropRect || { x: 0, y: 0, width: 1, height: 1 };
    let dispW = canvas.width, dispH = canvas.height, dispX = 0, dispY = 0;
    if (mediaAspect && canvas.width && canvas.height) {
      if (canvas.width / canvas.height > mediaAspect) {
        dispW = canvas.height * mediaAspect;
        dispX = (canvas.width - dispW) / 2;
      } else {
        dispH = canvas.width / mediaAspect;
        dispY = (canvas.height - dispH) / 2;
      }
    }
    const scaleX = (dispW * region.width) / captureWidth;
    const scaleY = (dispH * region.height) / captureHeight;
    const offsetX = dispX + dispW * region.x;
    const offsetY = dispY + dispH * region.y;

    let raf;
    const draw = () => {
      frameRef.current += 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const pulse = 0.55 + 0.45 * Math.abs(Math.sin(frameRef.current / 18));

      for (const p of predictions || []) {
        const { stroke, fill, glow } = colorFor(p);
        const w = p.width * scaleX;
        const h = p.height * scaleY;
        const x = offsetX + p.x * scaleX - w / 2;
        const y = offsetY + p.y * scaleY - h / 2;
        const isDrowning = (p.class || "").toLowerCase() === "drowning";

        ctx.save();
        if (isDrowning) {
          ctx.shadowColor = glow;
          ctx.shadowBlur = 14 * pulse;
        }
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, w, h);
        ctx.lineWidth = isDrowning ? 2.5 : 2;
        ctx.strokeStyle = stroke;
        ctx.strokeRect(x, y, w, h);
        ctx.restore();

        const label =
          p.displayState === "warning"
            ? `${p.class} ${(p.confidence * 100).toFixed(0)}% · round ${p.sustainedRounds}`
            : `${p.class} ${(p.confidence * 100).toFixed(0)}%`;
        ctx.font = "600 12px Inter, -apple-system, sans-serif";
        const textW = ctx.measureText(label).width;
        ctx.fillStyle = stroke;
        ctx.fillRect(x, Math.max(0, y - 18), textW + 10, 18);
        ctx.fillStyle = "#0a0a0a";
        ctx.fillText(label, x + 5, Math.max(13, y - 5));
      }

      if (predictions?.some((p) => (p.class || "").toLowerCase() === "drowning")) {
        raf = requestAnimationFrame(draw);
      }
    };
    draw();
    return () => raf && cancelAnimationFrame(raf);
  }, [predictions, captureWidth, captureHeight, cropRect, mediaAspect]);

  return (
    <canvas
      ref={canvasRef}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
    />
  );
}
