import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { useApp } from "../stores/app";
import { useAccounts } from "../stores/accounts";
import { api } from "../lib/tauri";
import { afterPaint } from "../lib/afterPaint";
import { playInstance, stopGame } from "../lib/actions";
import { HeadAvatar } from "./Chat";
import { useChat } from "../stores/chat";
import { OWNER_UID } from "../lib/owner";
import RightHub from "./RightHub";
import CabinRoom from "./CabinRoom";
import type { CabinSlot } from "./CabinRoom";
import type { MultiplayerServer, NewsItem, ServerPing } from "../lib/types";

/* Play page — 1:1 with the UI preview's #play grid:
   hero (h) · friends (f) · servers (s) · news (n). */

const DISCORD_URL = "https://discord.gg/TV2ypJF6TF";

/* deterministic per-server glow colour for the card's top bloom */
const GLOWS = ["#19c9c0", "#4f8cff", "#a78bfa", "#e5303c"];
const glowFor = (name: string) => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return GLOWS[h % GLOWS.length];
};

export default function Home() {
  const instances = useApp((s) => s.instances);
  const settings = useApp((s) => s.settings);
  const gameRunning = useApp((s) => s.gameRunning);
  const launching = useApp((s) => s.launching);
  const playingInstance = useApp((s) => s.playingInstance);
  const setPage = useApp((s) => s.setPage);
  const partners = useApp((s) => s.partners);
  // Global selection (spec §5) — the Profiles page's check badge and this
  // page's version chip / Launch button are the same state.
  const selected = useApp((s) => s.selectedInstance) ?? "";
  const setSelected = useApp((s) => s.setSelectedInstance);
  const installed = useMemo(() => instances.filter((i) => i.installed), [instances]);
  const [menuOpen, setMenuOpen] = useState(false);
  // Right slot — ONE 372px bar at a time: the Friends bar, or the combined
  // Community + Partner Servers bar. The edge button swaps between them.
  const [rightBar, setRightBar] = useState<"friends" | "hub">("friends");

  // Real chat store — this bar and the Chat page read the same friends.
  // Login-gated: signed-out users just see the gate hint below.
  const chatMe = useChat((s) => s.me);
  const chatFriends = useChat((s) => s.friends);
  const startChat = useChat((s) => s.start);
  useEffect(() => {
    startChat();
  }, [startChat]);
  const barFriends = useMemo(
    () => chatFriends.filter((f) => f.status === "ACCEPTED"),
    [chatFriends],
  );
  const current =
    installed.find((i) => i.name === selected) ??
    installed.find((i) => i.name === playingInstance) ??
    installed[0];

  const account = settings.ms_account;
  const playerName = account?.username ?? settings.offline_username ?? "Player";

  // ── hero account slots ──────────────────────────────────────────────
  // The three floor positions under the hero. Fill order is centre first
  // (the reference composition), then left, then right; positions are
  // STABLE — switching accounts moves the active ring, never the models.
  const accounts = useAccounts((s) => s.accounts);
  const activeAccountId = useAccounts((s) => s.activeAccountId);
  const setActive = useAccounts((s) => s.setActive);
  const setPendingStep = useAccounts((s) => s.setPendingStep);
  const patchSettings = useApp((s) => s.patchSettings);
  const notify = useApp((s) => s.notify);

  const slots = useMemo<CabinSlot[]>(() => {
    const fill = [1, 0, 2]; // account#0 → centre, #1 → left, #2 → right
    const out: CabinSlot[] = [
      { kind: "empty" },
      { kind: "empty" },
      { kind: "empty" },
    ];
    if (accounts.length > 0) {
      accounts.slice(0, 3).forEach((a, n) => {
        out[fill[n]] = {
          kind: "account",
          id: a.id,
          username: a.username,
          type: a.type,
          active: a.id === activeAccountId,
        };
      });
    } else {
      // fresh install — the store seeds on the Accounts page's first visit,
      // but the hero must still show the signed-in identity from settings
      out[1] = {
        kind: "account",
        id: "identity",
        username: playerName,
        type: settings.ms_account ? "microsoft" : "local",
        active: true,
      };
    }
    return out;
  }, [accounts, activeAccountId, playerName, settings.ms_account]);

  /** Click a model → switch instantly; click a "+" → create an account. */
  const onPickSlot = useCallback(
    (i: number) => {
      const s = slots[i];
      if (!s) return;
      if (s.kind === "empty") {
        setPendingStep("type"); // one-shot: flow lands on "Add an account"
        setPage("accountmgr");
        return;
      }
      if (s.active) {
        notify("ok", `${s.username} is already active`);
        return;
      }
      setActive(s.id);
      // A local account really changes the launch identity (the Settings
      // page saves the same field); a Microsoft token already lives in
      // settings. patchSettings toasts its own failure, so only confirm
      // here when the save actually landed.
      if (s.type === "local") {
        void patchSettings({ offline_username: s.username }).then((ok) => {
          if (ok) notify("ok", `Switched to ${s.username}`);
        });
      } else {
        notify("ok", `Switched to ${s.username}`);
      }
    },
    [slots, setActive, setPendingStep, setPage, patchSettings, notify],
  );

  // nameplate follows the ACTIVE account (falls back to settings identity)
  const activeName = useMemo(() => {
    const s = slots.find((x) => x.kind === "account" && x.active);
    return s && s.kind === "account" ? s.username : playerName;
  }, [slots, playerName]);

  // News for the bottom-right banner — fetched once, failures are silent.
  const [news, setNews] = useState<NewsItem[]>([]);
  useEffect(() => {
    let alive = true;
    // Deferred: this hits the network (and its banner image decodes) during
    // first paint otherwise. Local art paints first, news fills in after.
    void afterPaint().then(() => {
      if (!alive) return;
      void api
        .getNewsEnhanced()
        .then((list) => {
          if (alive && Array.isArray(list)) setNews(list.slice(0, 3));
        })
        .catch(() => {});
    });
    return () => {
      alive = false;
    };
  }, []);

  // Saved multiplayer servers + one ping pass for the status LEDs.
  const [servers, setServers] = useState<MultiplayerServer[]>([]);
  const [pings, setPings] = useState<Record<string, ServerPing>>({});
  useEffect(() => {
    let alive = true;
    void (async () => {
      // Deferred: the ping pass below does real network I/O (3s timeouts per
      // server) while Home is still painting otherwise.
      await afterPaint();
      if (!alive) return;
      try {
        const list = await api.getServers();
        if (!alive) return;
        const arr = Array.isArray(list) ? list : [];
        setServers(arr);
        for (const s of arr) {
          try {
            const r = await api.pingServer(s.address, s.port || 25565);
            if (alive) setPings((p) => ({ ...p, [s.name]: r }));
          } catch {
            /* per-server ping failure is non-fatal */
          }
        }
      } catch {
        if (alive) setServers([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const launch = () => {
    if (gameRunning) void stopGame();
    else if (current && !launching) void playInstance(current);
  };

  /* three server cards: saved servers first, the partner list fills the row */
  const cards = useMemo(() => {
    const out: { key: string; name: string; status: string; on: boolean }[] = [];
    for (const s of servers) {
      const p = pings[s.name];
      out.push({
        key: `s:${s.name}`,
        name: s.name,
        status: p
          ? p.success
            ? `${p.online ?? 0} online`
            : "Status unknown"
          : "Status unknown",
        on: !!p?.success,
      });
      if (out.length >= 3) break;
    }
    for (const p of partners) {
      if (out.length >= 3) break;
      if (out.some((c) => c.name === p.name)) continue;
      const fixed = p.countMode === "fixed" && typeof p.players === "number";
      out.push({
        key: `p:${p.id}`,
        name: p.name,
        status: fixed ? `${p.players} online` : "Status unknown",
        on: fixed,
      });
    }
    return out;
  }, [servers, pings, partners]);

  const headline = news[0];
  const bannerLabel = headline ? "LATEST NEWS" : "GIVEAWAYS";
  // Real article art (minecraft.net og:image) when the feed has one — the
  // old blue placeholder only shows underneath as the fallback.
  const bannerImg = headline?.image || null;
  const bannerTitle =
    headline?.title ?? "Join the Discord for giveaways, events & news";
  const bannerDate = headline?.date
    ? new Date(headline.date).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : "";
  const openBanner = () => void api.openUrl(headline?.url || DISCORD_URL);

  const launchLabel = gameRunning
    ? "Close Game"
    : launching
      ? "Launching…"
      : current
        ? `Launch ${current.version}`
        : "Launch";

  return (
    <div className="ph">
      {/* ================= HERO ================= */}
      <section className="panel ph-hero">
        {/* cabin room + the 3D player models — ported from
            minecraft_launcher_grounded_in_room.html; this IS the hero art
            and the 3D model (replaces the Scarf Run runner). The three
            floor positions are account slots: click a model to switch,
            click a "+" to create an account. */}
        <CabinRoom
          className="ph-scene"
          name={playerName}
          offlineName={settings.offline_username}
          slots={slots}
          onPick={onPickSlot}
        />
        <div className="ph-stage">
          <div className="ph-tag">{activeName}</div>

          <div className="ph-cta">
            <div className="ph-chip">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <circle cx="8" cy="14" r="4" />
                <circle cx="16" cy="14" r="4" />
                <circle cx="12" cy="8" r="4" />
              </svg>
              {current
                ? `${current.version} ${current.loader.charAt(0).toUpperCase()}${current.loader.slice(1)}`
                : "No profile"}
            </div>

            <button
              className={`ph-launch${gameRunning ? " danger" : ""}`}
              disabled={(!current && !gameRunning) || (!!launching && !gameRunning)}
              onClick={launch}
            >
              <span className="l">
                {gameRunning ? (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="#fff" aria-hidden>
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                ) : (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="#fff" aria-hidden>
                    <path d="M6 3l15 9-15 9z" />
                  </svg>
                )}
                <span className="txt">
                  <b>{launchLabel}</b>
                  <span className="sub">{current ? current.name : "No profile installed"}</span>
                </span>
              </span>
              <span
                className="r"
                role="button"
                tabIndex={0}
                title="Launch options"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((o) => !o);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.stopPropagation();
                    setMenuOpen((o) => !o);
                  }
                }}
              >
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  aria-hidden
                >
                  <path d="M4 8h16l-4-4M20 16H4l4 4" />
                </svg>
              </span>
            </button>

            {menuOpen && (
              <>
                <div className="menu-veil" onClick={() => setMenuOpen(false)} />
                <div className="launch-menu">
                  {installed.map((i) => (
                    <button
                      key={i.name}
                      className={`mi ${current?.name === i.name ? "on" : ""}`}
                      onClick={() => {
                        setSelected(i.name);
                        setMenuOpen(false);
                      }}
                    >
                      <span>{i.name}</span>
                      <span className="v">
                        {i.version} · {i.loader}
                      </span>
                    </button>
                  ))}
                  <div className="mi-sep" aria-hidden />
                  <button
                    className="mi"
                    onClick={() => {
                      setMenuOpen(false);
                      setPage("mods");
                    }}
                  >
                    <span>Manage mods &amp; packs…</span>
                  </button>
                  <button
                    className="mi"
                    onClick={() => {
                      setMenuOpen(false);
                      setPage("instances");
                    }}
                  >
                    <span>Manage profiles…</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* ================= RIGHT BAR (Friends <-> Community + Partners) ================= */}
      <div className="ph-right" key={rightBar}>
        <button
          className="ph-rswitch"
          title={
            rightBar === "friends"
              ? "Switch to Community & Partner Servers"
              : "Switch to Friends"
          }
          onClick={() => setRightBar((b) => (b === "friends" ? "hub" : "friends"))}
        >
          {rightBar === "friends" ? "›" : "‹"}
        </button>

        {rightBar === "friends" ? (
          <section className="panel ph-fr">
            <h3>Friends</h3>
            <div className="ph-frlist">
              {barFriends.map((f) => (
                <button
                  key={f.uid}
                  className="ph-frow"
                  title={`Message ${f.name}`}
                  onClick={() => setPage("chat")}
                >
                  <HeadAvatar
                    name={f.name}
                    size={40}
                    online={f.online}
                    photo={f.photo}
                  />
                  <span className="ph-fmeta">
                    <span className="ph-nm">{f.name}</span>
                    <span className="ph-st">
                      {f.uid === OWNER_UID
                        ? f.email ?? "Owner"
                        : f.online
                          ? "Online"
                          : "Offline"}
                    </span>
                  </span>
                  <svg
                    className="ph-msg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    aria-hidden
                  >
                    <path d="M4 5h16v11H9l-5 4z" />
                  </svg>
                </button>
              ))}
              {barFriends.length === 0 && (
                <button
                  className="ph-cards-empty ph-signin-hint"
                  title="Open the Chat page to sign in"
                  onClick={() => setPage("chat")}
                >
                  {chatMe
                    ? "No friends yet."
                    : "Sign in to chat to see friends →"}
                </button>
              )}
            </div>
          </section>
        ) : (
          <RightHub />
        )}
      </div>

      {/* ================= SERVERS ================= */}
      <section className="panel ph-srv">
        <h3>Servers</h3>
        <div className="ph-cards">
          {cards.map((c) => (
            <button
              key={c.key}
              className="ph-card"
              style={{ "--g": glowFor(c.name) } as CSSProperties}
              title={`${c.name} — open Servers`}
              onClick={() => setPage("servermgr")}
            >
              <svg
                className="ph-card-ic"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden
              >
                <rect x="2" y="7" width="20" height="11" rx="5" />
                <path d="M7 10v5M5 12.5h4" />
              </svg>
              <span className="ph-cmeta">
                <b>{c.name}</b>
                <span>
                  <i className={`ph-dot${c.on ? " g" : ""}`} aria-hidden />
                  {c.status}
                </span>
              </span>
            </button>
          ))}
          {cards.length === 0 && (
            <div className="ph-cards-empty">No servers yet — add one from Servers.</div>
          )}
        </div>
      </section>

      {/* ================= NEWS ================= */}
      <section className="panel ph-news">
        <h3>Latest News ↗</h3>
        <div
          className="ph-ban"
          role="button"
          tabIndex={0}
          onClick={openBanner}
          onKeyDown={(e) => {
            if (e.key === "Enter") openBanner();
          }}
        >
          {bannerImg && (
            <span
              className="ph-ban-img"
              style={{ backgroundImage: `url(${bannerImg})` }}
              aria-hidden
            />
          )}
          <span className="ph-ban-shade" aria-hidden />
          <small>
            {bannerLabel}
            {bannerDate && <i className="ph-ban-date">{bannerDate}</i>}
          </small>
          <div className="ph-ban-txt">{bannerTitle}</div>
          <span
            className="ph-dc"
            role="button"
            tabIndex={0}
            title="Join our Discord"
            onClick={(e) => {
              e.stopPropagation();
              void api.openUrl(DISCORD_URL);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                void api.openUrl(DISCORD_URL);
              }
            }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="#fff" aria-hidden>
              <path d="M5 7q7-4 14 0l2 10q-3 2-5 2l-1-2q-3 1-6 0l-1 2q-2 0-5-2z" />
            </svg>
          </span>
        </div>
      </section>
    </div>
  );
}
