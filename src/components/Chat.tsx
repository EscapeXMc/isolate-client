import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../stores/app";
import { useChat } from "../stores/chat";
import { OWNER_UID } from "../lib/owner";
import IsolateLogo from "./IsolateLogo";
import { HeaderRow, PageShell, SearchField } from "./PageShell";
import { fetchCategories, fetchHeads, headImage, type Head } from "../lib/heads";
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  Image as ImageIcon,
  Inbox,
  LogOut,
  MessageSquare,
  MessagesSquare,
  MoreVertical,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Search,
  Send,
  Smile,
  Users,
  X,
} from "lucide-react";

/* ------------------------------------------------------------------ *
 * Friends / messages come from the real chat store (stores/chat.ts):
 * Firebase RTDB behind an Isolate (Gmail) sign-in gate — every user
 * signs in with their Gmail to talk. Layout is still per spec §2–3.
 * ------------------------------------------------------------------ */

type Role = "admin" | "mod" | "dev" | "owner";

type ChatAction = { label: string; icon?: "discord"; url: string };

type ChatMessage = {
  id: string;
  senderId: string;
  senderName: string;
  senderTag?: string;
  text: string; // "\n\n" = paragraph break
  createdAt: string; // ISO
  actions?: ChatAction[];
  /** Spec §3.6: the welcome bubble pins its avatar to the bubble bottom. */
  avatarBottom?: boolean;
};

type Friend = {
  id: string;
  name: string;
  role?: Role;
  online: boolean;
  playing?: string; // "1.21.11"
  messages: ChatMessage[];
  /** RTDB conversation key (real store rows only). */
  pairKey?: string;
  /** Isolate username + profile picture (real store rows only). */
  username?: string;
  photo?: string;
  /** Replaces the Online/Offline line (the pre-added Owner shows its email). */
  subtitle?: string;
};

/* ---------------- helpers ---------------- */

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

const dayKey = (iso: string) => iso.slice(0, 10);

/** Spec §3.6: same sender within 5 minutes = one visual group. */
function isGrouped(prev: ChatMessage | undefined, cur: ChatMessage): boolean {
  if (!prev || prev.senderId !== cur.senderId) return false;
  return (
    new Date(cur.createdAt).getTime() - new Date(prev.createdAt).getTime() <
    5 * 60_000
  );
}

/* ---------------- pixel head avatar ---------------- */

/**
 * Deterministic 8×8 "skin" face rendered as SVG — stands in for a real
 * player head without any network fetch (offline-safe like pfIcon).
 * When `photo` is set (profile picture from the HeadDB library or any
 * https/data URL), the real image wins and the generated face is only a
 * fallback while it loads.
 */
export function HeadAvatar({
  name,
  size,
  online,
  photo,
}: {
  name: string;
  size: number;
  online?: boolean;
  photo?: string;
}) {
  const [errUrl, setErrUrl] = useState<string | null>(null);
  const showPhoto = !!photo && photo !== errUrl;
  // hash the name → stable palette + pattern per friend
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  const skin = `hsl(${hue} 34% 46%)`;
  const skinDark = `hsl(${hue} 34% 34%)`;
  const hair = `hsl(${hue} 40% 22%)`;
  const eye = "#10131a";

  const cells: JSX.Element[] = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let fill = skin;
      if (y < 2) fill = hair; // hair band
      else if (y === 2 && (x === 0 || x === 7)) fill = hair; // sideburns
      else if (y === 3 && (x === 2 || x === 5)) fill = eye; // eyes
      else if (y === 5 && x >= 3 && x <= 4) fill = skinDark; // mouth
      else if ((x * 7 + y * 13 + h) % 11 === 0) fill = skinDark; // texture
      cells.push(
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={fill} />,
      );
    }
  }

  return (
    <span className="sx-av" style={{ width: size, height: size }}>
      {showPhoto ? (
        <img
          src={photo}
          alt=""
          width={size}
          height={size}
          className="sx-av-img"
          onError={() => setErrUrl(photo ?? null)}
        />
      ) : (
        <svg viewBox="0 0 8 8" width={size} height={size} aria-hidden>
          {cells}
        </svg>
      )}
      {online !== undefined && (
        <i className={`sx-av-dot${online ? " on" : ""}`} aria-hidden />
      )}
    </span>
  );
}

