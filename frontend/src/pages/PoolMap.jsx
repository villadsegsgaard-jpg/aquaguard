import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client.js";
import { useSettings } from "../SettingsContext.jsx";
import PoolTopView from "../components/PoolTopView.jsx";
import CameraCalibration from "../components/CameraCalibration.jsx";
import {
  buildPoolModel,
  distanceToPolygon,
  isConvexQuad,
  maskToOutline,
  pointInPolygon,
  rectifyImage,
} from "../utils/homography.js";
import { drawPlainWater, drawPoolHeat, findHotspot, lengthProfile } from "../utils/poolHeat.js";

// three.js is large; load the 3D view only when the page needs it.
const Pool3D = lazy(() => import("../components/Pool3D.jsx"));

// Pool Map: where in the pool alarms happened. The camera photo saved from
// Live Monitor ("Use for Heatmap") is calibrated once in two steps: four
// points of a rectangle on the water whose size is known (sets scale and
// perspective), then the pool's outline with as many points as its shape
// needs. From then on every alarm is placed at its true position in meters
// and shown as a 3D pool, a true-to-scale top view, or on the camera photo.

const RANGES = {
  "24h": { label: "24 h", ms: 24 * 3600 * 1000 },
  "7d": { label: "7 days", ms: 7 * 24 * 3600 * 1000 },
  "30d": { label: "30 days", ms: 30 * 24 * 3600 * 1000 },
  all: { label: "All", ms: Infinity },
};
const VIEWS = [
  { key: "3d", label: "3D" },
  { key: "top", label: "Top view" },
  { key: "camera", label: "Camera" },
];
const DEFAULT_DIMS = { length: 25, width: 12.5, depthShallow: 1.2, depthDeep: 2.0 };
const DIM_FIELDS = [
  { key: "length", label: "Rectangle length", max: 100 },
  { key: "width", label: "Rectangle width", max: 100 },
  { key: "depthShallow", label: "Depth, shallow end", max: 10 },
  { key: "depthDeep", label: "Depth, deep end", max: 10 },
];
const PROFILE_SECTIONS = 10;
const EDGE_TOLERANCE_M = 0.5;

const fmtM = (m) => `${m.toFixed(1)} m`;

