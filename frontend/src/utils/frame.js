// The source's own, uncropped pixel dimensions — <video> and <img> expose
// this under different property names. Shared by useInference (deciding
// what pixel rectangle a crop covers) and LiveMonitor's "Use for Heatmap"
// screenshot capture, so both crop the same source the same way.
export function naturalSizeOf(frame) {
  if (typeof frame.videoWidth === "number" && frame.videoWidth > 0) {
    return { width: frame.videoWidth, height: frame.videoHeight };
  }
  if (typeof frame.naturalWidth === "number" && frame.naturalWidth > 0) {
    return { width: frame.naturalWidth, height: frame.naturalHeight };
  }
  return { width: frame.width, height: frame.height };
}
