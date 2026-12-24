// Real chat store — Firebase RTDB, the schema that already lives there:
//   friendships/<pairKey>  { a, b, at, invitedBy, status: PENDING|ACCEPTED }
//   friends/<uid>          { <otherUid>: <pairKey> }        (reverse index)
//   messages/<pairKey>     { <msgId>: { at, clientId, id, senderId, text } }
//   presence/isolate/<uid> { name, ts }                      (heartbeat)
//   users/<uid>            { name, email, username?, photo?, createdAt }
//   usernames/<lower-name> { uid, username }                 (unique claim)
//
// Identity = the Isolate (Gmail) sign-in session Rust owns — chat is gated
// on it: every user signs in with their Gmail to talk. Reads run under
// public rules; writes carry the session id token (?auth=). Verified: a
// normal user token gets 200 on presence/messages/friendships writes.
import { create } from "zustand";
import {
  fbEmail,
  fbEnsureToken,
  fbResetPassword,
  fbSignIn,
  fbSignUp,
  fbSignOut,
} from "../lib/firebase";
import { OWNER_EMAIL, OWNER_NAME, OWNER_PHOTO, OWNER_UID } from "../lib/owner";

const RTDB = "https://isolateclient-default-rtdb.firebaseio.com";
const POLL_MS = 5_000;
const HEARTBEAT_MS = 60_000;
const ONLINE_WINDOW_MS = 90_000;
const MSG_PAGE = 60;

export type ChatUser = {
  uid: string;
  name: string;
  email?: string;
  /** Isolate username (claimed unique via usernames/<lower>) — friend lookup key */
  username?: string;
  /** profile picture URL (HeadDB head render or any https/data URL) */
  photo?: string;
};

export type ChatFriend = {
  uid: string;
  pairKey: string;
  name: string;
  email?: string;
  username?: string;
  photo?: string;
  status: "ACCEPTED" | "PENDING_IN" | "PENDING_OUT";
  online: boolean;
};

export type ChatMsg = {
  id: string;
  senderId: string;
  text: string;
  at: number;
};

/** Deterministic conversation key — both sides must derive the same one. */
export function pairKeyOf(a: string, b: string): string {
  return [a, b].sort().join("_");
}

/** Minecraft-style username rules: 3–16 letters, digits, underscores. */
export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

/** Claim key — usernames are matched case-insensitively. */
export function normUsername(u: string): string {
  return u.trim().toLowerCase();
}

async function gget<T>(path: string): Promise<T | null | undefined> {
  try {
    const r = await fetch(`${RTDB}/${path}.json`);
    // undefined = the read FAILED (non-OK / network). null = genuinely
    // absent. Only a true absence may trigger create-on-missing writes —
    // a flaky read must never stamp createdAt over the real record.
    if (!r.ok) return undefined;
    const v = (await r.json()) as T;
    return v ?? null;
  } catch {
    return undefined;
  }
}

