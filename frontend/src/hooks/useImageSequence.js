import { useCallback, useEffect, useRef, useState } from "react";

// Cycles through a set of local image files as a manual "video" source —
// no video file or transcoding needed. Used for the "Image Sequence" Live
// Monitor source (e.g. a downloaded Roboflow test-split export), which is
// just a folder of .jpg files, not a video.
export function useImageSequence({ intervalMs = 1500 } = {}) {
  const [items, setItems] = useState([]); // [{ url, name }]
  const [index, setIndex] = useState(0);
  const [active, setActive] = useState(false);
  const [error, setError] = useState(null);
  const imgElRef = useRef(null); // the actual <img> used as the drawImage() source
  const urlsRef = useRef([]);

  const revokeAll = useCallback(() => {
    urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    urlsRef.current = [];
  }, []);

  const loadFiles = useCallback(
    (fileList) => {
      const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
      if (files.length === 0) {
        setError("Please choose one or more image files.");
        return;
      }
      revokeAll();
      const next = files.map((f) => ({ url: URL.createObjectURL(f), name: f.name }));
      urlsRef.current = next.map((n) => n.url);
      setItems(next);
      setIndex(0);
      setActive(true);
      setError(null);
    },
    [revokeAll]
  );

  const stop = useCallback(() => {
    revokeAll();
    setItems([]);
    setIndex(0);
    setActive(false);
  }, [revokeAll]);

  useEffect(() => () => revokeAll(), [revokeAll]);

  // Advance to the next image on a fixed timer, independent of the
  // inference poll interval — this is "playback speed" for the sequence.
  useEffect(() => {
    if (!active || items.length === 0) return undefined;
    const id = setInterval(() => setIndex((i) => (i + 1) % items.length), intervalMs);
    return () => clearInterval(id);
  }, [active, items.length, intervalMs]);

  // Preload the current image into a real <img> element so it's guaranteed
  // decoded and ready before useInference's drawImage() call needs it.
  useEffect(() => {
    if (!items[index]) return;
    const img = new Image();
    img.src = items[index].url;
    imgElRef.current = null; // cleared until onload fires, so getFrame() reports "not ready" meanwhile
    img.onload = () => {
      imgElRef.current = img;
    };
  }, [items, index]);

  const getFrame = useCallback(() => imgElRef.current, []);

  return {
    active,
    error,
    total: items.length,
    index,
    currentName: items[index]?.name || null,
    currentUrl: items[index]?.url || null,
    loadFiles,
    stop,
    getFrame,
  };
}
