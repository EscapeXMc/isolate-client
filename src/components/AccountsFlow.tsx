// Accounts flow — the spec's three screens: list → type → local.
// Reached from the titlebar account dropdown (`accountmgr` page) and from the
// Home hero, so no rail item is ever active here. Screen A also carries the
// IsolateClient email + password identity — Store, Looks, Chat and the mod's
// session all read that one Firebase session — which is why the old standalone
// Account studio page was retired.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ExternalLink,
  LayoutGrid,
  List,
  MoreHorizontal,
  Plus,
  User,
} from "lucide-react";
import { useApp } from "../stores/app";
import {
  useAccounts,
  type AccountEntry,
  type AccountType,
  type SortKey,
} from "../stores/accounts";
import { useWallet } from "../stores/wallet";
import { useToast } from "../stores/toast";
import { fbHasSession, fbEmail, onAuthChange } from "../lib/firebase";
import { api } from "../lib/tauri";
import { HeadAvatar } from "./Chat";
import { HeaderRow, PageShell, SearchField } from "./PageShell";

/** No purchase link exists anywhere in the repo — minecraft.net store page. */
const MINECRAFT_STORE = "https://www.minecraft.net/store/minecraft-java-edition";
/** spec: 3–16 chars, letters / digits / underscore */
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

const SORT_LABELS: Record<SortKey, string> = {
  dateAdded: "Date Added",
  name: "Name",
  lastPlayed: "Last Played",
};

/** "22 hours ago" / "Never" (spec subtitle format). */
function relTime(ts: number): string {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  const mo = Math.floor(d / 30);
  return `${mo} month${mo === 1 ? "" : "s"} ago`;
}

/** Microsoft four-square mark — the only third-party logo the spec allows. */
function MsLogo({ size = 48 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <rect x="0" y="0" width="23" height="23" fill="#f25022" />
      <rect x="25" y="0" width="23" height="23" fill="#7fba00" />
      <rect x="0" y="25" width="23" height="23" fill="#00a4ef" />
      <rect x="25" y="25" width="23" height="23" fill="#ffb900" />
    </svg>
  );
}

/**
 * The IsolateClient email + password identity — the ONE Firebase session the
 * Store, Looks, Chat and the mod's firebase-session.json all read. Signed out
 * it is a compact sign-in / create-account form; signed in it collapses to the
 * address with a sign-out button. Selectors are per-field so a wallet poll
 * never re-renders this card (Phase 28 perf rule).
 */
function IsolateLogin() {
  const authMode = useWallet((s) => s.authMode);
  const authBusy = useWallet((s) => s.authBusy);
  const authError = useWallet((s) => s.authError);
  const setAuthMode = useWallet((s) => s.setAuthMode);
  const signIn = useWallet((s) => s.signIn);
  const register = useWallet((s) => s.register);
  const signOut = useWallet((s) => s.signOut);
  const notify = useApp((s) => s.notify);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Session lives in Firebase's own mirror, so subscribe rather than store it.
  const [session, setSession] = useState(() => fbHasSession());
  const [who, setWho] = useState<string | null>(() => fbEmail());

  useEffect(
    () =>
      onAuthChange(() => {
        setSession(fbHasSession());
        setWho(fbEmail());
      }),
    [],
  );

  const isReg = authMode === "register";
  const canSubmit = email.includes("@") && password.length >= 6 && !authBusy;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    if (isReg) await register(email, password);
    else await signIn(email, password);
    // signIn/register emit onAuthChange, so `session` is already current here.
    if (fbHasSession()) {
      setPassword("");
      notify("ok", `Signed in as ${fbEmail() ?? email}`);
    }
  };

  return (
    <section className="af-iso">
      <div className="af-iso-head">
        <span className="af-iso-ico" aria-hidden>
          <User size={17} />
        </span>
        <div className="af-iso-txt">
          <div className="af-iso-title">IsolateClient account</div>
          <div className="faint">
            {session && who
              ? "Signed in — Store, Looks and Chat use this login."
              : "Email + password — one login for Store, Looks, Chat and the mod."}
          </div>
        </div>
        {session && (
          <button
            type="button"
            className="af-iso-out"
            disabled={authBusy}
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        )}
      </div>

      {session ? (
        <div className="af-iso-who">
          <span className="af-iso-mail">{who}</span>
          <span className="badge ok">Signed in</span>
        </div>
      ) : (
        <form className="af-iso-form" onSubmit={submit}>
          <div className="af-iso-tabs">
            <button
              type="button"
              className={isReg ? "" : "on"}
              onClick={() => setAuthMode("signin")}
            >
              Sign in
            </button>
            <button
              type="button"
              className={isReg ? "on" : ""}
              onClick={() => setAuthMode("register")}
            >
              Create account
            </button>
          </div>
          <input
            className="af-iso-input"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            spellCheck={false}
          />
          <input
            className="af-iso-input"
            type="password"
            placeholder={isReg ? "Password (6+ characters)" : "Password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={isReg ? "new-password" : "current-password"}
          />
          {authError && <div className="af-iso-err">{authError}</div>}
          <button className="af-iso-go" type="submit" disabled={!canSubmit}>
            {authBusy ? "Please wait…" : isReg ? "Create account" : "Sign in"}
          </button>
        </form>
      )}
    </section>
  );
}