async function wsend(
  method: "PUT" | "PATCH" | "DELETE",
  path: string,
  token: string,
  body?: unknown,
): Promise<boolean> {
  try {
    const r = await fetch(
      `${RTDB}/${path}.json?auth=${encodeURIComponent(token)}`,
      {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    );
    return r.ok;
  } catch {
    return false;
  }
}

/** uid from the session id token (JWT `sub`) — the chat identity. */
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

type ChatState = {
  /** null until a session exists → the Chat page shows the sign-in card. */
  me: ChatUser | null;
  /** first load finished (distinguishes "checking" from "signed out") */
  ready: boolean;
  signingIn: boolean;
  signInError: string | null;
  friends: ChatFriend[];
  /** pairKey → messages, oldest→newest */
  messages: Record<string, ChatMsg[]>;
  activePair: string | null;
  /** every known user (for add-friend search) — fetched once per session */
  directory: ChatUser[];
  started: boolean;

  start: () => void;
  signIn: (email: string, password: string) => Promise<boolean>;
  /** Create an Isolate account + claim the username + write the profile row. */
  register: (
    email: string,
    password: string,
    username: string,
    name: string,
  ) => Promise<boolean>;
  /** Send Firebase's password-reset email (resolves for unknown addresses too). */
  resetPassword: (email: string) => Promise<boolean>;
  /** Claim/change the unique Isolate username (releases the old claim). */
  setUsername: (username: string) => Promise<boolean>;
  /** Set (or clear with null) the profile picture URL on my users row. */
  setPhoto: (photo: string | null) => Promise<boolean>;
  signOut: () => void;
  setActive: (pairKey: string | null) => void;
  send: (text: string) => Promise<boolean>;
  addFriend: (uid: string) => Promise<"ok" | "exists" | "err">;
  acceptRequest: (pairKey: string) => Promise<boolean>;
  declineRequest: (pairKey: string) => Promise<boolean>;
};

let tokenCache: string | null = null;
let timer: number | null = null;
let beatTimer: number | null = null;

export const useChat = create<ChatState>((set, get) => {
  /** Full refresh: session → friends → statuses → presence → open thread. */
  async function refresh(): Promise<void> {
    let token: string | null = null;
    try {
      token = await fbEnsureToken();
    } catch {
      token = null; // not running under Tauri / signed out
    }
    if (!token) {
      tokenCache = null;
      if (get().me !== null || !get().ready) {
        set({
          me: null,
          ready: true,
          friends: [],
          messages: {},
          directory: [],
          activePair: null,
        });
      }
      stopTimers();
      return;
    }
    tokenCache = token;
    const uid = uidFromToken(token);
    if (!uid) {
      set({ me: null, ready: true });
      stopTimers();
      return;
    }

    const email = fbEmail() ?? undefined;
    const emailName = email ? email.split("@")[0] : "player";

    // my profile row — created on first chat use so others can find me
    let mine = await gget<{
      name?: string;
      email?: string;
      username?: string;
      photo?: string;
    }>(`users/${uid}`);
    if (mine === undefined) {
      // The read failed (401/timeout/network). Fall back to local values
      // but do NOT PATCH — a flaky read must never rewrite the real row
      // (it used to stamp createdAt: now over the existing record).
      mine = { name: emailName, email };
    } else if (mine === null) {
      // Genuinely absent — first time this uid chats: create the row.
      mine = { name: emailName, email };
      await wsend("PATCH", `users/${uid}`, token, {
        name: emailName,
        email: email ?? null,
        createdAt: Date.now(),
      });
    }
    const me: ChatUser = {
      uid,
      name: mine.name || emailName,
      email: mine.email || email,
      username: mine.username,
      photo: mine.photo,
    };

    const [friendIdx, allPairs, presence, directory] = await Promise.all([
      gget<Record<string, string>>(`friends/${uid}`),
      gget<
        Record<
          string,
          { a: string; b: string; invitedBy?: string; status?: string }
        >
      >("friendships"),
      gget<Record<string, { name?: string; ts?: number }>>("presence/isolate"),
      gget<Record<string, { name?: string; email?: string; username?: string; photo?: string }>>(
        "users",
      ),
    ]);

    // directory for add-friend search (device rows are skipped — they are
    // keyed `d-…` and carry no email; my own row is not a friend candidate)
    const dir: ChatUser[] = [];
    if (directory) {
      for (const [k, v] of Object.entries(directory)) {
        if (k.startsWith("d-") || k === uid || !v) continue;
        dir.push({
          uid: k,
          name: v.name || k,
          email: v.email,
          username: v.username,
          photo: v.photo,
        });
      }
    }

    const now = Date.now();
    const isOnline = (u: string) => {
      const p = presence?.[u];
      return !!p?.ts && now - p.ts < ONLINE_WINDOW_MS;
    };

    const friends: ChatFriend[] = [];
    for (const [other, pairKey] of Object.entries(friendIdx ?? {})) {
      const rec = allPairs?.[pairKey];
      const prof = directory?.[other];
      friends.push({
        uid: other,
        pairKey,
        name: prof?.name || other.slice(0, 8),
        email: prof?.email,
        username: prof?.username,
        photo: prof?.photo,
        status: rec?.status === "PENDING" ? "PENDING_OUT" : "ACCEPTED",
        online: isOnline(other),
      });
    }
    // pending requests — direction comes from invitedBy, NOT from a/b:
    // pairKey sorts the uids, so the receiver is not always `b`.
    for (const [pairKey, rec] of Object.entries(allPairs ?? {})) {
      if (rec.status !== "PENDING") continue;
      if (rec.a !== uid && rec.b !== uid) continue;
      if (friends.some((f) => f.pairKey === pairKey)) continue;
      const iAmSender = rec.invitedBy === uid;
      const other = iAmSender ? (rec.a === uid ? rec.b : rec.a) : rec.a === uid ? rec.b : rec.a;
      const prof = directory?.[other];
      friends.push({
        uid: other,
        pairKey,
        name: prof?.name || other.slice(0, 8),
        email: prof?.email,
        username: prof?.username,
        photo: prof?.photo,
        status: iAmSender ? "PENDING_OUT" : "PENDING_IN",
        online: isOnline(other),
      });
    }
    // Pre-added Owner friend (EscapeXOG) — pushed fresh on every refresh so
    // it can never duplicate or drift. Login-gated by construction: the
    // signed-out path returned above, so this only runs once a session
    // exists ("wait for login, then add").
    if (!friends.some((f) => f.uid === OWNER_UID)) {
      friends.push({
        uid: OWNER_UID,
        pairKey: pairKeyOf(uid, OWNER_UID),
        name: OWNER_NAME,
        email: OWNER_EMAIL,
        photo: OWNER_PHOTO,
        status: "ACCEPTED",
        online: false,
      });
    }
    friends.sort((x, y) =>
      x.status === y.status
        ? x.name.localeCompare(y.name)
        : x.status === "ACCEPTED"
          ? -1
          : y.status === "ACCEPTED"
            ? 1
            : 0,
    );

    // threads to load: the open conversation + every accepted friend's
    // (capped — the Chats tab filters on messages.length > 0, so threads
    // must load without being opened first)
    const pairs = new Set<string>();
    const open = get().activePair;
    if (open) pairs.add(open);
    for (const f of friends) {
      if (f.status === "ACCEPTED") pairs.add(f.pairKey);
      if (pairs.size >= 20) break;
    }
    const entries = await Promise.all(
      [...pairs].map(async (p): Promise<[string, ChatMsg[]]> => {
        const raw = await gget<Record<string, ChatMsg>>(`messages/${p}`);
        const list = raw
          ? Object.values(raw)
              .filter((m) => m && typeof m.text === "string")
              .sort((x, y) => x.at - y.at)
              .slice(-MSG_PAGE)
          : [];
        return [p, list];
      }),
    );
    let messages = { ...get().messages };
    for (const [p, list] of entries) messages[p] = list;

    set({ me, ready: true, friends, directory: dir, messages });

    // presence heartbeat (own row; harmless if rules reject — online just
    // stays false for everyone)
    void wsend("PUT", `presence/isolate/${uid}`, token, {
      name: me.name,
      ts: Date.now(),
    });
  }

  function stopTimers(): void {
    if (timer !== null) window.clearInterval(timer);
    if (beatTimer !== null) window.clearInterval(beatTimer);
    timer = null;
    beatTimer = null;
  }

  function startTimers(): void {
    if (timer !== null) return;
    timer = window.setInterval(() => void refresh(), POLL_MS);
    beatTimer = window.setInterval(() => {
      const t = tokenCache;
      const me = get().me;
      if (t && me) {
        void wsend("PUT", `presence/isolate/${me.uid}`, t, {
          name: me.name,
          ts: Date.now(),
        });
      }
    }, HEARTBEAT_MS);
  }

  return {
    me: null,
    ready: false,
    signingIn: false,
    signInError: null,
    friends: [],
    messages: {},
    activePair: null,
    directory: [],
    started: false,

    start: () => {
      if (get().started) return;
      set({ started: true });
      void refresh().then(() => {
        if (get().me) startTimers();
      });
    },

    signIn: async (email, password) => {
      set({ signingIn: true, signInError: null });
      try {
        await fbSignIn(email.trim(), password);
        set({ signingIn: false, started: false });
        get().start();
        return true;
      } catch (e) {
        set({
          signingIn: false,
          signInError:
            e instanceof Error ? e.message : String(e ?? "Sign-in failed"),
        });
        return false;
      }
    },

    register: async (email, password, username, name) => {
      const u = username.trim();
      const n = name.trim();
      if (!USERNAME_RE.test(u)) {
        set({
          signInError:
            "Username must be 3–16 characters: letters, numbers, underscores.",
        });
        return false;
      }
      set({ signingIn: true, signInError: null });
      try {
        // claim the username first — never create an account for a taken name
        const key = normUsername(u);
        const taken = await gget<{ uid?: string }>(`usernames/${key}`);
        if (taken?.uid) {
          set({
            signingIn: false,
            signInError: "That username is already taken.",
          });
          return false;
        }
        await fbSignUp(email.trim(), password); // session now owned by Rust
        const token = await fbEnsureToken();
        const uid = token ? uidFromToken(token) : null;
        if (token && uid) {
          await wsend("PUT", `usernames/${key}`, token, {
            uid,
            username: u,
          });
          await wsend("PATCH", `users/${uid}`, token, {
            name: n || u,
            username: u,
            email: email.trim(),
            createdAt: Date.now(),
          });
        }
        set({ signingIn: false, started: false });
        get().start();
        return true;
      } catch (e) {
        set({
          signingIn: false,
          signInError:
            e instanceof Error ? e.message : String(e ?? "Sign-up failed"),
        });
        return false;
      }
    },

    resetPassword: async (email) => {
      set({ signingIn: true, signInError: null });
      try {
        await fbResetPassword(email.trim());
        set({ signingIn: false });
        return true;
      } catch (e) {
        set({
          signingIn: false,
          signInError:
            e instanceof Error
              ? e.message
              : String(e ?? "Couldn't send the reset email."),
        });
        return false;
      }
    },

    setUsername: async (username) => {
      const { me } = get();
      const u = username.trim();
      if (!me || !tokenCache) return false;
      if (!USERNAME_RE.test(u)) {
        set({
          signInError:
            "Username must be 3–16 characters: letters, numbers, underscores.",
        });
        return false;
      }
      const key = normUsername(u);
      const oldKey = me.username ? normUsername(me.username) : null;
      if (oldKey === key) return true; // unchanged
      const taken = await gget<{ uid?: string }>(`usernames/${key}`);
      if (taken?.uid && taken.uid !== me.uid) {
        set({ signInError: "That username is already taken." });
        return false;
      }
      const ok = await wsend("PUT", `usernames/${key}`, tokenCache, {
        uid: me.uid,
        username: u,
      });
      if (!ok) return false;
      // release the old claim (if any) so nobody is locked out of it
      if (oldKey && oldKey !== key) {
        await wsend("DELETE", `usernames/${oldKey}`, tokenCache);
      }
      await wsend("PATCH", `users/${me.uid}`, tokenCache, { username: u });
      set({ me: { ...me, username: u }, signInError: null });
      return true;
    },

    setPhoto: async (photo) => {
      const { me } = get();
      if (!me || !tokenCache) return false;
      const ok = await wsend("PATCH", `users/${me.uid}`, tokenCache, {
        photo: photo ?? null, // null removes the field
      });
      if (ok) {
        set({ me: { ...me, photo: photo ?? undefined } });
        void refresh(); // friends see the new picture on the next poll
      }
      return ok;
    },

    signOut: () => {
      // Drop the real session first (Rust-held tokens) — clearing local
      // state alone would bounce back signed-in on the next start().
      void fbSignOut().finally(() => {
        stopTimers();
        set({
          me: null,
          friends: [],
          messages: {},
          directory: [],
          activePair: null,
          started: false,
          ready: true,
        });
      });
    },

    setActive: (pairKey) => {
      set({ activePair: pairKey });
      void refresh(); // pull this thread immediately
    },

    send: async (text) => {
      const { me, activePair } = get();
      const t = text.trim();
      if (!me || !activePair || !t || !tokenCache) return false;
      const id = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const pair = activePair;

      // Land the bubble NOW. Waiting on the PUT before showing the message is
      // what made sending feel laggy — the composer already cleared, so the
      // list looked frozen until the round-trip came back.
      const land = (list: ChatMsg[]) =>
        set({ messages: { ...get().messages, [pair]: list } });
      const before = get().messages[pair] ?? [];
      land([...before, { id, senderId: me.uid, text: t, at: Date.now() }]);

      const ok = await wsend("PUT", `messages/${pair}/${id}`, tokenCache, {
        at: Date.now(),
        clientId:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : id,
        id,
        senderId: me.uid,
        text: t,
      });

      if (ok) {
        void refresh(); // reconcile with the server once it has the message
      } else {
        // roll the optimistic bubble back so a failed send leaves no ghost
        const cur = get().messages[pair] ?? [];
        land(cur.filter((m) => m.id !== id));
      }
      return ok;
    },

    addFriend: async (uid) => {
      const { me, directory, friends } = get();
      if (!me || !tokenCache || uid === me.uid) return "err";
      if (friends.some((f) => f.uid === uid)) return "exists";
      const [a, b] = [me.uid, uid].sort(); // same ordering as pairKeyOf
      const pairKey = `${a}_${b}`;
      const ok = await wsend("PUT", `friendships/${pairKey}`, tokenCache, {
        a,
        b,
        at: Date.now(),
        invitedBy: me.uid,
        status: "PENDING",
      });
      if (!ok) return "err";
      // surface it as an outgoing request right away
      const prof = directory.find((d) => d.uid === uid);
      set({
        friends: [
          ...get().friends,
          {
            uid,
            pairKey,
            name: prof?.name || uid.slice(0, 8),
            email: prof?.email,
            status: "PENDING_OUT",
            online: false,
          },
        ],
      });
      return "ok";
    },

    acceptRequest: async (pairKey) => {
      const { me, friends } = get();
      const req = friends.find((f) => f.pairKey === pairKey);
      if (!me || !req || !tokenCache) return false;
      const ok =
        (await wsend(
          "PATCH",
          `friendships/${pairKey}`,
          tokenCache,
          { status: "ACCEPTED" },
        )) &&
        (await wsend(
          "PATCH",
          `friends/${me.uid}`,
          tokenCache,
          { [req.uid]: pairKey },
        )) &&
        (await wsend(
          "PATCH",
          `friends/${req.uid}`,
          tokenCache,
          { [me.uid]: pairKey },
        ));
      if (ok) {
        set({
          friends: get().friends.map((f) =>
            f.pairKey === pairKey ? { ...f, status: "ACCEPTED" } : f,
          ),
        });
        void refresh();
      }
      return ok;
    },

    declineRequest: async (pairKey) => {
      const { me } = get();
      if (!me || !tokenCache) return false;
      const ok = await wsend(
        "DELETE",
        `friendships/${pairKey}`,
        tokenCache,
      );
      if (ok) {
        set({ friends: get().friends.filter((f) => f.pairKey !== pairKey) });
      }
      return ok;
    },
  };
});
