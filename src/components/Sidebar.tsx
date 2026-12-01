import { useApp } from "../stores/app";
import type { Page } from "../lib/types";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fbIsAdmin } from "../lib/firebase";
import {
  Bot,
  Gamepad2,
  Handshake,
  LayoutGrid,
  MessagesSquare,
  Puzzle,
  ScrollText,
  Server,
  Settings,
  Shield,
  User,
} from "lucide-react";

// Core navigation only — Modpacks, Templates, Boost, Play, Themes, News and
// Config routes were removed from the app entirely.
// FastClient order: PLAY · PROFILES · ACCOUNTS · PARTNERS · … · SETTINGS.
export const NAV_ITEMS: { id: Page; label: string; icon: typeof Gamepad2 }[] = [
  { id: "home", label: "Play", icon: Gamepad2 },
  { id: "instances", label: "Profiles", icon: LayoutGrid },
  { id: "accounts", label: "Accounts", icon: User },
  { id: "partnerships", label: "Partners", icon: Handshake },
  { id: "mods", label: "Mods", icon: Puzzle },
  { id: "servermgr", label: "Host", icon: Server },
  { id: "discord", label: "Chat", icon: MessagesSquare },
  { id: "ai", label: "AI", icon: Bot },
  { id: "logs", label: "Logs", icon: ScrollText },
  { id: "settings", label: "Settings", icon: Settings },
];

export default function Sidebar() {
  const page = useApp((s) => s.page);
  const setPage = useApp((s) => s.setPage);
  const info = useApp((s) => s.info);
  const gameRunning = useApp((s) => s.gameRunning);
  const [isAdmin, setIsAdmin] = useState(false);

  // Sliding indicator (tab style #2): one pill behind the active item that
  // glides/elastically springs to the new one on page change. Position is
  // measured once per change — no rAF loop (styles.css perf rules).
  const navRef = useRef<HTMLElement>(null);
  const [ind, setInd] = useState({ top: 0, height: 68, ready: false });
  useLayoutEffect(() => {
    const el = navRef.current?.querySelector<HTMLElement>("[data-nav-active]");
    if (!el) return;
    setInd({ top: el.offsetTop, height: el.offsetHeight, ready: true });
  }, [page, isAdmin]);

  // Admin badge appears only for a signed-in admin session.
  useEffect(() => {
    let alive = true;
    const sync = () => void fbIsAdmin().then((a) => alive && setIsAdmin(a));
    sync();
    window.addEventListener("focus", sync);
    const t = window.setInterval(sync, 30_000);
    return () => {
      alive = false;
      window.removeEventListener("focus", sync);
      window.clearInterval(t);
    };
  }, []);

  const items = [...NAV_ITEMS, ...(isAdmin ? [{ id: "admin" as Page, label: "Admin", icon: Shield }] : [])];

  return (
    <aside className="relative z-20 flex h-full w-[76px] flex-none flex-col border-r border-[rgba(226,236,252,0.10)] bg-[#141414] transition-all duration-200">
      {/* nav — narrow icon rail: icon over uppercase label, mint on near-black */}
      <nav
        ref={navRef}
        className="relative flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-2 pb-2 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {/* sliding pill — tab style #2 (behind the buttons, glides on change) */}
        <span
          aria-hidden
          className="nav-ind"
          style={{
            transform: `translateY(${ind.top}px)`,
            height: ind.height,
            opacity: ind.ready ? 1 : 0,
          }}
        />
        {items.map((item) => {
          const active = page === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-current={active ? "page" : undefined}
              data-nav-active={active ? "" : undefined}
              onClick={() => setPage(item.id)}
              className={[
                "nav-btn group relative flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-2xl border px-1 py-2.5 font-[family-name:inherit] transition-all duration-200",
                active
                  ? "is-active border-transparent bg-transparent text-[#7AFFD3] hover:bg-[rgba(122,255,211,0.14)]"
                  : "border-transparent bg-transparent text-[#A6AFBE] hover:bg-[rgba(226,236,252,0.07)] hover:text-[#EEF2F7]",
              ].join(" ")}
            >
              <Icon
                aria-hidden
                strokeWidth={2}
                className="nav-ico h-6 w-6 transition-transform duration-200 group-hover:scale-105"
              />
              <span className="text-[10px] font-bold uppercase leading-none tracking-wider">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* foot — version string (FastClient `v4.0.17` slot) */}
      <div className="flex flex-col items-center gap-1.5 border-t border-[rgba(226,236,252,0.10)] px-2 py-2.5">
        <span className="text-[9px] font-bold uppercase tracking-wider text-[#6F7787]">
          {info?.version ? `v${info.version}` : "Ready"}
        </span>
        <span
          title={gameRunning ? "Game running" : "Idle"}
          className={`h-1.5 w-1.5 rounded-full ${gameRunning ? "bg-[#7AFFD3] shadow-[0_0_6px_rgba(122,255,211,0.7)]" : "bg-[#4A5266]"}`}
        />
      </div>
    </aside>
  );
}
