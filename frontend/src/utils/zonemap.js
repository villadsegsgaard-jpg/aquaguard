// Maps a normalized bounding-box center to one of the pool's 3x2 zones.
// Columns (x-axis, along the pool's length): shallow / center / deep thirds.
// Rows (y-axis, across the pool's width): lane A (top) / lane B (bottom).
// This mirrors the zone grid used on the Pool Map page ("Deep end — Lane A"),
// so Live Monitor detections and the heatmap/analytics pages always agree
// on the same six zone keys.

export const ZONE_COLUMNS = ["shallow", "center", "deep"];
export const ZONE_ROWS = ["a", "b"];

export const ZONE_LABELS = {
  "shallow-a": "Shallow end — Lane A",
  "shallow-b": "Shallow end — Lane B",
  "center-a": "Center — Lane A",
  "center-b": "Center — Lane B",
  "deep-a": "Deep end — Lane A",
  "deep-b": "Deep end — Lane B",
};

export function zoneFromBBox(bbox) {
  if (!bbox) return null;
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  return zoneFromPoint(cx, cy);
}

const FULL_FRAME_REGION = { x: 0, y: 0, width: 1, height: 1 };

// A prediction's x/y/width/height come back from Roboflow in the pixel space
// of whatever was actually sent for inference — the full frame, or, when a
// detection-area crop is active, just that cropped sub-rectangle. Zones and
// the heatmap are defined over the *whole* pool frame, so a prediction from
// a cropped source has to be re-expressed in full-frame-normalized terms
// first: normalize within the crop, then offset/scale by the crop region
// itself. With no crop (region === null), this is the identity mapping.
export function toFullFrameBBox(prediction, frameWidth, frameHeight, cropRegion) {
  const region = cropRegion || FULL_FRAME_REGION;
  const localX = (prediction.x - prediction.width / 2) / frameWidth;
  const localY = (prediction.y - prediction.height / 2) / frameHeight;
  const localWidth = prediction.width / frameWidth;
  const localHeight = prediction.height / frameHeight;
  return {
    x: region.x + localX * region.width,
    y: region.y + localY * region.height,
    width: localWidth * region.width,
    height: localHeight * region.height,
  };
}

export function zoneFromPoint(x, y) {
  const col = x < 1 / 3 ? "shallow" : x < 2 / 3 ? "center" : "deep";
  const row = y < 0.5 ? "a" : "b";
  return `${col}-${row}`;
}

export function zoneLabel(zoneKey) {
  return ZONE_LABELS[zoneKey] || zoneKey || "Unknown zone";
}

export const ALL_ZONES = Object.keys(ZONE_LABELS);
