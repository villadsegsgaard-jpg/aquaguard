// Perspective and polygon math for the Pool Map calibration.
//
// A camera looking at the pool at an angle sees the flat water surface in
// perspective. Four points of a rectangle on that surface whose real size is
// known (the reference rectangle) are exactly enough to solve for the 3x3
// homography that maps the photo back onto the real water plane. Every other
// point on the water, such as the corners of an L-shaped or curved pool
// outline, can then be converted to meters with the same mapping.
//
// Conventions used throughout Pool Map:
//   - image points: normalized (0-1) on the background photo, [x, y]
//   - pool points:  meters, [u, v]; u along the pool's length (0 = shallow
//     end), v across it (0 = the side nearest the camera). After building the
//     model, (0, 0) is the corner of the outline's bounding box.
//   - reference corners are clicked 1 -> 2 along the rectangle's length,
//     starting at the shallow end, then 3 and 4 (either way round)

// Solves A x = b for an 8x8 system (Gaussian elimination, partial pivoting).
function solve8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// Homography H (row-major, 9 values, h33 = 1) with H * src ~ dst.
export function homographyFromPoints(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve8(A, b);
  return h ? [...h, 1] : null;
}

export function applyHomography(H, [x, y]) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

// Sign of the projective w; points on the other side of the horizon than the
// reference rectangle get the opposite sign and have no valid position.
function homographyW(H, [x, y]) {
  return H[6] * x + H[7] * y + H[8];
}

// True if the four clicked corners form a convex quadrilateral in click
// order. Anything else (crossed edges, a dent) can't be a rectangle seen in
// perspective and would produce a garbage mapping.
export function isConvexQuad(corners) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % 4];
    const [cx, cy] = corners[(i + 2) % 4];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(cross) < 1e-9) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

// --- polygons -------------------------------------------------------------

function segmentsIntersect(p1, p2, p3, p4) {
  const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

// A simple polygon: no two non-adjacent edges cross.
export function isSimplePolygon(poly) {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsIntersect(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return false;
    }
  }
  return true;
}

export function pointInPolygon([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distanceToPolygon(p, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++)
    best = Math.min(best, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

// Index of the edge (i -> i+1) closest to p, with its distance.
export function nearestEdge(p, poly) {
  let best = { index: -1, dist: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const d = distToSegment(p, poly[i], poly[(i + 1) % poly.length]);
    if (d < best.dist) best = { index: i, dist: d };
  }
  return best;
}

// Intervals [u0, u1] where the horizontal line v = const lies inside poly.
export function scanlineIntervals(poly, v) {
  const xs = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ui, vi] = poly[i];
    const [uj, vj] = poly[j];
    if (vi > v !== vj > v) xs.push(ui + ((v - vi) * (uj - ui)) / (vj - vi));
  }
  xs.sort((a, b) => a - b);
  const out = [];
  for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]]);
  return out;
}

// --- pool model -------------------------------------------------------------

/**
 * Everything Pool Map needs from a calibration.
 * @param cal { corners: 4 image points, length, width (reference rectangle,
 *            meters), outline?: >= 3 image points along the water's edge }
 * @returns null if invalid, else { length, width (outline bounding box, m),
 *          outline (meters), imageToPool(p), poolToImageH, offset }
 */
