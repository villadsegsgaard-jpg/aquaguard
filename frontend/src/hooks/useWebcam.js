import { useCallback, useEffect, useRef, useState } from "react";

// Wraps getUserMedia + camera enumeration. Exposes a <video> ref to attach,
// the list of available cameras, and explicit start/stop so the "Start
// Monitoring" / "Pause" toggle on Live Monitor has full control.
//
// Accepts an optional externally-owned `sharedVideoRef` so the same <video>
// element can also be driven by useTestVideo.js (Live Monitor's "Test Video
// File" source) without duplicating the element or the overlay/inference
// wiring that reads from it.
export function useWebcam(sharedVideoRef) {
  const ownRef = useRef(null);
  const videoRef = sharedVideoRef || ownRef;
  const streamRef = useRef(null);
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState(null);

  const refreshDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter((d) => d.kind === "videoinput"));
    } catch {
      /* enumeration can fail before permission is granted — harmless */
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    // Cameras (e.g. an iPhone via Continuity Camera) can appear or disappear at any time.
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
  }, [refreshDevices]);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  // `id` overrides the selected camera, e.g. when switching cameras while running.
  const start = useCallback(
    async (id = deviceId) => {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser does not support camera access (getUserMedia unavailable).");
        return false;
      }
      try {
        stopTracks();
        const constraints = { video: id ? { deviceId: { exact: id } } : true };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        if (id) setDeviceId(id);
        setActive(true);
        refreshDevices(); // labels are only populated after permission is granted
        return true;
      } catch (err) {
        setError(err.message || "Could not access the camera.");
        setActive(false);
        return false;
      }
    },
    [deviceId, refreshDevices, videoRef]
  );

  const stop = useCallback(() => {
    stopTracks();
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
  }, [videoRef]);

  useEffect(() => () => stop(), [stop]);

  return { videoRef, devices, deviceId, setDeviceId, active, error, start, stop };
}
