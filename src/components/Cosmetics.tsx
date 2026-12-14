import { useEffect, useMemo, useState, type FormEvent } from "react";
import { HeaderRow, PageShell } from "./PageShell";
import { api } from "../lib/tauri";
import { useWallet } from "../stores/wallet";
import {
  COSMETIC_TABS,
  artUrl,
  entryName,
  prefetchArt,
  tabEntries,
  type CosmeticEntry,
  type CosmeticTab,
} from "../lib/cosmetics";
import { CoinDot, CosCard, CosPreviewModal } from "./CosmeticPreview";

export { CoinDot };

/** Website checkout — the site credits coins server-side (site/COINS.md). */
const COINS_URL = "https://isolateclient.in/coins";

/** Signed-out state — nothing is buyable or visible before login (mod rule). */
export function Gate() {
  const { authMode, setAuthMode, authBusy, authError, signIn, register } =
    useWallet();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const isReg = authMode === "register";
  const canSubmit = email.includes("@") && password.length >= 6 && !authBusy;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    if (isReg) await register(email, password);
    else await signIn(email, password);
  };

  return (
    <div className="cos-gate">
      <div className="cos-gate-ico" aria-hidden>
        <CoinDot size={30} />
      </div>
      <h2>{isReg ? "Create your account" : "Sign in to shop"}</h2>
      <p>
        Coins and cosmetics live on your Isolate account — the same one the
        IsolateClient mod uses, so everything is shared. Nothing is buyable
        before you sign in.
      </p>
      <div className="cos-gate-tabs" role="tablist" aria-label="Account">
        <button
          type="button"
          role="tab"
          aria-selected={!isReg}
          className={!isReg ? "on" : ""}
          onClick={() => setAuthMode("signin")}
        >
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isReg}
          className={isReg ? "on" : ""}
          onClick={() => setAuthMode("register")}
        >
          Register
        </button>
      </div>
      <form onSubmit={submit}>
        <label className="cos-field">
          <span>Email</span>
          <input
            type="email"
            value={email}
            autoComplete="email"
            placeholder="you@example.com"
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="cos-field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            autoComplete={isReg ? "new-password" : "current-password"}
            placeholder="At least 6 characters"
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {authError && (
          <div className="cos-err" role="alert">
            {authError}
          </div>
        )}
        <button type="submit" className="cos-primary" disabled={!canSubmit}>
          {authBusy ? "Working…" : isReg ? "Create account" : "Sign in"}
        </button>
      </form>
      <div className="cos-gate-note">
        Use the same email as the mod — your coins and cosmetics carry over.
      </div>
    </div>
  );
}

