import { useCallback, useEffect, useRef, useState } from "react";
import { useWebcam } from "../hooks/useWebcam.js";
import { useTestVideo } from "../hooks/useTestVideo.js";
import { useImageSequence } from "../hooks/useImageSequence.js";
import { useScreenShare } from "../hooks/useScreenShare.js";
import { useInference } from "../hooks/useInference.js";
import { usePhoneStream } from "../hooks/usePhoneStream.js";
import { useAlerts } from "../hooks/useAlerts.js";
import { useAppStatus } from "../AppStatusContext.jsx";
import { useSettings } from "../SettingsContext.jsx";
import BoundingBoxOverlay from "../components/BoundingBoxOverlay.jsx";
import CropOverlay from "../components/CropOverlay.jsx";
import CropZoomPreview from "../components/CropZoomPreview.jsx";
import AlertPanel from "../components/AlertPanel.jsx";
import Toast from "../components/Toast.jsx";
import { zoneFromBBox, toFullFrameBBox } from "../utils/zonemap.js";
import { naturalSizeOf } from "../utils/frame.js";
import { api } from "../api/client.js";

const SOURCES = [
  { key: "webcam", label: "Webcam" },
  { key: "iphone", label: "iPhone Camera" },
  { key: "screen", label: "Screen Recording" },
  { key: "file", label: "Test Video File" },
  { key: "images", label: "Image Sequence" },
];

const DEFAULT_DRAFT_CROP = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };

// Greedy matching of this round's drowning boxes to last round's tracks.
// Two boxes count as the same person when they overlap clearly (IoU >= 0.3)
// or when their centres are closer than half the larger box side — the
// person has moved a little between two rounds. Returns, per new box, the
// index of the matched track (or null). Each track is used at most once.
// All boxes are full-frame-normalized {x, y, width, height}.
export function matchTracks(tracks, boxes) {
  const pairs = [];
  tracks.forEach((t, ti) => {
    boxes.forEach((b, bi) => {
      const ix = Math.max(0, Math.min(t.bbox.x + t.bbox.width, b.x + b.width) - Math.max(t.bbox.x, b.x));
      const iy = Math.max(0, Math.min(t.bbox.y + t.bbox.height, b.y + b.height) - Math.max(t.bbox.y, b.y));
      const inter = ix * iy;
      const union = t.bbox.width * t.bbox.height + b.width * b.height - inter;
      const iou = union > 0 ? inter / union : 0;
      const dx = t.bbox.x + t.bbox.width / 2 - (b.x + b.width / 2);
      const dy = t.bbox.y + t.bbox.height / 2 - (b.y + b.height / 2);
      const dist = Math.hypot(dx, dy);
      const reach = 0.5 * Math.max(t.bbox.width, t.bbox.height, b.width, b.height);
      if (iou >= 0.3 || dist <= reach) pairs.push({ ti, bi, dist: dist - iou });
    });
  });
  pairs.sort((a, b) => a.dist - b.dist);
  const result = boxes.map(() => null);
  const usedTracks = new Set();
  for (const { ti, bi } of pairs) {
    if (result[bi] != null || usedTracks.has(ti)) continue;
    result[bi] = ti;
    usedTracks.add(ti);
  }
  return result;
}

