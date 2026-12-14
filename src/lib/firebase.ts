// Firebase Realtime Database + Auth over plain REST — no SDK.
//
// The logic lives in Rust (src-tauri/src/fb.rs): token persistence,
// refresh, JWT decoding, RTDB reads/writes and partner normalization all
// run on the backend. This module is the thin TS face of it, kept here so
// the eight consumer files keep their exact import surface.
//
// Two functions must stay synchronous — fbHasSession() and fbEmail() are
// called from render paths (useState, JSX) — so they read a module-level
// mirror that fbBoot() hydrates before the app leaves its startup card and
// that every auth mutation refreshes (see rust/RULES.md).

import { api, type FbState } from "./tauri";
import type { PartnerServer } from "./types";

// Built-in list shown while the database is unreachable (offline / rules).
export const FALLBACK_PARTNERS: PartnerServer[] = [
  { id: "bananasmp", name: "BananaSMP", ip: "play.bananasmp.net", players: 818, color: "#e4e4e7" },
  { id: "fatalmc", name: "FatalMC", ip: "play.fatalmc.org", players: 66, color: "#ffffff" },
  { id: "potionmc", name: "PotionMC", ip: "play.potionmc.net", players: 56, color: "#acacac" },
  { id: "bluemc", name: "BlueMC", ip: "play.bluemc.org", players: 305, color: "#6b6b6b" },
  { id: "oreomc", name: "OreoMC", ip: "oreo.gg", players: 37, color: "#acacac" },
];

// ---------------------------------------------------------------- mirror

let mirror: { hasSession: boolean; email: string | null; token: string | null } = {
  hasSession: false,
  email: null,
  token: null,
};

// The mirror is synchronous (render paths read it directly), so it isn't
// reactive on its own. Anything that must flip the moment the user signs
// in or out — e.g. the titlebar pill — subscribes here instead of polling.
const authListeners = new Set<() => void>();

/** Subscribe to sign-in/sign-out changes. Returns the unsubscribe fn. */
export function onAuthChange(cb: () => void): () => void {
  authListeners.add(cb);
  return () => {
    authListeners.delete(cb);
  };
}

function emitAuthChange(): void {
  for (const cb of authListeners) cb();
}

/** Copy a Rust FbState into the sync mirror and hand it back for chaining. */
function apply(s: FbState): FbState {
  const changed =
    mirror.hasSession !== s.hasSession || mirror.email !== s.email;
  mirror = { hasSession: s.hasSession, email: s.email, token: s.token };
  if (changed) emitAuthChange();
  return s;
}

/**
 * Load the session Rust holds on disk into the sync mirror. Called from
 * the store's boot() *before* `booted = true`, so every component that
 * reads fbHasSession()/fbEmail() during its first render sees real state.
 */
export async function fbBoot(): Promise<void> {
  let legacy: string | null = null;
  try {
    legacy = localStorage.getItem("isolate.fb.refresh");
  } catch {
    /* storage unavailable */
  }
  const s = await api.fbBoot(legacy); // throws → leave storage alone
  apply(s);
  // One-time migration: Rust owns the tokens now. Clearing also stops a
  // later sign-out from being resurrected by a stale refresh token.
  try {
    localStorage.removeItem("isolate.fb.token");
    localStorage.removeItem("isolate.fb.refresh");
    localStorage.removeItem("isolate.fb.exp");
  } catch {
    /* ignore */
  }
}

/** True when a live session exists or can be refreshed. */
export function fbHasSession(): boolean {
  return mirror.hasSession;
}

/** Current account email, decoded from the stored id token. */
export function fbEmail(): string | null {
  return mirror.email;
}

/**
 * Firebase Auth uid (JWT `sub`) — the key the wallet and the Fabric mod use
 * for `users/<uid>/coins`. This is NOT the telemetry device id (`d-…`), which
 * is why the admin panel needs it separately when granting coins.
 */
export function fbUid(): string | null {
  return uidFromToken(mirror.token);
}

