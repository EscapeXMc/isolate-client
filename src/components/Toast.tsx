// Toast — the Accounts-task notification card: top-center, overlapping the
// titlebar, above everything, never pushing layout. ~452×100, 5px from the
// top, slide/fade in over 200ms, auto-dismiss after ~5s (paused on hover).
// Push one from the toast store: `useToast(s => s.push)({ ... })`.
import { useEffect, useRef, type ReactNode } from "react";
import { Bell, X } from "lucide-react";
import { useToast } from "../stores/toast";
import IsolateLogo from "./IsolateLogo";

const DURATION = 5000;

export function Toast({
  icon,
  source,
  title,
  time,
  message,
  thumbnail,
  onClose,
  onMute,
}: {
  icon?: ReactNode;
  source?: string;
  title: string;
  time: string;
  message: string;
  thumbnail?: ReactNode;
  onClose: () => void;
  onMute: () => void;
}) {
  // auto-dismiss with hover pause — refs keep the interval stable
  const paused = useRef(false);
  const remaining = useRef(DURATION);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let last = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      if (!paused.current) remaining.current -= now - last;
      last = now;
      if (remaining.current <= 0) {
        window.clearInterval(id);
        closeRef.current();
      }
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div
      className="tst"
      role="status"
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
    >
      <div className="tst-head">
        <span className="tst-ic" aria-hidden>
          {icon ?? <IsolateLogo size={14} color="var(--muted)" />}
        </span>
        <span className="tst-src">{source ?? "Isolate Client"}</span>
        <span className="tst-time">{time}</span>
        <span className="tst-sp" />
        <button
          className="tst-btn"
          title="Mute these notifications"
          onClick={onMute}
        >
          <Bell size={12} aria-hidden />
        </button>
        <button className="tst-btn x" title="Dismiss" onClick={onClose}>
          <X size={12} strokeWidth={3} aria-hidden />
        </button>
      </div>
      <div className="tst-body">
        {thumbnail && <span className="tst-thumb">{thumbnail}</span>}
        <div className="tst-txt">
          <div className="tst-title">{title}</div>
          <div className="tst-msg">{message}</div>
        </div>
      </div>
    </div>
  );
}

/** Fixed top-center host — mounted once in App, above the titlebar. */
export default function ToastHost() {
  const toasts = useToast((s) => s.toasts);
  const dismiss = useToast((s) => s.dismiss);
  const mute = useToast((s) => s.mute);
  if (toasts.length === 0) return null;
  return (
    <div className="tst-host">
      {toasts.map((t) => (
        <Toast
          key={t.id}
          icon={t.icon}
          source={t.source}
          title={t.title}
          time={t.time}
          message={t.message}
          thumbnail={t.thumbnail}
          onClose={() => dismiss(t.id)}
          onMute={() => mute(t.type)}
        />
      ))}
    </div>
  );
}
