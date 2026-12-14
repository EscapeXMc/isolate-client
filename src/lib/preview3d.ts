// Real 3D previews for the Store and Looks grids.
//
// ONE shared offscreen SkinViewer renders every cosmetic down to a small WebP
// snapshot. A grid of ~190 cards would otherwise need ~190 WebGL contexts, and
// browsers cap those at 8–16 — one canvas per card is exactly what froze the
// launcher. One context, a queue that yields between frames, and a session
// cache keep the whole grid on a single context.
//
//   skins   → the character wearing that skin (three-quarter front view)
//   capes   → the character seen from behind wearing the cape
//   elytra  → the character seen from behind wearing it as wings
//   other   → null, the card falls back to its flat texture art
//
// `<CosPreviewModal>` builds a second, short-lived viewer for drag-to-rotate
// inspection, so at most two contexts ever exist.

import { SkinViewer } from "skinview3d";
import { ensureArt, type CosmeticEntry } from "./cosmetics";
import { api } from "./tauri";

/** The mod's own skins are the only ones we know are safe to show wearing. */
const NEUTRAL_SKIN = "https://mc-heads.net/skin/Steve";

const SIZE = 360;
const WEBP_QUALITY = 0.86;

export type PreviewKind = "skin" | "cape" | "elytra";

/** The catalog has no `elytra` category at all — cosmetica labels its wing
 *  pieces as `cape` — so the back equipment is decided from the name. */
const WINGS = /elytra|wings|glider/i;

export function previewKind(
  e: Pick<CosmeticEntry, "category" | "displayName">,
): PreviewKind | null {
  if (e.category === "skins") return "skin";
  if (e.category !== "cape") return null;
  return WINGS.test(e.displayName ?? "") ? "elytra" : "cape";
}

export const previewKey = (e: CosmeticEntry): string =>
  `${e.id}|${previewKind(e) ?? "flat"}`;

// ------------------------------------------------------------------ source

const remoteCache = new Map<string, string>();

/** A CORS-clean URL the WebGL texture loader will actually accept. */
async function sourceFor(entry: CosmeticEntry): Promise<string | null> {
  const t = entry.texture ?? "";
  if (!t || t.startsWith("upload:")) return null;
  if (t.startsWith("data:")) return t;
  if (t.startsWith("local:")) return ensureArt(t);
  if (t.startsWith("http")) return remoteAsData(t);
  return null;
}

/** Remote texture → data URL. ely.by sends no `Access-Control-Allow-Origin`,
 *  so WebGL refuses its URLs directly; Rust fetches it and hands back a
 *  `data:` URL, which is always CORS-clean. */
async function remoteAsData(url: string): Promise<string> {
  const hit = remoteCache.get(url);
  if (hit) return hit;
  try {
    const dataUrl = await api.modCosmeticFetch(url);
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:")) {
      remoteCache.set(url, dataUrl);
      return dataUrl;
    }
    return url;
  } catch {
    // Not under Tauri (plain-browser dev) — let skinview3d try the raw URL;
    // the card keeps its flat art if CORS rejects it.
    return url;
  }
}

/** Resolve the texture for a modal's live viewer. */
export function resolveSource(entry: CosmeticEntry): Promise<string | null> {
  return sourceFor(entry);
}

// --------------------------------------------------------------- renderer

let viewer: SkinViewer | null = null;
const snaps = new Map<string, string>();
const waiters = new Map<string, Promise<string | null>>();
const queue: { key: string; entry: CosmeticEntry; done: (u: string | null) => void }[] = [];
let draining = false;

function shared(): SkinViewer {
  if (viewer && !viewer.disposed) return viewer;
  const v = new SkinViewer({
    canvas: document.createElement("canvas"),
    width: SIZE,
    height: SIZE,
    pixelRatio: 1,
    // toDataURL() reads the frame buffer; without this it is already cleared.
    preserveDrawingBuffer: true,
    renderPaused: true,
  });
  v.animation = null;
  viewer = v;
  return v;
}

/** PNG if this WebKit build has no WebP encoder — a snapshot either way. */
function grab(canvas: HTMLCanvasElement): string {
  try {
    const webp = canvas.toDataURL("image/webp", WEBP_QUALITY);
    if (webp.startsWith("data:image/webp")) return webp;
  } catch {
    /* encoder missing — fall through to PNG */
  }
  return canvas.toDataURL("image/png");
}

async function renderOne(
  entry: CosmeticEntry,
  key: string,
): Promise<string | null> {
  const kind = previewKind(entry);
  if (!kind) return null;
  const v = shared();
  try {
    const src = await sourceFor(entry);
    if (!src) return null;
    if (kind === "skin") {
      v.resetCape();
      await v.loadSkin(src, {
        model: entry.model === "slim" ? "slim" : "default",
      });
      // three-quarter front — a flat-on view reads as a cardboard cutout
      v.playerObject.rotation.set(0, 0.35, 0);
    } else {
      await v.loadSkin(NEUTRAL_SKIN, { model: "default" });
      await v.loadCape(src, {
        backEquipment: kind === "elytra" ? "elytra" : "cape",
      });
      // capes and wings live on the back
      v.playerObject.rotation.set(0, Math.PI + 0.35, 0);
    }
    v.render();
    const url = grab(v.canvas);
    snaps.set(key, url);
    return url;
  } catch {
    return null;
  }
}

function drain(): void {
  if (draining) return;
  draining = true;
  void (async () => {
    try {
      while (queue.length) {
        const job = queue.shift()!;
        await renderOne(job.entry, job.key).then(job.done);
        // let the UI paint between snapshots so scrolling stays smooth
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    } finally {
      draining = false;
    }
  })();
}

/** Already-rendered snapshot, or null. Never touches WebGL. */
export function cachedPreview(entry: CosmeticEntry): string | null {
  return snaps.get(previewKey(entry)) ?? null;
}

/** Queue a snapshot render; resolves to a data URL, or null if it can't. */
export function requestPreview(entry: CosmeticEntry): Promise<string | null> {
  if (!previewKind(entry)) return Promise.resolve(null);
  const key = previewKey(entry);
  const hit = snaps.get(key);
  if (hit) return Promise.resolve(hit);
  const running = waiters.get(key);
  if (running) return running;
  const p = new Promise<string | null>((resolve) => {
    queue.push({ key, entry, done: resolve });
  });
  waiters.set(key, p);
  void p.then(() => waiters.delete(key));
  drain();
  return p;
}

/** Drop the shared context (window teardown / full page reload). */
export function disposePreviews(): void {
  queue.length = 0;
  viewer?.dispose();
  viewer = null;
}

// Release the one shared WebGL context when the webview goes away — GTK keeps
// contexts alive longer than a browser would otherwise.
window.addEventListener("pagehide", disposePreviews);