/* ---------------- role badge ---------------- */

export function RoleBadge({ role }: { role: Role }) {
  const label =
    role === "admin"
      ? "Admin"
      : role === "mod"
        ? "Mod"
        : role === "owner"
          ? "Owner"
          : "Dev";
  return (
    <span className={`sx-role ${role}`}>
      <IsolateLogo size={11} color="currentColor" />
      {label}
    </span>
  );
}

/* ---------------- chat tabs (spec §2.1) ---------------- */

type Tab = "friends" | "chats" | "requests";

function ChatTabs({
  tab,
  setTab,
  requestCount,
  onAdd,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  requestCount: number;
  onAdd: () => void;
}) {
  return (
    <div className="sx-tabs" role="tablist">
      <button
        role="tab"
        aria-selected={tab === "friends"}
        className={`sx-tab${tab === "friends" ? " on" : ""}`}
        onClick={() => setTab("friends")}
      >
        <Users size={15} className="ic teal" aria-hidden />
        Friends
      </button>
      <button
        role="tab"
        aria-selected={tab === "chats"}
        className={`sx-tab${tab === "chats" ? " on" : ""}`}
        onClick={() => setTab("chats")}
      >
        <MessageSquare size={15} className="ic blue" aria-hidden />
        Chats
      </button>
      <button
        role="tab"
        aria-selected={tab === "requests"}
        className={`sx-tab${tab === "requests" ? " on" : ""}`}
        onClick={() => setTab("requests")}
      >
        <Inbox size={15} className="ic teal" aria-hidden />
        Requests
        {requestCount > 0 && <span className="sx-tab-badge">{requestCount}</span>}
      </button>
      <span className="sx-v" aria-hidden />
      <button className="sx-tab-add" title="Add friend" onClick={onAdd}>
        <Plus size={18} aria-hidden />
      </button>
    </div>
  );
}

/* ---------------- friend row (spec §2.3) ---------------- */

function FriendRow({
  friend,
  active,
  onSelect,
  onKebab,
}: {
  friend: Friend;
  active: boolean;
  onSelect: () => void;
  onKebab: (e: React.MouseEvent) => void;
}) {
  const status =
    friend.subtitle ??
    (friend.online
      ? friend.playing
        ? `Playing ${friend.playing}`
        : "Online"
      : "Offline");

  return (
    <div
      className={`sx-frow${active ? " sel" : ""}`}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onSelect()}
    >
      <HeadAvatar
        name={friend.name}
        size={36}
        online={friend.online}
        photo={friend.photo}
      />
      <div className="sx-frow-meta">
        <div className="sx-frow-top">
          <span className="sx-frow-name">{friend.name}</span>
          {friend.role && <RoleBadge role={friend.role} />}
        </div>
        <span className="sx-frow-status">{status}</span>
      </div>
      <button
        className="sx-kebab"
        title="Friend options"
        aria-label={`Options for ${friend.name}`}
        onClick={onKebab}
      >
        <MoreVertical size={15} aria-hidden />
      </button>
    </div>
  );
}

/* ---------------- message bubble (spec §3.6) ---------------- */

