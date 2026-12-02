import { useEffect, useMemo, useState } from "react";
import { useApp } from "../stores/app";
import { api } from "../lib/tauri";
import {
  createInstance,
  formatPlaytime,
  installInstance,
  playInstance,
  stopGame,
} from "../lib/actions";
import type { Instance, Loader, VersionGroup } from "../lib/types";
import { pfSrc } from "../lib/pfIcon";
import {
  ArrowUp,
  FolderOpen,
  MoreHorizontal,
  Play,
  Plus,
  Puzzle,
  Search,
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

// Profile-icon tint per loader — light blue / mint ramp (60-30-10 palette).
const LOADER_TINT: Record<Loader, string> = {
  vanilla: "#d6e4ff",
  fabric: "#bcd4ff",
  quilt: "#a3c6ff",
  forge: "#07d35c",
};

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

export default function Instances() {
  const instances = useApp((s) => s.instances);
  const installing = useApp((s) => s.installing);
  const gameRunning = useApp((s) => s.gameRunning);
  const playingInstance = useApp((s) => s.playingInstance);
  const launching = useApp((s) => s.launching);
  const refreshInstances = useApp((s) => s.refreshInstances);
  const notify = useApp((s) => s.notify);
  const setPage = useApp((s) => s.setPage);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Instance | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sortAsc, setSortAsc] = useState(true);
  const [menu, setMenu] = useState<string | null>(null);
  // Detail-rail selection — falls back to the most recently played profile.
  const [detailPick, setDetailPick] = useState<string | null>(null);

  useEffect(() => {
    void refreshInstances();
  }, [refreshInstances]);

  // FastClient-style "selected" profile: most recently played (else first ready).
  const selected = useMemo(() => {
    const pool = instances.filter((i) => (i.play_seconds ?? 0) > 0 || i.installed);
    if (!pool.length) return null;
    return [...pool].sort((a, b) => (b.play_seconds ?? 0) - (a.play_seconds ?? 0))[0]
      .name;
  }, [instances]);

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

  // Profile shown in the right-hand detail rail.
  const detailName = detailPick ?? selected;
  const detail = useMemo(
    () => instances.find((i) => i.name === detailName) ?? shown[0] ?? null,
    [instances, detailName, shown],
  );

  return (
    <div className="page scroll">
      <div className="pf-layout">
      <div className="pf-col">
      <div className="row between" style={{ marginBottom: 14 }}>
        <div>
          <h1>Your Profiles</h1>
        </div>
      </div>

      {/* toolbar — search + version sort + create (Lunar-style top bar) */}
      <div className="pf-toolbar">
        <div className="pf-search">
          <Search aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search profiles..."
          />
        </div>
        <button
          className="pf-sort"
          title="Sort by version"
          onClick={() => setSortAsc((v) => !v)}
        >
          <ArrowUp aria-hidden className={sortAsc ? "" : "flip"} />
          Version
        </button>
        <button className="btn primary" onClick={() => setCreating(true)}>
          <Plus aria-hidden /> New Profile
        </button>
      </div>

      <div className="pf-grid">
        {shown.map((i) => {
          const prog = installing[i.name];
          const isSel = detailName === i.name;
          const loaderLabel =
            LOADERS.find((l) => l.id === i.loader)?.label ?? i.loader;
          return (
            <div
              key={i.name}
              className={`pf-card${isSel ? " sel" : ""}`}
              onClick={() => setDetailPick(i.name)}
            >
              {isSel && (
                <span className="pf-check" aria-hidden>
                  ✓
                </span>
              )}
              <div className="pf-head">
                <span
                  className="pf-ico"
                  style={{ background: LOADER_TINT[i.loader] ?? "#d6e4ff" }}
                  aria-hidden
                >
                  {i.name.slice(0, 1).toUpperCase()}
                  {pfSrc(i) && (
                    <img
                      src={pfSrc(i) as string}
                      alt=""
                      onError={(e) => (e.currentTarget.style.display = "none")}
                    />
                  )}
                </span>
                <div className="pf-meta">
                  <div className="pf-name">{i.name}</div>
                  <div className="pf-sub">
                    Isolate + {loaderLabel} {i.version}
                  </div>
                </div>
              </div>

              <div className="pf-tags">
                <span className="badge">{i.version}</span>
                <span className="badge grey">{loaderLabel}</span>
                <span className="pf-play">{formatPlaytime(i.play_seconds ?? 0)}</span>
              </div>

              {prog && (
                <div className="pf-prog">
                  <div className="bar">
                    <i style={{ width: `${Math.max(2, prog.pct)}%` }} />
                  </div>
                  <div className="faint" style={{ marginTop: 5 }}>
                    {prog.error ?? prog.message}
                  </div>
                </div>
              )}

              <div className="pf-actions">
                {i.installed ? (
                  (() => {
                    // This profile is launching or running → the button turns
                    // into "Close"; any other profile stays locked while a
                    // game is up.
                    const active =
                      launching === i.name ||
                      (gameRunning && playingInstance === i.name);
                    return (
                      <button
                        className={`pf-act primary${active ? " stop" : ""}`}
                        disabled={!active && (gameRunning || !!prog)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!active) {
                            void playInstance(i);
                          } else if (gameRunning) {
                            void stopGame();
                          } else {
                            // still in the launch sequence — dismiss overlay
                            useApp.getState().setLaunching(null);
                            void api.stopGame().catch(() => undefined);
                          }
                        }}
                      >
                        {active ? (
                          <>
                            <X aria-hidden /> Close
                          </>
                        ) : (
                          <>
                            <Play aria-hidden /> Play
                          </>
                        )}
                      </button>
                    );
                  })()
                ) : (
                  <button
                    className="pf-act primary"
                    disabled={!!prog}
                    onClick={(e) => {
                      e.stopPropagation();
                      void installInstance(i.name);
                    }}
                  >
                    {prog ? "Installing…" : "Install"}
                  </button>
                )}
                <button
                  className="pf-act"
                  title="Mods"
                  onClick={(e) => {
                  e.stopPropagation();
                  setPage("mods");
                }}
                >
                  <Puzzle aria-hidden /> Mods
                </button>
                <button
                  className="pf-act icon"
                  title="More actions"
                  onClick={(e) => {
                  e.stopPropagation();
                  setMenu(menu === i.name ? null : i.name);
                }}
                >
                  <MoreHorizontal aria-hidden />
                </button>
              </div>

              {menu === i.name && (
                <>
                  <div className="menu-back" onClick={() => setMenu(null)} />
                  <div className="pf-menu">
                    <button
                      onClick={() => {
                        setMenu(null);
                        void api.openInstanceFolder(i.name);
                      }}
                    >
                      <FolderOpen aria-hidden /> Open Folder
                    </button>
                    <button
                      onClick={() => {
                        setMenu(null);
                        setEditing(i);
                      }}
                    >
                      <Settings2 aria-hidden /> Profile Settings
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        setMenu(null);
                        setConfirming(i.name);
                      }}
                    >
                      <Trash2 aria-hidden /> Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}

        {/* create profile card (FastClient) */}
        <button
          className="pf-create"
          onClick={(e) => {
            e.stopPropagation();
            setCreating(true);
          }}
        >
          <Plus aria-hidden />
          <span>Create Profile</span>
        </button>
      </div>

      {instances.length > 0 && shown.length === 0 && (
        <div className="empty">
          <div className="big">No profiles match</div>
          Nothing found for “{q}”.
        </div>
      )}
      </div>

      {/* ---------- detail rail (Lunar-style) ---------- */}
      {detail && (
        <aside className="pf-detail" aria-label={`Profile ${detail.name}`}>
          <div className="pf-hero">
            <span
              className="pf-ico"
              style={{ background: LOADER_TINT[detail.loader] ?? "#d6e4ff" }}
              aria-hidden
            >
              {detail.name.slice(0, 1).toUpperCase()}
              {pfSrc(detail) && (
                <img
                  src={pfSrc(detail) as string}
                  alt=""
                  onError={(e) => (e.currentTarget.style.display = "none")}
                />
              )}
            </span>
          </div>

          <div>
            <h2 className="pf-d-name">{detail.name}</h2>
            <div className="pf-d-sub">
              Isolate +{" "}
              {LOADERS.find((l) => l.id === detail.loader)?.label ?? detail.loader}{" "}
              {detail.version}
            </div>
          </div>

          <div className="pf-d-tags">
            <span className="badge">{detail.version}</span>
            <span className="badge grey">
              {LOADERS.find((l) => l.id === detail.loader)?.label ?? detail.loader}
            </span>
            {detail.installed ? (
              <span className="badge ok">Ready</span>
            ) : (
              <span className="badge">Not installed</span>
            )}
            {isolateReady(detail.loader, detail.version) && (
              <span className="badge ok">Isolate mod</span>
            )}
          </div>

          {installing[detail.name] && (
            <div className="pf-prog">
              <div className="bar">
                <i
                  style={{ width: `${Math.max(2, installing[detail.name].pct)}%` }}
                />
              </div>
              <div className="faint" style={{ marginTop: 5 }}>
                {installing[detail.name].error ?? installing[detail.name].message}
              </div>
            </div>
          )}

          <div>
            <div className="pf-d-row">
              <span>Last played</span>
              <span>
                {detail.last_played
                  ? new Date(detail.last_played).toLocaleDateString()
                  : "Never"}
              </span>
            </div>
            <div className="pf-d-row">
              <span>Playtime</span>
              <span>{formatPlaytime(detail.play_seconds ?? 0)}</span>
            </div>
            <div className="pf-d-row">
              <span>Memory</span>
              <span>{detail.ram_mb ? `${detail.ram_mb} MB` : "Default"}</span>
            </div>
            <div className="pf-d-row">
              <span>Loader build</span>
              <span className="mono">{detail.loader_version || "—"}</span>
            </div>
          </div>

          <p className="pf-d-note">
            {detail.installed
              ? isolateReady(detail.loader, detail.version)
                ? "The Isolate companion mod auto-installs with this profile — one click and you're in."
                : "Ready to launch. Mods and resource packs for this profile live under Mods."
              : "Not installed yet — installing downloads the version, loader and the Isolate companion mod."}
          </p>

          <div className="pf-d-actions">
            <button
              className="btn"
              title="Profile settings"
              onClick={() => setEditing(detail)}
            >
              <Settings2 aria-hidden />
            </button>
            <button
              className="btn"
              title="Open folder"
              onClick={() => void api.openInstanceFolder(detail.name)}
            >
              <FolderOpen aria-hidden />
            </button>
            {detail.installed ? (
              (() => {
                const active =
                  launching === detail.name ||
                  (gameRunning && playingInstance === detail.name);
                return (
                  <button
                    className={`btn primary${active ? " danger" : ""}`}
                    disabled={!active && (gameRunning || !!installing[detail.name])}
                    onClick={() => {
                      if (!active) {
                        void playInstance(detail);
                      } else if (gameRunning) {
                        void stopGame();
                      } else {
                        useApp.getState().setLaunching(null);
                        void api.stopGame().catch(() => undefined);
                      }
                    }}
                  >
                    {active ? (
                      <>
                        <X aria-hidden /> Close
                      </>
                    ) : (
                      <>
                        <Play aria-hidden /> Launch Game
                      </>
                    )}
                  </button>
                );
              })()
            ) : (
              <button
                className="btn primary"
                disabled={!!installing[detail.name]}
                onClick={() => void installInstance(detail.name)}
              >
                {installing[detail.name] ? "Installing…" : "Install"}
              </button>
            )}
          </div>
        </aside>
      )}
      </div>

      {creating && (
        <CreateModal
          close={() => setCreating(false)}
          onCreated={async (name) => {
            setCreating(false);
            await refreshInstances();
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
          <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>Delete instance?</h2>
            </header>
            <div className="body">
              <p style={{ margin: 0 }}>
                <strong>{confirming}</strong> and all of its saves, mods and worlds will be
                permanently removed.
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

/* ---------------- create modal ---------------- */

function CreateModal({
  close,
  onCreated,
}: {
  close: () => void;
  onCreated: (name: string) => void | Promise<void>;
}) {
  const notify = useApp((s) => s.notify);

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
    if (loader !== "vanilla" && !loaderVersion) return setErr("Pick a loader version.");
    setBusy(true);
    setErr(null);
    const e = await createInstance(name.trim(), version, loader, loaderVersion || "");
    setBusy(false);
    if (e) return setErr(e);
    await onCreated(name.trim());
  }

  return (
    <div className="overlay" onClick={close}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>New instance</h2>
          <button className="iconbtn" onClick={close}>
            ✕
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
                  <span className="iso-go">{busy ? "Working…" : "Create instance"}</span>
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
            <select value={loader} onChange={(e) => setLoader(e.target.value as Loader)}>
              {LOADERS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>

          <div className="field">
            <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 6 }}>
              Version
            </span>

            {loading ? (
              <div className="picker">
                <div className="col" style={{ display: "flex", alignItems: "center", justifyContent: "center", color: "var(--faint)" }}>
                  Loading versions…
                </div>
              </div>
            ) : groups.length === 0 ? (
              <div className="hint">Version list unavailable — check your connection.</div>
            ) : visibleGroups.length === 0 ? (
              <div className="hint">
                No {loader !== "vanilla" ? `${loader} ` : ""}versions{q ? ` matching “${vq}”` : ""} — try another search.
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
                          <span className="iso-mark" title="Isolate mod supported">
                            ISO
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                  {loader !== "vanilla" && (
                    <>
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
                    </>
                  )}
                </div>
              </>
            )}

            <div className="hint">
              {version
                ? `Minecraft ${version}${loader !== "vanilla" ? ` · ${loader} ${loaderVersion || "—"}` : ""}${
                    isolateReady(loader, version) ? " · Isolate mod auto-installs" : ""
                  }`
                : "Select a version"}
            </div>
          </div>

          {err && (
            <div style={{ color: "var(--danger)", fontSize: 13, marginTop: 4 }}>{err}</div>
          )}
        </div>

        <footer>
          <button className="btn ghost" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void submit()}>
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
          <button className="iconbtn" onClick={close}>
            ✕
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
            <div className="hint">Leave empty behaviour to default by typing 4096.</div>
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
            <select value={javaPath} onChange={(e) => setJavaPath(e.target.value)}>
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
          <button className="btn primary" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </footer>
      </div>
    </div>
  );
}
