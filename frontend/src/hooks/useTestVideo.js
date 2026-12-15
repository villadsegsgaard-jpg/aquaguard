import { useCallback, useEffect, useRef, useState } from "react";

// Plays a local video file (chosen via a plain <input type="file">) through
// the same shared <video> element the webcam source uses, so useInference /
// BoundingBoxOverlay work identically regardless of which source is active.
// Nothing here ever leaves the browser — the file is read via a local
// blob: object URL, never uploaded anywhere.
export function useTestVideo(videoRef) {
  const [fileName, setFileName] = useState(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState(null);
  const objectUrlRef = useRef(null);

  const revoke = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const loadFile = useCallback(
    async (file) => {
      setError(null);
      if (!file) return;
      if (!file.type.startsWith("video/")) {
        setError("Please choose a video file (mp4, webm, mov, ...).");
        return;
      }
      const video = videoRef.current;
      if (!video) return;

      revoke();
      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;

      video.srcObject = null; // in case a webcam stream was previously attached
      video.src = url;
      video.loop = true;
      try {
        await video.play();
        setActive(true);
        setFileName(file.name);
      } catch (err) {
        setError(err.message || "Could not play the selected video file.");
        setActive(false);
      }
    },
    [videoRef, revoke]
  );

  const stop = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
    revoke();
    setActive(false);
    setFileName(null);
  }, [videoRef, revoke]);

  useEffect(() => () => revoke(), [revoke]);

  return { fileName, active, error, loadFile, stop };
}
