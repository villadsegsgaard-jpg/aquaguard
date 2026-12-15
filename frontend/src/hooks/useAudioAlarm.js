import { useCallback, useRef } from "react";

// How an unacknowledged alarm escalates over time (see useAlerts.js, which
// drives startLoop/stopLoop from the active alert's age):
//   0s        — single 3-beep alert sound (same as before)
//   10s – 30s — repeats, the gap between beeps shrinking linearly from
//               ESCALATE_INTERVAL_START_MS down to ESCALATE_INTERVAL_END_MS
//   30s+      — a continuous tone, until acknowledged
export const ESCALATE_AT_SEC = 10;
export const CONTINUOUS_AT_SEC = 30;
const ESCALATE_INTERVAL_START_MS = 2000;
const ESCALATE_INTERVAL_END_MS = 300;

// Generates alarm tones via the Web Audio API — no audio file asset needed.
// `volume` is 0-1.
export function useAudioAlarm(volume = 0.8) {
  const ctxRef = useRef(null);
  const loopRef = useRef(null); // { timeoutId } | { oscillator } while a loop/continuous tone is active

  const getCtx = () => {
    if (!ctxRef.current) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctxRef.current = new AC();
    }
    return ctxRef.current;
  };

  const beep = useCallback(
    (ctx, startTime, duration = 0.18) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(Math.max(0, Math.min(1, volume)), startTime + 0.01);
      gain.gain.linearRampToValueAtTime(0, startTime + duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.02);
    },
    [volume]
  );

  const play = useCallback(() => {
    try {
      const ctx = getCtx();
      if (ctx.state === "suspended") ctx.resume();
      const now = ctx.currentTime;
      beep(ctx, now + 0.0);
      beep(ctx, now + 0.28);
      beep(ctx, now + 0.56);
    } catch {
      /* Web Audio unavailable/blocked — alarm is visual-only in that case */
    }
  }, [beep]);

  // Stops whatever the escalation loop is currently doing — a pending
  // scheduled beep, or the continuous tone once escalation reached 30s.
  const stopLoop = useCallback(() => {
    const current = loopRef.current;
    if (!current) return;
    if (current.timeoutId) clearTimeout(current.timeoutId);
    if (current.oscillator) {
      try {
        current.oscillator.stop();
      } catch {
        /* already stopped */
      }
    }
    loopRef.current = null;
  }, []);

  // Starts (or restarts) the full escalation timeline for an alert that
  // first appeared at `startedAt` (ms epoch, defaults to now). Re-schedules
  // itself against the real elapsed time each tick, so it stays correct
  // even if the tab was briefly throttled in the background.
  const startLoop = useCallback(
    (startedAt = Date.now()) => {
      stopLoop();
      let ctx;
      try {
        ctx = getCtx();
        if (ctx.state === "suspended") ctx.resume();
      } catch {
        return; // Web Audio unavailable/blocked — escalation is visual-only
      }

      const tick = () => {
        const elapsedSec = (Date.now() - startedAt) / 1000;

        if (elapsedSec >= CONTINUOUS_AT_SEC) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = 880;
          gain.gain.value = Math.max(0, Math.min(1, volume));
          osc.connect(gain).connect(ctx.destination);
          osc.start();
          loopRef.current = { oscillator: osc };
          return;
        }

        try {
          if (elapsedSec < 0.05) {
            // The very first tick, right when the alert appears — the same
            // recognizable 3-beep chime as before. Escalation repeats below
            // are single beeps instead: the chime's own ~0.7s length would
            // start overlapping itself once the gap shrinks toward 300ms.
            const now = ctx.currentTime;
            beep(ctx, now + 0.0);
            beep(ctx, now + 0.28);
            beep(ctx, now + 0.56);
          } else {
            beep(ctx, ctx.currentTime);
          }
        } catch {
          /* context may have been closed mid-loop — nothing more to do */
        }

        const nextDelayMs =
          elapsedSec < ESCALATE_AT_SEC
            ? (ESCALATE_AT_SEC - elapsedSec) * 1000
            : ESCALATE_INTERVAL_START_MS -
              ((elapsedSec - ESCALATE_AT_SEC) / (CONTINUOUS_AT_SEC - ESCALATE_AT_SEC)) *
                (ESCALATE_INTERVAL_START_MS - ESCALATE_INTERVAL_END_MS);

        loopRef.current = { timeoutId: setTimeout(tick, Math.max(50, nextDelayMs)) };
      };

      tick();
    },
    [beep, stopLoop, volume]
  );

  return { play, startLoop, stopLoop };
}
