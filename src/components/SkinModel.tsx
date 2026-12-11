import { useEffect, useRef } from "react";
import { SkinViewer, WaveAnimation } from "skinview3d";
import { convertFileSrc } from "@tauri-apps/api/tauri";
import { api } from "../lib/tauri";

/* Public render used when the account has no custom/provider skin (and as the
   error fallback). mc-heads sends `access-control-allow-origin: *`, which the
   WebGL texture loader needs. */
const FALLBACK_SKIN = "https://mc-heads.net/skin/Steve";

/** The account's real skin: custom upload / provider skin first, otherwise the
 *  public render for this player name. Resolves to "" only if both fail. */
async function resolveSkin(name: string): Promise<string> {
  try {
    const info = (await api.getSkinInfo()) as { skin_url?: string } | null;
    const raw = info?.skin_url || "";
    if (raw) {
      // http(s) / data: load directly; a local file needs the asset protocol
      return raw.startsWith("http") || raw.startsWith("data:")
        ? raw
        : convertFileSrc(raw);
    }
  } catch {
    /* not running under Tauri (plain-browser dev) — fall through */
  }
  return `https://mc-heads.net/skin/${encodeURIComponent(name)}`;
}

type Props = {
  name: string;
  width?: number;
  height?: number;
  className?: string;
};

/**
 * Live 3D Minecraft character with the player's actual skin.
 *
 * The canvas is created imperatively (not via JSX) so React StrictMode's
 * double-invoke in dev gets a fresh WebGL context each pass — a canvas that
 * already had one disposed cannot hand out a second.
 */
export default function SkinModel({ name, width = 300, height = 340, className }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const canvas = document.createElement("canvas");
    host.appendChild(canvas);

    let viewer: SkinViewer;
    try {
      viewer = new SkinViewer({ canvas, width, height, zoom: 0.92 });
    } catch {
      /* no WebGL — leave the slot empty rather than crash the hero */
      canvas.remove();
      return;
    }

    // Wave emote (right arm) + a slow turntable so the wave reads from every
    // angle. Zoom/pan stay off so the canvas never swallows wheel or drag
    // meant for the page.
    viewer.animation = new WaveAnimation("right");
    viewer.animation.speed = 1.1;
    viewer.autoRotate = true;
    viewer.autoRotateSpeed = 0.55;
    viewer.controls.enableZoom = false;
    viewer.controls.enablePan = false;

    let cancelled = false;
    void resolveSkin(name)
      .then((url) => {
        if (cancelled || !url) return;
        return viewer.loadSkin(url).then(
          () => {
            if (!cancelled) console.log(`[SkinModel] skin ok: ${url}`);
          },
          () => {
            if (cancelled) return;
            console.warn(`[SkinModel] skin failed (${url}) — Steve fallback`);
            return viewer.loadSkin(FALLBACK_SKIN).catch((e) => {
              console.warn("[SkinModel] fallback also failed", e);
            });
          },
        );
      })
      .catch((e) => {
        console.warn("[SkinModel] resolveSkin threw", e);
        if (!cancelled) {
          void viewer.loadSkin(FALLBACK_SKIN).catch((err) => {
            console.warn("[SkinModel] fallback also failed", err);
          });
        }
      });

    return () => {
      cancelled = true;
      viewer.dispose();
      canvas.remove();
    };
  }, [name, width, height]);

  return <div ref={hostRef} className={className} aria-hidden />;
}
