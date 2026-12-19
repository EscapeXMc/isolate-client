import { useEffect, useRef, useState } from "react";
import { Ban, Check, X } from "lucide-react";
import Sidebar from "./components/Sidebar";
import HeaderBar from "./components/HeaderBar";
import ResizeHandles from "./components/ResizeHandles";
import Home from "./components/Home";
import Instances from "./components/Instances";
import Mods from "./components/Mods";
import ServerManager from "./components/ServerManager";
import AccountsFlow from "./components/AccountsFlow";
import AiChat from "./components/AiChat";
import Logs from "./components/Logs";
import Settings from "./components/Settings";
import Cosmetics from "./components/Cosmetics";
import Looks from "./components/Looks";
import Partnerships from "./components/Partnerships";
import Admin from "./components/Admin";
import DiscordChat from "./components/DiscordChat";
import Chat from "./components/Chat";
import UpdateModal from "./components/UpdateModal";
import AnnouncementBanner from "./components/AnnouncementBanner";
import WhatsNew from "./components/WhatsNew";
import { announcementIsCurrent, markAnnouncementSeen } from "./lib/announce";
import ToastHost from "./components/Toast";
import LaunchCinematic from "./components/LaunchCinematic";
import Splash from "./components/Splash";
import { useApp } from "./stores/app";
import { api, onEvent } from "./lib/tauri";
import type { InstallFileLog, InstallProgress, UpdateInfo } from "./lib/types";

