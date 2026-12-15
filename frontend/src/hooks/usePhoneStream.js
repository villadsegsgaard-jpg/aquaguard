import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";

/**
 * Receives camera frames that a phone sends over the local Wi-Fi (see
 * backend/lib/phoneRelay.js and backend/public/phone.html). While `enabled`,
 * it listens on /ws/phone-view and keeps the latest frame as a decoded <img>,
 * which is what getFrame() hands to the inference loop.
 */
export function usePhoneStream(enabled) {
  const [frameUrl, setFrameUrl] = useState(null);
  const [aspect, setAspect] = useState(null);
  const [phones, setPhones] = useState(0);
  const [info, setInfo] = useState({ urls: [], qrSvg: null, hotspot: false });
  const imgRef = useRef(null);

  // The Mac's address changes when it joins the iPhone's hotspot, so the
  // link and QR code are refreshed while the page is open.
  useEffect(() => {
    if (!enabled) return undefined;
    let stopped = false;
    const load = () =>
      api.phoneInfo().then(({ data }) => {
        if (!stopped && data) setInfo({ urls: data.urls || [], qrSvg: data.qrSvg, hotspot: data.hotspot });
      });
    load();
    const id = setInterval(load, 4000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    let stopped = false;
    let ws = null;
    let retry = null;
    let currentUrl = null;

    const connect = () => {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/phone-view`);
      ws.binaryType = "blob";
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          const msg = JSON.parse(ev.data);
          if (msg.type === "status") setPhones(msg.phones);
          return;
        }
        const url = URL.createObjectURL(ev.data);
        const img = new Image();
        img.onload = () => {
          if (stopped) return URL.revokeObjectURL(url);
          if (currentUrl) URL.revokeObjectURL(currentUrl);
          currentUrl = url;
          imgRef.current = img;
          setFrameUrl(url);
          setAspect(img.naturalWidth / img.naturalHeight);
        };
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
      };
      ws.onclose = () => {
        if (!stopped) retry = setTimeout(connect, 2000);
      };
    };
    connect();

    return () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      imgRef.current = null;
      setFrameUrl(null);
      setPhones(0);
    };
  }, [enabled]);

  const getFrame = useCallback(() => imgRef.current, []);
  const connected = phones > 0 && Boolean(frameUrl);

  return { frameUrl, aspect, phones, urls: info.urls, qrSvg: info.qrSvg, hotspot: info.hotspot, connected, getFrame };
}