/** Decode the Auth uid out of a Firebase id token. */
export function uidFromToken(t: string | null | undefined): string | null {
  if (!t) return null;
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

// ---------------------------------------------------------------- auth

/** Current id token, refreshing it first when expired. */
export async function fbEnsureToken(): Promise<string | null> {
  try {
    return apply(await api.fbEnsureToken()).token;
  } catch {
    return null;
  }
}

/** Create a player account (email + password). Signs the session in on success. */
export async function fbSignUp(email: string, password: string): Promise<void> {
  apply(await api.fbSignUp(email, password));
}

/** Email + password sign-in (players and admin). */
export async function fbSignIn(email: string, password: string): Promise<void> {
  apply(await api.fbSignIn(email, password));
}

/**
 * Send Firebase's password-reset email. Resolves for unknown addresses too
 * (Rust answers those like success so we never leak which emails exist).
 */
export async function fbResetPassword(email: string): Promise<void> {
  await api.fbResetPassword(email.trim());
}

export async function fbSignOut(): Promise<void> {
  try {
    apply(await api.fbSignOut());
  } catch {
    // Backend unreachable — still drop the session locally so the UI is
    // consistent; a later boot re-reads whatever Rust has on disk.
    if (mirror.hasSession || mirror.email) {
      mirror = { hasSession: false, email: null, token: null };
      emitAuthChange();
    }
  }
}

/**
 * Adopt the Fabric mod's session file
 * (config/isolateclientcore/firebase-session.json) so one sign-in covers
 * launcher + game. Best-effort: a missing or mismatched file is never an
 * error — the caller just signs in normally instead.
 */
export async function fbAdoptModSession(): Promise<boolean> {
  try {
    const s = await api.fbModSessionAdopt();
    apply(s);
    return s.hasSession;
  } catch {
    return false;
  }
}

/** Publish our session into every installed instance so the mod inherits it. */
export async function fbPublishModSession(): Promise<void> {
  try {
    await api.fbModSessionPublish();
  } catch {
    /* best-effort — the game can always sign in on its own */
  }
}

/** Remove our session from every instance's mod config (complete sign-out). */
export async function fbClearModSession(): Promise<void> {
  try {
    await api.fbModSessionClear();
  } catch {
    /* best-effort */
  }
}

// ---------------------------------------------------------------- partners

/** `null` = unreachable (caller keeps the fallback list). */
export async function fbFetchPartners(): Promise<PartnerServer[] | null> {
  // Coalesce: a slow request already in flight means "no answer yet".
  if (fetching) return null;
  fetching = true;
  try {
    return (await api.fbFetchPartners()) as PartnerServer[] | null;
  } catch {
    return null;
  } finally {
    fetching = false;
  }
}
let fetching = false;

/** RTDB keys may not contain # . $ [ ] / */
export async function slugId(name: string): Promise<string> {
  return api.slugId(name);
}

export async function fbSavePartner(p: PartnerServer): Promise<void> {
  await api.fbSavePartner(p);
}

export async function fbDeletePartner(id: string): Promise<void> {
  await api.fbDeletePartner(id);
}

// ---------- admin actions (admin only) ----------

/** Permanently delete a user row (telemetry + mirrors + ban record). */
export async function fbDeleteUser(uid: string): Promise<void> {
  await api.fbDeleteUser(uid);
}

export interface AdminLogEntry {
  at: number;
  action: string; // ban | unban | delete_user | add_admin | remove_admin | config_save
  target: string;
  by: string;
  detail?: string;
}

/** Append one entry to `admin_log` (newest first on read). */
export async function fbLogAdminAction(entry: Omit<AdminLogEntry, "at">): Promise<void> {
  await api.fbLogAdminAction(entry);
}

/** Last 200 admin actions, newest first. Empty list when unreachable. */
export async function fbFetchAdminLog(): Promise<AdminLogEntry[]> {
  try {
    return (await api.fbFetchAdminLog()) as AdminLogEntry[];
  } catch {
    return [];
  }
}

// ---------- solute ranks (written by website /api/verify after Razorpay) ----------
export interface RankInfo {
  plan: string; // solute-plus | solute-pro | solute-elite | solute-ultra
  active: boolean;
  email?: string;
  payment_id?: string;
  order_id?: string;
  since?: string;
}

/** Same slug rule as site/api/verify.js — must stay in sync. */
export async function rankSlug(email: string): Promise<string> {
  return api.rankSlug(email);
}

/**
 * Read the paid rank the website wrote after Razorpay verification.
 * Public RTDB read (rules allow it) — no auth needed. Null = free/no rank.
 */
export async function fbFetchRank(email: string): Promise<RankInfo | null> {
  if (!email) return null;
  try {
    return (await api.fbFetchRank(email)) as RankInfo | null;
  } catch {
    return null;
  }
}

/**
 * Display label matching site/public/plans data-label values.
 *
 * Stays in TypeScript on purpose: it is a pure five-case lookup rendered
 * directly inside JSX (Accounts.tsx), where an await is not possible.
 */
export function rankLabel(plan: string): string {
  switch (plan) {
    case "solute-plus": return "Solute+ · ₹191/mo";
    case "solute-pro": return "Solute Pro · ₹299/mo";
    case "solute-elite": return "Solute Elite · ₹599/mo";
    case "solute-ultra": return "Solute Ultra · ₹999/mo";
    default: return plan;
  }
}

// ---------- identity helpers ----------

/** True when the signed-in account is a known admin (seed email or `admins` list). */
export async function fbIsAdmin(): Promise<boolean> {
  try {
    return await api.fbIsAdmin();
  } catch {
    return false;
  }
}

// ---------- launcher config (public read; admin write) ----------

export async function fbFetchConfig(): Promise<Record<string, unknown> | null> {
  try {
    return (await api.fbFetchConfig()) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

export async function fbSaveConfig(cfg: Record<string, unknown>): Promise<void> {
  await api.fbSaveConfig(cfg);
}

// ---------- users / telemetry ----------

export type UserMap = Record<string, Record<string, unknown>>;

export async function fbFetchUsers(): Promise<UserMap | null> {
  try {
    return (await api.fbFetchUsers()) as UserMap | null;
  } catch {
    return null;
  }
}

/**
 * Merge-patch the current device's user row (upsert). Keyed by a stable
 * device id; only ever called from this client with its own data.
 */
export async function fbUpsertUser(uid: string, patch: Record<string, unknown>): Promise<void> {
  // PATCH (merge), never PUT — a replace would wipe sibling keys like
  // ely_account / discord / banned* that other flows write to this row.
  await api.fbUpsertUser(uid, patch);
}

export async function fbFetchUser(uid: string): Promise<Record<string, unknown> | null> {
  try {
    return (await api.fbFetchUser(uid)) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/** Read one conversation for the admin panel: `messages/<pairKey>` → { msgId: row }. */
export async function fbFetchChat(pair: string): Promise<Record<string, Record<string, unknown>> | null> {
  try {
    return (await api.fbFetchChat(pair)) as Record<string, Record<string, unknown>> | null;
  } catch {
    return null;
  }
}

/** Every friendship row — admin panel uses it to locate a user's conversations. */
export async function fbFetchFriendships(): Promise<Record<string, Record<string, unknown>> | null> {
  try {
    return (await api.fbFetchFriendships()) as Record<string, Record<string, unknown>> | null;
  } catch {
    return null;
  }
}

// ---------- moderation (admin only) ----------

export interface BanPatch {
  banned?: boolean;
  banned_reason?: string;
  banned_until?: number | null;
  banned_by?: string;
  banned_photo?: string;
  banned_video?: string;
  banned_at?: number;
}

export async function fbSetBan(uid: string, patch: BanPatch): Promise<void> {
  // PATCH — banning must not erase hw/events/ely_account on the user row.
  await api.fbSetBan(uid, patch);
}

// ---------- admins list (admin only) ----------

export async function fbFetchAdminEmails(): Promise<string[]> {
  try {
    return await api.fbFetchAdminEmails();
  } catch {
    return [];
  }
}

export async function fbAddAdmin(email: string): Promise<void> {
  await api.fbAddAdmin(email);
}

export async function fbRemoveAdmin(email: string): Promise<void> {
  await api.fbRemoveAdmin(email);
}

// ---------- auth-provider mirrors (public, own device) ----------

export async function fbMirrorEly(uid: string, data: Record<string, unknown>): Promise<void> {
  await api.fbMirrorEly(uid, data);
}

export async function fbMirrorDiscord(uid: string, data: Record<string, unknown>): Promise<void> {
  await api.fbMirrorDiscord(uid, data);
}

/** SHA-256 hex of a string. Used for the password hash mirror. */
export async function sha256Hex(input: string): Promise<string> {
  return api.sha256Hex(input);
}
