import { useEffect, useRef } from "react";
import { naturalSizeOf } from "../utils/frame.js";

// A live, magnified view of exactly the rectangle currently being dragged in
// CropOverlay — lets you see a small or distant subject clearly while
// positioning the detection area, instead of eyeballing a tiny region on the
// full preview. Letterboxed (not stretched) so the crop's real proportions
// stay honest, whatever shape it is — this is what makes a deliberately
// non-square crop (a wide strip along one lane, say) easy to get right.
export default function CropZoomPreview({ getFrame, rect, width = 280, height = 210 }) {
  const canvasRef = useRef(null);
  const rafRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    const draw = () => {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);

      const frame = getFrame?.();
      if (frame && rect && rect.width > 0 && rect.height > 0) {
        try {
          const { width: naturalW, height: naturalH } = naturalSizeOf(frame);
          if (naturalW > 0 && naturalH > 0) {
            const cropAspect = (rect.width * naturalW) / (rect.height * naturalH);
            const boxAspect = width / height;
            let drawW = width;
            let drawH = height;
            let offsetX = 0;
            let offsetY = 0;
            if (cropAspect > boxAspect) {
              drawH = width / cropAspect;
              offsetY = (height - drawH) / 2;
            } else {
              drawW = height * cropAspect;
              offsetX = (width - drawW) / 2;
            }
            ctx.drawImage(
              frame,
              rect.x * naturalW,
              rect.y * naturalH,
              rect.width * naturalW,
              rect.height * naturalH,
              offsetX,
              offsetY,
              drawW,
              drawH
            );
          }
        } catch {
          /* frame not decoded/ready this tick — try again next frame */
        }
      }
      rafRef.current = requestAnimationFrame(draw);
    };
    draw();
    return () => rafRef.current && cancelAnimationFrame(rafRef.current);
  }, [getFrame, rect, width, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width,
        height,
        maxWidth: "100%",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--border-hover)",
        display: "block",
      }}
    />
  );
}