function MessageBubble({
  msg,
  first,
  own,
  onAction,
  senderPhoto,
  ownPhoto,
  live,
}: {
  msg: ChatMessage;
  first: boolean;
  own: boolean;
  onAction: (a: ChatAction) => void;
  /** profile picture of the friend who sent it (received bubbles) */
  senderPhoto?: string;
  /** my profile picture (own bubbles) */
  ownPhoto?: string;
  /** true when this message arrived while the convo was open → entrance motion */
  live?: boolean;
}) {
  const paras = msg.text.split("\n\n");
  const anim = live ? " anim" : "";

  const body = (
    <div className={`sx-bub${own ? " own" : ""}`}>
      {first && !own && <div className="sx-bub-name">{msg.senderName}</div>}
      {first && own && (
        <div className="sx-bub-name">
          {msg.senderName}
          {msg.senderTag && <em className="sx-bub-tag">{msg.senderTag}</em>}
        </div>
      )}
      <div className="sx-bub-text">
        {paras.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
      {msg.actions && (
        <div className="sx-bub-acts">
          {msg.actions.map((a) => (
            <button
              key={a.label}
              className="sx-discord-btn"
              onClick={() => onAction(a)}
            >
              {a.icon === "discord" && <DiscordGlyph size={18} />}
              {a.label}
            </button>
          ))}
          <span className="sx-bub-time">{fmtTime(msg.createdAt)}</span>
        </div>
      )}
      {!msg.actions && (
        <span className="sx-bub-time">{fmtTime(msg.createdAt)}</span>
      )}
    </div>
  );

  if (!first) {
    // grouped continuation: no name/avatar, same outer edge
    return <div className={`sx-msg${own ? " own" : ""} cont${anim}`}>{body}</div>;
  }

  return (
    <div
      className={`sx-msg${own ? " own" : ""}${msg.avatarBottom ? " av-bottom" : ""}${anim}`}
    >
      {!own && (
        <HeadAvatar name={msg.senderName} size={28} photo={senderPhoto} />
      )}
      {body}
      {own && <HeadAvatar name={msg.senderName} size={28} photo={ownPhoto} />}
    </div>
  );
}

/** Discord mark (approximation of the brand glyph, monochrome). */
function DiscordGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
    >
      <path d="M20.3 4.9A17.6 17.6 0 0 0 16 3.6l-.2.4a16.3 16.3 0 0 1 3.8 1.9c-3.7-1.8-8.5-1.8-12.2 0A16.3 16.3 0 0 1 11.2 4l-.2-.4a17.6 17.6 0 0 0-4.3 1.3C4.2 8.7 3.5 12.4 3.8 16a17.7 17.7 0 0 0 5.4 2.7l.7-1.2a11.5 11.5 0 0 1-1.8-.9l.4-.3c3.5 1.6 7.3 1.6 10.8 0l.4.3c-.6.4-1.2.7-1.8.9l.7 1.2a17.7 17.7 0 0 0 5.4-2.7c.4-4.2-.7-7.9-3.7-11.1ZM9.3 13.8c-1 0-1.9-1-1.9-2.1 0-1.2.8-2.1 1.9-2.1s1.9 1 1.9 2.1c0 1.2-.9 2.1-1.9 2.1Zm5.4 0c-1 0-1.9-1-1.9-2.1 0-1.2.9-2.1 1.9-2.1s1.9 1 1.9 2.1c0 1.2-.9 2.1-1.9 2.1Z" />
    </svg>
  );
}

/* ---------------- composer (spec §3.7) ---------------- */

