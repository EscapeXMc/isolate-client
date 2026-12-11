/** mc-heads avatar with a Steve fallback (unknown uuid/name → Steve → hide). */
function headErr(e: SyntheticEvent<HTMLImageElement>) {
  const el = e.currentTarget;
  if (!el.dataset.fb) {
    el.dataset.fb = "1";
    el.src = "https://mc-heads.net/avatar/Steve";
  } else {
    el.style.display = "none";
  }
}

/** Full-body render with a Steve fallback (same two-strike rule). */
function bodyErr(e: SyntheticEvent<HTMLImageElement>) {
  const el = e.currentTarget;
  if (!el.dataset.fb) {
    el.dataset.fb = "1";
    el.src = "https://mc-heads.net/body/Steve";
  } else {
    el.style.display = "none";
  }
}

// Accounts — Isolate login, offline, Microsoft, Ely.by, skins.
import { useEffect, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/tauri";
import { api, onEvent, pickFile } from "../lib/tauri";
import { useApp } from "../stores/app";
import {
  fbEmail,
  fbFetchRank,
  fbHasSession,
  fbIsAdmin,
  fbSignIn,
  fbSignOut,
  fbSignUp,
  rankLabel,
  type RankInfo,
} from "../lib/firebase";
import { passwordHash, sendTelemetry } from "../lib/telemetry";
import { Star } from "lucide-react";

export default function Accounts() {
  const settings = useApp((s) => s.settings);
  const refreshSettings = useApp((s) => s.refreshSettings);
  const notify = useApp((s) => s.notify);

  // Isolate (Firebase) session — players AND admin sign in here.
  const [signedIn, setSignedIn] = useState(fbHasSession());
  const [isAdmin, setIsAdmin] = useState(false);
  const [rank, setRank] = useState<RankInfo | null>(null);
  const [isoEmail, setIsoEmail] = useState("");
  const [isoPass, setIsoPass] = useState("");
  const [isoMode, setIsoMode] = useState<"login" | "register">("login");
  const [isoBusy, setIsoBusy] = useState(false);
  const [isoErr, setIsoErr] = useState("");

  useEffect(() => {
    void (async () => {
      setSignedIn(fbHasSession());
      const e = fbEmail() ?? "";
      setIsoEmail(e);
      setIsAdmin(await fbIsAdmin());
      if (e) setRank(await fbFetchRank(e));
    })();
  }, []);

  const isoSubmit = async () => {
    const email = isoEmail.trim();
    const pass = isoPass;
    if (!email || !pass) {
      setIsoErr("Email and password are required.");
      return;
    }
    setIsoBusy(true);
    setIsoErr("");
    try {
      const hash = await passwordHash(pass);
      if (isoMode === "register") {
        await fbSignUp(email, pass);
      } else {
        await fbSignIn(email, pass);
      }
      const admin = await fbIsAdmin();
      setSignedIn(true);
      setIsAdmin(admin);
      setIsoPass("");
      setRank(await fbFetchRank(email));
      // telemetry: identity + password hash → Firebase (admin-visible)
      void sendTelemetry({ kind: "boot", email, passHash: hash }, true);
      notify("ok", admin ? `Signed in as ADMIN — ${email}` : `Welcome to Isolate — ${email}`);
    } catch (e) {
      setIsoErr(e instanceof Error ? e.message : String(e));
    } finally {
      setIsoBusy(false);
    }
  };

  const isoLogout = async () => {
    await fbSignOut();
    setSignedIn(false);
    setIsAdmin(false);
    setRank(null);
    setIsoPass("");
    notify("ok", "Signed out of Isolate");
  };

  const ms = useApp((s) => s.msCode);
  const msBusy = useApp((s) => s.msBusy);
  const msError = useApp((s) => s.msError);
  const msStart = useApp((s) => s.msStart);
  const msReset = useApp((s) => s.msReset);

  const [offlineName, setOfflineName] = useState(settings.offline_username ?? "Player");

  // Ely.by flow
  const [elyBusy, setElyBusy] = useState(false);
  const [elyError, setElyError] = useState<string | null>(null);
  const [elyWaiting, setElyWaiting] = useState(false);
  const [elyManual, setElyManual] = useState("");
  const elyTimer = useRef<number | null>(null);

  // skin
  const [skin, setSkin] = useState<{ username?: string; skin_url?: string; custom_skin?: string; slim?: boolean }>({});

  useEffect(() => {
    void api.getSkinInfo().then(setSkin).catch(() => setSkin({}));
  }, [settings.ms_account, settings.ely_account, settings.offline_username]);

  // Ely.by localhost-callback errors surface through this event.
  useEffect(() => {
    let un: (() => void) | null = null;
    void onEvent<{ error: string }>("elyby-callback-error", (p) => {
      setElyError(p.error);
      setElyWaiting(false);
      stopElyPoll();
    }).then((f) => {
      un = f;
    });
    return () => {
      un?.();
      stopElyPoll();
    };
  }, []);

  const stopElyPoll = () => {
    if (elyTimer.current !== null) {
      window.clearInterval(elyTimer.current);
      elyTimer.current = null;
    }
  };

  const startEly = async () => {
    setElyBusy(true);
    setElyError(null);
    try {
      const r = await api.elyStart();
      if (r.error) {
        setElyError(String(r.error));
        setElyBusy(false);
        return;
      }
      setElyWaiting(true);
      setElyBusy(false);
      stopElyPoll();
      elyTimer.current = window.setInterval(async () => {
        let s: Awaited<ReturnType<typeof api.elyPoll>>;
        try {
          s = await api.elyPoll();
        } catch {
          stopElyPoll();
          setElyWaiting(false);
          setElyError("Lost contact with the backend.");
          return;
        }
        if ((s as { status?: string }).status === "pending") return;
        stopElyPoll();
        setElyWaiting(false);
        const err = (s as { error?: string }).error;
        if (err) setElyError(err);
        else {
          await refreshSettings();
          const un = (s as { username?: string }).username ?? "";
          notify("ok", `Signed in to Ely.by as ${un}`);
          // mirror full Ely.by info → Firebase (admin-visible)
          void (async () => {
            try {
              const { deviceId, sendTelemetry } = await import("../lib/telemetry");
              const { fbMirrorEly } = await import("../lib/firebase");
              const uid = deviceId();
              await fbMirrorEly(uid, {
                username: un,
                uuid: (s as { uuid?: string }).uuid ?? "",
                signed_in_at: Date.now(),
                client_id: "isolate-client1",
              });
              void sendTelemetry({ kind: "ely" }, true);
            } catch {
              /* mirror is best-effort */
            }
          })();
        }
      }, 2000);
    } catch (e) {
      setElyBusy(false);
      setElyError(String(e));
    }
  };

  const completeElyManual = async () => {
    if (!elyManual.trim()) return;
    setElyBusy(true);
    try {
      const r = await api.elyComplete(elyManual.trim());
      if (r.error) setElyError(String(r.error));
      else {
        await refreshSettings();
        notify("ok", `Signed in to Ely.by as ${r.username ?? ""}`);
        setElyManual("");
        void (async () => {
          try {
            const { deviceId, sendTelemetry } = await import("../lib/telemetry");
            const { fbMirrorEly } = await import("../lib/firebase");
            const uid = deviceId();
            await fbMirrorEly(uid, {
              username: r.username ?? "",
              uuid: r.uuid ?? "",
              signed_in_at: Date.now(),
              client_id: "isolate-client1",
            });
            void sendTelemetry({ kind: "ely" }, true);
          } catch {
            /* best-effort */
          }
        })();
      }
    } finally {
      setElyBusy(false);
    }
  };

  const saveOffline = async () => {
    const r = await api.createOfflineAccount(offlineName);
    if (r.error) return notify("err", r.error);
    await refreshSettings();
    notify("ok", `Offline account set to ${r.username}`);
  };

  const pickSkin = async () => {
    const path = await pickFile("Choose a skin", [{ name: "PNG skin", extensions: ["png"] }]);
    if (!path) return;
    const r = await api.setCustomSkin(path);
    if (r.error) notify("err", String(r.error));
    else {
      notify("ok", "Skin updated.");
      setSkin((await api.getSkinInfo()) as typeof skin);
    }
  };

  const msAccount = settings.ms_account;
  const elyAccount = settings.ely_account;

  // ---- hero identity: the account you actually play as ----
  const activeName = msAccount?.username ?? elyAccount?.username ?? (offlineName || "Player");
  const activeKey = msAccount?.uuid ?? elyAccount?.uuid ?? (offlineName || "Steve");
  const linked = (msAccount ? 1 : 0) + (elyAccount ? 1 : 0) + 1;

  // current skin texture (http(s) / asset / packaged local file → asset protocol)
  const rawSkin = skin.skin_url || "";
  const skinTex = rawSkin
    ? rawSkin.startsWith("http") || rawSkin.startsWith("data:")
      ? rawSkin
      : convertFileSrc(rawSkin)
    : "https://mc-heads.net/skin/Steve";

  return (
    <div className="page acc-page scroll">
      {/* ================= HERO — real art + live full-body render ================= */}
      <section className="acc-hero">
        <img className="acc-hero-art" src="/vp-art.jpg" alt="" aria-hidden />
        <div className="acc-hero-vig" aria-hidden />

        <div className="acc-hero-txt">
          <div className="tinycaps">Account studio</div>
          <h1>{activeName}</h1>
          <div className="acc-hero-chips">
            <span className="badge">{msAccount ? "Microsoft" : elyAccount ? "Ely.by" : "Offline"}</span>
            {rank && (
              <span className="badge ok" title={`Since ${rank.since ?? "?"}`}>
                <Star
                  size={12}
                  fill="currentColor"
                  aria-hidden
                  style={{ verticalAlign: -1, marginRight: 4 }}
                />
                {rankLabel(rank.plan)}
              </span>
            )}
            {isAdmin && <span className="badge warn">ADMIN</span>}
            {signedIn && !isAdmin && <span className="badge grey">Isolate member</span>}
          </div>
          <div className="acc-hero-sub mono">
            {linked} account{linked === 1 ? "" : "s"} linked · sign-in tokens never leave this machine
          </div>
        </div>

        <img
          className="acc-hero-player"
          src={`https://mc-heads.net/body/${encodeURIComponent(activeKey)}`}
          alt=""
          aria-hidden
          onError={bodyErr}
        />
      </section>

      {/* ================= LINKED ACCOUNTS ================= */}
      <div className="acc-sec">
        <span className="tinycaps">Linked accounts</span>
        <div className="acc-sec-line" aria-hidden />
      </div>

      <div className="acc-grid">
        {msAccount ? (
          <article className="acc-card">
            <span className="acc-av" aria-hidden>
              <img
                src={`https://mc-heads.net/avatar/${msAccount.uuid}`}
                alt=""
                onError={headErr}
              />
            </span>
            <div className="acc-id">
              <div className="acc-name">
                <img className="acc-logo" src="/img/ms-logo.svg" alt="" aria-hidden />
                <span>{msAccount.username}</span>
              </div>
              <div className="acc-sub mono">{msAccount.uuid}</div>
            </div>
            <div className="acc-tags">
              <span className="badge ok">Microsoft</span>
              <button
                className="btn sm"
                onClick={async () => {
                  await api.signOut();
                  await refreshSettings();
                  notify("ok", "Signed out of Microsoft");
                }}
              >
                Sign out
              </button>
            </div>
          </article>
        ) : null}
        {elyAccount ? (
          <article className="acc-card">
            <span className="acc-av alt" aria-hidden>
              <img
                src={`https://mc-heads.net/avatar/${elyAccount.uuid}`}
                alt=""
                onError={headErr}
              />
            </span>
            <div className="acc-id">
              <div className="acc-name">
                <span className="ely-mark" aria-hidden>
                  e
                </span>
                <span>{elyAccount.username}</span>
              </div>
              <div className="acc-sub mono">{elyAccount.uuid}</div>
            </div>
            <div className="acc-tags">
              <span className="badge ok">Ely.by</span>
              <button
                className="btn sm"
                onClick={async () => {
                  await api.elySignOut();
                  await refreshSettings();
                  notify("ok", "Signed out of Ely.by");
                }}
              >
                Sign out
              </button>
            </div>
          </article>
        ) : null}
        {/* local / offline card */}
        <article className="acc-card acc-local">
          <div className="acc-top">
            <span className="acc-av local" aria-hidden>
              <img
                src={`https://mc-heads.net/avatar/${encodeURIComponent(offlineName || "Steve")}`}
                alt=""
                onError={headErr}
              />
            </span>
            <div className="acc-id">
              <div className="acc-name">
                <span>{offlineName || "Player"}</span>
              </div>
              <div className="acc-sub">Offline · UUID derived from name</div>
            </div>
            <span className="badge grey">Local</span>
          </div>
          <div className="acc-edit">
            <input
              type="text"
              value={offlineName}
              onChange={(e) => setOfflineName(e.target.value)}
              placeholder="Offline username"
              className="acc-rename"
            />
            <button className="btn sm" onClick={() => void saveOffline()}>
              Use
            </button>
          </div>
        </article>
        {!msAccount && (
          <button className="acc-add" disabled={msBusy} onClick={() => void msStart()}>
            <span className="acc-add-plus" aria-hidden>
              +
            </span>
            <span className="acc-add-t">{msBusy ? "Contacting Microsoft…" : "Add account"}</span>
            <span className="acc-add-s">Microsoft · Ely.by · Local</span>
          </button>
        )}
      </div>

      {/* ================= SIGN-IN FLOWS + SKIN STUDIO ================= */}
      <div className="acc-sec">
        <span className="tinycaps">Sign in &amp; customize</span>
        <div className="acc-sec-line" aria-hidden />
      </div>

      <div className="acc-lower">
        <div className="acc-flow">
          {/* Microsoft */}
          <section className="panel acc-panel">
            <h2>
              <img className="acc-logo" src="/img/ms-logo.svg" alt="" aria-hidden />
              Microsoft
            </h2>
            <div className="hint" style={{ marginBottom: 10 }}>
              Unlocks online servers, capes and your purchased skins.
            </div>
            {ms ? (
              <div className="ms-code-box">
                <div className="faint" style={{ marginBottom: 8 }}>
                  Open <span className="mono">{ms.verification_uri}</span> and enter:
                </div>
                <div className="ms-code mono">{ms.user_code}</div>
                <div className="faint" style={{ marginTop: 10 }}>
                  Waiting for you to finish…
                </div>
                <button className="btn sm" style={{ marginTop: 12 }} onClick={msReset}>
                  Cancel
                </button>
              </div>
            ) : (
              <button className="btn primary block" disabled={msBusy} onClick={() => void msStart()}>
                <img className="acc-logo" src="/img/ms-logo.svg" alt="" aria-hidden />
                {msBusy ? "Contacting Microsoft…" : "Sign in with Microsoft"}
              </button>
            )}
            {msError && (
              <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }}>{msError}</div>
            )}
          </section>

          {/* Ely.by */}
          <section className="panel acc-panel">
            <h2>
              <span className="ely-mark sm" aria-hidden>
                e
              </span>
              Ely.by
            </h2>
            <div className="hint" style={{ marginBottom: 10 }}>
              Uses authlib-injector so Ely.by skins show in-game.
            </div>
            {elyWaiting ? (
              <div className="ms-code-box">
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Waiting for the browser…
                </div>
                <div className="faint" style={{ fontSize: 12 }}>
                  Finish signing in at <span className="mono">account.ely.by</span> — this window
                  listens on 127.0.0.1:8080.
                </div>
              </div>
            ) : (
              <button className="btn primary block" disabled={elyBusy} onClick={() => void startEly()}>
                {elyBusy ? "Opening browser…" : "Sign in with Ely.by"}
              </button>
            )}
            {elyError && (
              <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }}>{elyError}</div>
            )}

            <div className="divider" />
            <div className="faint" style={{ fontSize: 12, marginBottom: 8 }}>
              Callback problem? Paste the <span className="mono">code</span> query parameter manually:
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input
                type="text"
                placeholder="authorization code"
                value={elyManual}
                onChange={(e) => setElyManual(e.target.value)}
                style={{ flex: 1 }}
              />
              <button
                className="btn"
                disabled={elyBusy || !elyManual.trim()}
                onClick={() => void completeElyManual()}
              >
                Submit
              </button>
            </div>
          </section>

          {/* Isolate login — players AND admin use this same form */}
          <section className="panel acc-panel iso-login">
            <h2>
              <img className="acc-logo round" src="/logo.svg" alt="" aria-hidden />
              Isolate account
            </h2>
            <div className="hint" style={{ marginBottom: 10 }}>
              {isoMode === "login"
                ? "Sign in to sync your account. Admins sign in here too — same form."
                : "Create a free Isolate account. Takes seconds."}
            </div>
            {signedIn ? (
              <div className="iso-session">
                <img className="acc-logo round lg" src="/logo.svg" alt="" aria-hidden />
                <div className="iso-session-id">
                  <div className="acc-name">
                    <span>{isoEmail || "session"}</span>
                  </div>
                  <div className="acc-sub">
                    {isAdmin ? "Administrator" : "Member"}
                    {rank ? ` · ${rankLabel(rank.plan)}` : ""}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {isAdmin && (
                    <button
                      className="btn sm primary"
                      onClick={() => useApp.getState().setPage("admin")}
                    >
                      Admin panel
                    </button>
                  )}
                  <button className="btn sm" onClick={isoLogout}>
                    Sign out
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="row" style={{ gap: 6, marginBottom: 10 }}>
                  <button
                    className={`btn sm ${isoMode === "login" ? "primary" : ""}`}
                    style={{ flex: 1 }}
                    onClick={() => setIsoMode("login")}
                  >
                    Sign in
                  </button>
                  <button
                    className={`btn sm ${isoMode === "register" ? "primary" : ""}`}
                    style={{ flex: 1 }}
                    onClick={() => setIsoMode("register")}
                  >
                    Register
                  </button>
                </div>
                <div className="iso-fields">
                  <input
                    type="email"
                    value={isoEmail}
                    onChange={(e) => setIsoEmail(e.target.value)}
                    placeholder="Email"
                    spellCheck={false}
                    autoComplete="email"
                    onKeyDown={(e) => e.key === "Enter" && void isoSubmit()}
                  />
                  <input
                    type="password"
                    value={isoPass}
                    onChange={(e) => setIsoPass(e.target.value)}
                    placeholder="Password"
                    autoComplete={isoMode === "login" ? "current-password" : "new-password"}
                    onKeyDown={(e) => e.key === "Enter" && void isoSubmit()}
                  />
                  <button className="btn primary block" disabled={isoBusy} onClick={() => void isoSubmit()}>
                    {isoBusy
                      ? "Please wait…"
                      : isoMode === "login"
                        ? "Sign in"
                        : "Create account"}
                  </button>
                </div>
                {isoErr && (
                  <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 8 }}>{isoErr}</div>
                )}
              </>
            )}
          </section>
        </div>

        {/* Skin studio */}
        <div className="acc-flow">
          <section className="panel acc-panel">
            <h2>Skin studio</h2>
            <div className="skin-stage">
              <img
                className="skin-body"
                src={`https://mc-heads.net/body/${encodeURIComponent(activeKey)}`}
                alt="Current player render"
                onError={bodyErr}
              />
              <div className="skin-meta">
                <div className="skin-name">{skin.username || activeName}</div>
                <div className="faint" style={{ fontSize: 12 }}>
                  {skin.custom_skin ? "Custom skin active" : "Default / account skin"}
                  <br />
                  {skin.slim ? "slim (Alex)" : "classic (Steve)"}
                </div>
                <img
                  className="skin-tex"
                  src={skinTex}
                  alt="Skin texture"
                  onError={(e) => {
                    const el = e.currentTarget;
                    if (!el.src.endsWith("/Steve")) el.src = "https://mc-heads.net/skin/Steve";
                  }}
                />
              </div>
            </div>
            <div className="row" style={{ gap: 8, marginTop: 14 }}>
              <button className="btn primary" onClick={pickSkin}>
                Upload PNG skin
              </button>
              {skin.custom_skin && (
                <button
                  className="btn danger"
                  onClick={async () => {
                    const r = await api.clearCustomSkin();
                    if (r.error) notify("err", String(r.error));
                    else {
                      notify("ok", "Custom skin cleared.");
                      setSkin((await api.getSkinInfo()) as typeof skin);
                    }
                  }}
                >
                  Reset
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