export default function PoolMap() {
  const { settings } = useSettings();
  const [heatmap, setHeatmap] = useState(null);
  const [error, setError] = useState(null);
  const [range, setRange] = useState("7d");
  const [view, setView] = useState("3d");
  const [camPreset, setCamPreset] = useState({ name: "overview", n: 0 });
  const [showPhoto, setShowPhoto] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [heatRadius, setHeatRadius] = useState(1.2);
  const [heatOpacity, setHeatOpacity] = useState(0.85);
  const [editing, setEditing] = useState(false);
  const [step, setStep] = useState("reference");
  const [draftCorners, setDraftCorners] = useState(null);
  const [draftOutline, setDraftOutline] = useState(null);
  const [draftDims, setDraftDims] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [image, setImage] = useState(null);

  const load = async () => {
    const { data, error: err } = await api.getHeatmap();
    if (err) setError(err);
    else {
      setError(null);
      setHeatmap(data);
    }
  };
  useEffect(() => {
    load();
    const id = setInterval(load, 5000); // light polling so new alarms show up without a manual refresh
    return () => clearInterval(id);
  }, []);

  const background = heatmap?.background || null;
  const savedCal = background?.calibration || null;
  const imageUrl = background ? `${background.path}?v=${encodeURIComponent(background.capturedAt)}` : null;

  // A fresh photo without calibration opens straight in corner-picking mode.
  useEffect(() => {
    if (background && !savedCal) {
      setEditing(true);
      setStep("reference");
      setView("camera");
    }
  }, [background?.capturedAt, Boolean(savedCal)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Draft = what is on screen; it starts from the saved calibration.
  useEffect(() => {
    setDraftCorners(savedCal?.corners || null);
    setDraftOutline(savedCal?.outline || null);
    setDraftDims(
      savedCal
        ? {
            length: savedCal.length,
            width: savedCal.width,
            depthShallow: savedCal.depthShallow,
            depthDeep: savedCal.depthDeep,
          }
        : DEFAULT_DIMS
    );
  }, [savedCal?.updatedAt, background?.capturedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!imageUrl) {
      setImage(null);
      return;
    }
    const img = new Image();
    img.onload = () => setImage(img);
    img.src = imageUrl;
  }, [imageUrl]);

  const dims = draftDims || DEFAULT_DIMS;
  const dimsValid = DIM_FIELDS.every(
    ({ key, max }) => Number.isFinite(dims[key]) && dims[key] > 0 && dims[key] <= max
  );
  const cornersValid = Array.isArray(draftCorners) && draftCorners.length === 4 && isConvexQuad(draftCorners);
  const outlineReady = !draftOutline || draftOutline.length >= 3;
  const model = useMemo(
    () =>
      cornersValid && dimsValid && outlineReady
        ? buildPoolModel({
            corners: draftCorners,
            outline: draftOutline,
            length: dims.length,
            width: dims.width,
          })
        : null,
    [cornersValid, dimsValid, outlineReady, draftCorners, draftOutline, dims.length, dims.width]
  );
  // Pool geometry for the views: outline + its bounding box (m) + depths.
  const geom = useMemo(
    () =>
      model && {
        length: model.length,
        width: model.width,
        outline: model.outline,
        depthShallow: dims.depthShallow,
        depthDeep: dims.depthDeep,
      },
    [model, dims.depthShallow, dims.depthDeep]
  );
  const calibration = model
    ? {
        corners: draftCorners,
        outline: draftOutline && draftOutline.length >= 3 ? draftOutline : null,
        ...dims,
      }
    : null;
  const unsaved =
    calibration &&
    (!savedCal ||
      JSON.stringify(savedCal.corners) !== JSON.stringify(calibration.corners) ||
      JSON.stringify(savedCal.outline || null) !== JSON.stringify(calibration.outline) ||
      DIM_FIELDS.some(({ key }) => savedCal[key] !== dims[key]));

  // --- points ---
  const points = useMemo(() => {
    if (!heatmap?.points) return [];
    const cutoff = Date.now() - RANGES[range].ms;
    return heatmap.points.filter((p) => new Date(p.timestamp).getTime() >= cutoff);
  }, [heatmap, range]);
  const photoPoints = useMemo(
    () => points.filter((p) => typeof p.localX === "number" && typeof p.localY === "number"),
    [points]
  );
  const placed = useMemo(() => {
    if (!model) return { inside: [], outside: 0 };
    const inside = [];
    let outside = 0;
    for (const p of photoPoints) {
      const [u, v] = model.imageToPool([p.localX, p.localY]);
      const ok =
        Number.isFinite(u) &&
        (pointInPolygon([u, v], model.outline) ||
          distanceToPolygon([u, v], model.outline) <= EDGE_TOLERANCE_M);
      if (!ok) {
        outside++;
        continue;
      }
      inside.push({
        u: Math.min(model.length, Math.max(0, u)),
        v: Math.min(model.width, Math.max(0, v)),
        weight: p.weight,
        timestamp: p.timestamp,
      });
    }
    return { inside, outside };
  }, [photoPoints, model]);
  const notPlaceable = points.length - photoPoints.length;

  // --- textures: rectified photo (expensive, only on calibration change) + heat ---
  const ppm = geom ? Math.min(64, 1600 / Math.max(geom.length, geom.width)) : 0;
  const rectified = useMemo(() => (image && model ? rectifyImage(image, model, ppm) : null), [image, model]); // eslint-disable-line react-hooks/exhaustive-deps

  const [texture, setTexture] = useState({ canvas: null, version: 0 });
  useEffect(() => {
    if (!model) return;
    const w = rectified?.width || Math.max(2, Math.round(model.length * ppm));
    const h = rectified?.height || Math.max(2, Math.round(model.width * ppm));
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    const ctx = out.getContext("2d");
    if (showPhoto && rectified) ctx.drawImage(rectified, 0, 0);
    else drawPlainWater(out, settings.laneCount);
    const heat = document.createElement("canvas");
    heat.width = w;
    heat.height = h;
    drawPoolHeat(heat, placed.inside, model, heatRadius);
    ctx.globalAlpha = heatOpacity;
    ctx.drawImage(heat, 0, 0);
    ctx.globalAlpha = 1;
    maskToOutline(out, model);
    setTexture((t) => ({ canvas: out, version: t.version + 1 }));
  }, [rectified, placed, showPhoto, heatRadius, heatOpacity, settings.laneCount, model]); // eslint-disable-line react-hooks/exhaustive-deps

  const hotspot = useMemo(() => (geom ? findHotspot(placed.inside, geom) : null), [placed, geom]);
  const profile = useMemo(
    () => (geom ? lengthProfile(placed.inside, geom, PROFILE_SECTIONS) : []),
    [placed, geom]
  );
  const profileMax = Math.max(1, ...profile);
  const lastAlarm = points.length
    ? points.reduce((a, b) => (new Date(a.timestamp) > new Date(b.timestamp) ? a : b))
    : null;

  // --- actions ---
  const saveCalibration = async () => {
    if (!calibration) return;
    setSaving(true);
    const { error: err } = await api.setHeatmapCalibration(calibration);
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    setEditing(false);
    setView("3d");
    load();
  };
  const cancelEditing = () => {
    setDraftCorners(savedCal?.corners || null);
    setDraftOutline(savedCal?.outline || null);
    setEditing(false);
    if (savedCal) setView("3d");
  };
  const startEditing = () => {
    setEditing(true);
    setStep("reference");
    setView("camera");
  };
  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    const { error: err } = await api.resetHeatmap();
    if (err) setError(err);
    else load();
    setConfirmReset(false);
  };
  const handleRemovePhoto = async () => {
    const { error: err } = await api.clearHeatmapBackground();
    if (err) setError(err);
    else load();
  };
  const setDim = (key, raw) => {
    const v = parseFloat(String(raw).replace(",", "."));
    setDraftDims((d) => ({ ...(d || DEFAULT_DIMS), [key]: Number.isFinite(v) ? v : NaN }));
  };

  // --- render ---
  if (heatmap && !background) {
    return (
      <div>
        <PageHeader subtitle="No pool photo yet" />
        {error && <div className="error-banner">{error}</div>}
        <div className="card pm-empty">
          <h2>Set up the pool map</h2>
          <p className="text-secondary">
            The map is built from one photo of your camera view. After a one-time calibration, every alarm is
            placed at its real position in the pool.
          </p>
          <ol className="pm-steps">
            <li>
              <strong>Take the photo.</strong> In Live Monitor, start your camera or test images, optionally
              zoom into the detection area, then click <em>Use for Heatmap</em>.
            </li>
            <li>
              <strong>Mark a rectangle you know.</strong> Back here, click four corners of a rectangle on the
              water and enter its size. For a rectangular pool, that is simply the pool.
            </li>
            <li>
              <strong>Outline the pool.</strong> Click along the water&apos;s edge, as many points as the
              shape needs. Then enter the depths.
            </li>
          </ol>
          <Link to="/" className="btn btn-primary">
            Open Live Monitor
          </Link>
        </div>
      </div>
    );
  }

  const refCount = draftCorners?.length || 0;
  const outCount = draftOutline?.length || 0;
  let hint;
  let hintWarn = false;
  if (step === "reference") {
    if (refCount < 4)
      hint = `Step 1 of 2 · Reference rectangle: click corner ${refCount + 1} of 4 of a rectangle on the water whose size you know (for a rectangular pool: the pool corners). Start at the shallow end and go 1 → 2 along its length, then 3 and 4.`;
    else if (!cornersValid) {
      hint = "The corners cross over. Drag them so the rectangle goes around in order 1 → 2 → 3 → 4.";
      hintWarn = true;
    } else
      hint =
        "Step 1 of 2 · Drag the corners to fine-tune, enter the rectangle's real size, then continue to the outline.";
  } else if (!draftOutline)
    hint =
      "Step 2 of 2 · Pool outline: using the rectangle as the pool. For any other shape, click along the water's edge, as many points as you need.";
  else if (outCount < 3)
    hint = `Step 2 of 2 · Pool outline: ${outCount} point${outCount === 1 ? "" : "s"}, keep clicking along the water's edge.`;
  else if (!model) {
    hint =
      "The outline crosses itself, or a point lies too far away (near the horizon). Drag or remove points.";
    hintWarn = true;
  } else
    hint = `Step 2 of 2 · ${outCount} points. Click on an edge to insert a point, drag points to move them. Save when it follows the water's edge.`;

  const subtitle = geom
    ? `${points.length} alarm${points.length === 1 ? "" : "s"} in range · pool ${fmtM(geom.length)} × ${fmtM(geom.width)}`
    : "Calibration needed";

  return (
    <div>
      <PageHeader subtitle={subtitle} />
      {error && <div className="error-banner">{error}</div>}

      <div className="pm-layout">
        <div className="card pm-stage-card">
          <div className="pm-toolbar">
            <div className="pm-segment" role="tablist" aria-label="View">
              {VIEWS.map((v) => (
                <button
                  key={v.key}
                  role="tab"
                  aria-selected={view === v.key}
                  className={view === v.key ? "active" : ""}
                  disabled={v.key !== "camera" && !geom}
                  onClick={() => setView(v.key)}
                >
                  {v.label}
                </button>
              ))}
            </div>
            {view === "3d" && geom && (
              <div className="pm-presets">
                {[
                  ["overview", "Overview"],
                  ["top", "From above"],
                  ["side", "Side"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    className="btn btn-sm btn-ghost"
                    onClick={() => setCamPreset((p) => ({ name: key, n: p.n + 1 }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {view === "camera" && !editing && (
              <button className="btn btn-sm" onClick={startEditing}>
                Edit calibration
              </button>
            )}
          </div>

          {editing && view === "camera" && <div className={`pm-hint ${hintWarn ? "warn" : ""}`}>{hint}</div>}

          <div className={`pm-stage pm-stage-${view}`}>
            {view === "3d" && geom && (
              <Suspense fallback={<div className="pm-loading text-secondary">Loading 3D view…</div>}>
                <Pool3D
                  dims={geom}
                  laneCount={settings.laneCount}
                  textureCanvas={texture.canvas}
                  textureVersion={texture.version}
                  markers={placed.inside}
                  showMarkers={showMarkers}
                  view={camPreset}
                />
              </Suspense>
            )}
            {view === "top" && geom && (
              <PoolTopView
                textureCanvas={texture.canvas}
                textureVersion={texture.version}
                dims={geom}
                markers={placed.inside}
                showMarkers={showMarkers}
              />
            )}
            {view === "camera" && imageUrl && (
              <CameraCalibration
                imageUrl={imageUrl}
                aspect={image ? image.naturalWidth / image.naturalHeight : undefined}
                reference={draftCorners}
                outline={draftOutline}
                editing={editing}
                step={step}
                onReferenceChange={setDraftCorners}
                onOutlineChange={setDraftOutline}
                markers={photoPoints}
              />
            )}
            {!heatmap && <div className="pm-loading text-secondary">Loading…</div>}
          </div>

          {view === "3d" && geom && (
            <div className="pm-caption text-muted">Drag to rotate · scroll to zoom · right-drag to pan</div>
          )}

          <div className="pm-legend">
            <span
              className="pm-legend-scale"
              style={{ visibility: view === "camera" ? "hidden" : "visible" }}
            >
              <span className="text-secondary">Fewer</span>
              <span className="pm-legend-bar" />
              <span className="text-secondary">More alarms</span>
            </span>
            <span className="pm-legend-pin">
              <span className="pm-dot" /> Alarm position
            </span>
          </div>
        </div>

        <div className="pm-side">
          <div className="card">
            <div className="card-title">Summary</div>
            <div className="pm-kpi">
              <span className="pm-kpi-value">{points.length}</span>
              <span className="text-secondary">alarms · {RANGES[range].label.toLowerCase()}</span>
            </div>
            <dl className="pm-facts">
              <dt>Hotspot</dt>
              <dd>
                {hotspot
                  ? `${fmtM(hotspot.u)} from shallow end, ${fmtM(hotspot.v)} from near side (${hotspot.count}×)`
                  : "—"}
              </dd>
              <dt>Last alarm</dt>
              <dd>{lastAlarm ? new Date(lastAlarm.timestamp).toLocaleString() : "—"}</dd>
              {(placed.outside > 0 || notPlaceable > 0) && (
                <>
                  <dt>Not on map</dt>
                  <dd>
                    {placed.outside > 0 && `${placed.outside} outside the pool outline`}
                    {placed.outside > 0 && notPlaceable > 0 && " · "}
                    {notPlaceable > 0 && `${notPlaceable} from before the photo`}
                  </dd>
                </>
              )}
            </dl>
          </div>

          {geom && (
            <div className="card">
              <div className="card-title">
                Along the pool
                <span className="text-muted" style={{ fontWeight: 400, fontSize: 12 }}>
                  per {fmtM(geom.length / PROFILE_SECTIONS)}
                </span>
              </div>
              <div className="pm-profile" aria-label="Alarms along the pool length">
                {profile.map((c, i) => (
                  <div
                    key={i}
                    className="pm-profile-col"
                    title={`${fmtM((i * geom.length) / PROFILE_SECTIONS)}–${fmtM(((i + 1) * geom.length) / PROFILE_SECTIONS)}: ${c}`}
                  >
                    <div className="pm-profile-bar" style={{ height: `${(c / profileMax) * 100}%` }} />
                  </div>
                ))}
              </div>
              <div className="pm-profile-axis text-muted">
                <span>Shallow</span>
                <span>Deep</span>
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-title">
              Calibration
              {unsaved && <span className="badge badge-warning">Unsaved</span>}
            </div>
            <div className="pm-dims">
              {DIM_FIELDS.map(({ key, label, max }) => (
                <div className="field" key={key}>
                  <label htmlFor={`dim-${key}`}>{label}</label>
                  <div className="pm-unit-input">
                    <input
                      id={`dim-${key}`}
                      className="input"
                      type="number"
                      inputMode="decimal"
                      min="0.1"
                      max={max}
                      step="0.1"
                      value={Number.isFinite(dims[key]) ? dims[key] : ""}
                      onChange={(e) => setDim(key, e.target.value)}
                    />
                    <span>m</span>
                  </div>
                </div>
              ))}
            </div>
            {!dimsValid && (
              <div className="hint" style={{ color: "var(--warning)", marginBottom: 12 }}>
                Enter positive sizes in meters.
              </div>
            )}
            <dl className="pm-facts" style={{ marginBottom: 14 }}>
              <dt>Outline</dt>
              <dd>
                {draftOutline && draftOutline.length >= 3
                  ? `${draftOutline.length} points`
                  : "Same as rectangle"}
                {geom && ` · ${fmtM(geom.length)} × ${fmtM(geom.width)}`}
              </dd>
            </dl>
            {editing && (
              <div className="pm-actions" style={{ marginBottom: 10 }}>
                {step === "reference" ? (
                  <>
                    <button
                      className="btn"
                      disabled={!cornersValid || !dimsValid}
                      onClick={() => setStep("outline")}
                    >
                      Next: outline
                    </button>
                    {refCount > 0 && (
                      <button className="btn btn-ghost" onClick={() => setDraftCorners(null)}>
                        Clear rectangle
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button className="btn btn-ghost" onClick={() => setStep("reference")}>
                      Back
                    </button>
                    {outCount > 0 && (
                      <button
                        className="btn btn-ghost"
                        onClick={() => setDraftOutline(outCount > 1 ? draftOutline.slice(0, -1) : null)}
                      >
                        Remove last point
                      </button>
                    )}
                    {outCount > 0 && (
                      <button className="btn btn-ghost" onClick={() => setDraftOutline(null)}>
                        Use rectangle
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            <div className="pm-actions">
              <button
                className="btn btn-primary"
                disabled={!calibration || !unsaved || saving}
                onClick={saveCalibration}
              >
                {saving ? "Saving…" : "Save"}
              </button>
              {editing ? (
                savedCal && (
                  <button className="btn btn-ghost" onClick={cancelEditing}>
                    Cancel
                  </button>
                )
              ) : (
                <button className="btn btn-ghost" onClick={startEditing}>
                  Edit calibration
                </button>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-title">Display</div>
            <div className="field">
              <label>Time range</label>
              <div className="radio-group">
                {Object.entries(RANGES).map(([key, r]) => (
                  <div
                    key={key}
                    className={`radio-pill ${range === key ? "active" : ""}`}
                    onClick={() => setRange(key)}
                  >
                    {r.label}
                  </div>
                ))}
              </div>
            </div>
            <div className="pm-switch-row">
              <span>Camera photo on water</span>
              <div
                className={`toggle ${showPhoto ? "on" : ""}`}
                role="switch"
                aria-checked={showPhoto}
                onClick={() => setShowPhoto((s) => !s)}
              >
                <div className="knob" />
              </div>
            </div>
            <div className="pm-switch-row">
              <span>Alarm markers</span>
              <div
                className={`toggle ${showMarkers ? "on" : ""}`}
                role="switch"
                aria-checked={showMarkers}
                onClick={() => setShowMarkers((s) => !s)}
              >
                <div className="knob" />
              </div>
            </div>
            <div className="field">
              <label>Heat radius ({heatRadius.toFixed(1)} m)</label>
              <input
                type="range"
                min="0.5"
                max="3"
                step="0.1"
                value={heatRadius}
                onChange={(e) => setHeatRadius(parseFloat(e.target.value))}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Heat opacity ({Math.round(heatOpacity * 100)}%)</label>
              <input
                type="range"
                min="0.2"
                max="1"
                step="0.05"
                value={heatOpacity}
                onChange={(e) => setHeatOpacity(parseFloat(e.target.value))}
              />
            </div>
          </div>

          <div className="card">
            <div className="card-title">Data</div>
            <p className="hint" style={{ marginBottom: 12 }}>
              New camera position? Take a new photo in Live Monitor with <em>Use for Heatmap</em>; you will
              then calibrate again.
            </p>
            <div className="pm-actions">
              <button
                className={`btn ${confirmReset ? "btn-danger" : "btn-outline-danger"}`}
                onClick={handleReset}
              >
                {confirmReset ? "Click again to delete all alarm points" : "Reset alarm data"}
              </button>
              <button className="btn btn-ghost" onClick={handleRemovePhoto}>
                Remove photo
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PageHeader({ subtitle }) {
  return (
    <div className="page-header">
      <div>
        <h1>Pool Map &amp; Heatmap</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
    </div>
  );
}
