import { useSyncExternalStore, useState } from "react";
import { appWindow } from "@tauri-apps/api/window";
import { Bell, ChevronDown, Minus, Square, X } from "lucide-react";
import { useApp } from "../stores/app";
import { useAccounts } from "../stores/accounts";
import { useToast } from "../stores/toast";
import { api } from "../lib/tauri";
import { fbHasSession, onAuthChange } from "../lib/firebase";
import { fetchReleaseFeed, type FeedItem } from "../lib/feed";
import { HeadAvatar } from "./Chat";
import IsolateLogo from "./IsolateLogo";

/** Compact relative date for feed rows ("Just now", "3h ago", "2d ago"). */
function rel(at: number): string {
  if (!at) return "";
  const s = Math.floor((Date.now() - at) / 1000);
  if (s < 60) return "Just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(at).toLocaleDateString();
}

export function WindowControls() {
  return (
    <div className="win-controls">
      <button
        title="Minimize"
        onClick={() => void appWindow.minimize().catch(() => {})}
      >
        <Minus size={14} aria-hidden />
      </button>
      <button
        title="Maximize"
        onClick={() =>
          void appWindow
            .isMaximized()
            .then((max) =>
              max ? appWindow.unmaximize() : appWindow.maximize(),
            )
            .catch(() => {})
        }
      >
        <Square size={11} aria-hidden />
      </button>
      <button
        className="close"
        title="Close"
        onClick={() => void appWindow.close().catch(() => {})}
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}

/** Two overlapping gold coins (preview titlebar coin pill glyph). */
function CoinGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
      <circle cx="9" cy="14" r="5" fill="#f5a524" />
      <circle cx="16" cy="10" r="4" fill="#f5a524" stroke="#0f0f11" strokeWidth="1.5" />
    </svg>
  );
}