export function buildPoolModel(cal) {
  if (!cal?.corners || cal.corners.length !== 4 || !isConvexQuad(cal.corners)) return null;
  if (!(cal.length > 0 && cal.width > 0)) return null;
  // u always runs from corner 1 to corner 2. Whether v runs 2 -> 3 or 3 -> 2
  // depends on the click direction: it is chosen so that the result is never
  // a mirror image (u to the right, v away from the camera, as seen in the
  // photo), whichever way round the corners were clicked. With 1 -> 2 along
  // the near or the far edge, v = 0 is then the side nearest the camera.
  const [c1, c2, c3] = cal.corners;
  const cross = (c2[0] - c1[0]) * (c3[1] - c2[1]) - (c2[1] - c1[1]) * (c3[0] - c2[0]);
  const L = cal.length;
  const W = cal.width;
  const ref =
    cross < 0
      ? [
          [0, 0],
          [L, 0],
          [L, W],
          [0, W],
        ]
      : [
          [0, W],
          [L, W],
          [L, 0],
          [0, 0],
        ];
  const imageToRef = homographyFromPoints(cal.corners, ref);
  const refToImage = homographyFromPoints(ref, cal.corners);
  if (!imageToRef || !refToImage) return null;

  const outlineImg = Array.isArray(cal.outline) && cal.outline.length >= 3 ? cal.outline : cal.corners;
  const wSign = Math.sign(homographyW(imageToRef, cal.corners[0]));
  if (outlineImg.some((p) => Math.sign(homographyW(imageToRef, p)) !== wSign)) return null;
  const raw = outlineImg.map((p) => applyHomography(imageToRef, p));
  if (raw.some(([u, v]) => !Number.isFinite(u) || !Number.isFinite(v))) return null;

  const us = raw.map((p) => p[0]);
  const vs = raw.map((p) => p[1]);
  const minU = Math.min(...us);
  const minV = Math.min(...vs);
  const length = Math.max(...us) - minU;
  const width = Math.max(...vs) - minV;
  // Points close to the horizon explode to huge distances; no real pool is
  // 300 m long, so treat that as a misplaced point.
  if (!(length > 0.5 && width > 0.5 && length < 300 && width < 300)) return null;
  const outline = raw.map(([u, v]) => [u - minU, v - minV]);
  if (!isSimplePolygon(outline)) return null;

  return {
    length,
    width,
    outline,
    offset: [minU, minV],
    poolToImageH: refToImage,
    imageToPool: (p) => {
      if (Math.sign(homographyW(imageToRef, p)) !== wSign) return [NaN, NaN];
      const [u, v] = applyHomography(imageToRef, p);
      return [u - minU, v - minV];
    },
  };
}

// Renders the pool area of the photo as a straight-on, true-to-scale top
// view of the outline's bounding box: every output pixel is a spot on the
// pool (meters), looked up in the photo. Bilinear sampling keeps it smooth
// where the far end, only a few pixels tall in the photo, gets stretched.
// Pixels outside the outline are left transparent.
export function rectifyImage(img, model, pxPerMeter) {
  const outW = Math.max(2, Math.round(model.length * pxPerMeter));
  const outH = Math.max(2, Math.round(model.width * pxPerMeter));

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const sctx = srcCanvas.getContext("2d");
  sctx.drawImage(img, 0, 0);
  const src = sctx.getImageData(0, 0, srcCanvas.width, srcCanvas.height).data;
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;

  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const octx = out.getContext("2d");
  const outData = octx.createImageData(outW, outH);
  const dst = outData.data;
  const H = model.poolToImageH;
  const [du, dv] = model.offset;

  for (let py = 0; py < outH; py++) {
    const v = ((py + 0.5) / outH) * model.width + dv;
    for (let px = 0; px < outW; px++) {
      const u = ((px + 0.5) / outW) * model.length + du;
      const w = H[6] * u + H[7] * v + H[8];
      const fx = ((H[0] * u + H[1] * v + H[2]) / w) * sw - 0.5;
      const fy = ((H[3] * u + H[4] * v + H[5]) / w) * sh - 0.5;
      const o = (py * outW + px) * 4;
      if (fx < 0 || fy < 0 || fx > sw - 1 || fy > sh - 1) {
        dst[o] = 20;
        dst[o + 1] = 40;
        dst[o + 2] = 60;
        dst[o + 3] = 255;
        continue;
      }
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(x0 + 1, sw - 1);
      const y1 = Math.min(y0 + 1, sh - 1);
      const ax = fx - x0;
      const ay = fy - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] * (1 - ax) + src[i10 + c] * ax;
        const bottom = src[i01 + c] * (1 - ax) + src[i11 + c] * ax;
        dst[o + c] = top * (1 - ay) + bottom * ay;
      }
      dst[o + 3] = 255;
    }
  }
  octx.putImageData(outData, 0, 0);
  return out;
}

// Clears everything on a pool-space canvas outside the outline.
export function maskToOutline(canvas, model) {
  const ctx = canvas.getContext("2d");
  const sx = canvas.width / model.length;
  const sy = canvas.height / model.width;
  ctx.save();
  ctx.globalCompositeOperation = "destination-in";
  ctx.beginPath();
  model.outline.forEach(([u, v], i) => (i ? ctx.lineTo(u * sx, v * sy) : ctx.moveTo(u * sx, v * sy)));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