function Composer({
  friendName,
  meName,
  mePhoto,
  onSend,
}: {
  friendName: string;
  meName: string;
  mePhoto?: string;
  onSend: (text: string) => Promise<unknown> | void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);

  // auto-grow with content, cap at ~120px then scroll
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);

  async function send() {
    const t = text.trim();
    if (!t || sending) return;
    // Clear first — the field must never wait on the network. The store lands
    // the bubble optimistically, so the list stays in step with the composer.
    setText("");
    ta.current?.focus();
    setSending(true);
    try {
      await onSend(t);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="sx-composer">
      <HeadAvatar name={meName} size={24} photo={mePhoto} />
      <textarea
        ref={ta}
        rows={1}
        value={text}
        placeholder={`Type a message to send to ${friendName}…`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div className="sx-composer-tools">
        <button title="Attach file" className="sx-tool">
          <Paperclip size={17} aria-hidden />
        </button>
        <button title="Attach picture" className="sx-tool">
          <ImageIcon size={17} aria-hidden />
        </button>
        <button title="Emoji" className="sx-tool">
          <Smile size={17} aria-hidden />
        </button>
        <button
          className={`sx-send${sending ? " busy" : ""}`}
          disabled={!text.trim() || sending}
          onClick={() => void send()}
        >
          <Send size={15} aria-hidden />
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}

/* ---------------- conversation (spec §3.3–3.6) ---------------- */

function Conversation({
  friend,
  meName,
  meId,
  mePhoto,
  onSend,
}: {
  friend: Friend;
  meName: string;
  meId: string;
  mePhoto?: string;
  onSend: (text: string) => Promise<unknown> | void;
}) {
  const [fav, setFav] = useState(false);
  const [pinned, setPinned] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  // Messages composed while this conversation is open animate in; everything
  // older is history hydrated from the server and must land silently.
  const openedFor = useRef("");
  const openedAt = useRef(0);
  if (openedFor.current !== friend.id) {
    openedFor.current = friend.id;
    openedAt.current = Date.now();
  }
  const isLive = (m: ChatMessage) =>
    new Date(m.createdAt).getTime() >= openedAt.current - 1500;

  // pin the scroll to the newest message on open / new message
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [friend.id, friend.messages.length]);

  const status =
    friend.subtitle ??
    (friend.online
      ? friend.playing
        ? `Playing ${friend.playing}`
        : "Online"
      : "Offline");

  // build day-separated render list
  const days: { key: string; msgs: ChatMessage[] }[] = [];
  for (const m of friend.messages) {
    const k = dayKey(m.createdAt);
    const last = days[days.length - 1];
    if (last && last.key === k) last.msgs.push(m);
    else days.push({ key: k, msgs: [m] });
  }

  return (
    <>
      <div className="sx-convo-head">
        <HeadAvatar
          name={friend.name}
          size={40}
          online={friend.online}
          photo={friend.photo}
        />
        <div className="sx-convo-meta">
          <div className="sx-convo-top">
            <span className="sx-convo-name">{friend.name}</span>
            {friend.role && <RoleBadge role={friend.role} />}
          </div>
          <span className="sx-convo-status">{status}</span>
        </div>
        <div className="sx-convo-tools">
          <button
            className={`sx-iconbtn${fav ? " on" : ""}`}
            title={fav ? "Unfavorite" : "Favorite friend"}
            onClick={() => setFav((v) => !v)}
          >
            <Heart size={16} fill={fav ? "currentColor" : "none"} aria-hidden />
          </button>
          <button
            className={`sx-iconbtn${pinned ? " on" : ""}`}
            title={pinned ? "Unpin conversation" : "Pin conversation"}
            onClick={() => setPinned((v) => !v)}
          >
            <Pin size={16} fill={pinned ? "currentColor" : "none"} aria-hidden />
          </button>
        </div>
      </div>

      <div className="sx-msgs" ref={scroller}>
        {days.map((d) => (
          <div key={d.key}>
            <div className="sx-daysep">
              <span>{fmtDay(d.msgs[0].createdAt)}</span>
            </div>
            {d.msgs.map((m, i) => (
              <MessageBubble
                key={m.id}
                msg={m}
                first={!isGrouped(d.msgs[i - 1], m)}
                own={m.senderId === meId}
                senderPhoto={friend.photo}
                ownPhoto={mePhoto}
                live={isLive(m)}
                onAction={(a) => window.open(a.url, "_blank", "noopener")}
              />
            ))}
          </div>
        ))}
      </div>

      <Composer
        friendName={friend.name}
        meName={meName}
        mePhoto={mePhoto}
        onSend={(t) =>
          onSend(t)
        }
      />
    </>
  );
}

/* ---------------- add-friend modal ---------------- */

function AddFriendModal({
  close,
  onAdd,
}: {
  close: () => void;
  onAdd: (name: string) => void;
}) {
  const [name, setName] = useState("");
  return (
    <div className="overlay" onClick={close}>
      <div className="modal" style={{ maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>Add friend</h2>
          <button className="iconbtn" onClick={close} aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </header>
        <div className="body">
          <label className="field">
            <span>Username or email</span>
            <input
              type="text"
              value={name}
              placeholder="username, name or email"
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim()) {
                  onAdd(name.trim());
                }
              }}
            />
          </label>
          <div className="hint">
            Find them by Isolate username or email — they'll get a friend
            request as soon as you send it.
          </div>
        </div>
        <footer>
          <button className="btn ghost" onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!name.trim()}
            onClick={() => onAdd(name.trim())}
          >
            Send request
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ---------------- auth gate: login / register / reset ---------------- */

type AuthTab = "login" | "register" | "reset";

function AuthCard() {
  const signIn = useChat((s) => s.signIn);
  const register = useChat((s) => s.register);
  const resetPassword = useChat((s) => s.resetPassword);
  const signingIn = useChat((s) => s.signingIn);
  const signInError = useChat((s) => s.signInError);

  const [tab, setTab] = useState<AuthTab>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  const busy = signingIn;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setLocalErr(null);
    if (tab === "login") {
      if (email.trim() && password) void signIn(email.trim(), password);
      return;
    }
    if (tab === "register") {
      if (!email.trim() || !password || !username.trim() || !name.trim()) {
        setLocalErr("Fill in every field.");
        return;
      }
      if (password.length < 6) {
        setLocalErr("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirm) {
        setLocalErr("Passwords don't match.");
        return;
      }
      void register(email.trim(), password, username, name);
      return;
    }
    // reset
    if (!email.trim()) {
      setLocalErr("Enter your email address.");
      return;
    }
    void resetPassword(email.trim()).then((ok) => {
      if (ok) setResetSent(true);
    });
  }

  const err = localErr ?? signInError;

  return (
    <form className="sx-signin" onSubmit={submit}>
      <IsolateLogo size={44} color="var(--accent)" />
      <h2>
        {tab === "login"
          ? "Sign in to chat"
          : tab === "register"
            ? "Create your account"
            : "Reset password"}
      </h2>
      <p>
        {tab === "reset"
          ? "We'll email you a link to set a new password."
          : "Chat is for Isolate members — sign in with your Gmail to talk with friends."}
      </p>

      <div className="sx-auth-tabs" role="tablist">
        {(
          [
            ["login", "Sign in"],
            ["register", "Register"],
            ["reset", "Reset"],
          ] as [AuthTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`sx-auth-tab${tab === id ? " on" : ""}`}
            onClick={() => {
              setTab(id);
              setLocalErr(null);
              setResetSent(false);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "reset" && resetSent ? (
        <div className="sx-signin-ok">
          If that address has an Isolate account, a reset email is on its way.
          Check your inbox.
        </div>
      ) : (
        <>
          <label className="sx-signin-field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              placeholder="you@gmail.com"
              autoFocus={tab !== "reset"}
              autoComplete="email"
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          {tab !== "reset" && (
            <label className="sx-signin-field">
              <span>Password</span>
              <input
                type="password"
                value={password}
                placeholder="••••••••"
                autoFocus={tab === "login"}
                autoComplete={
                  tab === "login" ? "current-password" : "new-password"
                }
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}

          {tab === "register" && (
            <>
              <label className="sx-signin-field">
                <span>Confirm password</span>
                <input
                  type="password"
                  value={confirm}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
              <label className="sx-signin-field">
                <span>Username</span>
                <input
                  type="text"
                  value={username}
                  placeholder="your_isolate_name"
                  autoComplete="username"
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
              <label className="sx-signin-field">
                <span>Name</span>
                <input
                  type="text"
                  value={name}
                  placeholder="What should friends call you?"
                  autoComplete="name"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            </>
          )}

          {err && <div className="sx-signin-err">{err}</div>}

          <button
            type="submit"
            className="sx-signin-btn"
            disabled={
              busy ||
              !email.trim() ||
              (tab === "login" && !password) ||
              (tab === "register" &&
                (!password || !confirm || !username.trim() || !name.trim()))
            }
          >
            {busy
              ? tab === "reset"
                ? "Sending…"
                : tab === "register"
                  ? "Creating account…"
                  : "Signing in…"
              : tab === "login"
                ? "Sign in"
                : tab === "register"
                  ? "Create account"
                  : "Send reset link"}
          </button>
        </>
      )}

      <span className="sx-signin-hint">
        {tab === "login"
          ? "Use the same email you sign in to Isolate Client with."
          : tab === "register"
            ? "3–16 characters: letters, numbers, underscores."
            : "The reset email comes from Firebase."}
      </span>
    </form>
  );
}

/* ---------------- profile picture picker (HeadDB — 86k+ heads) ---------------- */

function AvatarPicker({
  close,
  current,
  onPick,
}: {
  close: () => void;
  current?: string;
  onPick: (url: string) => void;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [cats, setCats] = useState<{ slug: string; name: string; headCount: number }[]>([]);
  const [heads, setHeads] = useState<Head[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // categories once
  useEffect(() => {
    let alive = true;
    fetchCategories()
      .then((c) => alive && setCats(c))
      .catch(() => {/* non-fatal — search still works */});
    return () => {
      alive = false;
    };
  }, []);

  // heads per query/category/page (debounced)
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr(null);
    const t = window.setTimeout(() => {
      fetchHeads({ q: q.trim() || undefined, category: cat ?? undefined, page })
        .then((p) => {
          if (!alive) return;
          setHeads(p.items);
          setTotalPages(p.totalPages);
          setLoading(false);
        })
        .catch(() => {
          if (!alive) return;
          setErr("Couldn't reach the head library — try again.");
          setLoading(false);
        });
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q, cat, page]);

  return (
    <div className="overlay" onClick={close}>
      <div className="modal sx-picker" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>Choose a profile picture</h2>
          <button className="iconbtn" onClick={close} aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </header>
        <div className="body">
          <div className="sx-picker-search">
            <Search size={15} aria-hidden />
            <input
              type="text"
              value={q}
              placeholder="Search 86,000+ heads…"
              autoFocus
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
          {cats.length > 0 && (
            <div className="sx-picker-cats">
              <button
                className={`sx-picker-cat${cat === null ? " on" : ""}`}
                onClick={() => {
                  setCat(null);
                  setPage(1);
                }}
              >
                All
              </button>
              {cats.map((c) => (
                <button
                  key={c.slug}
                  className={`sx-picker-cat${cat === c.slug ? " on" : ""}`}
                  onClick={() => {
                    setCat(c.slug);
                    setPage(1);
                  }}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          {err && <div className="sx-signin-err">{err}</div>}
          <div className="sx-picker-grid">
            {heads.map((h) => (
              <button
                key={h.id}
                className={`sx-picker-head${current === headImage(h.id, 128) ? " on" : ""}`}
                title={h.name}
                onClick={() => {
                  onPick(headImage(h.id, 128));
                  close();
                }}
              >
                <img src={headImage(h.id, 64)} alt="" loading="lazy" width={48} height={48} />
                <span>{h.name}</span>
              </button>
            ))}
            {loading && <div className="sx-picker-loading">Loading heads…</div>}
            {!loading && heads.length === 0 && !err && (
              <div className="sx-picker-loading">No heads match that search.</div>
            )}
          </div>
          {totalPages > 1 && (
            <div className="sx-picker-pages">
              <button
                className="sx-picker-page"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} aria-hidden />
              </button>
              <span>
                {page} / {Math.min(totalPages, 999)}
              </span>
              <button
                className="sx-picker-page"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight size={14} aria-hidden />
              </button>
            </div>
          )}
        </div>
        <footer>
          <button
            className="btn ghost"
            onClick={() => {
              onPick("");
              close();
            }}
          >
            Use default face
          </button>
          <button className="btn primary" onClick={close}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ---------------- my profile card (change picture / username) ---------------- */

function MeCard({ onPickPhoto }: { onPickPhoto: () => void }) {
  const me = useChat((s) => s.me);
  const setUsername = useChat((s) => s.setUsername);
  const signOut = useChat((s) => s.signOut);
  const signInError = useChat((s) => s.signInError);
  const [editingName, setEditingName] = useState(false);
  const [uname, setUname] = useState("");

  if (!me) return null;

  return (
    <div className="sx-mecard">
      <button
        className="sx-mecard-av"
        title="Change profile picture"
        onClick={onPickPhoto}
      >
        <HeadAvatar name={me.name} size={44} photo={me.photo} />
        <i className="sx-mecard-cam" aria-hidden>
          <Camera size={12} />
        </i>
      </button>
      <div className="sx-mecard-meta">
        <span className="sx-mecard-name">{me.name}</span>
        {editingName ? (
          <form
            className="sx-mecard-edit"
            onSubmit={(e) => {
              e.preventDefault();
              void setUsername(uname).then((ok) => {
                if (ok) setEditingName(false);
              });
            }}
          >
            <input
              type="text"
              value={uname}
              placeholder="username"
              autoFocus
              onChange={(e) => setUname(e.target.value)}
            />
            <button type="submit" className="sx-mecard-save">
              Save
            </button>
          </form>
        ) : (
          <button
            className="sx-mecard-user"
            title={me.username ? "Change username" : "Set a username"}
            onClick={() => {
              setUname(me.username ?? "");
              setEditingName(true);
            }}
          >
            {me.username ? `@${me.username}` : "Set a username"}
            <Pencil size={10} aria-hidden />
          </button>
        )}
        {signInError && <span className="sx-mecard-err">{signInError}</span>}
      </div>
      <button
        className="sx-mecard-out"
        title="Sign out"
        onClick={signOut}
      >
        <LogOut size={13} aria-hidden />
      </button>
    </div>
  );
}

/* ---------------- chat page (spec §2) ---------------- */

export default function Chat() {
  const notify = useApp((s) => s.notify);
  const setPage = useApp((s) => s.setPage);

  // real chat store — Firebase RTDB behind the Isolate (Gmail) sign-in
  const me = useChat((s) => s.me);
  const ready = useChat((s) => s.ready);
  const start = useChat((s) => s.start);
  const storeFriends = useChat((s) => s.friends);
  const allMessages = useChat((s) => s.messages);
  const directory = useChat((s) => s.directory);
  const setActivePair = useChat((s) => s.setActive);
  const sendMsg = useChat((s) => s.send);
  const addFriendAction = useChat((s) => s.addFriend);
  const acceptReq = useChat((s) => s.acceptRequest);
  const declineReq = useChat((s) => s.declineRequest);

  useEffect(() => {
    start();
  }, [start]);

  const [tab, setTab] = useState<Tab>("friends");
  const [q, setQ] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const setPhoto = useChat((s) => s.setPhoto);

  const requests = useMemo(
    () => storeFriends.filter((f) => f.status === "PENDING_IN"),
    [storeFriends],
  );
  const outgoing = useMemo(
    () => storeFriends.filter((f) => f.status === "PENDING_OUT"),
    [storeFriends],
  );

  const friends: Friend[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    const uid = me?.uid;
    return storeFriends
      .filter((f) => f.status === "ACCEPTED")
      .filter(
        (f) =>
          !term ||
          f.name.toLowerCase().includes(term) ||
          (f.username ?? "").toLowerCase().includes(term) ||
          (f.email ?? "").toLowerCase().includes(term),
      )
      .map((f) => ({
        id: f.uid,
        pairKey: f.pairKey,
        name: f.name,
        username: f.username,
        photo: f.photo,
        online: f.online,
        // the pre-added Owner row carries its role badge + email subtitle
        role: f.uid === OWNER_UID ? ("owner" as const) : undefined,
        subtitle: f.uid === OWNER_UID ? f.email : undefined,
        messages: (allMessages[f.pairKey] ?? []).map((m) => ({
          id: m.id,
          senderId: m.senderId,
          senderName: m.senderId === uid ? (me?.name ?? "You") : f.name,
          text: m.text,
          createdAt: new Date(m.at).toISOString(),
        })),
      }));
  }, [storeFriends, allMessages, q, me]);

  // ---- login gate: chat works only for signed-in Isolate accounts ----
  if (!ready) {
    return (
      <div className="sx-wrap">
        <PageShell>
          <div className="sx-gate">Checking session…</div>
        </PageShell>
      </div>
    );
  }
  if (!me) {
    return (
      <div className="sx-wrap">
        <PageShell>
          <div className="sx-gate">
            <AuthCard />
          </div>
        </PageShell>
      </div>
    );
  }

  const visible =
    tab === "chats" ? friends.filter((f) => f.messages.length > 0) : friends;

  const active =
    activeId && visible.find((f) => f.id === activeId) ? activeId : null;
  const activeFriend = active
    ? (visible.find((f) => f.id === active) ?? null)
    : null;

  function send(text: string) {
    void sendMsg(text).then((ok) => {
      if (!ok) notify("err", "Message failed to send");
    });
  }

  const header = (
    <HeaderRow
      title="Friends"
      search={
        <SearchField
          value={q}
          onChange={setQ}
          noun="friends"
          count={friends.length}
        />
      }
      right={
        <ChatTabs
          tab={tab}
          setTab={setTab}
          requestCount={requests.length}
          onAdd={() => setAdding(true)}
        />
      }
    />
  );

  const list =
    tab === "requests" ? (
      <div className="sx-reqs">
        {requests.map((r) => (
          <div key={r.pairKey} className="sx-req">
            <HeadAvatar name={r.name} size={36} />
            <div className="sx-frow-meta">
              <div className="sx-frow-top">
                <span className="sx-frow-name">{r.name}</span>
              </div>
              <span className="sx-frow-status">
                {r.email ?? "Sent you a friend request"}
              </span>
            </div>
            <div className="sx-req-acts">
              <button
                className="sx-req-btn ok"
                onClick={() => {
                  void acceptReq(r.pairKey).then((ok) =>
                    notify(
                      ok ? "ok" : "err",
                      ok
                        ? `You're now friends with ${r.name}`
                        : "Couldn't accept the request",
                    ),
                  );
                }}
              >
                Accept
              </button>
              <button
                className="sx-req-btn"
                onClick={() => {
                  void declineReq(r.pairKey).then((ok) => {
                    if (!ok) notify("err", "Couldn't decline the request");
                  });
                }}
              >
                Decline
              </button>
            </div>
          </div>
        ))}
        {outgoing.map((r) => (
          <div key={r.pairKey} className="sx-req">
            <HeadAvatar name={r.name} size={36} />
            <div className="sx-frow-meta">
              <div className="sx-frow-top">
                <span className="sx-frow-name">{r.name}</span>
              </div>
              <span className="sx-frow-status">Request sent — pending</span>
            </div>
          </div>
        ))}
        {requests.length === 0 && outgoing.length === 0 && (
          <div className="sx-reqs-empty">No pending requests.</div>
        )}
      </div>
    ) : (
      <>
        <MeCard onPickPhoto={() => setPicking(true)} />
        <button
          className="sx-group"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          FRIENDS ({visible.length})
          <ChevronDown
            size={12}
            className={collapsed ? "flip" : ""}
            aria-hidden
          />
        </button>
        {!collapsed && (
          <div className="sx-flist">
            {visible.map((f) => (
              <FriendRow
                key={f.id}
                friend={f}
                active={active === f.id}
                onSelect={() => {
                  setActiveId(f.id);
                  if (f.pairKey) setActivePair(f.pairKey);
                }}
                onKebab={(e) => {
                  e.stopPropagation();
                  notify("ok", `Options for ${f.name} — coming soon`);
                }}
              />
            ))}
            {visible.length === 0 && (
              <div className="sx-flist-empty">No friends match “{q}”.</div>
            )}
          </div>
        )}
        {/* hidden-but-reachable: the legacy Discord token browser (locked
            decision — kept out of the rail, one quiet link here) */}
        <button
          className="sx-discord-link"
          title="Open the Discord guild/DM browser"
          onClick={() => setPage("discord")}
        >
          Discord browser →
        </button>
      </>
    );

  return (
    <div className="sx-wrap">
      <PageShell>
        {header}
        <div className="sx-body sx-chat-body">
          <aside className="sx-chat-list">{list}</aside>
          <section className="sx-chat-convo">
            {activeFriend ? (
              <Conversation
                friend={activeFriend}
                meName={me.name}
                meId={me.uid}
                mePhoto={me.photo}
                onSend={send}
              />
            ) : (
              <div className="sx-convo-empty">
                <MessagesSquare size={28} strokeWidth={1.5} aria-hidden />
                <span>
                  {tab === "requests"
                    ? "Accept a request to start chatting"
                    : "Choose a conversation"}
                </span>
              </div>
            )}
          </section>
        </div>
      </PageShell>

      {picking && (
        <AvatarPicker
          close={() => setPicking(false)}
          current={me.photo}
          onPick={(url) => {
            void setPhoto(url || null).then((ok) => {
              notify(
                ok ? "ok" : "err",
                ok
                  ? url
                    ? "Profile picture updated"
                    : "Profile picture reset"
                  : "Couldn't update your picture",
              );
            });
          }}
        />
      )}

      {adding && (
        <AddFriendModal
          close={() => setAdding(false)}
          onAdd={(name) => {
            setAdding(false);
            // look the user up in the real directory (username, name or email)
            const term = name.trim().toLowerCase();
            const hit =
              directory.find(
                (d) =>
                  (d.username ?? "").toLowerCase() === term ||
                  d.name.toLowerCase() === term ||
                  (d.email ?? "").toLowerCase() === term,
              ) ??
              directory.find(
                (d) =>
                  d.name.toLowerCase().includes(term) ||
                  (d.username ?? "").toLowerCase().includes(term),
              );
            if (!hit) {
              notify("err", `No Isolate user named “${name.trim()}”`);
              return;
            }
            void addFriendAction(hit.uid).then((r) => {
              if (r === "ok") notify("ok", `Friend request sent to ${hit.name}`);
              else if (r === "exists")
                notify("err", `${hit.name} is already in your friends list`);
              else notify("err", "Couldn't send the request");
            });
          }}
        />
      )}
    </div>
  );
}
