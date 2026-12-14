// Cosmetic catalogs — prices come from the IsolateClient mod's own JSON
// files and nowhere else (never hardcoded). Source order:
//
//   1. GitHub raw of the mod repo (res/assets/isolateclient-hud/cosmetics/)
//      — works the moment the repo carries the files; price updates then
//      reach every launcher without a release.
//   2. The newest installed mod jar via Rust — always in parity with the
//      mod the user actually runs (today's working path).
//
// Cached with a 1h TTL (memory + localStorage) per the spec. Entry shape:
// { id, displayName, category, texture, price, defaultOwned } — `defaultOwned`
// is legacy and never treated as ownership. `upload:` textures are the
// player's own uploads: free, never sold, never listed.

import { api } from "./tauri";

export type CosmeticEntry = {
  id: string;
  displayName: string;
  category: string;
  texture: string;
  price: number;
  /** legacy — ignored everywhere */
  defaultOwned?: boolean;
  model?: string;
  wearers?: number;
};

export type CatalogBundle = {
  catalog: CosmeticEntry[];
  elySkins: CosmeticEntry[];
  cosmetica: CosmeticEntry[];
  fetchedAt: number;
  source: "remote" | "jar";
};

export type CosmeticTab = "capes" | "skins" | "elytra" | "cosmetica";

export const COSMETIC_TABS: { id: CosmeticTab; label: string }[] = [
  { id: "capes", label: "Capes" },
  { id: "skins", label: "Skins" },
  { id: "elytra", label: "Elytra" },
  { id: "cosmetica", label: "Cosmetica" },
];

const TTL_MS = 60 * 60 * 1000;
const LS_KEY = "isolate.cosmetics.v1";
const RAW_BASE =
  "https://raw.githubusercontent.com/EscapeXMc/IsolateClientMod/main/res/assets/isolateclient-hud/cosmetics/";
/** Site mirror of the same three files (md5-identical to the jar). */
const MIRROR_BASE = "https://isolateclient.in/data/cosmetics/";

let mem: CatalogBundle | null = null;

/** catalog.json/cosmetica.json wrap their list in `cosmetics`, ely in `skins`. */
function asList(v: unknown, key: string): CosmeticEntry[] {
  if (Array.isArray(v)) return v as CosmeticEntry[];
  if (v && typeof v === "object") {
    const inner = (v as Record<string, unknown>)[key];
    if (Array.isArray(inner)) return inner as CosmeticEntry[];
  }
  return [];
}

/** Fetch with a hard timeout — a hanging CDN must never stall the page. */
async function fetchJson(url: string, ms = 6_000): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { cache: "no-store", signal: ctrl.signal });
    if (!r.ok) throw new Error(`${r.status}`);
    return await r.json();
  } finally {
    window.clearTimeout(timer);
  }
}

/** The three catalogs from one HTTP base (GitHub raw or the site mirror). */
async function fetchTriple(base: string): Promise<CatalogBundle> {
  const [c, e, m] = await Promise.all([
    fetchJson(`${base}catalog.json`),
    fetchJson(`${base}ely-skins.json`),
    fetchJson(`${base}cosmetica.json`),
  ]);
  return {
    catalog: asList(c, "cosmetics"),
    elySkins: asList(e, "skins"),
    cosmetica: asList(m, "cosmetics"),
    fetchedAt: Date.now(),
    source: "remote",
  };
}

/** Load the three catalogs (1h TTL). Remote first, installed jar as fallback. */
export async function loadCatalogs(force = false): Promise<CatalogBundle | null> {
  const now = Date.now();
  if (mem && !force && now - mem.fetchedAt < TTL_MS) return mem;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const c = JSON.parse(raw) as CatalogBundle;
      if (now - c.fetchedAt < TTL_MS) {
        mem = c;
        return c;
      }
    }
  } catch {
    /* storage unavailable — fall through to a live load */
  }

  let bundle: CatalogBundle | null = null;

  // Source chain — each step is bounded by the fetch timeout, so the worst
  // case is a few seconds before the local jar answers:
  //   1) the mod repo raw files (price updates without a launcher release)
  //   2) the website mirror of the exact same three files
  //   3) the newest installed mod jar — always in parity with the mod the
  //      user actually runs (today's working path)
  try {
    bundle = await fetchTriple(RAW_BASE);
  } catch {
    try {
      bundle = await fetchTriple(MIRROR_BASE);
    } catch {
      try {
        const j = (await api.modCosmeticsCatalog()) as Record<string, unknown>;
        bundle = {
          catalog: asList(j.catalog, "cosmetics"),
          elySkins: asList(j.elySkins, "skins"),
          cosmetica: asList(j.cosmetica, "cosmetics"),
          fetchedAt: now,
          source: "jar",
        };
      } catch {
        bundle = null;
      }
    }
  }

  if (bundle) {
    mem = bundle;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(bundle));
    } catch {
      /* quota — memory cache still holds it for this run */
    }
  }
  return bundle;
}