export default function Cosmetics() {
  const w = useWallet();
  const [tab, setTab] = useState<CosmeticTab>("capes");
  const [, setArtTick] = useState(0);
  const [preview, setPreview] = useState<CosmeticEntry | null>(null);

  useEffect(() => {
    void w.start();
  }, []);

  const entries = useMemo(
    () => (w.bundle ? tabEntries(w.bundle, tab) : []),
    [w.bundle, tab],
  );

  const counts = useMemo(() => {
    const b = w.bundle;
    if (!b) return null;
    const out = {} as Record<CosmeticTab, number>;
    for (const t of COSMETIC_TABS) out[t.id] = tabEntries(b, t.id).length;
    return out;
  }, [w.bundle]);

  // One batched IPC call fills every `local:` art tile on this tab; the tick
  // re-renders so already-mounted cards pick their art out of the cache.
  useEffect(() => {
    if (!w.uid || entries.length === 0) return;
    let alive = true;
    void prefetchArt(entries).then(() => {
      if (alive) setArtTick((t) => t + 1);
    });
    return () => {
      alive = false;
    };
  }, [entries, w.uid]);

  if (!w.ready) {
    return (
      <PageShell>
        <HeaderRow title="Cosmetics & Coins" />
        <div className="sx-body cos-loading">Checking your session…</div>
      </PageShell>
    );
  }

  if (!w.uid) {
    return (
      <PageShell>
        <HeaderRow title="Cosmetics & Coins" />
        <div className="sx-body">
          <Gate />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <HeaderRow
        title="Cosmetics & Coins"
        right={
          <div className="cos-bar">
            <span className="cos-balance" title="Isolate Coins — updates live">
              <CoinDot />
              <b>{w.coins ?? "…"}</b>
              <i>coins</i>
            </span>
            <button
              type="button"
              className="cos-topup"
              title="Buy coin packs on isolateclient.in"
              onClick={() => void api.openUrl(COINS_URL)}
            >
              + Buy coins
            </button>
          </div>
        }
      />
      <div className="sx-body">
        {w.opError && (
          <div className="cos-err cos-err-bar" role="alert">
            <span>{w.opError}</span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={w.clearOpError}
            >
              ×
            </button>
          </div>
        )}

        {/* ── one real-money product — checkout runs on isolateclient.in
             (the Razorpay secret lives server-side there; the launcher
             just opens the store page, same as "+ Buy coins") ─────── */}
        <section className="stp" aria-label="Minecraft Java Edition Account">
          <div className="stp-eyebrow">Minecraft Java Edition · one product</div>
          <div className="stp-card">
            <div className="stp-main">
              <span className="stp-tag">In stock · Razorpay checkout</span>
              <h2 className="stp-name">Minecraft Java Edition Account</h2>
              <p className="stp-desc">
                A full <strong>Minecraft Java Edition</strong> account for a
                flat <strong>₹1,250</strong>. No subscriptions, no tiers, no
                basket — the store sells this one thing — pay online and the
                order is completed with you in Discord.
              </p>
              <ul className="stp-feats">
                <li>
                  <strong>Java Edition</strong> — plays on Windows and Linux
                  through the Isolate Client launcher.
                </li>
                <li>
                  <strong>Flat ₹1,250</strong> — the price you see is the
                  price you pay, one time.
                </li>
                <li>
                  <strong>Razorpay checkout</strong> — pay the ₹1,250 with UPI,
                  card or netbanking. Secure, instant, no account needed.
                </li>
                <li>
                  <strong>Handled in a ticket</strong> — once Razorpay confirms
                  payment, a staff member delivers the account with you.
                </li>
                <li>
                  <strong>Works with Isolate Client</strong> — sign in with the
                  same email you use in the launcher.
                </li>
              </ul>
            </div>
            <div className="stp-side">
              <div className="stp-price">
                <b>₹1,250</b>
                <span>INR · one-time</span>
              </div>
              <button
                type="button"
                className="stp-buy"
                onClick={() => void api.openUrl("https://isolateclient.in/store")}
              >
                Buy ₹1,250 with Razorpay
              </button>
              <p className="stp-note">
                Tap the buy button to open secure <strong>Razorpay checkout</strong>{" "}
                — pay the ₹1,250 with UPI, card or netbanking, then we deliver
                your account in Discord.
              </p>
            </div>
          </div>
          <ol className="stp-steps">
            <li>
              <b>1</b>
              <div>
                <strong>Enter your email</strong>
                <span>
                  Tap the buy button and add the email you want your order
                  receipt sent to.
                </span>
              </div>
            </li>
            <li>
              <b>2</b>
              <div>
                <strong>Pay ₹1,250</strong>
                <span>
                  Complete the payment in Razorpay with UPI, card or netbanking.
                </span>
              </div>
            </li>
            <li>
              <b>3</b>
              <div>
                <strong>Account delivered</strong>
                <span>
                  Once payment confirms, the Minecraft Java Edition account is
                  handed over to you in Discord.
                </span>
              </div>
            </li>
          </ol>
        </section>

        <div
          className="cos-tabs"
          role="tablist"
          aria-label="Cosmetic categories"
        >
          {COSMETIC_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`cos-tab${tab === t.id ? " on" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              <span>{counts ? counts[t.id] : "…"}</span>
            </button>
          ))}
        </div>

        {!w.bundle ? (
          w.catalogError ? (
            <div className="cos-empty" role="alert">
              <span>{w.catalogError}</span>
              <button
                type="button"
                className="cos-retry"
                disabled={w.catalogLoading}
                onClick={() => void w.reloadCatalog()}
              >
                {w.catalogLoading ? "Trying again…" : "Retry"}
              </button>
            </div>
          ) : (
            <div className="cos-empty">Loading the catalog…</div>
          )
        ) : entries.length === 0 ? (
          <div className="cos-empty">
            Nothing here yet — this category has no cosmetics in the catalog.
          </div>
        ) : (
          <div className="cos-grid">
            {entries.map((e) => (
              <CosCard
                key={e.id}
                entry={e}
                owned={!!w.owned[e.id]}
                coins={w.coins}
                busy={w.buyingId === e.id}
                flat={artUrl(e.texture)}
                onBuy={w.buy}
                onOpen={setPreview}
              />
            ))}
          </div>
        )}

        <h3 className="cos-hist-h">Purchase history</h3>
        {w.purchases.length === 0 ? (
          <div className="cos-empty cos-empty-hist">No purchases yet.</div>
        ) : (
          <ul className="cos-hist">
            {w.purchases.map((p, i) => (
              <li key={`${p.at}-${i}`}>
                <span className="cos-hist-name">{entryName(w.bundle, p.id)}</span>
                <span className="cos-hist-price">
                  <CoinDot size={13} />
                  {p.price}
                </span>
                <span className="cos-hist-at">
                  {new Date(p.at).toLocaleString()}
                </span>
                <span className="cos-hist-bal">balance {p.balanceAfter}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {preview && (
        <CosPreviewModal
          entry={preview}
          owned={!!w.owned[preview.id]}
          coins={w.coins}
          onBuy={w.buy}
          onClose={() => setPreview(null)}
        />
      )}
    </PageShell>
  );
}
