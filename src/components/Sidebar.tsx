import { useApp } from "../stores/app";
import type { Page } from "../lib/types";
import { useEffect, useState } from "react";
import { fbIsAdmin } from "../lib/firebase";
import {
  Compass,
  Gamepad,
  Grid,
  Messages,
  Server,
  Settings,
  Shield2,
  ShoppingCart,
  Tshirt,
  type IconComponent,
} from "reicon-react";

// UI-spec rail (§0.1): 76px wide, 72px items / 8px gaps (80px pitch) —
// PLAY · PROFILES · EXPLORE · CHAT · LOOKS · SERVERS, then Store (Cosmetics & Coins)
// and Settings pinned to the bottom with the version string under it.
// EXPLORE maps to the mod/resource browser, SERVERS to the server manager.
// Icons are Reicon (reicon-react) at weight="Filled" — outline icons read as
// empty inside the rail, so every rail icon uses the filled weight. The
// existing `.sx-nav svg` rule (24px, fill:currentColor) styles them as-is.
export type NavItem = { id: Page; label: string; icon: IconComponent };

export const NAV_ITEMS: NavItem[] = [
  { id: "home", label: "Play", icon: Gamepad },
  { id: "instances", label: "Profiles", icon: Grid },
  { id: "mods", label: "Explore", icon: Compass },
  { id: "chat", label: "Chat", icon: Messages },
  { id: "looks", label: "Looks", icon: Tshirt },
  { id: "servermgr", label: "Servers", icon: Server },
];

export default function Sidebar() {
  const page = useApp((s) => s.page);
  const setPage = useApp((s) => s.setPage);
  const info = useApp((s) => s.info);
  const [isAdmin, setIsAdmin] = useState(false);

  // Admin entry appears only for a signed-in admin session — kept in the
  // pinned foot group so the six main items stay exactly per spec.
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

  return (
    <aside className="sx-rail">
      <nav className="sx-rail-nav" aria-label="Main">
        {NAV_ITEMS.map((item) => {
          const active = page === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-current={active ? "page" : undefined}
              className={`sx-nav${active ? " on" : ""}`}
              onClick={() => setPage(item.id)}
            >
              <Icon size={24} weight="Filled" aria-hidden />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* pinned foot — Store (Cosmetics & Coins) · Settings (+ version) */}
      <div className="sx-rail-foot">
        {isAdmin && (
          <button
            type="button"
            title="Admin"
            className={`sx-nav sx-nav-sm${page === "admin" ? " on" : ""}`}
            onClick={() => setPage("admin")}
          >
            <Shield2 size={24} weight="Filled" aria-hidden />
            <span>Admin</span>
          </button>
        )}
        <span className="sx-rail-rule" aria-hidden />
        <button
          type="button"
          title="Store"
          className={`sx-nav sx-nav-sm${page === "cosmetics" ? " on" : ""}`}
          onClick={() => setPage("cosmetics")}
        >
          <ShoppingCart size={24} weight="Filled" aria-hidden />
          <span>Store</span>
        </button>
        <button
          type="button"
          title="Settings"
          className={`sx-nav sx-nav-lg${page === "settings" ? " on" : ""}`}
          onClick={() => setPage("settings")}
        >
          <Settings size={24} weight="Filled" aria-hidden />
          <span>
            Settings
            <small>{info?.version ? `v${info.version}` : "Ready"}</small>
          </span>
        </button>
      </div>
    </aside>
  );
}
