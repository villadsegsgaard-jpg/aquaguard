import { useCallback, useEffect, useRef, useState } from "react";

// Wraps getDisplayMedia (the browser's native "share a tab/window/screen"
// picker) — the "Screen Recording" Live Monitor source. Mirrors useWebcam's
// shape (videoRef, active, error, start, stop) so LiveMonitor can treat it
// as just another source driving the same shared <video> element, including
// the same detection-area cropping.
export function useScreenShare(sharedVideoRef) {
  const ownRef = useRef(null);
  const videoRef = sharedVideoRef || ownRef;
  const streamRef = useRef(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState(null);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
  }, [videoRef]);

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError("This browser does not support screen sharing (getDisplayMedia unavailable).");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setActive(true);
      // The browser's own "Stop sharing" bar (or closing the shared
      // window/tab) ends the track without ever calling our stop() —
      // listen so the UI doesn't keep claiming a share that's actually gone.
      const [track] = stream.getVideoTracks();
      track?.addEventListener("ended", stop);
    } catch (err) {
      // Cancelling the share picker also throws (NotAllowedError) — that's
      // a normal "changed my mind", not something to show as an error.
      if (err.name !== "NotAllowedError") setError(err.message || "Could not start screen sharing.");
      setActive(false);
    }
  }, [videoRef, stop]);

  useEffect(() => () => stop(), [stop]);

  return { videoRef, active, error, start, stop };
}
