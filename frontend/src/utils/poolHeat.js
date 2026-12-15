// Heat layer for the calibrated Pool Map. Unlike the old screen-space
// screen-space heatmap, everything here is in meters on the real pool,
// so a blob always covers the same physical area no matter where in the
// camera's perspective the detection happened.

// Transparent -> cyan -> yellow -> red, so a single alarm already reads
// clearly against the blue water, and repeated alarms at the same spot
// visibly "heat up".
const STOPS = [
  [0.0, [0, 200, 255, 0]],
  [0.25, [0, 220, 255, 150]],
  [0.55, [255, 214, 0, 210]],
  [1.0, [255, 50, 50, 240]],
];

function buildLUT() {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < STOPS.length - 2 && t > STOPS[k + 1][0]) k++;
    const [t0, c0] = STOPS[k];
    const [t1, c1] = STOPS[k + 1];
    const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    for (let c = 0; c < 4; c++) lut[i * 4 + c] = c0[c] + (c1[c] - c0[c]) * f;
  }
  return lut;
}
const LUT = buildLUT();

/**
 * Draws a colorized density layer for pool-space points.
 * @param canvas        target canvas (sized to the pool texture)
 * @param poolPoints    [{u, v, weight}] in meters
 * @param dims          { length, width } in meters
 * @param radiusMeters  blob radius
 */
export function drawPoolHeat(canvas, poolPoints, dims, radiusMeters = 1.2) {
  const { width: W, height: H } = canvas;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  if (!poolPoints.length) return;

  const pxPerMeter = W / dims.length;
  const r = Math.max(4, radiusMeters * pxPerMeter);
  const acc = document.createElement("canvas");
  acc.width = W;
  acc.height = H;
  const actx = acc.getContext("2d");
  actx.globalCompositeOperation = "lighter";
  for (const p of poolPoints) {
    const cx = (p.u / dims.length) * W;
    const cy = (p.v / dims.width) * H;
    const w = Math.max(0.25, Math.min(1, p.weight ?? 1)) * 0.55;
    const g = actx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,255,${w})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    actx.fillStyle = g;
    actx.beginPath();
    actx.arc(cx, cy, r, 0, Math.PI * 2);
    actx.fill();
  }
  const src = actx.getImageData(0, 0, W, H).data;
  const out = ctx.createImageData(W, H);
  for (let i = 0; i < src.length; i += 4) {
    const a = src[i + 3];
    if (!a) continue;
    out.data[i] = LUT[a * 4];
    out.data[i + 1] = LUT[a * 4 + 1];
    out.data[i + 2] = LUT[a * 4 + 2];
    out.data[i + 3] = LUT[a * 4 + 3];
  }
  ctx.putImageData(out, 0, 0);
}

// Plain stylized water for when the photo texture is switched off: a
// gradient that darkens toward the deep end, plus lane ropes.
export function drawPlainWater(canvas, laneCount) {
  const { width: W, height: H } = canvas;
  const ctx = canvas.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, "#3fa7d6");
  g.addColorStop(1, "#1d5f8c");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const lanes = Math.max(1, laneCount || 1);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = Math.max(1, H / 220);
  ctx.setLineDash([H / 60, H / 90]);
  for (let i = 1; i < lanes; i++) {
    const y = (i / lanes) * H;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

// Where the alarms cluster: the 1 m x 1 m cell with the most (weighted)
// detections, reported as its center in meters. Null when there is no data.
export function findHotspot(poolPoints, dims) {
  if (!poolPoints.length) return null;
  const cols = Math.max(1, Math.ceil(dims.length));
  const rows = Math.max(1, Math.ceil(dims.width));
  const grid = new Float32Array(cols * rows);
  for (const p of poolPoints) {
    const c = Math.min(cols - 1, Math.max(0, Math.floor(p.u)));
    const r = Math.min(rows - 1, Math.max(0, Math.floor(p.v)));
    grid[r * cols + c] += 1;
  }
  let best = 0;
  for (let i = 1; i < grid.length; i++) if (grid[i] > grid[best]) best = i;
  const c = best % cols;
  const r = Math.floor(best / cols);
  return {
    u: Math.min(dims.length, c + 0.5),
    v: Math.min(dims.width, r + 0.5),
    count: grid[best],
  };
}

// Counts per lengthwise section, for the "along the pool" profile chart.
export function lengthProfile(poolPoints, dims, sections) {
  const bins = new Array(sections).fill(0);
  for (const p of poolPoints) {
    const i = Math.min(sections - 1, Math.max(0, Math.floor((p.u / dims.length) * sections)));
    bins[i] += 1;
  }
  return bins;
}
