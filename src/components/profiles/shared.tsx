import type { Loader, TemplateInfo } from "../../lib/types";
import {
  Box,
  Flame,
  Hammer,
  Layers,
  LayoutGrid,
  Package,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/** Tabs on the Versions page — FastClient first, Modpacks last. */
export type TabId = "fast" | "vanilla" | "fabric" | "forge" | "neoforge" | "quilt" | "mods";

export interface TabDef {
  id: TabId;
  name: string;
  /** Loader used when creating from this tab (FastClient picks per card). */
  loader: Loader | null;
  icon: LucideIcon;
}

export const TABS: TabDef[] = [
  { id: "fast", name: "Isolate Client", loader: null, icon: Zap },
  { id: "vanilla", name: "Vanilla", loader: "vanilla", icon: Box },
  { id: "fabric", name: "Fabric", loader: "fabric", icon: Layers },
  { id: "forge", name: "Forge", loader: "forge", icon: Hammer },
  { id: "neoforge", name: "NeoForge", loader: "neoforge", icon: Flame },
  { id: "quilt", name: "Quilt", loader: "quilt", icon: LayoutGrid },
  { id: "mods", name: "Modpacks", loader: null, icon: Package },
];

/**
 * The two (version, loader) pairs IsolateClientMod ships for — mirrored from
 * `ISOLATE_MOD_TARGETS` in src-tauri/src/lib.rs. The FastClient tab builds
 * exactly these, plus the Performance+ FPS pack.
 */
export const ISOLATE_TARGETS: { version: string; loader: Loader; note: string }[] = [
  { version: "1.21.11", loader: "fabric", note: "Latest Isolate client" },
  { version: "1.8.9", loader: "forge", note: "Classic Isolate" },
];

/** Mirrors loader_supports() in the backend — which loaders accept which MC versions. */
export function loaderSupports(loader: Loader, ver: string): boolean {
  const p = ver.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const v: [number, number, number] = [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
  if (loader === "vanilla") return true;
  if (loader === "fabric" || loader === "quilt")
    return v[0] > 1 || (v[0] === 1 && (v[1] > 14 || (v[1] === 14 && v[2] >= 0)));
  if (loader === "forge") return true; // Forge builds exist for (nearly) every MC version
  if (loader === "neoforge") return v[0] > 1 || (v[0] === 1 && (v[1] > 20 || (v[1] === 20 && v[2] >= 2)));
  return false;
}

/**
 * Real Minecraft key art per version family, bundled under `public/covers/`
 * (sourced from minecraft.wiki page images). Landscape art, shown with
 * object-fit: cover.
 */
export function pic(v: string): string {
  const n = v.startsWith("1.") ? Number.parseInt(v.slice(2), 10) : 0;
  if (v.startsWith("26.")) return "/covers/v26.png";
  if (n >= 21) return "/covers/v121.png";
  if (n === 20) return "/covers/v120.png";
  if (n === 19) return "/covers/v119.png";
  if (n === 18) return "/covers/v118.png";
  if (n === 17) return "/covers/v117.png";
  if (n === 16) return "/covers/v116.png";
  if (n === 15) return "/covers/v115.jpg";
  if (n === 14) return "/covers/v114.png";
  if (n === 13) return "/covers/v113.png";
  return "/covers/vclassic.png";
}

/** Wide hero art for the create panel / modpack cells. */
export const MODPACK_COVER = "/covers/modpack.jpg";

/** One selectable cell on the Versions grid (a version, or a modpack). */
export interface GridItem {
  /** Version string, or template id on the Modpacks tab. */
  key: string;
  title: string;
  loader: Loader | null;
  art: string;
  sub?: string;
  template?: TemplateInfo;
}

/**
 * Pixel-art covers shared by every version card and the panel hero — the same
 * four scenes as the FastClient reference: sky world (26.x), trials (1.21.x),
 * sea (everything older) and a wide cave banner for the hero/modpacks.
 */
export function CoverDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        <linearGradient id="gSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5fbaf5" />
          <stop offset="1" stopColor="#c4e8fb" />
        </linearGradient>
        <linearGradient id="gTr" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6b4a3a" />
          <stop offset="1" stopColor="#d98a3a" />
        </linearGradient>
        <linearGradient id="gSea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#27a6ea" />
          <stop offset="1" stopColor="#1a62c0" />
        </linearGradient>
        <linearGradient id="gCave" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a0b0b" />
          <stop offset="1" stopColor="#8a2d12" />
        </linearGradient>

        {/* Tiny Takeover */}
        <g id="take" shapeRendering="crispEdges">
          <rect width="140" height="191" fill="url(#gSky)" />
          <rect y="152" width="140" height="39" fill="#5fb64a" />
          <rect y="152" width="140" height="6" fill="#80d661" />
          <rect x="8" y="120" width="26" height="30" fill="#d83a3a" />
          <rect x="13" y="128" width="5" height="5" fill="#222" />
          <rect x="24" y="128" width="5" height="5" fill="#222" />
          <rect x="104" y="124" width="28" height="26" fill="#f2f2f2" />
          <rect x="110" y="130" width="4" height="4" fill="#222" />
          <rect x="122" y="130" width="4" height="4" fill="#222" />
          <rect x="10" y="62" width="22" height="22" fill="#5dbb4a" />
          <rect x="14" y="68" width="5" height="5" fill="#183d12" />
          <rect x="23" y="68" width="5" height="5" fill="#183d12" />
          <rect x="108" y="64" width="22" height="26" fill="#e8a7b5" />
          <rect x="113" y="70" width="4" height="4" fill="#222" />
          <rect x="122" y="70" width="4" height="4" fill="#222" />
          <rect x="52" y="68" width="36" height="12" fill="#5a3a22" />
          <rect x="52" y="80" width="36" height="24" fill="#c68a5e" />
          <rect x="58" y="88" width="8" height="6" fill="#fff" />
          <rect x="74" y="88" width="8" height="6" fill="#fff" />
          <rect x="62" y="88" width="4" height="6" fill="#3b2a8a" />
          <rect x="74" y="88" width="4" height="6" fill="#3b2a8a" />
          <rect x="52" y="104" width="36" height="32" fill="#2fb5c9" />
          <rect x="40" y="104" width="12" height="30" fill="#c68a5e" />
          <rect x="88" y="104" width="12" height="30" fill="#c68a5e" />
          <rect x="52" y="136" width="18" height="30" fill="#4a3a9c" />
          <rect x="70" y="136" width="18" height="30" fill="#3a2c80" />
          <text className="pf-mc" x="70" y="22" fontSize="17" fill="#e8e8e8" stroke="#2b2b2b" strokeWidth="3">
            MINECRAFT
          </text>
          <text className="pf-mc" x="70" y="40" fontSize="11" fill="#7ee05a" stroke="#1f3d17" strokeWidth="2.5">
            TINY TAKEOVER
          </text>
        </g>

        {/* Tricky Trials */}
        <g id="tricky" shapeRendering="crispEdges">
          <rect width="140" height="191" fill="url(#gTr)" />
          <rect y="56" width="140" height="5" fill="#0003" />
          <rect y="96" width="140" height="5" fill="#0003" />
          <rect y="150" width="140" height="41" fill="#b9582a" />
          <rect y="150" width="140" height="5" fill="#d9783a" />
          <circle cx="14" cy="166" r="3" fill="#7a3516" />
          <circle cx="70" cy="166" r="3" fill="#7a3516" />
          <circle cx="126" cy="166" r="3" fill="#7a3516" />
          <circle cx="42" cy="184" r="3" fill="#7a3516" />
          <circle cx="98" cy="184" r="3" fill="#7a3516" />
          <rect x="48" y="126" width="40" height="30" fill="#1d2430" />
          <path d="M48 136h40M48 146h40M58 126v30M68 126v30M78 126v30" stroke="#3b4658" strokeWidth="2" />
          <path d="M58 126l6-20 5 10 5-14 8 24z" fill="#ffb21f" />
          <path d="M65 126l4-10 4 10z" fill="#fff0a0" />
          <rect x="72" y="58" width="32" height="10" fill="#e2761b" />
          <rect x="72" y="68" width="32" height="26" fill="#d9a074" />
          <rect x="78" y="76" width="7" height="6" fill="#fff" />
          <rect x="92" y="76" width="7" height="6" fill="#fff" />
          <rect x="81" y="76" width="4" height="6" fill="#2a6a2a" />
          <rect x="92" y="76" width="4" height="6" fill="#2a6a2a" />
          <rect x="72" y="94" width="32" height="32" fill="#4fa84a" />
          <rect x="104" y="88" width="12" height="28" fill="#d9a074" />
          <rect x="60" y="94" width="12" height="28" fill="#d9a074" />
          <path d="M118 30l-14 62" stroke="#4fe0d8" strokeWidth="7" />
          <path d="M104 92l-4 8" stroke="#6b3d1a" strokeWidth="6" />
          <text className="pf-mc" x="70" y="18" fontSize="17" fill="#e8e8e8" stroke="#2b2b2b" strokeWidth="3">
            MINECRAFT
          </text>
          <text className="pf-mc" x="70" y="34" fontSize="11" fill="#8fe07a" stroke="#1f3d17" strokeWidth="2.5">
            TRICKY TRIALS
          </text>
        </g>

        {/* The Bountiful */}
        <g id="bounty" shapeRendering="crispEdges">
          <rect width="140" height="191" fill="url(#gSea)" />
          <rect x="40" y="62" width="60" height="56" fill="#d4f1f6" />
          <rect x="50" y="72" width="40" height="36" fill="#8bd0df" />
          <rect x="64" y="84" width="12" height="12" fill="#243a66" />
          <path d="M40 62l-20-12M100 62l22-14M40 118l-22 12M100 118l24 10M70 62V44" stroke="#1f3b66" strokeWidth="5" />
          <rect x="84" y="128" width="14" height="14" fill="#c68a5e" />
          <rect x="80" y="142" width="22" height="22" fill="#29a3a3" />
          <path d="M104 136l24-20" stroke="#3a4a5a" strokeWidth="5" />
          <rect y="164" width="140" height="27" fill="#6cc2ec" />
          <rect y="152" width="52" height="12" fill="#8fd6f5" />
          <rect x="96" y="156" width="44" height="8" fill="#8fd6f5" />
          <text className="pf-mc" x="70" y="18" fontSize="17" fill="#e8e8e8" stroke="#2b2b2b" strokeWidth="3">
            MINECRAFT
          </text>
          <text className="pf-mc" x="70" y="34" fontSize="11" fill="#f2ea7a" stroke="#4a4412" strokeWidth="2.5">
            THE BOUNTIFUL
          </text>
        </g>

        {/* Wide cave banner — panel hero + modpack cards */}
        <g id="hero" shapeRendering="crispEdges">
          <rect width="340" height="170" fill="url(#gCave)" />
          <circle cx="190" cy="40" r="80" fill="#ff7a1a" opacity=".3" />
          <rect x="14" width="44" height="170" fill="#240808" />
          <rect x="262" width="52" height="170" fill="#240808" />
          <rect x="120" width="26" height="90" fill="#3a0f0f" />
          <rect y="132" width="340" height="38" fill="#3b1210" />
          <rect y="132" width="340" height="5" fill="#6a2418" />
          <rect x="214" y="96" width="20" height="36" fill="#4fa84a" />
          <rect x="216" y="80" width="16" height="16" fill="#d9a074" />
          <rect x="216" y="74" width="16" height="7" fill="#e2761b" />
          <rect x="170" y="108" width="22" height="24" fill="#8a5a3a" />
          <rect x="176" y="114" width="4" height="4" fill="#222" />
        </g>
      </defs>
    </svg>
  );
}

/** Minecraft-style lettering used on the covers. */
export const COVER_TEXT_CLASS = "pf-mc";
