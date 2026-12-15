import { useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { naturalSizeOf } from "../utils/frame.js";

// Longest side of the frame sent for inference. The source's aspect ratio is
// kept (4:3 webcam -> 640x480, 16:9 video -> 640x360, square image -> 640x640)
// instead of stretching everything to 640x480, which distorted people in
// non-4:3 sources and measurably hurt detection.
const CAPTURE_MAX = 640;
const DEFAULT_CAPTURE = { width: 640, height: 480 };

/**
 * Polls the backend's /api/infer endpoint on a fixed interval while
 * `running` is true, drawing the current frame into an offscreen canvas.
 *
 * `getFrame` abstracts over the actual source: it's called on every tick and
 * must return anything Canvas2D's drawImage() accepts (a <video>, <img>,
 * <canvas>, or ImageBitmap) that's ready to draw, or null/undefined if no
 * frame is available yet — this is what lets Live Monitor swap between the
 * webcam, a looping test video file, and a manually-advanced image sequence
 * without this hook caring which one is active.
 *
 * `cropRect` (optional, normalized {x,y,width,height} relative to the
 * source's own natural size) restricts what's actually sent for inference to
 * a sub-rectangle of the frame — the "detection area" crop. Left unset, the
 * whole frame is used, unchanged from before this existed.
 */
export function useInference({ getFrame, running, intervalMs = 2000, onResult, onError, cropRect }) {
  const [predictions, setPredictions] = useState([]);
  const [latencyMs, setLatencyMs] = useState(null);
  const [fps, setFps] = useState(0);
  const [captureSize, setCaptureSize] = useState(DEFAULT_CAPTURE);
  const canvasRef = useRef(null);
  const inFlightRef = useRef(false);
  const lastTickRef = useRef(0);

  useEffect(() => {
    if (!canvasRef.current) {
      canvasRef.current = document.createElement("canvas");
      canvasRef.current.width = DEFAULT_CAPTURE.width;
      canvasRef.current.height = DEFAULT_CAPTURE.height;
    }
  }, []);

  useEffect(() => {
    if (!running) return undefined;

    const tick = async () => {
      const frame = getFrame?.();
      const canvas = canvasRef.current;
      if (!frame || !canvas || inFlightRef.current) return;

      inFlightRef.current = true;
      let captureW = DEFAULT_CAPTURE.width;
      let captureH = DEFAULT_CAPTURE.height;
      try {
        const { width: naturalW, height: naturalH } = naturalSizeOf(frame);
        const region = cropRect || { x: 0, y: 0, width: 1, height: 1 };
        const srcW = region.width * naturalW;
        const srcH = region.height * naturalH;
        if (srcW > 0 && srcH > 0) {
          const scale = CAPTURE_MAX / Math.max(srcW, srcH);
          captureW = Math.max(1, Math.round(srcW * scale));
          captureH = Math.max(1, Math.round(srcH * scale));
        }
        if (canvas.width !== captureW) canvas.width = captureW;
        if (canvas.height !== captureH) canvas.height = captureH;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(frame, region.x * naturalW, region.y * naturalH, srcW, srcH, 0, 0, captureW, captureH);
      } catch (err) {
        inFlightRef.current = false;
        onError?.(err.message || "Could not read a frame from the current source.");
        return;
      }
      const dataUrl = canvas.toDataURL("image/jpeg", 0.8);

      const now = performance.now();
      const { data, error } = await api.infer(dataUrl);
      inFlightRef.current = false;

      if (error) {
        onError?.(error);
        return;
      }

      const preds = data?.predictions || [];
      setCaptureSize((prev) => (prev.width === captureW && prev.height === captureH ? prev : { width: captureW, height: captureH }));
      setPredictions(preds);
      setLatencyMs(data?.latencyMs ?? Math.round(performance.now() - now));

      if (lastTickRef.current) {
        const dt = (now - lastTickRef.current) / 1000;
        if (dt > 0) setFps(1 / dt);
      }
      lastTickRef.current = now;

      onResult?.(preds, { frameWidth: captureW, frameHeight: captureH, dataUrl, canvas });
    };

    const id = setInterval(tick, intervalMs);
    tick(); // fire immediately instead of waiting a full interval first
    return () => clearInterval(id);
    // `onResult`/`onError`/`cropRect` are intentionally in the dependency
    // array (not suppressed): LiveMonitor recreates onResult via useCallback
    // whenever the confidence threshold or alert cooldown changes, and
    // cropRect is a new object reference whenever the user applies a new
    // detection area — restarting the interval here is what makes those
    // take effect immediately instead of only updating the overlay's
    // *display* while the running loop keeps using a stale closure.
  }, [running, intervalMs, getFrame, onResult, onError, cropRect]);

  return { predictions, latencyMs, fps, captureSize };
}
