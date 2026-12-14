// ============================================================
// Post-update "What's new" celebration overlay.
//
// Pure 2-D motion graphics (CSS keyframes only — no WebGL, no 3-D):
//   scrim fade → card spring-in → badge squash & stretch with a
//   hand-drawn tick → version wipes in under a light sweep →
//   headline words rise → the two lists stagger in → CTA pops.
//
// Shown exactly once per successful update: the version comes from
// `consume_just_updated` (Rust), which clears its own state when it
// reports, so a restart never replays it. Reduced-motion users get the
// same content with every animation disabled.
// ============================================================
import { useEffect, useRef } from "react";
import { whatsNewFor } from "../lib/whatsNew";

export default function WhatsNew({
  version,
  onClose,
}: {
  version: string;
  onClose: () => void;
}) {
  const entry = whatsNewFor(version);
  const go = useRef<HTMLButtonElement>(null);

  // Focus the only action so Enter/Space closes it without hunting.
  useEffect(() => {
    go.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const words = entry.headline.split(" ");

  return (
    <div className="wn" role="dialog" aria-modal="true" aria-label={`What's new in ${version}`}>
      <div className="wn-scrim" />
      <div className="wn-card">
        {/* decorative motes — flat2D, purely atmospheric */}
        <span className="wn-mote m1" aria-hidden />
        <span className="wn-mote m2" aria-hidden />
        <span className="wn-mote m3" aria-hidden />
        <span className="wn-mote m4" aria-hidden />

        <div className="wn-badge">
          <svg className="wn-tick" viewBox="0 0 24 24" aria-hidden>
            <path d="M4 12.6l5.2 5.2L20 7" />
          </svg>
          <span>Update complete</span>
        </div>

        <div className="wn-ver">
          <span className="wn-ver-num">{version}</span>
          <span className="wn-shine" aria-hidden />
        </div>

        <h2 className="wn-head">
          {words.map((w, i) => (
            <span key={`${w}-${i}`} className="wn-w" style={{ "--i": i } as React.CSSProperties}>
              {w}
            </span>
          ))}
        </h2>

        <div className="wn-rule" aria-hidden />

        <section className="wn-sec">
          <h3>
            <i className="wn-bullet new" aria-hidden />
            What&rsquo;s new
          </h3>
          <ul>
            {entry.added.map((t, i) => (
              <li key={t} style={{ "--i": i } as React.CSSProperties}>
                {t}
              </li>
            ))}
          </ul>
        </section>

        <section className="wn-sec">
          <h3>
            <i className="wn-bullet fix" aria-hidden />
            Fixed
          </h3>
          <ul>
            {entry.fixed.map((t, i) => (
              <li key={t} style={{ "--i": i } as React.CSSProperties}>
                {t}
              </li>
            ))}
          </ul>
        </section>

        <button ref={go} className="wn-go" onClick={onClose}>
          Let&rsquo;s go
        </button>
      </div>
    </div>
  );
}
