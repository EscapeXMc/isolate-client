// Cosmetics & Coins wallet — SAME Firebase project, paths and rules as the
// IsolateClient Fabric mod and the website (see site/COINS.md):
//
//   users/{uid}/coins              integer balance (absent = never granted)
//   users/{uid}/owned/{cosmeticId} purchase ts ms — KEY PRESENCE = owned
//   users/{uid}/purchases/{key}    audit { id, price, at, balanceAfter }
//
// Rules (identical to the site): a signed-in client reads/writes ONLY its
// own uid tree; `coins` validates as a number >= 0; `owned` values are
// numbers. Every RTDB call below carries ?auth=<idToken>.
//
// The ONLY coin writes this store ever performs:
//   1. the 500 starter grant — and ONLY while the coins node is absent
//      (the mod's absent-only rule: whichever surface the user opens first
//      grants 500, everyone else sees the node exists and does nothing).
//      Never re-grants, never resets, never overwrites an existing node.
//   2. a purchase, executed exactly like the mod's FirebaseWallet.purchaseSync:
//      fresh read → deduct → set owned → audit, refunding the old balance
//      if the owned write fails. Pre-checked against the cached balance for
//      instant errors, but the fresh read is what charges.
// Coin packs are NEVER granted here: "+ Buy coins" opens the website
// checkout, which credits server-side; this store just sees the balance
// change on its next poll.
//
// v2 upgrade (documented, not blocking): move purchases into a Cloud
// Function that becomes the sole writer of `coins`, so no client can PATCH
// its own balance. Accepted v1 trust caveat: owner-writes are allowed
// because the mod needs them to deduct, so a signed-in client technically
// can write its own coins — the audit trail above is the compensating control.

import { create } from "zustand";
import {
  fbAdoptModSession,
  fbClearModSession,
  fbEnsureToken,
  fbEmail,
  fbHasSession,
  fbPublishModSession,
  fbSignIn,
  fbSignOut,
  fbSignUp,
  onAuthChange,
} from "../lib/firebase";
import { api } from "../lib/tauri";
import {
  loadCatalogs,
  type CatalogBundle,
  type CosmeticEntry,
} from "../lib/cosmetics";

const RTDB = "https://isolateclient-default-rtdb.firebaseio.com";
/** Balance/owned poll — how fast a website grant or mod purchase shows up. */
const POLL_MS = 3_000;

export type Purchase = {
  id: string;
  price: number;
  at: number;
  balanceAfter: number;
};

async function wget<T>(path: string, token: string): Promise<T | null | undefined> {
  // Bounded: a hung RTDB request must never pile up behind the poll timer.
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8_000);
  try {
    const r = await fetch(
      `${RTDB}/${path}.json?auth=${encodeURIComponent(token)}`,
      { signal: ctrl.signal, cache: "no-store" },
    );
    // undefined = the read FAILED (401 / timeout / network). null = the node
    // is genuinely absent. Callers must never treat them the same — a flaky
    // read used to look like "no balance" and fired the starter grant over
    // a real balance.
    if (!r.ok) return undefined;
    return ((await r.json()) as T) ?? null;
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timer);
  }
}