export default function App() {
  const booted = useApp((s) => s.booted);
  const page = useApp((s) => s.page);
  const banner = useApp((s) => s.banner);
  const clearBanner = useApp((s) => s.clearBanner);
  const installing = useApp((s) => s.installing);

  // The install tray is a fixed overlay, so publish its height as a CSS
  // variable. The Versions pill and the version-detail action bar sit on
  // top of it (`--install-h`) instead of being buried while something
  // installs — which is exactly when you want to read them.
  const trayOpen = Object.keys(installing).length > 0;
  const trayRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const el = trayRef.current;
    if (!el) {
      root.style.setProperty("--install-h", "0px");
      return;
    }
    const sync = () =>
      root.style.setProperty("--install-h", `${Math.round(el.offsetHeight)}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.setProperty("--install-h", "0px");
    };
  }, [trayOpen]);
  const boot = useApp((s) => s.boot);
  const config = useApp((s) => s.config);
  const ban = useApp((s) => s.ban);

  // Esc closes the topmost dismissible dialog. Delegates to the backdrop's
  // own click path, so each dialog keeps its guards (the update modal
  // ignores Esc while busy or force-required).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const overlays = document.querySelectorAll<HTMLElement>(".overlay");
      const top = overlays[overlays.length - 1];
      if (top) {
        e.preventDefault();
        top.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Remote launcher config → accent color + window/document title.
  useEffect(() => {
    // Palette lock: only on-palette accents from remote config are applied.
    // Approved list keeps every accent inside the near-black / white / orange
    // family so the UI can never leave the scheme.
    const APPROVED = ["#f57c00", "#ff8f00", "#ffab40"];
    const acc = (config.accent || "").toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(acc) && APPROVED.includes(acc)) {
      document.documentElement.style.setProperty("--accent", acc);
      document.documentElement.style.setProperty("--accent-soft", `${acc}22`);
      // filled buttons sit a shade darker for AA text-on-accent contrast
      const n = parseInt(acc.slice(1), 16);
      const r = (n >> 16) & 255,
        g = (n >> 8) & 255,
        b = n & 255;
      const drop = (v: number) => Math.max(0, Math.round(v * 0.85));
      const aBtn = `#${[drop(r), drop(g), drop(b)]
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")}`;
      document.documentElement.style.setProperty("--accent-btn", aBtn);
      document.documentElement.style.setProperty("--accent-hover", aBtn);
      // lighter shade for hover/gradient ends (same hue, lifted toward white)
      const lift = (v: number) => Math.min(255, Math.round(v + (255 - v) * 0.35));
      const a2 = `#${[lift(r), lift(g), lift(b)]
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")}`;
      document.documentElement.style.setProperty("--accent-2", a2);
    }
    const title = config.name || "Isolate Client";
    document.title = title;
    void import("@tauri-apps/api/window")
      .then(({ appWindow }) => appWindow.setTitle(title))
      .catch(() => undefined);
  }, [config.accent, config.name]);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void boot();
    // Firebase real-time release feed (announcement + forced update pushes).
    void api.startReleaseListener().catch(() => undefined);
    Promise.all([
      onEvent<InstallProgress>("install-progress", (p) =>
        useApp.getState().setInstalling(p),
      ),
      // Exact file-level activity (assets / jars / mods / natives) that goes
      // with each progress bar above.
      onEvent<InstallFileLog>("install-file", (l) =>
        useApp.getState().setInstallLog(l),
      ),
      onEvent<{ line: string }>("game-output", (p) =>
        useApp.getState().pushGameLine(p.line),
      ),
      onEvent<{ running: boolean }>("game-state", (p) =>
        useApp.setState({ gameRunning: p.running }),
      ),
      onEvent<{ code: number | null; instance: string; play_seconds: number }>(
        "game-exit",
        (p) => {
          useApp.getState().setLaunching(null);
          useApp.setState({ gameRunning: false, playingInstance: null });
          void useApp.getState().refreshInstances();
          useApp
            .getState()
            .notify(
              "ok",
              `${p.instance} closed after ${Math.max(1, Math.round(p.play_seconds / 60))} min`,
            );
        },
      ),
      onEvent<{ error: string }>("launch-failed", (p) => {
        useApp.getState().setLaunching(null);
        useApp.getState().notify("err", p.error);
      }),
      // Isolate AI → UI: navigate or refresh a page after a tool ran.
      onEvent<{ type: string; page?: string }>("ai-action", (p) => {
        const st = useApp.getState();
        if (p.type === "navigate" && p.page) {
          st.setPage(p.page as never);
        } else if (p.type.startsWith("refresh-")) {
          const what = p.type.slice("refresh-".length);
          if (what === "instances" || what === "mods") void st.refreshInstances();
        }
      }),
      // Live release push from start_release_listener (RTDB poll).
      onEvent<UpdateInfo>("release-update", (u) => {
        const st = useApp.getState();
        if (u && u.announcement && (u.announcement.announcementId || u.announcement.announcementTitle)) {
          // An announcement naming the version this build already IS means
          // the user took that update — record it seen, don't re-show it.
          if (announcementIsCurrent(u.announcement, u.current_version)) {
            markAnnouncementSeen(u.announcement);
          } else {
            st.setAnnouncement(u.announcement);
          }
        }
        if (u && u.update_available && u.download_url) {
          const cur = st.updateInfo;
          if (!cur || cur.latest_version !== u.latest_version) st.setUpdateInfo(u);
        }
      }),
    ]).then((fns) => {
      if (disposed) {
        fns.forEach((f) => f());
        return;
      }
      unlisteners.push(...fns);
    }).catch(() => undefined); // IPC unavailable in browser preview — ignore

    return () => {
      disposed = true;
      unlisteners.forEach((f) => f());
    };
  }, [boot]);

  // Auto-hide informational banners.
  useEffect(() => {
    if (!banner || banner.kind === "err") return;
    const t = setTimeout(clearBanner, 4000);
    return () => clearTimeout(t);
  }, [banner, clearBanner]);
  // Startup auto-update check (Step 5). Anti-loop guards live in the
  // backend (update_state.json): a version already attempted or dismissed
  // never re-opens this modal, so a bad release cannot restart-loop us.
  const updateInfo = useApp((s) => s.updateInfo);
  const setUpdateInfo = useApp((s) => s.setUpdateInfo);
  useEffect(() => {
    if (!booted) return;
    let dead = false;
    // Design-review hook (dev builds only): #update-demo opens the modal
    // with sample data so the animation can be inspected without a release.
    if (import.meta.env.DEV && window.location.hash === "#update-demo") {
      setUpdateInfo({
        update_available: true,
        current_version: "0.1.0",
        latest_version: "0.2.0",
        download_url: "https://example.invalid/IsolateClient-0.2.0.AppImage",
        download_name: "IsolateClient-0.2.0.AppImage",
        download_size: 197 * 1024 * 1024,
        release_notes:
          "• Auto-updater with restart-loop protection\n• Animated download dialog\n• Cross-platform AppImage + exe builds",
        published_at: new Date().toISOString(),
      });
      return;
    }
    const t = window.setTimeout(() => {
      void api
        .checkReleaseLive()
        .then((r) => {
          if (dead) return;
          const u = r as UpdateInfo;
          if (u && u.announcement) {
            // Same stale-news rule as the live push: after updating, the
            // banner for the version now running must not pop up again.
            if (announcementIsCurrent(u.announcement, u.current_version)) {
              markAnnouncementSeen(u.announcement);
            } else {
              useApp.getState().setAnnouncement(u.announcement);
            }
          }
          if (u && u.update_available && u.download_url) setUpdateInfo(u);
        })
        .catch(() => undefined);
    }, 1800); // let the splash settle first — staged focus
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [booted, setUpdateInfo]);

  // One-shot post-update celebration. consume_just_updated reports the
  // version we just successfully installed and clears its own record, so
  // the overlay plays exactly once — never on ordinary launches.
  const [justUpdated, setJustUpdated] = useState<string | null>(null);
  useEffect(() => {
    if (!booted || justUpdated) return;
    void api
      .consumeWhatsNew()
      .then((r) => {
        const v = (r && r.version) || "";
        if (v) setJustUpdated(v);
      })
      .catch(() => undefined);
  }, [booted, justUpdated]);

  // Tauri v1's injected drag-region script maximizes the window on
  // double-click (core.js: `e.detail === 2 → __toggleMaximize`), which made
  // the window "zoom" whenever two quick clicks landed on the header.
  // Capture-phase (runs before Tauri's document bubble listener) — block only
  // the double-click; single-click drag keeps working untouched.
  useEffect(() => {
    const guard = (e: MouseEvent) => {
      if (e.button !== 0 || e.detail < 2) return;
      const t = e.target as HTMLElement | null;
      if (t && typeof t.hasAttribute === "function" && t.hasAttribute("data-tauri-drag-region")) {
        e.stopPropagation();
        e.preventDefault(); // also suppress the stray text selection
      }
    };
    document.addEventListener("mousedown", guard, true);
    return () => document.removeEventListener("mousedown", guard, true);
  }, []);

  // FastClient-style startup card while the store boots.
  if (!booted) {
    return <Splash />;
  }

  // Admin-placed ban/timeout on this device — full-screen block.
  if (ban) {
    const until = ban.until && ban.until > 0 ? new Date(ban.until) : null;
    return (
      <div className="ban-screen">
        <div className="ban-card">
          <div className="ban-icon">
            <Ban size={44} strokeWidth={2} style={{ color: "var(--danger)" }} aria-hidden />
          </div>
          <h1>{until ? "Access suspended" : "You are banned"}</h1>
          <p className="ban-reason">{ban.reason || "No reason provided."}</p>
          {until && (
            <p className="faint">
              Until {until.toLocaleString()} ({Math.max(1, Math.round((ban.until! - Date.now()) / 60000))} min left)
            </p>
          )}
          {ban.by && <p className="faint">Action by: {ban.by}</p>}
          <div className="ban-links">
            {ban.photo && (
              <a href={ban.photo} target="_blank" rel="noreferrer" className="btn">
                View photo evidence
              </a>
            )}
            {ban.video && (
              <a href={ban.video} target="_blank" rel="noreferrer" className="btn">
                View video evidence
              </a>
            )}
            <a href="https://discord.gg/TV2ypJF6TF" target="_blank" rel="noreferrer" className="btn primary">
              Appeal on Discord
            </a>
          </div>
          <button className="btn sm" style={{ marginTop: 14 }} onClick={() => useApp.getState().refreshBan()}>
            Re-check status
          </button>
        </div>
      </div>
    );
  }

  // Everything left in the map is either running, just finished (the store
  // holds a success for ~2.6s so the trailing "✓" line is readable) or an
  // error waiting to be dismissed.
  const active = Object.values(installing);

  return (
    <div className="app">
      {/* ambient static gradient layer — no blur, no animation (glass
          surfaces above it pick it up through backdrop-filter) */}
      <div className="ambient" aria-hidden />
      {/* full-width top bar (FastClient shell): brand left · account pill + window controls right */}
      <HeaderBar />
      <div className="shell">
        <Sidebar />
        <div className="center">
          {config.notice && !ban && (
            <div className="banner ok" style={{ position: "static", margin: "8px 12px 0", maxWidth: "none", zIndex: 1 }}>
              <span style={{ marginTop: 1 }}>ℹ</span>
              <div className="txt">{config.notice}</div>
            </div>
          )}
          <div className="main">
            {page === "home" && <Home />}
            {page === "instances" && <Instances />}
            {page === "mods" && <Mods />}
            {page === "servermgr" && <ServerManager />}
            {page === "partnerships" && <Partnerships />}
            {page === "admin" && <Admin />}
            {page === "discord" && <DiscordChat />}
            {page === "accountmgr" && <AccountsFlow />}
            {page === "ai" && <AiChat />}
            {page === "logs" && <Logs />}
            {page === "settings" && <Settings />}
            {page === "cosmetics" && <Cosmetics />}
            {page === "chat" && <Chat />}
            {page === "looks" && <Looks />}
          </div>
        </div>
      </div>
      <ResizeHandles />

      {active.length > 0 && (
        <div ref={trayRef} className="installbar" role="status" aria-live="polite">
          {active.map((p) => {
            const pct = Math.max(0, Math.min(100, Math.round(p.pct)));
            const lines = p.lines ?? [];
            const tail = lines.slice(-6);
            const state = p.error ? "err" : p.done ? "ok" : "run";
            return (
              <div key={p.instance} className={`ib-row ${state}`}>
                <div className="ib-head">
                  <span className="ib-name">{p.instance}</span>
                  <span className="ib-msg" title={p.error ?? p.message}>
                    {p.error ?? p.message}
                  </span>
                  {p.error ? (
                    <button
                      className="btn sm ib-x"
                      onClick={() => useApp.getState().dismissInstall(p.instance)}
                    >
                      Dismiss
                    </button>
                  ) : (
                    <span className="ib-pct">{pct}%</span>
                  )}
                </div>

                <div className="bar ib-bar">
                  <i style={{ width: `${Math.max(2, pct)}%` }} />
                </div>

                {tail.length > 0 && (
                  <div className="ib-log">
                    {tail.map((line, i) => {
                      const last = i === tail.length - 1;
                      const live = last && !p.finished && !p.done && !p.error;
                      return (
                        <div
                          key={`${p.seq ?? 0}-${i}-${line}`}
                          className={`ib-line${live ? " cur" : ""}`}
                        >
                          {live && <span className="ib-dot" aria-hidden />}
                          <span className="ib-txt">{line}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {banner && (
        <div className={`banner ${banner.kind}`} onClick={clearBanner}>
          <span style={{ display: "inline-flex" }}>
            {banner.kind === "ok" ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
          </span>
          <div className="txt">{banner.text}</div>
        </div>
      )}
      {/* Step 5 — animated auto-update dialog (anti-loop filtered upstream) */}
      <AnnouncementBanner />
      {updateInfo && (
        <UpdateModal info={updateInfo} onClose={() => setUpdateInfo(null)} />
      )}
      {/* Post-update "what's new" celebration (plays once, see consume_just_updated) */}
      {justUpdated && (
        <WhatsNew version={justUpdated} onClose={() => setJustUpdated(null)} />
      )}
      {/* Play → voxel launch cinematic while Minecraft spins up */}
      <LaunchCinematic />
      {/* spec TOAST — top-center, overlapping the titlebar, above everything */}
      <ToastHost />
    </div>
  );
}
