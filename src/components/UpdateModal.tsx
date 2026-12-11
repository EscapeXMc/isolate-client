// ============================================================
// Auto-update modal (Step 5) — cool animated download dialog.
//
// The dialog DRIVES ITSELF (auto mode, the default): a 3s countdown →
// download → install, no click required. The install waits for anything a
// restart would interrupt (a running game, an in-flight instance install)
// and the download is retried a few times on transient failures.
// mark_update_attempt fires at INSTALL time, not download time: a failed
// download must not trip the anti-loop guard and silence the update
// forever — only a restart that didn't land may do that.
//
// Motion follows the site's UX principles: staged entrance
// (scale+fade, slow-in-out), squash & stretch on :active,
// exaggerated progress feedback, Fitts-sized hit areas.
// ============================================================
import { useEffect, useRef, useState } from "react";
import { Check, TriangleAlert, X } from "lucide-react";
import { api, onEvent } from "../lib/tauri";
import { useApp } from "../stores/app";
import type { UpdateInfo } from "../lib/types";

type Phase =
  | "intro"
  | "downloading"
  | "verifying"
  | "downloaded"
  | "installing"
  | "restarting"
  | "error";

const fmtMB = (bytes: number) =>
  bytes > 0 ? `${(bytes / 1_048_576).toFixed(1)} MB` : "?";
const fmtSpeed = (bps: number) =>
  bps > 0 ? `${(bps / 1_048_576).toFixed(1)} MB/s` : "";

/** Seconds the intro lingers before auto-starting ( Later stays clickable ). */
const AUTO_START_SECS = 5;
/** Transient-failure retries for the automatic download. */
const AUTO_RETRIES = 3;