export default function AccountsFlow() {
  const setPage = useApp((s) => s.setPage);
  const settings = useApp((s) => s.settings);
  const notify = useApp((s) => s.notify);

  const accounts = useAccounts((s) => s.accounts);
  const activeAccountId = useAccounts((s) => s.activeAccountId);
  const searchQuery = useAccounts((s) => s.searchQuery);
  const sortKey = useAccounts((s) => s.sortKey);
  const sortDir = useAccounts((s) => s.sortDir);
  const view = useAccounts((s) => s.view);
  const step = useAccounts((s) => s.step);
  const setSearchQuery = useAccounts((s) => s.setSearchQuery);
  const setStep = useAccounts((s) => s.setStep);
  const setSort = useAccounts((s) => s.setSort);
  const setView = useAccounts((s) => s.setView);
  const ensureSeeded = useAccounts((s) => s.ensureSeeded);
  const syncLinked = useAccounts((s) => s.syncLinked);
  const upsertMicrosoft = useAccounts((s) => s.upsertMicrosoft);
  const addAccount = useAccounts((s) => s.addAccount);
  const removeAccount = useAccounts((s) => s.removeAccount);
  const setActive = useAccounts((s) => s.setActive);

  const [sortMenu, setSortMenu] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);

  const msUsername = settings.ms_account?.username;
  const offlineName = settings.offline_username;

  // entering the flow normally starts at Screen A; a caller that asked for a
  // specific step before mount (the hero's "+" tile → create) wins. The
  // request is NOT consumed here — StrictMode runs this effect twice and the
  // second run would force Screen A; TypeStep consumes it when it shows.
  useEffect(() => {
    setStep(useAccounts.getState().pendingStep ?? "list");
    return () => setMenu(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // first run: mirror the app's existing identity into the list; every visit
  // keeps each card's Linked flag in step with the Isolate session
  useEffect(() => {
    const linked = fbHasSession();
    const seed: { username: string; type: AccountType }[] = [];
    if (msUsername) seed.push({ username: msUsername, type: "microsoft" });
    if (offlineName) seed.push({ username: offlineName, type: "local" });
    ensureSeeded(seed, linked);
    syncLinked(linked);
  }, [msUsername, offlineName, ensureSeeded, syncLinked]);

  // a Microsoft device-code sign-in completed → card appears, becomes active,
  // and the flow returns to the list with it
  const prevMs = useRef(msUsername);
  useEffect(() => {
    if (prevMs.current === msUsername) return;
    prevMs.current = msUsername;
    if (!msUsername) return;
    upsertMicrosoft(msUsername, fbHasSession());
    if (useAccounts.getState().step === "type") useAccounts.getState().setStep("list");
  }, [msUsername, upsertMicrosoft]);

  // the Isolate session changed (sign in / out here or in Store/Looks/Chat) →
  // every card's Linked flag follows it
  useEffect(() => onAuthChange(() => syncLinked(fbHasSession())), [syncLinked]);

  const shown = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? accounts.filter((a) => a.username.toLowerCase().includes(q))
      : accounts.slice();
    const dir = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (sortKey === "name") return dir * a.username.localeCompare(b.username);
      if (sortKey === "lastPlayed")
        return dir * ((a.lastPlayedAt ?? 0) - (b.lastPlayedAt ?? 0));
      return dir * (a.createdAt - b.createdAt);
    });
    return list;
  }, [accounts, searchQuery, sortKey, sortDir]);

  if (step === "type") return <TypeStep back={() => setStep("list")} />;
  if (step === "local") return <LocalStep back={() => setStep("type")} />;

  /* ---------------- Screen A: "Your Accounts" ---------------- */

  const sub = (a: AccountEntry) =>
    `${a.type === "local" ? "Local" : "Microsoft"} · Last Played ${
      a.lastPlayedAt ? relTime(a.lastPlayedAt) : "Never"
    }`;

  return (
    <PageShell>
      <HeaderRow
        title="Your Accounts"
        search={
          <SearchField
            value={searchQuery}
            onChange={setSearchQuery}
            noun="accounts"
            count={shown.length}
          />
        }
        tail={
          <button
            className={`sx-view${view === "grid" ? " on" : ""}`}
            title={view === "grid" ? "Switch to list view" : "Switch to grid view"}
            onClick={() => setView(view === "grid" ? "list" : "grid")}
          >
            {view === "grid" ? <LayoutGrid size={16} /> : <List size={16} />}
          </button>
        }
        right={
          <div className="sx-hb-box af-sortbox" style={{ width: 181 }}>
            <button
              className="sx-sort"
              title="Sort accounts"
              onClick={() => setSortMenu((v) => !v)}
            >
              <ArrowUp
                size={15}
                className={sortDir === "asc" ? "" : "flip"}
                aria-hidden
              />
              {SORT_LABELS[sortKey]}
            </button>
            {sortMenu && (
              <>
                <div className="menu-back" onClick={() => setSortMenu(false)} />
                <div className="sx-menu af-sort-menu">
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                    <button
                      key={k}
                      onClick={() => {
                        setSort(k);
                        setSortMenu(false);
                      }}
                    >
                      {SORT_LABELS[k]}
                      {sortKey === k && (
                        <Check
                          size={13}
                          strokeWidth={3}
                          aria-hidden
                          style={{ marginLeft: "auto" }}
                        />
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        }
      />

      <div className="sx-body af-scroll">
        <IsolateLogin />

        {view === "grid" ? (
          <div className="sx-grid af-grid">
            {shown.map((a) => (
              <AccountCard
                key={a.id}
                a={a}
                sub={sub(a)}
                selected={a.id === activeAccountId}
                menuOpen={menu === a.id}
                onSelect={() => setActive(a.id)}
                onMenu={() => setMenu(menu === a.id ? null : a.id)}
                onCloseMenu={() => setMenu(null)}
                onLink={() => {
                  if (fbHasSession()) {
                    syncLinked(true);
                    notify("ok", `${a.username} linked to your Isolate account`);
                  } else {
                    notify("err", "Sign in with your Isolate email above first");
                  }
                }}
                onSettings={() => {
                  setMenu(null);
                  setPage("settings");
                }}
                onSetActive={() => {
                  setMenu(null);
                  setActive(a.id);
                  notify("ok", `${a.username} is now the active account`);
                }}
                onRefresh={() => {
                  setMenu(null);
                  syncLinked(fbHasSession());
                  notify("ok", `${a.username} refreshed`);
                }}
                onRemove={() => {
                  setMenu(null);
                  removeAccount(a.id);
                  notify("ok", `${a.username} removed`);
                }}
              />
            ))}
            {shown.length === 0 && (
              <div className="af-empty">
                {accounts.length === 0
                  ? "No accounts yet — add one."
                  : "No accounts match your search."}
              </div>
            )}
            <AddAccountTile onClick={() => setStep("type")} />
          </div>
        ) : (
          <div className="sx-list">
            {shown.map((a) => {
              const sel = a.id === activeAccountId;
              return (
                <div
                  key={a.id}
                  className={`sx-row${sel ? " sel" : ""}`}
                  onClick={() => setActive(a.id)}
                >
                  <HeadAvatar name={a.username} size={24} />
                  <div className="sx-row-meta">
                    <span className="sx-row-name">{a.username}</span>
                    <span className="sx-row-sub">{sub(a)}</span>
                  </div>
                  <span className="badge">{a.type === "local" ? "Local" : "Microsoft"}</span>
                  {sel && (
                    <span className="sx-check sm" aria-hidden>
                      <Check size={11} strokeWidth={3} />
                    </span>
                  )}
                  <button
                    className="sx-cta sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (a.linked) notify("ok", `Linked to Isolate as ${a.username}`);
                      else if (fbHasSession()) {
                        syncLinked(true);
                        notify("ok", `${a.username} linked to your Isolate account`);
                      } else notify("err", "Sign in with your Isolate email above first");
                    }}
                  >
                    {a.linked ? "Linked" : "Link account"}
                  </button>
                </div>
              );
            })}
            {shown.length === 0 && (
              <div className="af-empty row">
                {accounts.length === 0
                  ? "No accounts yet — add one."
                  : "No accounts match your search."}
              </div>
            )}
            <button className="sx-create row" onClick={() => setStep("type")}>
              <Plus size={18} aria-hidden />
              <span>Add Account</span>
            </button>
          </div>
        )}
      </div>
    </PageShell>
  );
}

/* ---------------- Screen A card ---------------- */

function AccountCard({
  a,
  sub,
  selected,
  menuOpen,
  onSelect,
  onMenu,
  onCloseMenu,
  onLink,
  onSettings,
  onSetActive,
  onRefresh,
  onRemove,
}: {
  a: AccountEntry;
  sub: string;
  selected: boolean;
  menuOpen: boolean;
  onSelect: () => void;
  onMenu: () => void;
  onCloseMenu: () => void;
  onLink: () => void;
  onSettings: () => void;
  onSetActive: () => void;
  onRefresh: () => void;
  onRemove: () => void;
}) {
  return (
    <div
      className={`sx-card af-card${selected ? " sel" : ""}`}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {selected && (
        <span className="sx-check" aria-hidden>
          <Check size={14} strokeWidth={3} />
        </span>
      )}

      <div className="sx-card-head">
        <span className="af-head" aria-hidden>
          <HeadAvatar name={a.username} size={48} />
        </span>
        <div className="sx-card-meta">
          <div className="sx-card-name">{a.username}</div>
          <div className="sx-card-sub">{sub}</div>
        </div>
      </div>

      <div className="sx-card-sep" aria-hidden />

      <div className="sx-acts">
        <button
          className={`sx-cta af-link${a.linked ? " ok" : ""}`}
          title={
            a.linked ? "Linked to your Isolate Client identity" : "Link to your Isolate identity"
          }
          onClick={(e) => {
            e.stopPropagation();
            if (a.linked) onRefresh();
            else onLink();
          }}
        >
          {a.linked ? (
            <>
              <Check size={13} strokeWidth={3} aria-hidden /> Linked
            </>
          ) : (
            "Link account"
          )}
        </button>
        <button
          className="sx-cta"
          title="Account settings"
          onClick={(e) => {
            e.stopPropagation();
            onSettings();
          }}
        >
          Settings
        </button>
        <button
          className="sx-cta icon"
          title="More actions"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            onMenu();
          }}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>

      {menuOpen && (
        <>
          <div className="menu-back" onClick={onCloseMenu} />
          <div className="sx-menu">
            <button onClick={onSetActive}>Set as active</button>
            <button onClick={onRefresh}>Refresh</button>
            <button className="danger" onClick={onRemove}>
              Remove
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Spec §Screen A — always the last grid cell (flat, no texture). */
function AddAccountTile({ onClick }: { onClick: () => void }) {
  return (
    <button className="sx-create af-create" onClick={onClick}>
      <Plus size={30} strokeWidth={1.2} aria-hidden />
      <span>Add Account</span>
    </button>
  );
}

/* ---------------- Screen B: "Choose your account type" ---------------- */

function TypeStep({ back }: { back: () => void }) {
  const ms = useApp((s) => s.msCode);
  const msBusy = useApp((s) => s.msBusy);
  const msError = useApp((s) => s.msError);
  const msStart = useApp((s) => s.msStart);
  const msReset = useApp((s) => s.msReset);
  const setStep = useAccounts((s) => s.setStep);

  // the hero "+" asked for this exact screen — consume the one-shot request
  // here (idempotent, so StrictMode's double mount is harmless)
  useEffect(() => {
    const st = useAccounts.getState();
    if (st.pendingStep) st.setPendingStep(null);
  }, []);

  return (
    <div className="sx-panel af-flow">
      <div className="af-stage">
        <div className="af-trow">
          <button className="af-back" title="Back" onClick={back}>
            <ArrowLeft size={30} strokeWidth={3} aria-hidden />
          </button>
          <h1 className="af-title">Choose your account type</h1>
        </div>

        <div className="af-types">
          <section className="af-type">
            <div className="af-type-top">
              <MsLogo size={48} />
              <div className="af-type-txt">
                <h2>Microsoft Account</h2>
                <p>Use your Microsoft account.</p>
              </div>
            </div>
            {ms ? (
              <div className="ms-code-box af-ms">
                <div className="faint">
                  We opened{" "}
                  <span className="mono">{ms.verification_uri}</span> in your browser —
                  enter this code:
                </div>
                <div className="ms-code mono">{ms.user_code}</div>
                <div className="row" style={{ gap: 8, marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() =>
                      void api
                        .openUrl(ms.verification_uri_complete || ms.verification_uri)
                        .catch(() => undefined)
                    }
                  >
                    Open the page again
                  </button>
                  <button className="btn sm af-ms-cancel" onClick={msReset}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="af-btn"
                disabled={msBusy}
                onClick={() => void msStart()}
              >
                {msBusy ? "Contacting Microsoft…" : "Sign in with Microsoft"}
              </button>
            )}
            {msError && <div className="af-ms-err">{msError}</div>}
          </section>

          <section className="af-type">
            <div className="af-type-top">
              <User className="af-person" size={44} strokeWidth={2} aria-hidden />
              <div className="af-type-txt">
                <h2>Local Account</h2>
                <p>Create a local profile.</p>
              </div>
            </div>
            <button className="af-btn" onClick={() => setStep("local")}>
              Continue
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Screen C: "Add local account" ---------------- */

function LocalStep({ back }: { back: () => void }) {
  const addAccount = useAccounts((s) => s.addAccount);
  const setStep = useAccounts((s) => s.setStep);
  const pushToast = useToast((s) => s.push);

  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);

  const trimmed = value.trim();
  const valid = USERNAME_RE.test(trimmed);
  const showErr = (value !== "" || touched) && !valid;
  const errText =
    trimmed === ""
      ? "Enter a username."
      : "3–16 characters — letters, numbers and underscores only.";

  const submit = () => {
    setTouched(true);
    if (!valid) return;
    addAccount(trimmed, "local", fbHasSession());
    setStep("list");
    pushToast({
      type: "account",
      title: "Account added",
      message: `${trimmed} was added to your accounts.`,
      thumbnail: <HeadAvatar name={trimmed} size={40} />,
    });
  };

  return (
    <div className="sx-panel af-flow">
      <div className="af-stage">
        <div className="af-trow">
          <button className="af-back" title="Back" onClick={back}>
            <ArrowLeft size={30} strokeWidth={3} aria-hidden />
          </button>
          <h1 className="af-title">Add local account</h1>
        </div>

        <div className="af-local">
          <label className="af-label" htmlFor="af-username">
            Username
          </label>
          <div className="af-group">
            <input
              id="af-username"
              className="af-input"
              value={value}
              placeholder="Enter username"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
            <div className="af-group-div" aria-hidden />
            <button
              className="af-buy"
              onClick={() => void api.openUrl(MINECRAFT_STORE)}
            >
              Buy Minecraft <ExternalLink size={13} aria-hidden />
            </button>
          </div>
          {showErr && (
            <div className="af-err" role="alert">
              {errText}
            </div>
          )}
          <button
            className="af-btn af-submit"
            disabled={!valid}
            onClick={submit}
          >
            Add Account
          </button>
        </div>
      </div>
    </div>
  );
}
