import { useEffect, useMemo, useState } from "react";
import { useApp } from "../stores/app";
import { api } from "../lib/tauri";
import {
  createInstance,
  installInstance,
  playInstance,
  stopGame,
} from "../lib/actions";
import type { Instance, Loader, VersionGroup } from "../lib/types";
import IsolateLogo from "./IsolateLogo";
import { HeaderRow, PageShell, SearchField } from "./PageShell";
import {
  ArrowUp,
  Check,
  Download,
  FolderOpen,
  LayoutGrid,
  List,
  MoreHorizontal,
  Play,
  Plus,
  Settings2,
  Trash2,
  X,
} from "lucide-react";

const LOADERS: { id: Loader; label: string }[] = [
  { id: "vanilla", label: "Vanilla" },
  { id: "fabric", label: "Fabric" },
  { id: "quilt", label: "Quilt" },
  { id: "forge", label: "Forge" },
];

/**
 * The two (version, loader) pairs IsolateClientMod ships for — mirrored from
 * `ISOLATE_MOD_TARGETS` in src-tauri/src/lib.rs. The "Isolate Mod Support"
 * cards on the create screen build exactly these.
 */
const ISOLATE_TARGETS: { version: string; loader: Loader; note: string }[] = [
  { version: "1.21.11", loader: "fabric", note: "Latest Isolate client" },
  { version: "1.8.9", loader: "forge", note: "Classic Isolate" },
];

