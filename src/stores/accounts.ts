// Accounts flow store (Accounts task §STATE) — accounts[], the active
// account, search / sort / view / step. Data persists to localStorage, the
// same way the app persists its other client-side state (announcement
// dismissals, Discord token, telemetry uid); no Rust command needed.
import { create } from "zustand";

export type AccountType = "local" | "microsoft";
export type SortKey = "dateAdded" | "name" | "lastPlayed";
export type SortDir = "asc" | "desc";
export type AccountsStep = "list" | "type" | "local";
export type AccountsView = "grid" | "list";

export interface AccountEntry {
  id: string;
  username: string;
  type: AccountType;
  /** linked to the user's Isolate Client online identity */
  linked: boolean;
  /** epoch ms of the last launch; null → "Never" */
  lastPlayedAt: number | null;
  skinHeadUrl?: string;
  /** epoch ms the entry was added (sort: Date Added) */
  createdAt: number;
}

const KEY = "isolate.accounts.v1";

interface Persisted {
  accounts: AccountEntry[];
  activeAccountId: string | null;
  seeded: boolean;
  sortKey: SortKey;
  sortDir: SortDir;
  view: AccountsView;
}

function load(): Persisted {
  const base: Persisted = {
    accounts: [],
    activeAccountId: null,
    seeded: false,
    sortKey: "dateAdded",
    sortDir: "asc",
    view: "grid",
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<Persisted>;
    return {
      accounts: Array.isArray(p.accounts) ? p.accounts : [],
      activeAccountId: p.activeAccountId ?? null,
      seeded: !!p.seeded,
      sortKey: p.sortKey ?? base.sortKey,
      sortDir: p.sortDir ?? base.sortDir,
      view: p.view ?? base.view,
    };
  } catch {
    return base;
  }
}

function save(s: Persisted) {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        accounts: s.accounts,
        activeAccountId: s.activeAccountId,
        seeded: s.seeded,
        sortKey: s.sortKey,
        sortDir: s.sortDir,
        view: s.view,
      }),
    );
  } catch {
    /* private mode / quota — state simply stays in memory */
  }
}

interface AccountsState extends Persisted {
  searchQuery: string;
  step: AccountsStep;
  /** one-shot step requested by a caller BEFORE the flow mounts (the hero
   *  "+" tile) — the mount effect would otherwise force Screen A */
  pendingStep: AccountsStep | null;
  setSearchQuery: (q: string) => void;
  setStep: (step: AccountsStep) => void;
  setPendingStep: (step: AccountsStep | null) => void;
  /** picking the same key flips the direction, a new key starts ascending */
  setSort: (k: SortKey) => void;
  toggleSortDir: () => void;
  setView: (v: AccountsView) => void;
  /** first run only: mirror the app's existing identity into the list */
  ensureSeeded: (
    seed: { username: string; type: AccountType }[],
    linked: boolean,
  ) => void;
  /** the Isolate session is one identity for the whole app — keep every
   *  card's Linked status in step with it */
  syncLinked: (linked: boolean) => void;
  /** a completed Microsoft sign-in lands here as a new card + active */
  upsertMicrosoft: (username: string, linked: boolean) => void;
  addAccount: (username: string, type: AccountType, linked: boolean) => AccountEntry;
  removeAccount: (id: string) => void;
  setActive: (id: string) => void;
}

const initial = load();

export const useAccounts = create<AccountsState>((set, get) => {
  /** apply a patch, then persist the persisted slice */
  const commit = (patch: Partial<Persisted>) => {
    set(patch as Partial<AccountsState>);
    save(get());
  };

  return {
    ...initial,
    searchQuery: "",
    step: "list",
    pendingStep: null,

    setSearchQuery: (searchQuery) => set({ searchQuery }),
    setStep: (step) => set({ step }),
    // plain set (not commit): a navigation intent, never persisted
    setPendingStep: (pendingStep) => set({ pendingStep }),

    setSort: (k) => {
      const st = get();
      if (st.sortKey === k) {
        commit({ sortDir: st.sortDir === "asc" ? "desc" : "asc" });
      } else {
        commit({ sortKey: k, sortDir: "asc" });
      }
    },
    toggleSortDir: () => {
      const st = get();
      commit({ sortDir: st.sortDir === "asc" ? "desc" : "asc" });
    },
    setView: (view) => commit({ view }),

    ensureSeeded: (seed, linked) => {
      const st = get();
      if (st.seeded || st.accounts.length > 0 || seed.length === 0) return;
      const accounts: AccountEntry[] = seed.map((s, i) => ({
        id: `seed-${i}-${s.type}`,
        username: s.username,
        type: s.type,
        linked,
        lastPlayedAt: null,
        // stable order: earliest seed first
        createdAt: Date.now() - (seed.length - i) * 1000,
      }));
      // the "real" identity (Microsoft) wins the active slot, mirroring the
      // titlebar's ms_account ?? offline_username precedence
      const active = accounts.find((a) => a.type === "microsoft") ?? accounts[0];
      commit({ accounts, activeAccountId: active?.id ?? null, seeded: true });
    },

    syncLinked: (linked) => {
      const st = get();
      if (st.accounts.length === 0) return;
      if (st.accounts.every((a) => a.linked === linked)) return;
      commit({ accounts: st.accounts.map((a) => ({ ...a, linked })) });
    },

    upsertMicrosoft: (username, linked) => {
      const st = get();
      const found = st.accounts.find(
        (a) => a.type === "microsoft" && a.username === username,
      );
      if (found) {
        if (found.linked !== linked) {
          commit({
            accounts: st.accounts.map((a) =>
              a.id === found.id ? { ...a, linked } : a,
            ),
          });
        }
        return;
      }
      const entry: AccountEntry = {
        id: `ms-${Date.now().toString(36)}`,
        username,
        type: "microsoft",
        linked,
        lastPlayedAt: null,
        createdAt: Date.now(),
      };
      // just signed in → this becomes the active account
      commit({ accounts: [...st.accounts, entry], activeAccountId: entry.id });
    },

    addAccount: (username, type, linked) => {
      const entry: AccountEntry = {
        id: `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        username,
        type,
        linked,
        lastPlayedAt: null,
        createdAt: Date.now(),
      };
      commit({ accounts: [...get().accounts, entry] });
      return entry;
    },

    removeAccount: (id) => {
      const st = get();
      const accounts = st.accounts.filter((a) => a.id !== id);
      const activeAccountId =
        st.activeAccountId === id ? (accounts[0]?.id ?? null) : st.activeAccountId;
      commit({ accounts, activeAccountId });
    },

    setActive: (id) => commit({ activeAccountId: id }),
  };
});