// UI-spec titlebar (§0): 58px — IsolateLogo + wordmark left; bell (coral
// badge), account dropdown, coin pill and window controls right. Spans the
// full window width (drag region included).
export default function HeaderBar() {
  const settings = useApp((s) => s.settings);
  const gameRunning = useApp((s) => s.gameRunning);
  const config = useApp((s) => s.config);
  const setPage = useApp((s) => s.setPage);

  const account = settings.ms_account;
  // the active account (Accounts flow) drives the name, with the app's
  // Microsoft / offline identity as the fallback
  const accounts = useAccounts((s) => s.accounts);
  const activeAccountId = useAccounts((s) => s.activeAccountId);
  const active = accounts.find((a) => a.id === activeAccountId) ?? null;
  // Live login sessions (Isolate / Microsoft / Ely.by). When every one is
  // signed out the pill says so — local records (Accounts-flow entries, the
  // offline gamertag) are not logins and must not resurrect the old name.
  const isoIn = useSyncExternalStore(onAuthChange, fbHasSession);
  const signedOut = !isoIn && !account && !settings.ely_account;
  const username = signedOut
    ? "Signed out"
    : (active?.username ?? account?.username ?? settings.offline_username ?? "Player");
  const kind = signedOut
    ? "Not signed in"
    : active
      ? active.type === "microsoft"
        ? "Microsoft account"
        : "Local account"
      : account
        ? "Microsoft account"
        : "offline account";
  const brandName = (config.name || "Isolate").replace(/ client$/i, "");
  // "Isolate" → "Isolate Client"; a brand already containing "client" stands.
  const wordmark = /client\b/i.test(brandName) ? brandName : `${brandName} Client`;

  // Bell badge mirrors the toast store — every fired toast increments it;
  // clicking the bell opens the notification feed (Firebase announcement +
  // release history) and clears the badge.
  const bell = useToast((s) => s.bell);
  const clearBell = useToast((s) => s.clearBell);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [feed, setFeed] = useState<FeedItem[] | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedFailed, setFeedFailed] = useState(false);

  const openNotif = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (!next) return;
    setMenuOpen(false); // only one titlebar popup at a time
    clearBell();
    setFeedLoading(true);
    setFeedFailed(false);
    void fetchReleaseFeed()
      .then((items) => setFeed(items))
      .catch(() => setFeedFailed(true))
      .finally(() => setFeedLoading(false));
  };

  return (
    <header className="header" data-tauri-drag-region>
      <div className="header-brand" data-tauri-drag-region>
        <IsolateLogo size={30} color="var(--accent)" className="header-mark" />
        <span className="header-name" data-tauri-drag-region>
          {wordmark}
        </span>
      </div>
      <div className="header-spacer" data-tauri-drag-region />

      <div className="tb-notif-wrap">
        <button
          className="tb-box tb-bell"
          title="Notifications"
          aria-haspopup="menu"
          aria-expanded={notifOpen}
          onClick={openNotif}
        >
          <Bell size={16} fill="currentColor" aria-hidden />
          {bell > 0 && <span className="tb-badge">{bell}</span>}
        </button>

        {notifOpen && (
          <>
            <div className="tb-menu-back" onClick={() => setNotifOpen(false)} />
            <div className="tb-notif" role="menu">
              <div className="tb-notif-head">
                <Bell size={13} aria-hidden />
                <b>Notifications</b>
                <span>Updates &amp; announcements</span>
              </div>

              <div className="tb-notif-list">
                {feed === null && feedLoading && (
                  <div className="tb-notif-state">Loading…</div>
                )}
                {feedFailed && (feed === null || feed.length === 0) && (
                  <div className="tb-notif-state">
                    Couldn’t reach the server — check your connection.
                  </div>
                )}
                {feed !== null && feed.length === 0 && !feedFailed && (
                  <div className="tb-notif-state">No notifications yet.</div>
                )}

                {feed?.map((item) => (
                  <div
                    key={item.id}
                    className={`tb-notif-item ${item.kind}`}
                    role="menuitem"
                  >
                    <span
                      className={`tb-notif-dot ${item.kind}`}
                      aria-hidden
                    />
                    <div className="tb-notif-body">
                      <div className="tb-notif-top">
                        <b>{item.title}</b>
                        <span
                          className="tb-notif-time"
                          title={
                            item.at
                              ? new Date(item.at).toLocaleString()
                              : undefined
                          }
                        >
                          {rel(item.at)}
                        </span>
                      </div>
                      {item.message && (
                        <p className="tb-notif-msg">{item.message}</p>
                      )}
                      {item.url && (
                        <button
                          className="tb-notif-link"
                          onClick={() =>
                            void api.openUrl(item.url!).catch(() => {
                              window.open(item.url, "_blank", "noopener");
                            })
                          }
                        >
                          View release →
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="tb-acc">
        <button
          className="tb-box tb-account"
          title={`${username} — ${kind}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => {
            setNotifOpen(false); // only one titlebar popup at a time
            setMenuOpen((v) => !v);
          }}
        >
          <span className="tb-head" aria-hidden />
          <span className="tb-who">{username}</span>
          <ChevronDown size={14} aria-hidden />
        </button>

        {menuOpen && (
          <>
            <div className="tb-menu-back" onClick={() => setMenuOpen(false)} />
            <div className="tb-menu" role="menu">
              <div className="tb-menu-head">
                <HeadAvatar name={username} size={28} />
                <div className="tb-menu-id">
                  <b>{username}</b>
                  <span>{kind}</span>
                </div>
              </div>
              {/* Single action — the flow's account list (Screen A also
                  carries the IsolateClient email + password identity). */}
              <button
                className="tb-menu-item"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setPage("accountmgr");
                }}
              >
                Accounts
              </button>
            </div>
          </>
        )}
      </div>

      <div
        className="tb-box tb-coins"
        title="Cosmetics & Coins"
        role="button"
        tabIndex={0}
        onClick={() => setPage("cosmetics")}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setPage("cosmetics");
        }}
      >
        <CoinGlyph />
        <span>0</span>
      </div>

      <WindowControls />
    </header>
  );
}