async function wput(
  path: string,
  token: string,
  body: unknown,
): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 10_000);
  try {
    const r = await fetch(
      `${RTDB}/${path}.json?auth=${encodeURIComponent(token)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
        cache: "no-store",
      },
    );
    return r.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Value-identical `owned` maps are the same object — so an unchanged poll
 *  produces no state change at all and no card re-renders. */
function sameOwned(
  a: Record<string, number>,
  b: Record<string, number>,
): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (a[k] !== b[k]) return false;
  return true;
}

/** uid from the session id token (JWT `sub`) — same identity the mod uses. */
function uidFromToken(t: string): string | null {
  try {
    const p = t.split(".")[1] ?? "";
    const b64 = p.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)),
    ) as { sub?: string };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

const rand8 = () => Math.random().toString(36).slice(2, 10);

type WalletState = {
  /** initial session + catalog attempt finished */
  ready: boolean;
  uid: string | null;
  email: string | null;
  coins: number | null;
  owned: Record<string, number>;
  purchases: Purchase[];
  bundle: CatalogBundle | null;
  catalogLoading: boolean;
  catalogError: string | null;
  loading: boolean;
  /** id of the cosmetic being bought right now (Buy button disabled) */
  buyingId: string | null;
  authMode: "signin" | "register";
  authBusy: boolean;
  authError: string | null;
  /** purchase / operation error shown above the grid */
  opError: string | null;

  start: () => Promise<void>;
  reloadCatalog: () => Promise<void>;
  setAuthMode: (m: "signin" | "register") => void;
  signIn: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  buy: (entry: CosmeticEntry) => Promise<void>;
  refresh: (full?: boolean) => Promise<void>;
  clearOpError: () => void;
};

let started = false;
let pollTimer: number | null = null;
/** true while a background poll is in flight (see loadWallet) */
let polling = false;
/** uid we already ran the absent-only starter grant for this run */
let grantedFor: string | null = null;

export const useWallet = create<WalletState>((set, get) => {
  function stopPoll(): void {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPoll(): void {
    if (pollTimer !== null) return;
    pollTimer = window.setInterval(() => {
      if (!get().uid || document.hidden) return;
      void get().refresh(false);
    }, POLL_MS);
  }

  /** Our own session if there is one, else adopt the mod's session file. */
  async function loadSession(): Promise<string | null> {
    let token = fbHasSession() ? await fbEnsureToken() : null;
    if (!token) {
      const adopted = await fbAdoptModSession();
      if (adopted) token = await fbEnsureToken();
    }
    return token;
  }

  /** Bring the wallet (coins/owned/purchases) in line with RTDB. */
  async function loadWallet(uid: string, token: string, full: boolean): Promise<void> {
    // Never let two background polls overlap — a slow one would otherwise
    // stack a fresh request every POLL_MS until the webview chokes.
    if (!full) {
      if (polling) return;
      polling = true;
    }
    try {
      const [coins, owned, purchases] = await Promise.all([
        wget<number>(`users/${uid}/coins`, token),
        wget<Record<string, number>>(`users/${uid}/owned`, token),
        full
          ? wget<Record<string, Purchase>>(`users/${uid}/purchases`, token)
          : Promise.resolve(null),
      ]);

      // undefined = a read failed (401/timeout/network). Skip the whole
      // poll: a failed fetch is NOT "node absent" (that used to fire the
      // starter grant over a real balance) and must never be published
      // as empty state either.
      if (coins === undefined || owned === undefined || purchases === undefined) {
        return;
      }

      // Starter grant — 500 coins, ONLY while the node is absent, once per uid.
      if (coins === null && grantedFor !== uid) {
        grantedFor = uid;
        if (await wput(`users/${uid}/coins`, token, 500)) {
          set({ coins: 500 });
        } else {
          grantedFor = null; // retry on the next poll
        }
      }

      // Only publish what actually changed. Publishing a fresh `owned` object
      // every three seconds re-rendered all ~190 Store/Looks cards on a timer —
      // that was the launcher slowdown.
      const nextOwned = owned ?? {};
      const nextCoins = coins === null ? (get().coins ?? null) : coins;
      const nextPurchases = purchases
        ? Object.values(purchases).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
        : get().purchases;

      const patch: Partial<WalletState> = {};
      if (nextCoins !== get().coins) patch.coins = nextCoins;
      if (!sameOwned(nextOwned, get().owned)) patch.owned = nextOwned;
      if (nextPurchases !== get().purchases) patch.purchases = nextPurchases;
      if (Object.keys(patch).length > 0) set(patch);
    } finally {
      if (!full) polling = false;
    }
  }

  /** Attach a uid that just became signed in (fresh tree, never merged). */
  async function attach(uid: string): Promise<void> {
    set({ uid, email: fbEmail(), opError: null });
    const token = await fbEnsureToken();
    if (token && uidFromToken(token) === uid) {
      await loadWallet(uid, token, true);
      startPoll();
    }
  }

  function resetWallet(): void {
    stopPoll();
    grantedFor = null;
    set({
      uid: null,
      email: null,
      coins: null,
      owned: {},
      purchases: [],
      opError: null,
      authError: null,
    });
  }

  return {
    ready: false,
    uid: null,
    email: null,
    coins: null,
    owned: {},
    purchases: [],
    bundle: null,
    catalogLoading: false,
    catalogError: null,
    loading: false,
    buyingId: null,
    authMode: "signin",
    authBusy: false,
    authError: null,
    opError: null,

    start: async () => {
      if (started) {
        // A previous attempt failed the catalog — retry it on re-entry.
        if (!get().bundle && !get().catalogLoading) void get().reloadCatalog();
        return;
      }
      started = true;

      // The catalog loads ALONGSIDE the session — a slow or failed catalog
      // must never block the gate or the balance bar behind it.
      void get().reloadCatalog();

      const token = await loadSession();
      if (token) {
        const uid = uidFromToken(token);
        if (uid) await attach(uid);
      }

      // React to sign-in/out happening anywhere else in the launcher (chat
      // me-card, account studio…). Sign-out wipes everything: accounts are
      // never merged and nothing carries over between uids.
      onAuthChange(() => {
        if (!fbHasSession()) {
          resetWallet();
        } else if (!get().uid) {
          void (async () => {
            const t = await fbEnsureToken();
            const uid = t ? uidFromToken(t) : null;
            if (uid) await attach(uid);
          })();
        }
      });

      set({ ready: true });
    },

    reloadCatalog: async () => {
      set({ catalogLoading: true, catalogError: null });
      const b = await loadCatalogs().catch(() => null);
      if (b) set({ bundle: b, catalogLoading: false, catalogError: null });
      else
        set({
          catalogLoading: false,
          catalogError: "Couldn't load the cosmetics catalog.",
        });
    },

    setAuthMode: (m) => set({ authMode: m, authError: null }),

    signIn: async (email, password) => {
      set({ authBusy: true, authError: null });
      try {
        await fbSignIn(email.trim(), password);
        // The mod inherits this session (log in once). The wallet itself
        // loads via the onAuthChange listener above.
        await fbPublishModSession();
        return true;
      } catch (err) {
        set({
          authError: err instanceof Error ? err.message : "Sign-in failed.",
        });
        return false;
      } finally {
        set({ authBusy: false });
      }
    },

    register: async (email, password) => {
      set({ authBusy: true, authError: null });
      try {
        await fbSignUp(email.trim(), password);
        await fbPublishModSession();
        return true;
      } catch (err) {
        set({
          authError:
            err instanceof Error ? err.message : "Registration failed.",
        });
        return false;
      } finally {
        set({ authBusy: false });
      }
    },

    signOut: async () => {
      // Complete sign-out: drop the Rust session, the mod's copy of it, and
      // every trace of this uid's wallet locally. Nothing survives to be
      // resurrected on the next start (adopt only runs when signed out AND
      // a mod file still exists — we just deleted those).
      stopPoll();
      await fbClearModSession();
      await fbSignOut();
      resetWallet();
    },

    buy: async (entry) => {
      const { uid, owned, coins, buyingId } = get();
      if (!uid || buyingId) return;
      if (owned[entry.id]) return; // already owned → success no-op

      const price = entry.price;
      // Pre-check on the cached balance for an instant, clear error…
      if (coins === null || coins < price) {
        set({
          opError: `Not enough coins — you have ${coins ?? 0}, this costs ${price}`,
        });
        return;
      }

      set({ buyingId: entry.id, opError: null });
      try {
        const token = await fbEnsureToken();
        if (!token || uidFromToken(token) !== uid) {
          throw new Error("Sign in again to buy.");
        }

        // (a) fresh read — never trust the cached balance
        const fresh = await wget<number>(`users/${uid}/coins`, token);
        const balance = typeof fresh === "number" ? fresh : 0;
        if (typeof fresh !== "number") {
          throw new Error("Couldn't read your balance — try again.");
        }
        if (balance < price) {
          set({
            coins: fresh,
            opError: `Not enough coins — you have ${balance}, this costs ${price}`,
          });
          return;
        }

        // (b) deduct
        if (!(await wput(`users/${uid}/coins`, token, balance - price))) {
          throw new Error("Purchase failed — no coins were taken.");
        }

        // (c) mark owned; on failure refund the OLD balance
        if (!(await wput(`users/${uid}/owned/${entry.id}`, token, Date.now()))) {
          await wput(`users/${uid}/coins`, token, balance);
          throw new Error("purchase failed, coins refunded — try again");
        }

        // (d) audit record — the item is owned now, so a hiccup here must
        // not roll the purchase back (it would hand out a free item).
        const pushKey = `${Date.now()}-${rand8()}`;
        await wput(`users/${uid}/purchases/${pushKey}`, token, {
          id: entry.id,
          price,
          at: Date.now(),
          balanceAfter: balance - price,
        });

        await get().refresh(true);
      } catch (err) {
        set({
          opError:
            err instanceof Error ? err.message : "Purchase failed — try again.",
        });
      } finally {
        set({ buyingId: null });
      }
    },

    refresh: async (full = true) => {
      const { uid } = get();
      if (!uid) return;
      const token = await fbEnsureToken();
      if (!token || uidFromToken(token) !== uid) return; // signed out mid-flight
      if (full) set({ loading: true });
      try {
        await loadWallet(uid, token, full);
      } finally {
        if (full) set({ loading: false });
      }
    },

    clearOpError: () => set({ opError: null }),
  };
});