/** `upload:` textures are the player's own uploads — never listed with a price. */
const sellable = (e: CosmeticEntry) => !e.texture?.startsWith("upload:");

/** Entries shown under a tab. Category split per the spec: capes / skins /
 *  elytra from catalog.json, ely.by skins merged into Skins, cosmetica separate. */
export function tabEntries(bundle: CatalogBundle, tab: CosmeticTab): CosmeticEntry[] {
  switch (tab) {
    case "capes":
      return bundle.catalog.filter((e) => e.category === "cape" && sellable(e));
    case "skins":
      return [
        ...bundle.catalog.filter((e) => e.category === "skins" && sellable(e)),
        ...bundle.elySkins.filter(sellable),
      ];
    case "elytra":
      return bundle.catalog.filter((e) => e.category === "elytra" && sellable(e));
    case "cosmetica":
      return bundle.cosmetica.filter(sellable);
  }
}

/** Display name for a cosmetic id (any catalog), falling back to the raw id. */
export function entryName(bundle: CatalogBundle | null, id: string): string {
  if (!bundle) return id;
  const all = [...bundle.catalog, ...bundle.elySkins, ...bundle.cosmetica];
  return all.find((e) => e.id === id)?.displayName ?? id;
}

// ---------------------------------------------------------------- art
// https:// textures (ely.by) load directly in an <img>. `local:` textures
// live under assets/isolateclient-hud/cosmetics/ inside the mod jar — one
// batched Rust call per tab, cached for the session.

const artCache = new Map<string, string>();

/** Resolved art URL for a texture, or null while (or if) unavailable. */
export function artUrl(texture: string): string | null {
  if (!texture) return null;
  if (texture.startsWith("http") || texture.startsWith("data:")) return texture;
  if (texture.startsWith("local:")) return artCache.get(texture.slice(6)) ?? null;
  return null;
}

/** Pull any of these jar paths that are still missing — one batched IPC call. */
async function ensurePaths(paths: string[]): Promise<void> {
  const want = [...new Set(paths)].filter((p) => !artCache.has(p));
  if (!want.length) return;
  try {
    const map = (await api.modCosmeticArt(want)) as Record<string, string>;
    for (const [p, url] of Object.entries(map)) artCache.set(p, url);
  } catch {
    /* jar missing or mid-rewrite — the caller retries */
  }
}

/** Fetch any missing jar art for these entries — one batched IPC call.
 *
 *  Retried a few times: auto-provision rewrites the mod jar while the
 *  launcher is running, so a read can land mid-write and fail. Without the
 *  retry the whole tab kept blank tiles until the next full page reload. */
export async function prefetchArt(entries: CosmeticEntry[]): Promise<void> {
  const paths: string[] = [];
  for (const e of entries) {
    if (e.texture?.startsWith("local:")) paths.push(e.texture.slice(6));
  }
  if (!paths.length) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    await ensurePaths(paths);
    if (paths.every((p) => artCache.has(p))) return;
    await new Promise((r) => window.setTimeout(r, 600 * (attempt + 1)));
  }
}

/** Resolved art for a single texture, pulling it out of the jar if needed.
 *  The 3D preview renderer uses this — it runs after `prefetchArt`, so it
 *  almost always hits the cache and costs no IPC at all. */
export async function ensureArt(texture: string): Promise<string | null> {
  if (!texture) return null;
  if (texture.startsWith("local:")) {
    const p = texture.slice(6);
    if (!artCache.has(p)) await ensurePaths([p]);
    return artCache.get(p) ?? null;
  }
  return artUrl(texture);
}
