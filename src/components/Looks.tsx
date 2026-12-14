import { useEffect, useMemo, useState } from "react";
import { HeaderRow, PageShell } from "./PageShell";
import { api } from "../lib/tauri";
import { useWallet } from "../stores/wallet";
import {
  COSMETIC_TABS,
  artUrl,
  prefetchArt,
  tabEntries,
  type CosmeticEntry,
  type CosmeticTab,
} from "../lib/cosmetics";
import { CoinDot, CosCard, CosPreviewModal } from "./CosmeticPreview";
import { Gate } from "./Cosmetics";

/** Website checkout — the site credits coins server-side (site/COINS.md). */
const COINS_URL = "https://isolateclient.in/coins";

type Filter = "all" | "owned" | "not";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "owned", label: "Owned" },
  { id: "not", label: "Not owned" },
];

/**
 * Looks — the collection view. Every cosmetic in the catalog with what we
 * already own highlighted, and Buy buttons right here for the rest. Same
 * wallet, same Firebase session, same login gate as the Store page.
 */
export default function Looks() {
  const w = useWallet();
  const [tab, setTab] = useState<CosmeticTab>("capes");
  const [filter, setFilter] = useState<Filter>("all");
  const [, setArtTick] = useState(0);
  const [preview, setPreview] = useState<CosmeticEntry | null>(null);

  useEffect(() => {
    void w.start();
  }, []);

  const entries = useMemo(
    () => (w.bundle ? tabEntries(w.bundle, tab) : []),
    [w.bundle, tab],
  );

  const shown = useMemo(
    () =>
      entries.filter((e) =>
        filter === "all"
          ? true
          : filter === "owned"
            ? !!w.owned[e.id]
            : !w.owned[e.id],
      ),
    [entries, filter, w.owned],
  );

  const counts = useMemo(() => {
    const b = w.bundle;
    if (!b) return null;
    const out = {} as Record<CosmeticTab, number>;
    for (const t of COSMETIC_TABS) out[t.id] = tabEntries(b, t.id).length;
    return out;
  }, [w.bundle]);

  /** Owned / total across the whole catalog (deduped by id). */
  const summary = useMemo(() => {
    const b = w.bundle;
    if (!b) return null;
    const all = COSMETIC_TABS.flatMap((t) => tabEntries(b, t.id));
    const owned = all.filter((e) => w.owned[e.id]).length;
    return { owned, total: all.length };
  }, [w.bundle, w.owned]);

  // One batched IPC call fills every `local:` art tile on this tab; the tick
  // re-renders so already-mounted cards pick their art out of the cache.
  useEffect(() => {
    if (!w.uid || entries.length === 0) return;
    let alive = true;
    void prefetchArt(entries).then(() => {
      if (alive) setArtTick((t) => t + 1);
    });
    return () => {
      alive = false;
    };
  }, [entries, w.uid]);

  if (!w.ready) {
    return (
      <PageShell>
        <HeaderRow title="Looks" />
        <div className="sx-body cos-loading">Checking your session…</div>
      </PageShell>
    );
  }

  if (!w.uid) {
    return (
      <PageShell>
        <HeaderRow title="Looks" />
        <div className="sx-body">
          <Gate />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <HeaderRow
        title="Looks"
        right={
          <div className="cos-bar">
            <span className="cos-balance" title="Isolate Coins — updates live">
              <CoinDot />
              <b>{w.coins ?? "…"}</b>
              <i>coins</i>
            </span>
            <button
              type="button"
              className="cos-topup"
              title="Buy coin packs on isolateclient.in"
              onClick={() => void api.openUrl(COINS_URL)}
            >
              + Buy coins
            </button>
          </div>
        }
      />
      <div className="sx-body">
        {w.opError && (
          <div className="cos-err cos-err-bar" role="alert">
            <span>{w.opError}</span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={w.clearOpError}
            >
              ×
            </button>
          </div>
        )}

        <div className="lk-top">
          <span className="lk-summary">
            {summary
              ? `You own ${summary.owned} of ${summary.total} cosmetics`
              : "Loading your collection…"}
          </span>
          <div className="lk-filter" role="group" aria-label="Filter">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`lk-chip${filter === f.id ? " on" : ""}`}
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div
          className="cos-tabs"
          role="tablist"
          aria-label="Cosmetic categories"
        >
          {COSMETIC_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`cos-tab${tab === t.id ? " on" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              <span>{counts ? counts[t.id] : "…"}</span>
            </button>
          ))}
        </div>

        {!w.bundle ? (
          w.catalogError ? (
            <div className="cos-empty" role="alert">
              <span>{w.catalogError}</span>
              <button
                type="button"
                className="cos-retry"
                disabled={w.catalogLoading}
                onClick={() => void w.reloadCatalog()}
              >
                {w.catalogLoading ? "Trying again…" : "Retry"}
              </button>
            </div>
          ) : (
            <div className="cos-empty">Loading the catalog…</div>
          )
        ) : shown.length === 0 ? (
          <div className="cos-empty">
            {filter === "owned"
              ? "You don't own anything in this category yet — buy some below by switching the filter."
              : filter === "not"
                ? "You own everything in this category — nice collection!"
                : "Nothing here yet — this category has no cosmetics in the catalog."}
          </div>
        ) : (
          <div className="cos-grid">
            {shown.map((e) => (
              <CosCard
                key={e.id}
                entry={e}
                owned={!!w.owned[e.id]}
                coins={w.coins}
                busy={w.buyingId === e.id}
                flat={artUrl(e.texture)}
                onBuy={w.buy}
                onOpen={setPreview}
              />
            ))}
          </div>
        )}
      </div>

      {preview && (
        <CosPreviewModal
          entry={preview}
          owned={!!w.owned[preview.id]}
          coins={w.coins}
          onBuy={w.buy}
          onClose={() => setPreview(null)}
        />
      )}
    </PageShell>
  );
}