export default function UpdateModal({
  info,
  onClose,
  auto = true,
}: {
  info: UpdateInfo;
  onClose: () => void;
  /** Self-driving flow: countdown → download → install, no click needed. */
  auto?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>("intro");
  const [pct, setPct] = useState(0);
  const [downloaded, setDownloaded] = useState(0);
  const [total, setTotal] = useState(info.download_size ?? 0);
  const [speed, setSpeed] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [dlPath, setDlPath] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const [autoIn, setAutoIn] = useState(auto ? AUTO_START_SECS : 0);
  const [retries, setRetries] = useState(0);
  const logRef = useRef<HTMLDivElement>(null);

  // The install must not yank the launcher away from a running game or a
  // half-installed instance — it waits instead of failing halfway.
  const gameRunning = useApp((s) => s.gameRunning);
  const installingCount = useApp(
    (s) => Object.keys(s.installing).length,
  );

  const version = info.latest_version || info.tag || "";

  // Live progress + log lines from the backend download stream.
  useEffect(() => {
    let un: Array<() => void> = [];
    void Promise.all([
      onEvent<{ downloaded: number; total: number; percent: number; speed: number }>(
        "update-progress",
        (p) => {
          setDownloaded(p.downloaded);
          if (p.total > 0) setTotal(p.total);
          setPct(p.percent);
          setSpeed(p.speed);
        },
      ),
      onEvent<string>("update-log", (m) =>
        setLog((l) => [...l.slice(-30), String(m)]),
      ),
      // Backend stage flips (verifying after download, restarting at exit).
      onEvent<{ stage: string }>("update-stage", (p) => {
        if (p.stage === "verifying") setPhase("verifying");
        else if (p.stage === "restarting") setPhase("restarting");
        else if (p.stage === "installing") setPhase("installing");
      }),
    ])
      .then((fns) => {
        un = fns;
      })
      .catch(() => undefined); // IPC unavailable (browser preview) — ignore
    return () => un.forEach((f) => f());
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log]);

  const startDownload = async () => {
    if (!info.download_url) {
      setError("No downloadable asset in this release.");
      setPhase("error");
      return;
    }
    setPhase("downloading");
    setLog(["Preparing download…"]);
    try {
      const r = (await api.downloadUpdate(
        info.download_url,
        info.download_name ?? "",
        info.sha256,
      )) as { error?: string; path?: string };
      if (r.error) throw new Error(r.error);
      setDlPath(String(r.path ?? ""));
      setPhase("downloaded");
      setPct(100);
    } catch (e) {
      setError(String(e));
      setPhase("error");
    }
  };

  const install = async () => {
    if (!dlPath) return;
    // Anti-loop: record the attempt at INSTALL time, not download time.
    // A download that never finished must keep retrying on the next boot;
    // only a restart that didn't land may silence this tag for good.
    void api.markUpdateAttempt(version).catch(() => undefined);
    setPhase("installing");
    setLog((l) => [...l, "Applying update — Isolate will restart…"]);
    try {
      const r = (await api.installUpdate(dlPath)) as { error?: string };
      // On success the backend replaces the binary and re-runs us (or
      // spawns the installer); if we are still here it failed.
      if (r.error) throw new Error(r.error);
      setLog((l) => [...l, "Update applied. Restarting…"]);
    } catch (e) {
      setError(String(e));
      setPhase("error");
    }
  };

  // ---- self-driving flow (auto mode) ------------------------
  // 1) countdown on the intro screen → start the download by itself.
  useEffect(() => {
    if (!auto || phase !== "intro") return;
    if (autoIn <= 0) {
      void startDownload();
      return;
    }
    const t = setTimeout(() => setAutoIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, phase, autoIn]);

  // 2) transient download failures retry themselves (a dropped connection
  //    must not leave the client stuck on the old build until next boot).
  useEffect(() => {
    if (!auto || phase !== "error" || dlPath) return;
    if (retries >= AUTO_RETRIES) return;
    const t = setTimeout(() => {
      setRetries((r) => r + 1);
      void startDownload();
    }, 3000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, phase, dlPath, retries]);

  // 3) downloaded → apply it, but never while a game or an instance
  //    install is running; the effect re-arms the moment they finish.
  const installBlocked = gameRunning || installingCount > 0;
  useEffect(() => {
    if (!auto || phase !== "downloaded" || installBlocked) return;
    const t = setTimeout(() => void install(), 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, phase, installBlocked]);

  const later = async () => {
    setDismissed(true);
    void api.dismissUpdate(version).catch(() => undefined);
    onClose();
  };

  const busy =
    phase === "downloading" ||
    phase === "verifying" ||
    phase === "installing" ||
    phase === "restarting";
  // forceUpdate / minSupportedVersion breach — no escape hatch.
  const force = !!info.force_update;

  return (
    <div
      className="overlay upd-overlay"
      onClick={busy || force ? undefined : onClose}
    >
      <div
        className="modal upd-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Application update"
      >
        {/* staged entrance: header icon pops with squash & stretch */}
        <div className="upd-head">
          <div className="upd-badge" aria-hidden>
            <span className="upd-arrow">↑</span>
          </div>
          <div>
            <h2 style={{ margin: 0 }}>
              {phase === "installing" || phase === "restarting"
                ? "Installing update"
                : force
                  ? "Update required"
                  : "Update available"}
            </h2>
            <div className="faint" style={{ fontSize: 12, marginTop: 3 }}>
              {info.current_version} → <strong style={{ color: "var(--accent-2)" }}>{version}</strong>
              {info.download_size ? ` · ${fmtMB(info.download_size)}` : ""}
              {info.sha256 ? ` · sha256 ${info.sha256.slice(0, 12)}…` : ""}
            </div>
          </div>
          {!busy && !force && (
            <button className="btn sm ghost upd-x" onClick={onClose} aria-label="Close">
              <X size={16} aria-hidden />
            </button>
          )}
        </div>

        <div className="body upd-body">
          {/* animated progress — exaggerated feedback while busy */}
          {busy && (
            <div className="upd-progress">
              <div className="upd-track">
                <i
                  className={`upd-fill${
                    phase === "installing" || phase === "verifying" || phase === "restarting"
                      ? " upd-fill-indeterminate"
                      : ""
                  }`}
                  style={phase === "downloading" ? { width: `${Math.max(2, pct)}%` } : undefined}
                />
              </div>
              <div className="upd-meta mono">
                {phase === "verifying" ? (
                  <span>Verifying checksum…</span>
                ) : phase === "restarting" ? (
                  <span>Restarting…</span>
                ) : phase === "installing" ? (
                  <span>Replacing files…</span>
                ) : (
                  <>
                    <span>
                      {pct}% · {fmtMB(downloaded)} / {fmtMB(total)}
                    </span>
                    <span>{fmtSpeed(speed)}</span>
                  </>
                )}
              </div>
            </div>
          )}

          {phase === "downloaded" && (
            <div className="upd-done">
              <span className="upd-check" aria-hidden>
                <Check size={16} strokeWidth={3} />
              </span>
              {installBlocked
                ? `Download ready — installing as soon as ${
                    gameRunning ? "Minecraft closes" : "the instance finishes installing"
                  }…`
                : `Download ready — install now to switch to v${version}.`}
            </div>
          )}

          {phase === "error" && (
            <div className="upd-err">
              <TriangleAlert size={14} aria-hidden style={{ verticalAlign: -2, marginRight: 6 }} />
              {error}
            </div>
          )}
          {phase === "error" && auto && retries < AUTO_RETRIES && (
            <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>
              Retrying automatically in 3s ({retries + 1}/{AUTO_RETRIES})…
            </div>
          )}

          {info.release_notes && phase === "intro" && (
            <details className="upd-notes" open>
              <summary>What's new</summary>
              <div className="faint" style={{ fontSize: 12, whiteSpace: "pre-wrap", marginTop: 6 }}>
                {info.release_notes.slice(0, 900)}
              </div>
            </details>
          )}

          {log.length > 0 && (phase === "downloading" || phase === "installing" || phase === "error") && (
            <div className="upd-log mono" ref={logRef}>
              {log.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          )}
        </div>

        <div className="upd-actions">
          {phase === "intro" && (
            <>
              {!force && (
                <button className="btn ghost" onClick={later}>
                  Later
                </button>
              )}
              <button className="btn primary upd-cta" onClick={() => void startDownload()}>
                {auto && autoIn > 0 ? `Update Now · auto in ${autoIn}s` : "Update Now"}
              </button>
            </>
          )}
          {(phase === "downloading" ||
            phase === "verifying" ||
            phase === "installing" ||
            phase === "restarting") && (
            <button className="btn" disabled>
              <span className="spin" />{" "}
              {phase === "downloading"
                ? "Downloading…"
                : phase === "verifying"
                  ? "Verifying…"
                  : phase === "restarting"
                    ? "Restarting…"
                    : "Installing…"}
            </button>
          )}
          {phase === "downloaded" && (
            <>
              {auto && installBlocked ? (
                <button className="btn" disabled>
                  <span className="spin" /> Waiting for{" "}
                  {gameRunning ? "Minecraft to close" : "instance install"}…
                </button>
              ) : (
                <>
                  <button className="btn ghost" onClick={onClose}>
                    Install on next exit
                  </button>
                  <button className="btn primary upd-cta" onClick={() => void install()}>
                    Install &amp; restart
                  </button>
                </>
              )}
            </>
          )}
          {phase === "error" && (
            <>
              <button className="btn ghost" onClick={onClose}>
                Close
              </button>
              <button className="btn primary upd-cta" onClick={() => void startDownload()}>
                Retry
              </button>
            </>
          )}
        </div>
        {dismissed && null}
      </div>
    </div>
  );
}