export default function LiveMonitor() {
  const { settings, update } = useSettings();
  const { setMonitoringActive } = useAppStatus();
  const videoRef = useRef(null); // shared <video> element for webcam + screen + file sources
  const webcam = useWebcam(videoRef);
  const testVideo = useTestVideo(videoRef);
  const screenShare = useScreenShare(videoRef);
  const imageSeq = useImageSequence({ intervalMs: 5000 });
  const [source, setSource] = useState("webcam"); // "webcam" | "iphone" | "screen" | "file" | "images"
  const phone = usePhoneStream(source === "iphone");
  const [monitoring, setMonitoring] = useState(false);
  const [inferError, setInferError] = useState(null);
  const [displayPredictions, setDisplayPredictions] = useState([]);
  const lastAlertAtRef = useRef(0);
  // Tracks of drowning detections: [{ id, bbox, rounds }]. A detection is
  // matched to the track of the previous round when its box overlaps or lies
  // right next to that track's box, i.e. it is treated as the same person.
  // `rounds` counts the consecutive rounds the same person was detected — the
  // basis for the "sustained detection before alarm" setting. A track is
  // dropped the instant a round comes back without a matching detection, so
  // the counter only ever measures a single continuous episode of one person.
  const sustainedRef = useRef([]);
  const nextTrackIdRef = useRef(1);

  // Detection-area crop, kept per source (a camera crop and a screen-share
  // crop are usually unrelated) — null means "use the whole frame", the
  // original, uncropped behavior. `draftCrop`/`cropEditing` hold the
  // in-progress rectangle while the user is dragging it, so "Cancel" can
  // discard it without touching the crop actually in effect.
  const [cropRects, setCropRects] = useState({ webcam: null, iphone: null, screen: null, file: null, images: null });
  const [cropEditing, setCropEditing] = useState(false);
  // Aspect ratio of the current image-sequence frame; the <img> is letterboxed
  // (object-fit: contain), so the box overlay needs it to line up.
  const [imageAspect, setImageAspect] = useState(null);
  // Same for the shared <video> (webcam, screen, file). Portrait sources
  // (e.g. an iPhone video filmed upright) would otherwise be cut off by the
  // fixed 4:3 preview.
  const [videoAspect, setVideoAspect] = useState(null);
  const updateVideoAspect = (e) => {
    const { videoWidth: w, videoHeight: h } = e.currentTarget;
    if (w && h) setVideoAspect(w / h);
  };
  const [draftCrop, setDraftCrop] = useState(null);
  const activeCropRect = cropRects[source] || null;

  const sourceActive =
    source === "webcam"
      ? webcam.active
      : source === "iphone"
        ? phone.connected
        : source === "screen"
        ? screenShare.active
        : source === "file"
          ? testVideo.active
          : imageSeq.active;
  const mediaAspect = !sourceActive
    ? null
    : source === "images"
      ? imageAspect
      : source === "iphone"
        ? phone.aspect
        : videoAspect;
  const previewAspect = mediaAspect || 4 / 3;

  const switchSource = (next) => {
    if (next === source) return;
    webcam.stop();
    testVideo.stop();
    screenShare.stop();
    imageSeq.stop();
    setMonitoring(false);
    setSource(next);
    setCropEditing(false);
    sustainedRef.current = [];
    setDisplayPredictions([]);
  };

  const startCropEdit = () => {
    setDraftCrop(activeCropRect || DEFAULT_DRAFT_CROP);
    setCropEditing(true);
  };
  const applyCrop = () => {
    setCropRects((prev) => ({ ...prev, [source]: draftCrop }));
    setCropEditing(false);
  };
  const cancelCropEdit = () => setCropEditing(false);
  const resetCrop = () => setCropRects((prev) => ({ ...prev, [source]: null }));
  const [heatmapBgStatus, setHeatmapBgStatus] = useState(null); // null | "saving" | { ok, message }

  const alerts = useAlerts({ alarmVolume: settings.alarmVolume, audioEnabled: settings.audioEnabled });

  const handleResult = useCallback(
    (preds, { frameWidth, frameHeight, canvas }) => {
      const passed = preds.filter((p) => p.confidence >= settings.confidenceThreshold);

      // --- Sustained-detection tracking, per person ---
      // A drowning box only ever starts as an amber "warning" the instant it
      // appears; it only escalates to a red "alarm" (and only then can it
      // actually trigger the siren) once the SAME person has been detected
      // for `sustainedThresholdRounds` CONSECUTIVE inference rounds — a
      // round count rather than elapsed time, so it means the same thing
      // regardless of how fast inferenceIntervalMs is currently polling.
      // "Same person" = the box matches a box of the previous round (see
      // matchTracks). This is what stops a single flickery frame, or three
      // different people in one zone, from setting off the alarm.
      const roundsThreshold = settings.sustainedThresholdRounds || 0;
      const drowning = passed.filter((p) => (p.class || "").toLowerCase() === "drowning");
      const boxes = drowning.map((p) => toFullFrameBBox(p, frameWidth, frameHeight, activeCropRect));
      const matches = matchTracks(sustainedRef.current, boxes);
      const nextTracks = [];
      drowning.forEach((p, k) => {
        const prev = matches[k] != null ? sustainedRef.current[matches[k]] : null;
        const track = {
          id: prev ? prev.id : nextTrackIdRef.current++,
          bbox: boxes[k],
          rounds: (prev ? prev.rounds : 0) + 1,
        };
        nextTracks.push(track);
        p.zone = zoneFromBBox(boxes[k]);
        p.trackId = track.id;
        p.sustainedRounds = track.rounds;
        p.displayState = track.rounds >= Math.max(1, roundsThreshold) ? "alarm" : "warning";
      });
      // Tracks without a match this round are gone — the episode is over, a
      // future one starts its own count.
      sustainedRef.current = nextTracks;

      setDisplayPredictions(passed);

      const alarming = passed
        .filter((p) => p.displayState === "alarm")
        .sort((a, b) => b.confidence - a.confidence)[0];

      if (!alarming) return;

      const cooldownMs = (settings.alertCooldownSec || 0) * 1000;
      const now = Date.now();
      if (now - lastAlertAtRef.current < cooldownMs) return;
      lastAlertAtRef.current = now;

      // Composite the bounding boxes onto the already-drawn frame so the
      // saved screenshot shows exactly what triggered the alert.
      const ctx = canvas.getContext("2d");
      for (const p of passed) {
        const isDrowning = (p.class || "").toLowerCase() === "drowning";
        ctx.strokeStyle = isDrowning ? "#ff4444" : "#5b6eff";
        ctx.lineWidth = 2;
        ctx.strokeRect(p.x - p.width / 2, p.y - p.height / 2, p.width, p.height);
      }
      const imageDataUrl = canvas.toDataURL("image/png");
      const bbox = toFullFrameBBox(alarming, frameWidth, frameHeight, activeCropRect);

      // The heatmap only reflects triggered alarms now (not every raw
      // detection tick) — one point per real, cooldown-cleared alarm, right
      // here alongside the alert itself. localX/localY are the same center
      // normalized within whatever crop was actually sent for inference (no
      // crop = same as the full-frame bbox center) — the coordinate space a
      // saved heatmap background photo is in, so this is what places a pin
      // at the right spot on it.
      api.postHeatmapPoint({
        x: bbox.x + bbox.width / 2,
        y: bbox.y + bbox.height / 2,
        zone: alarming.zone,
        weight: alarming.confidence,
        timestamp: new Date().toISOString(),
        localX: alarming.x / frameWidth,
        localY: alarming.y / frameHeight,
        class: alarming.class,
      });

      alerts.pushDetection({
        timestamp: new Date().toISOString(),
        confidence: alarming.confidence,
        bbox,
        zone: alarming.zone,
        imageDataUrl,
        predictions: passed,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.confidenceThreshold, settings.alertCooldownSec, settings.sustainedThresholdRounds, activeCropRect]
  );

  // What useInference should draw from, per active source. Kept as a
  // useCallback tied to `source` so the interval in useInference restarts
  // (and re-reads the right ref) whenever the source itself changes.
  const getFrame = useCallback(() => {
    if (source === "images") return imageSeq.getFrame();
    if (source === "iphone") return phone.getFrame();
    const v = videoRef.current;
    return v && v.readyState >= 2 ? v : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const inference = useInference({
    getFrame,
    running: monitoring && sourceActive,
    intervalMs: settings.inferenceIntervalMs,
    onResult: handleResult,
    onError: setInferError,
    cropRect: activeCropRect,
  });

  useEffect(() => {
    setMonitoringActive(monitoring && sourceActive);
  }, [monitoring, sourceActive, setMonitoringActive]);

  const handleToggle = async () => {
    if (source === "iphone") {
      // The phone starts and stops its camera itself; this only toggles detection.
      if (phone.connected) setMonitoring((m) => !m);
      return;
    }
    if (source === "webcam" || source === "screen") {
      // Both need an explicit, user-gesture-triggered start() (camera
      // permission / the browser's share picker) before there's any frame
      // to monitor at all.
      const handle = source === "webcam" ? webcam : screenShare;
      if (!handle.active) {
        await handle.start();
        setMonitoring(true);
      } else if (monitoring) {
        setMonitoring(false);
      } else {
        setMonitoring(true);
      }
    } else {
      // File/image-sequence modes advance on their own once chosen — this
      // toggle only starts/pauses the inference loop.
      setMonitoring((m) => !m);
    }
  };

  const handleStop = () => {
    setMonitoring(false);
    if (source === "webcam") webcam.stop();
    else if (source === "screen") screenShare.stop();
    else if (source === "file") testVideo.stop();
    else if (source === "images") imageSeq.stop();
    sustainedRef.current = [];
    setDisplayPredictions([]);
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) testVideo.loadFile(file);
    e.target.value = ""; // allow re-choosing the same file later
  };

  const handleImagesChange = (e) => {
    imageSeq.loadFiles(e.target.files);
    e.target.value = "";
  };

  // Screenshots the current frame — cropped to the active detection area, if
  // one is set — and saves it as the Pool Map's background photo, replacing
  // the schematic top-down diagram. Future detections get pinned onto it at
  // their real position (handleResult above already sends localX/localY in
  // that same crop-local space alongside the full-frame x/y).
  const handleUseForHeatmap = async () => {
    const frame = getFrame();
    if (!frame) return;
    setHeatmapBgStatus("saving");
    const region = activeCropRect || { x: 0, y: 0, width: 1, height: 1 };
    const { width: naturalW, height: naturalH } = naturalSizeOf(frame);
    const cropW = region.width * naturalW;
    const cropH = region.height * naturalH;
    // Cap the saved photo's resolution — this is a display background, not
    // an inference input, so there's no reason to store it at full webcam/
    // screen-share resolution.
    const MAX_DIM = 1280;
    const scale = Math.min(1, MAX_DIM / Math.max(cropW, cropH));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(cropW * scale));
    canvas.height = Math.max(1, Math.round(cropH * scale));
    canvas
      .getContext("2d")
      .drawImage(frame, region.x * naturalW, region.y * naturalH, cropW, cropH, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const { error } = await api.setHeatmapBackground(dataUrl);
    setHeatmapBgStatus(error ? { ok: false, message: error } : { ok: true, message: "Saved — see it on Pool Map & Heatmap." });
  };

  // `displayPredictions` is already confidence-filtered and, for drowning
  // detections, tagged with { zone, sustainedRounds, displayState } by
  // handleResult above — use it directly rather than re-deriving from
  // inference.predictions, which lacks that tagging.
  const topDetection = [...displayPredictions].sort((a, b) => b.confidence - a.confidence)[0];
  const sustainedThresholdRounds = Math.max(1, settings.sustainedThresholdRounds || 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Live Monitor</h1>
          <p className="page-subtitle">{settings.poolName} · Real-time drowning detection</p>
        </div>
      </div>

      {webcam.error && <div className="error-banner">{webcam.error}</div>}
      {screenShare.error && <div className="error-banner">{screenShare.error}</div>}
      {testVideo.error && <div className="error-banner">{testVideo.error}</div>}
      {imageSeq.error && <div className="error-banner">{imageSeq.error}</div>}
      {inferError && <div className="error-banner">Inference error: {inferError}</div>}
      {heatmapBgStatus && heatmapBgStatus !== "saving" && (
        <div className={heatmapBgStatus.ok ? "hint" : "error-banner"} style={heatmapBgStatus.ok ? { color: "var(--success)" } : undefined}>
          {heatmapBgStatus.message}
        </div>
      )}

      <div className="field-row" style={{ marginBottom: 14 }}>
        <div className="field" style={{ maxWidth: 400 }}>
          <label>Source</label>
          <div className="radio-group">
            {SOURCES.map(({ key, label }) => (
              <div key={key} className={`radio-pill ${source === key ? "active" : ""}`} onClick={() => switchSource(key)}>
                {label}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid-2">
        {/* Left: video feed card */}
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          {/* The preview takes the source's own aspect ratio (landscape or
              portrait), so nothing is cropped and boxes/crop stay aligned.
              Its height is capped; a portrait source is then centered. */}
          <div style={{ background: "#000" }}>
          <div
            style={{
              position: "relative",
              width: `min(100%, calc(70vh * ${previewAspect}))`,
              aspectRatio: previewAspect,
              margin: "0 auto",
              background: "#000",
            }}
          >
            {/* The <video> element stays mounted for webcam/screen/file
                sources even while "images" is active, so switching back
                doesn't need to re-request camera/share permission or reload
                the file. It's just visually hidden behind the <img> in
                image-sequence mode. */}
            <video
              ref={videoRef}
              muted
              playsInline
              onLoadedMetadata={updateVideoAspect}
              onResize={updateVideoAspect}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                display: source === "images" || source === "iphone" ? "none" : "block",
              }}
            />
            {source === "iphone" &&
              (phone.frameUrl ? (
                <img
                  src={phone.frameUrl}
                  alt="iPhone camera"
                  style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                />
              ) : (
                <div
                  style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 20, padding: 20, overflow: "auto" }}
                  className="text-secondary"
                >
                  {phone.qrSvg && (
                    <div
                      aria-label="QR code with the iPhone link"
                      role="img"
                      style={{ width: 150, height: 150, flexShrink: 0, background: "#fff", borderRadius: 8, padding: 6 }}
                      // SVG generated by our own backend from its own URL (qrcode package).
                      dangerouslySetInnerHTML={{ __html: phone.qrSvg }}
                    />
                  )}
                  <div style={{ fontSize: 12, maxWidth: 380, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontSize: 13, color: "var(--text-primary)" }}>
                      Scan the code with the iPhone camera, or open the link in Safari.
                    </div>
                    {phone.urls.length ? (
                      phone.urls.map((u) => (
                        <code key={u} style={{ color: "var(--text-primary)", wordBreak: "break-all", userSelect: "all" }}>
                          {u}
                        </code>
                      ))
                    ) : (
                      <div>This Mac has no network address. Connect it to the iPhone's hotspot first.</div>
                    )}
                    <div>
                      {phone.hotspot
                        ? "This Mac is on the iPhone's Personal Hotspot."
                        : "In the pool: turn on Personal Hotspot on the iPhone and connect this Mac to it (Wi-Fi or USB cable). Pool and guest Wi-Fi often block devices from reaching each other."}
                    </div>
                    <div>
                      Safari warns that the connection is not private, because the certificate was made on this Mac. Tap
                      “Show Details” › “visit this website”, then “Start camera”.
                    </div>
                    {phone.phones > 0 && <div style={{ color: "var(--success)" }}>iPhone connected, waiting for the first frame…</div>}
                  </div>
                </div>
              ))}
            {source === "images" &&
              (imageSeq.currentUrl ? (
                <img
                  src={imageSeq.currentUrl}
                  alt={imageSeq.currentName || "sequence frame"}
                  onLoad={(e) => {
                    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                    if (w && h) setImageAspect(w / h);
                  }}
                  style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }}
                />
              ) : (
                <div
                  style={{
                    width: "100%",
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  className="text-secondary"
                >
                  No images loaded
                </div>
              ))}

            <BoundingBoxOverlay
              predictions={displayPredictions}
              captureWidth={inference.captureSize.width}
              captureHeight={inference.captureSize.height}
              cropRect={activeCropRect}
              mediaAspect={mediaAspect || undefined}
            />

            {cropEditing ? (
              <CropOverlay rect={draftCrop} onChange={setDraftCrop} editable />
            ) : (
              activeCropRect && <CropOverlay rect={activeCropRect} />
            )}

            {/* top bar */}
            <div
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                display: "flex",
                justifyContent: "space-between",
                padding: "8px 12px",
                background: "linear-gradient(180deg, rgba(0,0,0,0.55), transparent)",
                fontSize: 12,
                color: "#fff",
              }}
            >
              <span>
                {topDetection ? (
                  <>
                    {topDetection.class} {(topDetection.confidence * 100).toFixed(0)}%
                    {topDetection.displayState === "warning" && (
                      <span style={{ color: "var(--warning)" }}>
                        {" "}
                        · sustained {topDetection.sustainedRounds} / {sustainedThresholdRounds} rounds
                      </span>
                    )}
                    {topDetection.displayState === "alarm" && (
                      <span style={{ color: "var(--danger)", fontWeight: 600 }}> · ALARM</span>
                    )}
                  </>
                ) : (
                  "No detection"
                )}
              </span>
              <span>
                {inference.latencyMs != null ? `${inference.latencyMs} ms` : "—"} · {inference.fps.toFixed(1)} FPS
              </span>
            </div>

            {source === "images" && imageSeq.total > 0 && (
              <div
                style={{
                  position: "absolute",
                  bottom: 8,
                  right: 10,
                  fontSize: 11,
                  color: "#fff",
                  background: "rgba(0,0,0,0.55)",
                  padding: "3px 8px",
                  borderRadius: 4,
                }}
              >
                {imageSeq.index + 1} / {imageSeq.total} · {imageSeq.currentName}
              </div>
            )}
          </div>

          </div>

          {/* bottom toolbar */}
          <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 16px", borderTop: "1px solid var(--border)", flexWrap: "wrap" }}>
            {source === "file" && !testVideo.active ? (
              <label className="btn btn-primary" style={{ cursor: "pointer" }}>
                Choose Video File
                <input type="file" accept="video/*" onChange={handleFileChange} style={{ display: "none" }} />
              </label>
            ) : source === "images" && !imageSeq.active ? (
              <label className="btn btn-primary" style={{ cursor: "pointer" }}>
                Choose Images
                <input type="file" accept="image/*" multiple onChange={handleImagesChange} style={{ display: "none" }} />
              </label>
            ) : (
              <button
                className={`btn ${monitoring && sourceActive ? "btn-outline-danger" : "btn-primary"}`}
                onClick={handleToggle}
                disabled={source === "iphone" && !sourceActive}
              >
                {source === "iphone" && !sourceActive
                  ? "Waiting for iPhone…"
                  : sourceActive
                    ? monitoring
                      ? "Pause"
                      : "Resume"
                    : "Start Monitoring"}
              </button>
            )}

            {sourceActive && source !== "iphone" && (
              <button className="btn btn-ghost" onClick={handleStop}>
                {source === "webcam"
                  ? "Stop Camera"
                  : source === "screen"
                    ? "Stop Sharing"
                    : source === "file"
                      ? "Stop Video"
                      : "Clear Images"}
              </button>
            )}

            {sourceActive &&
              (!cropEditing ? (
                <>
                  <button className="btn btn-ghost" onClick={startCropEdit}>
                    {activeCropRect ? "Edit Zoom / Detection Area" : "Zoom Into Detection Area"}
                  </button>
                  {activeCropRect && (
                    <button className="btn btn-ghost" onClick={resetCrop}>
                      Reset to Full Frame
                    </button>
                  )}
                  <button className="btn btn-ghost" onClick={handleUseForHeatmap} disabled={heatmapBgStatus === "saving"}>
                    {heatmapBgStatus === "saving" ? "Saving…" : "Use for Heatmap"}
                  </button>
                </>
              ) : (
                <>
                  <button className="btn btn-primary" onClick={applyCrop}>
                    Apply Zoom
                  </button>
                  <button className="btn btn-ghost" onClick={cancelCropEdit}>
                    Cancel
                  </button>
                </>
              ))}

            {source === "webcam" && webcam.devices.length > 1 && (
              <select
                className="input"
                value={webcam.deviceId || ""}
                onChange={(e) => (webcam.active ? webcam.start(e.target.value) : webcam.setDeviceId(e.target.value))}
                aria-label="Camera"
                style={{ maxWidth: 200 }}
              >
                {webcam.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Camera"}
                  </option>
                ))}
              </select>
            )}

            {source === "iphone" && sourceActive && (
              <span className="text-secondary" style={{ fontSize: 12 }}>
                iPhone connected via Wi-Fi
              </span>
            )}

            {source === "file" && testVideo.fileName && (
              <span className="text-secondary" style={{ fontSize: 12 }}>
                {testVideo.fileName} (looping)
              </span>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto", minWidth: 200 }}>
              <span className="text-secondary" style={{ whiteSpace: "nowrap" }}>
                Threshold {settings.confidenceThreshold.toFixed(2)}
              </span>
              <input
                type="range"
                min="0.05"
                max="0.9"
                step="0.01"
                value={settings.confidenceThreshold}
                onChange={(e) => update({ confidenceThreshold: parseFloat(e.target.value) })}
              />
            </div>
          </div>
        </div>

        {/* Right: active alert panel, or — while positioning a crop — a live
            zoomed-in preview of exactly that region, so a small or distant
            subject is easy to frame precisely. Swapping in the alert panel's
            spot rather than the video preview itself keeps the crop handles
            and the zoomed view both visible and full-size at the same time. */}
        {cropEditing ? (
          <div className="card">
            <div className="card-title">Zoomed preview</div>
            <CropZoomPreview getFrame={getFrame} rect={draftCrop} width={400} height={300} />
            <div className="hint" style={{ marginTop: 10 }}>
              This is exactly what the model will see once applied — cropping zooms in for detection, not
              just for display: the selected region gets scaled up to fill the whole analyzed frame, so a
              small or distant subject effectively gets a closer look. Drag any edge (not just a corner)
              for a non-square crop, e.g. a wide strip along one lane.
            </div>
          </div>
        ) : (
          <AlertPanel
            alert={alerts.activeAlert}
            pendingCount={alerts.pendingCount}
            busy={alerts.busy}
            error={alerts.error}
            unacknowledgedSec={alerts.unacknowledgedSec}
            escalationStage={alerts.escalationStage}
            onConfirm={alerts.confirm}
            onFalseAlarm={alerts.markFalseAlarm}
          />
        )}
      </div>

      <Toast toast={alerts.toast} onDismiss={alerts.dismissToast} />
    </div>
  );
}
