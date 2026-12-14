import { memo, useEffect, useRef, useState } from "react";
import { IdleAnimation, SkinViewer } from "skinview3d";
import { artUrl, type CosmeticEntry } from "../lib/cosmetics";
import {
  cachedPreview,
  previewKind,
  requestPreview,
  resolveSource,
} from "../lib/preview3d";

/** The preview's two-circle coin glyph. */
export function CoinDot({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="9" cy="14" r="5" fill="#f5a524" />
      <circle cx="16" cy="10" r="4" fill="#f5a524" />
    </svg>
  );
}

const NEUTRAL_SKIN = "https://mc-heads.net/skin/Steve";

/**
 * One card's artwork: the shared-renderer's 3D WebP snapshot when the
 * cosmetic has a 3D form, otherwise its flat texture. Never creates a WebGL
 * context of its own — the grid stays on the single shared one.
 */
export const CosmeticArt = memo(function CosmeticArt({
  entry,
  flat,
  onOpen,
}: {
  entry: CosmeticEntry;
  flat: string | null;
  onOpen: (entry: CosmeticEntry) => void;
}) {
  const kind = previewKind(entry);
  const ref = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const [snap, setSnap] = useState<string | null>(() => cachedPreview(entry));

  // Only queue renders for cards close to the viewport. Every mounted card
  // would otherwise enter the shared queue, and a 190-item tab would keep the
  // renderer busy for ~15s while the user is trying to scroll.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (list) => {
        if (list.some((x) => x.isIntersecting)) setNear(true);
      },
      { rootMargin: "320px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!kind || !near || snap) return;
    let alive = true;
    void requestPreview(entry).then((url) => {
      if (alive && url) setSnap(url);
    });
    return () => {
      alive = false;
    };
    // `flat` is in here on purpose: a first attempt made while the mod jar
    // was mid-rewrite resolves null, and the art arriving afterwards is the
    // signal that the jar is readable again — retry then instead of leaving
    // a permanent "3D…" badge.
  }, [entry, kind, near, snap, flat]);

  const src = snap ?? flat;
  return (
    <button
      type="button"
      ref={ref}
      className="cos-art"
      onClick={() => onOpen(entry)}
      aria-label={`View ${entry.displayName}`}
      title={kind ? "View in 3D" : "View"}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          className={snap ? "is3d" : undefined}
        />
      ) : (
        <span className="cos-art-ph" aria-hidden />
      )}
      {kind && (
        <span className={`cos-3d${snap ? "" : " waiting"}`} aria-hidden>
          {snap ? "3D" : "3D…"}
        </span>
      )}
    </button>
  );
});

type CardProps = {
  entry: CosmeticEntry;
  owned: boolean;
  coins: number | null;
  busy: boolean;
  flat: string | null;
  onBuy: (entry: CosmeticEntry) => void;
  onOpen: (entry: CosmeticEntry) => void;
};

/** Memoized so a balance or purchase change repaints only the cards that
 *  actually changed instead of all ~190. */
export const CosCard = memo(function CosCard({
  entry,
  owned,
  coins,
  busy,
  flat,
  onBuy,
  onOpen,
}: CardProps) {
  return (
    <div className={`cos-card${owned ? " owned" : ""}`}>
      <CosmeticArt entry={entry} flat={flat} onOpen={onOpen} />
      <div className="cos-name" title={entry.displayName}>
        {entry.displayName}
      </div>
      <div className="cos-row">
        <span className="cos-price">
          <CoinDot size={14} />
          {entry.price}
        </span>
        {owned ? (
          <span className="cos-owned">Owned</span>
        ) : (
          <button
            type="button"
            className="cos-buy"
            disabled={busy || coins === null}
            onClick={() => onBuy(entry)}
          >
            {busy ? "…" : "Buy"}
          </button>
        )}
      </div>
    </div>
  );
});

/** A live, drag-to-rotate viewer — the only second WebGL context we allow. */
function LiveViewer({ entry, size = 300 }: { entry: CosmeticEntry; size?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let v: SkinViewer | null = null;
    host.current?.replaceChildren();

    void (async () => {
      const kind = previewKind(entry);
      const src = await resolveSource(entry);
      if (!alive || !src || !host.current) {
        if (alive) setFailed(true);
        return;
      }
      try {
        v = new SkinViewer({
          canvas: document.createElement("canvas"),
          width: size,
          height: size,
        });
        v.autoRotate = true;
        v.animation = new IdleAnimation();
        if (kind === "skin") {
          await v.loadSkin(src, {
            model: entry.model === "slim" ? "slim" : "default",
          });
        } else {
          await v.loadSkin(NEUTRAL_SKIN, { model: "default" });
          await v.loadCape(src, {
            backEquipment: kind === "elytra" ? "elytra" : "cape",
          });
        }
        if (!alive) return;
        host.current?.appendChild(v.canvas);
      } catch {
        if (alive) setFailed(true);
      }
    })();

    return () => {
      alive = false;
      if (v && !v.disposed) v.dispose();
      host.current?.replaceChildren();
    };
  }, [entry, size]);

  if (failed) return null;
  return <div className="cpv-live" ref={host} />;
}

/**
 * Card spotlight — click any Store/Looks tile for a big real 3D render you
 * can drag around. This is where the second WebGL context lives; the grid
 * itself only ever shows cached WebP snapshots.
 */
export function CosPreviewModal({
  entry,
  owned,
  coins,
  onBuy,
  onClose,
}: {
  entry: CosmeticEntry;
  owned: boolean;
  coins: number | null;
  onBuy: (entry: CosmeticEntry) => void;
  onClose: () => void;
}) {
  const kind = previewKind(entry);
  const flat = artUrl(entry.texture);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const label =
    kind === "skin"
      ? "Skin"
      : kind === "elytra"
        ? "Elytra"
        : kind === "cape"
          ? "Cape"
          : entry.category;

  return (
    <div
      className="cpv-ov"
      role="dialog"
      aria-modal="true"
      aria-label={entry.displayName}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cpv">
        <button
          type="button"
          className="cpv-x"
          aria-label="Close preview"
          onClick={onClose}
        >
          ×
        </button>

        <div className="cpv-stage">
          {kind ? (
            <LiveViewer entry={entry} />
          ) : flat ? (
            <img className="cpv-flat" src={flat} alt="" />
          ) : (
            <span className="cos-art-ph" aria-hidden />
          )}
        </div>

        <div className="cpv-meta">
          <h3 className="cpv-name">{entry.displayName}</h3>
          <div className="cpv-tags">
            <span className="cpv-kind">{label}</span>
            <span className="cpv-price">
              <CoinDot size={14} />
              {entry.price}
            </span>
            {owned && <span className="cpv-owned">Owned</span>}
          </div>
          <p className="cpv-hint">
            {kind
              ? "Drag the model to rotate it."
              : "This cosmetic is a flat texture — there is no 3D model for it."}
          </p>
          {!owned && (
            <button
              type="button"
              className="cos-buy cpv-buy"
              disabled={coins === null}
              onClick={() => onBuy(entry)}
            >
              Buy for {entry.price}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
