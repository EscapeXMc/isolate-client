import { useEffect, useRef, useState } from "react";
import { Rocket, Check } from "lucide-react";
import { useApp } from "../stores/app";
import { stopGame } from "../lib/actions";
import { api } from "../lib/tauri";

// Deterministic particle field around the launch ring — tiny white/amber
// squares and dots drifting slowly, like FastClient's launch overlay.
const PARTICLES = Array.from({ length: 22 }, (_, i) => {
  const amber = i % 5 === 0 || i % 7 === 3;
  return {
    // band around the ring (x wider than the ring, y covering ring + text gap)
    l: (i * 37 + 7) % 100,
    t: (i * 53 + 11) % 100,
    d: ((i % 6) * 0.8).toFixed(2),
    dur: (5 + (i % 5) * 1.4).toFixed(1),
    s: i % 4 === 0 ? 5 : i % 3 === 0 ? 3 : 2,
    amber,
    sq: i % 3 === 1,
  };
});

// A few faint specks across the whole dimmed backdrop for depth.
const SPECKS = Array.from({ length: 10 }, (_, i) => ({
  l: (i * 61 + 17) % 100,
  t: (i * 43 + 29) % 100,
  d: ((i % 5) * 1.1).toFixed(2),
}));

// Minimum on-screen time so the ascent always gets to play out
// (ring glow → rocket rise → trail stretch ≈ 5.6s).
const MIN_MS = 5800;

/**
 * Full-screen launch sequence shown between clicking Play and Minecraft's
 * window appearing — modelled on FastClient's overlay: dimmed backdrop,
 * glowing orbit ring, white rocket rising with an orange flame trail,
 * floating particles, "Launching Minecraft / Preparing game" + loading
 * dots (a check circle once the game is up).
 * Closes when the game is up (after the minimum runtime), on launch
 * errors, on game exit, or via the Close button.
 */
export default function LaunchRocket() {
  const launching = useApp((s) => s.launching);
  const gameRunning = useApp((s) => s.gameRunning);
  const [leaving, setLeaving] = useState(false);
  const t0 = useRef(0);

  // (Re)start the sequence whenever a new launch begins.
  useEffect(() => {
    if (!launching) {
      setLeaving(false);
      return;
    }
    t0.current = Date.now();
    setLeaving(false);
  }, [launching]);

  // Game alive + animation had its run → fade out, then clear the store.
  useEffect(() => {
    if (!launching || leaving || !gameRunning) return;
    const id = window.setInterval(() => {
      if (Date.now() - t0.current >= MIN_MS) {
        setLeaving(true);
        window.clearInterval(id);
      }
    }, 150);
    return () => window.clearInterval(id);
  }, [launching, leaving, gameRunning]);

  useEffect(() => {
    if (!leaving) return;
    const id = window.setTimeout(() => useApp.getState().setLaunching(null), 650);
    return () => window.clearTimeout(id);
  }, [leaving]);

  if (!launching) return null;

  const close = () => {
    const st = useApp.getState();
    if (st.gameRunning) {
      void stopGame();
    } else {
      // Still in the launch sequence — drop the overlay and make a
      // best-effort attempt to catch the process if spawn already happened.
      st.setLaunching(null);
      void api.stopGame().catch(() => undefined);
    }
  };

  return (
    <div
      className={`lr-overlay ${leaving ? "out" : ""}`}
      aria-label={`Launching ${launching}`}
    >
      {/* faint specks across the dimmed backdrop */}
      <div className="lr-specks" aria-hidden>
        {SPECKS.map((s, i) => (
          <i
            key={i}
            style={{
              left: `${s.l}%`,
              top: `${s.t}%`,
              animationDelay: `${s.d}s`,
            }}
          />
        ))}
      </div>

      <div className="lr-stage">
        {/* floating particles around the ring */}
        <div className="lr-particles" aria-hidden>
          {PARTICLES.map((p, i) => (
            <i
              key={i}
              className={`${p.amber ? "amber " : ""}${p.sq ? "sq" : ""}`}
              style={{
                left: `${p.l}%`,
                top: `${p.t}%`,
                width: p.s,
                height: p.s,
                animationDuration: `${p.dur}s`,
                animationDelay: `${p.d}s`,
              }}
            />
          ))}
        </div>

        {/* glowing orbit ring */}
        <div className="lr-ring" aria-hidden>
          <div className="lr-ring-orbit" />
          <div className="lr-ring-glow" />
        </div>

        {/* rocket + orange flame trail, rising out of the ring */}
        <div className="lr-ascent" aria-hidden>
          <Rocket className="lr-rocket" strokeWidth={1.6} />
          <i className="lr-trail" />
        </div>

        <div className="lr-text">
          <div className="lr-title">Launching Minecraft</div>
          <div className="lr-sub">
            {gameRunning ? "Starting game" : "Preparing game"}
          </div>
          {gameRunning ? (
            <div className="lr-check">
              <Check size={16} strokeWidth={2.4} />
            </div>
          ) : (
            <div className="lr-dots">
              <i />
              <i />
              <i />
            </div>
          )}
        </div>
      </div>

      <button
        className={`lr-close${gameRunning ? " running" : ""}`}
        onClick={close}
      >
        ✕ Close
      </button>
    </div>
  );
}