/** Mirrors loader_supports() in the backend — which loaders accept which MC versions. */
function loaderSupports(loader: Loader, ver: string): boolean {
  const p = ver.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const v: [number, number, number] = [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
  if (loader === "vanilla") return true;
  if (loader === "fabric" || loader === "quilt")
    return v[0] > 1 || (v[0] === 1 && (v[1] > 14 || (v[1] === 14 && v[2] >= 0)));
  if (loader === "forge") return v[0] === 1 && v[1] === 8 && v[2] === 9;
  return false;
}

/** Mirrors isolate_mod_supports() — does this combo actually get the mod? */
function isolateReady(loader: Loader, ver: string): boolean {
  return ISOLATE_TARGETS.some((t) => t.loader === loader && t.version === ver);
}

/**
 * Profiles page (UI spec §1) — single big page panel with a header row
 * (title + search + view toggle | sort box) over a 3-column card grid.
 * The selected card is global state (spec §5): it drives the Play page's
 * version chip and Launch button.
 */
export default function Instances() {
  const instances = useApp((s) => s.instances);
  const installing = useApp((s) => s.installing);
  const gameRunning = useApp((s) => s.gameRunning);
  const playingInstance = useApp((s) => s.playingInstance);
  const launching = useApp((s) => s.launching);
  const refreshInstances = useApp((s) => s.refreshInstances);
  const notify = useApp((s) => s.notify);
  const setPage = useApp((s) => s.setPage);
  const config = useApp((s) => s.config);
  const selectedInstance = useApp((s) => s.selectedInstance);
  const setSelectedInstance = useApp((s) => s.setSelectedInstance);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Instance | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sortAsc, setSortAsc] = useState(true);
  const [menu, setMenu] = useState<string | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");

  useEffect(() => {
    void refreshInstances();
  }, [refreshInstances]);

  // Seed the global selection with the most recently played profile (spec §5:
  // selection drives the Play page — it must never be empty when profiles exist).
  useEffect(() => {
    if (selectedInstance) return;
    const pool = instances.filter((i) => (i.play_seconds ?? 0) > 0 || i.installed);
    if (!pool.length) return;
    const best = [...pool].sort(
      (a, b) => (b.play_seconds ?? 0) - (a.play_seconds ?? 0),
    )[0];
    setSelectedInstance(best.name);
  }, [instances, selectedInstance, setSelectedInstance]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = instances.filter(
      (i) =>
        !term ||
        i.name.toLowerCase().includes(term) ||
        i.version.toLowerCase().includes(term) ||
        i.loader.toLowerCase().includes(term),
    );
    const cmp = (x: string, y: string) =>
      x.localeCompare(y, undefined, { numeric: true });
    return [...list].sort((a, b) =>
      sortAsc ? cmp(a.version, b.version) : cmp(b.version, a.version),
    );
  }, [instances, q, sortAsc]);

  const clientName = config.name || "Isolate Client";

  /** Shared play/stop behaviour, lifted from the old card buttons. */
  function togglePlay(i: Instance) {
    const active =
      launching === i.name || (gameRunning && playingInstance === i.name);
    if (!active) {
      void playInstance(i);
    } else if (gameRunning) {
      void stopGame();
    } else {
      // still in the launch sequence — dismiss overlay
      useApp.getState().setLaunching(null);
      void api.stopGame().catch(() => undefined);
    }
  }

  const header = (
    <HeaderRow
      title="Your Profiles"
      search={
        <SearchField
          value={q}
          onChange={setQ}
          noun="profiles"
          count={shown.length}
        />
      }
      tail={
        <button
          className={`sx-view${view === "grid" ? " on" : ""}`}
          title={view === "grid" ? "Switch to list view" : "Switch to grid view"}
          onClick={() => setView((v) => (v === "grid" ? "list" : "grid"))}
        >
          {view === "grid" ? <LayoutGrid size={16} /> : <List size={16} />}
        </button>
      }
      right={
        <div className="sx-hb-box" style={{ width: 180 }}>
          <button
            className="sx-sort"
            title="Sort by version"
            onClick={() => setSortAsc((v) => !v)}
          >
            <ArrowUp size={15} className={sortAsc ? "" : "flip"} aria-hidden />
            Version
          </button>
        </div>
      }
    />
  );

  const body =
    view === "grid" ? (
      <div className="sx-grid">
        {shown.map((i) => (
          <ProfileCard
            key={i.name}
            instance={i}
            clientName={clientName}
            selected={selectedInstance === i.name}
            prog={installing[i.name]}
            menuOpen={menu === i.name}
            onSelect={() => setSelectedInstance(i.name)}
            onMenu={() => setMenu(menu === i.name ? null : i.name)}
            onCloseMenu={() => setMenu(null)}
            onExplore={() => {
              setSelectedInstance(i.name);
              setPage("mods");
            }}
            onEdit={() => {
              setMenu(null);
              setEditing(i);
            }}
            onDelete={() => {
              setMenu(null);
              setConfirming(i.name);
            }}
            onInstall={() => {
              setMenu(null);
              void installInstance(i.name);
            }}
            onPlay={() => {
              setMenu(null);
              togglePlay(i);
            }}
          />
        ))}
        <CreateTile onClick={() => setCreating(true)} />
      </div>
    ) : (
      <div className="sx-list">
        {shown.map((i) => {
          const loaderLabel =
            LOADERS.find((l) => l.id === i.loader)?.label ?? i.loader;
          const isSel = selectedInstance === i.name;
          return (
            <div
              key={i.name}
              className={`sx-row${isSel ? " sel" : ""}`}
              onClick={() => setSelectedInstance(i.name)}
            >
              <IsolateLogo size={24} color="var(--accent)" />
              <div className="sx-row-meta">
                <span className="sx-row-name">{i.name}</span>
                <span className="sx-row-sub">
                  {clientName} + {loaderLabel} {i.version}
                </span>
              </div>
              <span className="badge">{i.version}</span>
              {isSel && (
                <span className="sx-check sm" aria-hidden>
                  <Check size={11} strokeWidth={3} />
                </span>
              )}
              <button
                className="sx-cta sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedInstance(i.name);
                  setPage("mods");
                }}
              >
                Explore
              </button>
              <button
                className="sx-cta sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditing(i);
                }}
              >
                Settings
              </button>
              <button
                className="sx-cta sm icon"
                title="More actions"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu(menu === i.name ? null : i.name);
                }}
              >
                <MoreHorizontal size={15} />
              </button>
              {menu === i.name && (
                <>
                  <div className="menu-back" onClick={() => setMenu(null)} />
                  <div className="sx-menu">
                    <ProfileMenuItems
                      instance={i}
                      installing={!!installing[i.name]}
                      onInstall={() => {
                        setMenu(null);
                        void installInstance(i.name);
                      }}
                      onPlay={() => {
                        setMenu(null);
                        togglePlay(i);
                      }}
                      onFolder={() => {
                        setMenu(null);
                        void api.openInstanceFolder(i.name);
                      }}
                      onEdit={() => {
                        setMenu(null);
                        setEditing(i);
                      }}
                      onDelete={() => {
                        setMenu(null);
                        setConfirming(i.name);
                      }}
                    />
                  </div>
                </>
              )}
            </div>
          );
        })}
        <button
          className="sx-create row"
          onClick={() => setCreating(true)}
        >
          <Plus size={20} strokeWidth={1.5} />
          <span>Create Profile</span>
        </button>
      </div>
    );

  return (
    <div className="sx-wrap">
      <PageShell>
        {header}
        <div className="sx-body">
          {body}
          {instances.length > 0 && shown.length === 0 && (
            <div className="empty">
              <div className="big">No profiles match</div>
              Nothing found for “{q}”.
            </div>
          )}
        </div>
      </PageShell>

      {creating && (
        <CreateModal
          close={() => setCreating(false)}
          onCreated={async (name) => {
            setCreating(false);
            await refreshInstances();
            setSelectedInstance(name);
            notify("ok", `Created "${name}"`);
          }}
        />
      )}

      {editing && (
        <InstanceSettingsModal
          instance={editing}
          close={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refreshInstances();
            notify("ok", "Instance settings saved");
          }}
        />
      )}

      {confirming && (
        <div className="overlay" onClick={() => setConfirming(null)}>
          <div
            className="modal"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <h2>Delete instance?</h2>
            </header>
            <div className="body">
              <p style={{ margin: 0 }}>
                <strong>{confirming}</strong> and all of its saves, mods and
                worlds will be permanently removed.
              </p>
            </div>
            <footer>
              <button className="btn ghost" onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button
                className="btn danger"
                onClick={async () => {
                  const r = await api.deleteInstance(confirming);
                  setConfirming(null);
                  if (r.error) notify("err", r.error);
                  else {
                    await refreshInstances();
                    notify("ok", "Instance deleted");
                  }
                }}
              >
                Delete
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- profile card (UI spec §1.3) ---------------- */

function ProfileCard({
  instance: i,
  clientName,
  selected,
  prog,
  menuOpen,
  onSelect,
  onMenu,
  onCloseMenu,
  onExplore,
  onEdit,
  onDelete,
  onInstall,
  onPlay,
}: {
  instance: Instance;
  clientName: string;
  selected: boolean;
  prog?: { pct: number; message?: string; error?: string | null; done?: boolean };
  menuOpen: boolean;
  onSelect: () => void;
  onMenu: () => void;
  onCloseMenu: () => void;
  onExplore: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onInstall: () => void;
  onPlay: () => void;
}) {
  const launching = useApp((s) => s.launching);
  const gameRunning = useApp((s) => s.gameRunning);
  const playingInstance = useApp((s) => s.playingInstance);

  const loaderLabel = LOADERS.find((l) => l.id === i.loader)?.label ?? i.loader;
  const active =
    launching === i.name || (gameRunning && playingInstance === i.name);

  return (
    <div className={`sx-card${selected ? " sel" : ""}`} onClick={onSelect}>
      {selected && (
        <span className="sx-check" aria-hidden>
          <Check size={14} strokeWidth={3} />
        </span>
      )}

      <div className="sx-card-head">
        <span className="sx-card-ico" aria-hidden>
          <IsolateLogo size={48} color="var(--accent)" />
        </span>
        <div className="sx-card-meta">
          <div className="sx-card-name">{i.name}</div>
          <div className="sx-card-sub">
            {clientName} + {loaderLabel} {i.version}
          </div>
        </div>
      </div>

      <div className="sx-card-sep" aria-hidden />

      {prog && (
        <div className="sx-prog">
          <div className="bar">
            <i style={{ width: `${Math.max(2, prog.pct)}%` }} />
          </div>
          <span className="faint">{prog.error ?? prog.message}</span>
        </div>
      )}

      <div className="sx-acts">
        <button
          className="sx-cta"
          title="Mods and resources for this profile"
          onClick={(e) => {
            e.stopPropagation();
            onExplore();
          }}
        >
          Explore
        </button>
        <button
          className="sx-cta"
          title="Profile settings"
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          Settings
        </button>
        <button
          className="sx-cta icon"
          title="More actions"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            onMenu();
          }}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>

      {menuOpen && (
        <>
          <div className="menu-back" onClick={onCloseMenu} />
          <div className="sx-menu">
            <ProfileMenuItems
              instance={i}
              installing={!!prog}
              onInstall={onInstall}
              onPlay={onPlay}
              onFolder={() => {
                onCloseMenu();
                void api.openInstanceFolder(i.name);
              }}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** Context menu shared by the grid card and the list row (spec §1.3: "⋯"). */
function ProfileMenuItems({
  instance: i,
  installing,
  onInstall,
  onPlay,
  onFolder,
  onEdit,
  onDelete,
}: {
  instance: Instance;
  installing: boolean;
  onInstall: () => void;
  onPlay: () => void;
  onFolder: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const gameRunning = useApp((s) => s.gameRunning);
  const launching = useApp((s) => s.launching);
  const playingInstance = useApp((s) => s.playingInstance);
  const active =
    launching === i.name || (gameRunning && playingInstance === i.name);

  return (
    <>
      {i.installed ? (
        <button onClick={onPlay}>
          {active ? (
            <>
              <X size={14} aria-hidden /> Close game
            </>
          ) : (
            <>
              <Play size={14} aria-hidden /> Play
            </>
          )}
        </button>
      ) : (
        <button onClick={onInstall} disabled={installing}>
          <Download size={14} aria-hidden />
          {installing ? "Installing…" : "Install"}
        </button>
      )}
      <button onClick={onFolder}>
        <FolderOpen size={14} aria-hidden /> Open Folder
      </button>
      <button onClick={onEdit}>
        <Settings2 size={14} aria-hidden /> Profile Settings
      </button>
      <button className="danger" onClick={onDelete}>
        <Trash2 size={14} aria-hidden /> Delete
      </button>
    </>
  );
}

/** Spec §1.4 — always the last grid cell. */
function CreateTile({ onClick }: { onClick: () => void }) {
  return (
    <button className="sx-create" onClick={onClick}>
      <Plus size={28} strokeWidth={1.5} aria-hidden />
      <span>Create Profile</span>
    </button>
  );
}

/* ---------------- create modal ---------------- */

function CreateModal({
  close,
  onCreated,
}: {
  close: () => void;
  onCreated: (name: string) => void | Promise<void>;
}) {
  const [name, setName] = useState("");
  const [loader, setLoader] = useState<Loader>("vanilla");
  const [groups, setGroups] = useState<VersionGroup[]>([]);
  const [group, setGroup] = useState("");
  const [version, setVersion] = useState("");
  const [loaderVersions, setLoaderVersions] = useState<string[]>([]);
  const [loaderVersion, setLoaderVersion] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [vq, setVq] = useState("");

  // Load the version catalog once.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const r = await api.getMinecraftVersions(false);
      if (!alive) return;
      setLoading(false);
      if (r.error || !r.versions?.length) {
        setErr(r.error ?? "Could not load the Minecraft version list.");
        return;
      }
      setGroups(r.versions);
      const g = r.versions[0]?.group ?? "";
      setGroup(g);
      const v = r.versions[0]?.versions[0] ?? "";
      setVersion(v);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Load loader versions when the loader changes.
  useEffect(() => {
    if (loader === "vanilla") {
      setLoaderVersions([]);
      setLoaderVersion("");
      return;
    }
    let alive = true;
    void (async () => {
      const r = await api.getLoaderVersions(loader);
      if (!alive) return;
      const list = r.versions ?? [];
      setLoaderVersions(list);
      setLoaderVersion(list[0] ?? "");
    })();
    return () => {
      alive = false;
    };
  }, [loader]);

  const q = vq.trim().toLowerCase();
  // Versions the selected loader actually accepts (loaderSupports mirrors the
  // backend), narrowed further by the search box. Empty groups disappear.
  const visibleGroups = useMemo(
    () =>
      groups
        .map((g) => ({
          ...g,
          versions: g.versions.filter(
            (v) => loaderSupports(loader, v) && (!q || v.toLowerCase().includes(q)),
          ),
        }))
        .filter((g) => g.versions.length > 0),
    [groups, loader, q],
  );

  const currentGroup = useMemo(
    () => visibleGroups.find((g) => g.group === group) ?? visibleGroups[0],
    [visibleGroups, group],
  );

  // The loader/search can invalidate the current pick — snap back to the
  // first visible version so Create never submits an unsupported combo.
  useEffect(() => {
    if (!visibleGroups.length) return;
    const flat = visibleGroups.flatMap((g) => g.versions);
    if (flat.includes(version)) return;
    const first = flat[0] ?? "";
    setVersion(first);
    const owner = visibleGroups.find((g) => g.versions.includes(first));
    if (owner) setGroup(owner.group);
  }, [visibleGroups, version]);

  /** One-click path behind the Isolate Mod Support cards. */
  async function quickCreate(t: (typeof ISOLATE_TARGETS)[number]) {
    const instName = name.trim() || `Isolate ${t.version}`;
    setBusy(true);
    setErr(null);
    // Fabric needs an explicit loader version; Forge falls back to the
    // known-good build inside the backend when left empty.
    let lv = "";
    if (t.loader !== "vanilla") {
      const r = await api.getLoaderVersions(t.loader);
      lv = r.versions?.[0] ?? "";
      if (t.loader === "fabric" && !lv) {
        setBusy(false);
        setErr("Couldn't reach the Fabric meta service — try again.");
        return;
      }
    }
    const e = await createInstance(instName, t.version, t.loader, lv);
    setBusy(false);
    if (e) return setErr(e);
    await onCreated(instName);
  }

  async function submit() {
    if (!name.trim()) return setErr("Give the instance a name.");
    if (!version) return setErr("Pick a Minecraft version.");
    if (loader !== "vanilla" && !loaderVersion)
      return setErr("Pick a loader version.");
    setBusy(true);
    setErr(null);
    const e = await createInstance(
      name.trim(),
      version,
      loader,
      loaderVersion || "",
    );
    setBusy(false);
    if (e) return setErr(e);
    await onCreated(name.trim());
  }

  return (
    <div className="overlay" onClick={close}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>New instance</h2>
          <button className="iconbtn" onClick={close} aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </header>

        <div className="body">
          {/* Isolate Mod Support — one-click creation for the only two combos
              the companion mod ships for (mirrors ISOLATE_MOD_TARGETS). */}
          <div className="iso-card">
            <div className="iso-head">
              <span className="iso-title">Isolate Mod Support</span>
              <span className="iso-sub">One-click setup · mod installs itself</span>
            </div>
            <div className="iso-grid">
              {ISOLATE_TARGETS.map((t) => (
                <button
                  key={`${t.version}-${t.loader}`}
                  className="iso-tile"
                  disabled={busy}
                  onClick={() => void quickCreate(t)}
                >
                  <span className="iso-ver">{t.version}</span>
                  <span className="iso-meta">
                    {t.loader} · {t.note}
                  </span>
                  <span className="iso-go">
                    {busy ? "Working…" : "Create instance"}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <label className="field">
            <span>Name</span>
            <input
              type="text"
              value={name}
              placeholder="My Pack"
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Mod loader</span>
            <select
              value={loader}
              onChange={(e) => setLoader(e.target.value as Loader)}
            >
              {LOADERS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>

          <div className="field">
            <span
              style={{
                display: "block",
                fontSize: 12,
                fontWeight: 600,
                color: "var(--muted)",
                marginBottom: 6,
              }}
            >
              Version
            </span>

            {loading ? (
              <div className="picker">
                <div
                  className="col"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--faint)",
                  }}
                >
                  Loading versions…
                </div>
              </div>
            ) : groups.length === 0 ? (
              <div className="hint">
                Version list unavailable — check your connection.
              </div>
            ) : visibleGroups.length === 0 ? (
              <div className="hint">
                No {loader !== "vanilla" ? `${loader} ` : ""}versions
                {q ? ` matching “${vq}”` : ""} — try another search.
              </div>
            ) : (
              <>
                <input
                  type="text"
                  className="vsearch"
                  value={vq}
                  placeholder="Search versions…"
                  onChange={(e) => setVq(e.target.value)}
                />
                <div className="picker">
                  <div className="col" style={{ maxWidth: 130 }}>
                    {visibleGroups.map((g) => (
                      <div
                        key={g.group}
                        className={`item ${g.group === group ? "on" : ""}`}
                        onClick={() => {
                          setGroup(g.group);
                          setVersion(g.versions[0] ?? "");
                        }}
                      >
                        {g.group}
                      </div>
                    ))}
                  </div>
                  <div className="col">
                    {(currentGroup?.versions ?? []).map((v) => (
                      <div
                        key={v}
                        className={`item ${v === version ? "on" : ""}`}
                        onClick={() => setVersion(v)}
                      >
                        {v}
                        {isolateReady(loader, v) && (
                          <span
                            className="iso-mark"
                            title="Isolate mod supported"
                          >
                            ISO
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                  {loader !== "vanilla" && (
                    <div className="col" style={{ maxWidth: 150 }}>
                      <div className="head">{loader} version</div>
                      {loaderVersions.map((v) => (
                        <div
                          key={v}
                          className={`item ${v === loaderVersion ? "on" : ""}`}
                          onClick={() => setLoaderVersion(v)}
                        >
                          {v}
                        </div>
                      ))}
                      {loaderVersions.length === 0 && (
                        <div className="faint" style={{ padding: 9 }}>
                          None available
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="hint">
              {version
                ? `Minecraft ${version}${
                    loader !== "vanilla"
                      ? ` · ${loader} ${loaderVersion || "—"}`
                      : ""
                  }${
                    isolateReady(loader, version)
                      ? " · Isolate mod auto-installs"
                      : ""
                  }`
                : "Select a version"}
            </div>
          </div>

          {err && (
            <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 4 }}>
              {err}
            </div>
          )}
        </div>

        <footer>
          <button className="btn ghost" onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => void submit()}
          >
            {busy ? "Creating…" : "Create"}
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ---------------- per-instance settings ---------------- */

function InstanceSettingsModal({
  instance,
  close,
  onSaved,
}: {
  instance: Instance;
  close: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const java = useApp((s) => s.java);

  const [ram, setRam] = useState(String(instance.ram_mb ?? 4096));
  const [jvm, setJvm] = useState(instance.jvm_args ?? "");
  const [javaPath, setJavaPath] = useState(instance.java_path ?? "");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    await api.saveInstanceSettings(instance.name, {
      ram_mb: Math.max(512, Number(ram) || 4096),
      jvm_args: jvm,
      java_path: javaPath,
    });
    setBusy(false);
    await onSaved();
  }

  return (
    <div className="overlay" onClick={close}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{instance.name}</h2>
          <button className="iconbtn" onClick={close} aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </header>
        <div className="body">
          <div className="meta row wrap" style={{ marginBottom: 16 }}>
            <span className="badge">{instance.version}</span>
            <span className="badge grey">{instance.loader}</span>
          </div>

          <label className="field">
            <span>Memory (MB)</span>
            <input
              type="number"
              min={512}
              step={512}
              value={ram}
              onChange={(e) => setRam(e.target.value)}
            />
            <div className="hint">
              Leave empty behaviour to default by typing 4096.
            </div>
          </label>

          <label className="field">
            <span>Extra JVM arguments</span>
            <input
              type="text"
              value={jvm}
              placeholder="-XX:+UseG1GC"
              onChange={(e) => setJvm(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Java</span>
            <select
              value={javaPath}
              onChange={(e) => setJavaPath(e.target.value)}
            >
              <option value="">Auto-detect</option>
              {java.map((j) => (
                <option key={j.path} value={j.path}>
                  Java {j.major} — {j.version}
                </option>
              ))}
            </select>
          </label>
        </div>
        <footer>
          <button className="btn ghost" onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </footer>
      </div>
    </div>
  );
}
