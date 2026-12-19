import { useEffect, useMemo, useState } from "react";
import { useApp } from "../stores/app";
import { api } from "../lib/tauri";
import {
  createInstance,
  installInstance,
  playInstance,
  stopGame,
} from "../lib/actions";
import type { Instance, Loader, TemplateInfo, VersionGroup } from "../lib/types";
import { HeaderRow, PageShell, SearchField } from "./PageShell";
import ProfileCard from "./profiles/ProfileCard";
import VersionCard from "./profiles/VersionCard";
import LoaderTabs from "./profiles/LoaderTabs";
import VersionDetail from "./profiles/VersionDetail";
import {
  ISOLATE_TARGETS,
  MODPACK_COVER,
  TABS,
  pic,
  type GridItem,
  type TabId,
} from "./profiles/shared";
import { ArrowLeft, ArrowUp, Check, LayoutGrid, List, Play, Plus, X } from "lucide-react";
import IsolateLogo from "./IsolateLogo";

const PAGE_SIZE = 60;

const LOADER_LABEL: Record<string, string> = {
  vanilla: "Vanilla",
  fabric: "Fabric",
  quilt: "Quilt",
  forge: "Forge",
  neoforge: "NeoForge",
};

/**
 * Profiles page — two views behind the same route:
 *
 *  • "Your Profiles" (default): the profile card grid — select, explore,
 *    manage, and a `Version ↗` button that opens…
 *  • "Versions": the FastClient-style browser — cover-art version grid,
 *    floating loader tabs, and the right-side Create Profile panel.
 *
 * The selected profile stays global state (spec §5): it drives the Play
 * page's version chip and Launch button.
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
  const selectedInstance = useApp((s) => s.selectedInstance);
  const setSelectedInstance = useApp((s) => s.setSelectedInstance);

  // view: profiles (default) ↔ versions
  const [view, setView] = useState<"profiles" | "versions">("profiles");
  const [q, setQ] = useState("");
  const [listMode, setListMode] = useState<"grid" | "list">("grid");
  const [menu, setMenu] = useState<string | null>(null);

  // versions view state
  const [tab, setTab] = useState<TabId>("fast");
  const [sel, setSel] = useState<string | null>(null);
  // Loader picked in the full-screen detail view (overrides the tab default).
  const [manualLoader, setManualLoader] = useState<Loader | null>(null);
  const [groups, setGroups] = useState<VersionGroup[]>([]);
  const [catalogErr, setCatalogErr] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [pname, setPname] = useState("");
  const [perfOn, setPerfOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [boosting, setBoosting] = useState<string | null>(null);

  // modals
  const [editing, setEditing] = useState<Instance | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const tabDef = TABS.find((t) => t.id === tab) ?? TABS[0];
  const term = q.trim().toLowerCase();

  useEffect(() => {
    void refreshInstances();
  }, [refreshInstances]);

  // Version catalog (release versions, grouped newest-first).
  useEffect(() => {
    let alive = true;
    void (async () => {
      const r = await api.getMinecraftVersions(false);
      if (!alive) return;
      if (r.error || !r.versions?.length) {
        setCatalogErr(r.error ?? "Could not load the Minecraft version list.");
        return;
      }
      setGroups(r.versions);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Modpack templates — fetched once, shown on the Modpacks tab.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const r = await api.getTemplates();
      if (!alive) return;
      if (r.templates?.length) setTemplates(r.templates);
    })();
    return () => {
      alive = false;
    };
  }, []);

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

  /* ---------------- data: Your Profiles view ---------------- */

  const shownInstances = useMemo(() => {
    const list = instances.filter(
      (i) =>
        !term ||
        i.name.toLowerCase().includes(term) ||
        i.version.toLowerCase().includes(term) ||
        i.loader.toLowerCase().includes(term),
    );
    const cmp = (x: string, y: string) =>
      x.localeCompare(y, undefined, { numeric: true });
    return [...list].sort((a, b) => cmp(a.version, b.version));
  }, [instances, term]);

  /* ---------------- data: Versions view ---------------- */

  /** Loader for the selected card (FastClient picks vary per card). */
  function loaderFor(key: string): Loader | null {
    if (tab === "fast")
      return ISOLATE_TARGETS.find((t) => t.version === key)?.loader ?? null;
    return tabDef.loader;
  }

  /** Every selectable cell on the current tab, ignoring the search box. */
  const baseItems = useMemo<GridItem[]>(() => {
    if (tab === "mods") {
      return templates.map((t) => ({
        key: t.id,
        title: t.name,
        loader: (t.loader as Loader) || null,
        art: MODPACK_COVER,
        sub: t.category ? `${t.category} · ${t.mod_count ?? "?"} mods` : "Modpack",
        template: t,
      }));
    }

    if (tab === "fast") {
      return ISOLATE_TARGETS.map((t) => ({
        key: t.version,
        title: `Minecraft ${t.version}`,
        loader: t.loader,
        art: pic(t.version),
        sub: t.note,
      }));
    }

    const loader = tabDef.loader!;
    // Every catalog version is offered for every loader tab — the backend
    // validates the pair at create time (loader_supports()).
    const fromCatalog = groups.flatMap((g) => g.versions);
    // Union any existing profile's version (keeps profiles reachable offline
    // or when the catalog is stale), deduped, newest-first as the catalog is.
    const fromProfiles = instances
      .filter((i) => i.loader === loader)
      .map((i) => i.version);
    const seen = new Set<string>();
    const versions = [...fromCatalog, ...fromProfiles].filter((v) => {
      if (seen.has(v)) return false;
      seen.add(v);
      return true;
    });
    return versions.map((v) => ({
      key: v,
      title: `Minecraft ${v}`,
      loader,
      art: pic(v),
      sub: instances.some((i) => i.version === v && i.loader === loader)
        ? "Profile exists"
        : undefined,
    }));
  }, [tab, tabDef, groups, instances]);

  const items = useMemo(() => {
    if (!term) return baseItems;
    return baseItems.filter(
      (it) =>
        it.title.toLowerCase().includes(term) ||
        it.key.toLowerCase().includes(term) ||
        (it.sub ?? "").toLowerCase().includes(term) ||
        // A profile whose NAME matches brings its version card forward.
        instances.some(
          (p) =>
            p.version === it.key &&
            p.name.toLowerCase().includes(term),
        ),
    );
  }, [baseItems, term, instances]);

  const shown = useMemo(() => items.slice(0, limit), [items, limit]);

  const selItem = items.find((i) => i.key === sel) ?? null;
  const selLoader = sel
    ? (manualLoader ?? loaderFor(sel))
    : null;
  const selTemplate = tab === "mods" ? templates.find((t) => t.id === sel) ?? null : null;

  /** Profiles that belong to the selected (version, loader) cell. */
  const selProfiles = useMemo(() => {
    if (!sel || tab === "mods") return [];
    return instances.filter((i) => i.version === sel && i.loader === selLoader);
  }, [instances, sel, selLoader, tab]);

  const versionOptions = useMemo(() => {
    if (tab === "mods") return selTemplate ? [selTemplate.mc_version] : [];
    return baseItems.map((i) => i.key);
  }, [tab, selTemplate, baseItems]);

  // Default the name + pack toggle whenever the selection changes
  // (reference naming: "26.4-Isolate", "1.21.11-Fabric", …).
  useEffect(() => {
    if (!sel) {
      setPname("");
      return;
    }
    setErr(null);
    if (tab === "mods") {
      setPname(selTemplate?.name ?? sel);
      setPerfOn(true);
      return;
    }
    const label =
      tab === "fast" ? "Isolate" : tabDef.name;
    setPname(`${sel}-${label}`);
    setPerfOn(tab === "fast");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, tab]);

  /* ---------------- actions ---------------- */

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

  /** Max FPS: the backend's 60+ mod performance pack (Sodium, Lithium, …). */
  async function boost(i: Instance) {
    setBoosting(i.name);
    try {
      const r = await api.installPerfMods(i.name, i.version, i.loader);
      const msg = (r as { message?: string }).message;
      if ((r as { error?: string }).error)
        notify("err", String((r as { error: string }).error));
      else notify("ok", msg ?? "Performance pack installed");
      await refreshInstances();
    } finally {
      setBoosting(null);
    }
  }

  async function createProfile() {
    if (!sel) return;
    setBusy(true);
    setErr(null);
    try {
      if (tab === "mods") {
        const name = pname.trim() || selTemplate?.name || "Modpack";
        const r = await api.createFromTemplate(name, sel);
        if ((r as { error?: string }).error) {
          setErr(String((r as { error: string }).error));
          return;
        }
        await refreshInstances();
        setSelectedInstance(name);
        notify("ok", `Created "${name}"`);
        return;
      }

      const loader = selLoader;
      if (!loader) return setErr("This version has no loader.");
      const name = pname.trim() || `${sel}-${tabDef.name}`;
      let loaderVersion = "";
      if (loader !== "vanilla") {
        const r = await api.getLoaderVersions(loader, sel);
        loaderVersion = r.versions?.[0] ?? "";
        if (!loaderVersion) {
          setErr(
            loader === "neoforge"
              ? "Couldn't reach the NeoForge maven — try again."
              : "Couldn't reach the loader meta service — try again.",
          );
          return;
        }
      }
      const e = await createInstance(name, sel, loader, loaderVersion);
      if (e) return setErr(e);
      await refreshInstances();
      setSelectedInstance(name);
      notify("ok", `Created "${name}"`);
      // The Performance+ Pack installs right after creation when the
      // PROFILE card is checked (always on for the FastClient tab).
      if (perfOn) void boost({ name, version: sel, loader } as Instance);
    } finally {
      setBusy(false);
    }
  }

  function switchTab(id: TabId) {
    setTab(id);
    setSel(null);
    setManualLoader(null);
    setQ("");
    setLimit(PAGE_SIZE);
    setErr(null);
  }

  function goVersions() {
    setView("versions");
    setQ("");
    setSel(null);
    setManualLoader(null);
    setErr(null);
    setMenu(null);
  }

  function goProfiles() {
    setView("profiles");
    setQ("");
    setMenu(null);
  }

  const clientName = useApp((s) => s.config.name) || "Isolate Client";

  /* ---------------- headers ---------------- */

  const profilesHeader = (
    <HeaderRow
      title="Your Profiles"
      search={
        <SearchField
          value={q}
          onChange={setQ}
          noun="profiles"
          count={shownInstances.length}
        />
      }
      tail={
        <button
          className={`sx-view${listMode === "grid" ? " on" : ""}`}
          title={listMode === "grid" ? "Switch to list view" : "Switch to grid view"}
          onClick={() => setListMode((v) => (v === "grid" ? "list" : "grid"))}
        >
          {listMode === "grid" ? <LayoutGrid size={16} /> : <List size={16} />}
        </button>
      }
      right={
        <button className="pf-sort" title="Browse versions" onClick={goVersions}>
          Version <ArrowUp size={15} aria-hidden />
        </button>
      }
    />
  );

  const versionsHeader = (
    <HeaderRow
      title="Versions"
      search={
        sel ? undefined : (
          <SearchField
            value={q}
            onChange={setQ}
            noun="versions"
            count={items.length}
          />
        )
      }
      right={
        sel ? (
          <button
            className="pf-sort"
            title="Back to Versions"
            onClick={() => setSel(null)}
          >
            <ArrowLeft size={15} aria-hidden /> Back to Versions
          </button>
        ) : (
          <button className="pf-sort" title="Back to your profiles" onClick={goProfiles}>
            <ArrowLeft size={15} aria-hidden /> Profiles
          </button>
        )
      }
    />
  );

  /* ---------------- bodies ---------------- */

  const profilesBody =
    listMode === "grid" ? (
      <div className="pf-grid">
        {shownInstances.map((i) => (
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
            onRenamed={() => void refreshInstances()}
            onDuplicate={() => {
              setMenu(null);
              void (async () => {
                const r = await api.duplicateInstance(i.name);
                if (r.error) notify("err", r.error);
                else {
                  await refreshInstances();
                  if (r.name) setSelectedInstance(r.name);
                  notify("ok", `Duplicated to "${r.name}"`);
                }
              })();
            }}
          />
        ))}
        <button className="pf-create" onClick={goVersions}>
          <Plus size={26} strokeWidth={1.6} aria-hidden />
          Create Profile
        </button>
      </div>
    ) : (
      <div className="sx-list">
        {shownInstances.map((i) => {
          const loaderLabel = LOADER_LABEL[i.loader] ?? i.loader;
          const isSel = selectedInstance === i.name;
          const prog = installing[i.name];
          const active =
            launching === i.name || (gameRunning && playingInstance === i.name);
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
                title={i.installed ? (active ? "Close game" : "Play") : "Install"}
                onClick={(e) => {
                  e.stopPropagation();
                  if (i.installed) togglePlay(i);
                  else if (!prog) void installInstance(i.name);
                }}
              >
                {i.installed ? <X size={15} /> : <Play size={15} />}
              </button>
            </div>
          );
        })}
        <button className="sx-create row" onClick={goVersions}>
          <Plus size={20} strokeWidth={1.5} aria-hidden />
          <span>Create Profile</span>
        </button>
      </div>
    );

  const pack =
    tab === "mods" && selTemplate
      ? {
          title: selTemplate.name,
          desc: selTemplate.description ?? "Curated modpack",
          on: true,
          toggle: () => undefined,
        }
      : {
          title: "Performance+ Pack",
          desc: perfOn
            ? "Maximum performance with additional optimizations"
            : `Off — plain ${tabDef.name} profile`,
          on: perfOn,
          toggle: () => setPerfOn((v) => !v),
        };

  const selLoaderLabel = selLoader ? (LOADER_LABEL[selLoader] ?? selLoader) : "";
  const selTitle = selTemplate ? selTemplate.name : (sel ?? "");

  const tags =
    tab === "mods" ? (
      <>
        {selTemplate?.loader ?? "modpack"} · {selTemplate?.mod_count ?? "?"} mods
      </>
    ) : tab === "fast" ? (
      <>
        Full HUD support • <b>{selLoaderLabel}</b>
        {perfOn ? " • Performance+ Pack" : ""}
      </>
    ) : (
      <>
        <b>{selLoaderLabel}</b> •{" "}
        {selProfiles.length > 0
          ? `${selProfiles.length} profile${selProfiles.length > 1 ? "s" : ""} exists`
          : "no profile yet"}
        {perfOn ? " • Performance+ Pack" : ""}
      </>
    );

  const versionsBody = sel ? (
    /* full-screen version view — grid + floating pill are hidden */
    <div className="vf-layout vd-wrap">
      <VersionDetail
        heading={selTemplate ? selTemplate.name : `Minecraft ${sel}`}
        title={selTitle}
        hero={selTemplate ? MODPACK_COVER : pic(sel)}
        showLoader={tab !== "mods"}
        loader={selLoader}
        onLoader={(l) => {
          setManualLoader(l);
          setErr(null);
        }}
        profiles={selProfiles}
        installing={installing}
        launching={launching}
        gameRunning={gameRunning}
        playingInstance={playingInstance}
        pack={pack}
        name={pname}
        onName={setPname}
        version={sel}
        onVersion={(v) => {
          setSel(v);
          setErr(null);
        }}
        versionOptions={versionOptions}
        tags={tags}
        error={err}
        busy={busy}
        onCreate={() => void createProfile()}
        onPlay={togglePlay}
        onInstall={(i) => void installInstance(i.name)}
        onEdit={(i) => setEditing(i)}
        onDelete={(i) => setConfirming(i.name)}
        onFolder={(i) => void api.openInstanceFolder(i.name)}
        onBoost={(i) => void boost(i)}
        boosting={boosting}
      />
    </div>
  ) : (
    <div className="pf-layout vf-layout">
      <div className="pf-col vf-col">
        <div className="vf-grid" aria-live="polite">
          {tab !== "mods" && catalogErr && groups.length === 0 && (
            <p className="vf-hint">
              Version list unavailable ({catalogErr}) — showing your existing
              profile versions only.
            </p>
          )}
          {shown.length === 0 && (
            <p className="vf-hint">
              No versions match your search. Clear it or switch tabs.
            </p>
          )}
          {shown.map((it) => (
            <VersionCard
              key={it.key}
              item={it}
              selected={sel === it.key}
              onClick={() => {
                setSel(it.key);
                setManualLoader(null);
                setMenu(null);
              }}
            />
          ))}
          {items.length > shown.length && (
            <button
              className="vf-more"
              onClick={() => setLimit((n) => n + PAGE_SIZE)}
            >
              <Plus size={15} aria-hidden /> Show more ({items.length - shown.length} left)
            </button>
          )}
        </div>
        <LoaderTabs tab={tab} onChange={switchTab} />
      </div>
    </div>
  );

  return (
    <div className="sx-wrap">
      <PageShell>
        {view === "profiles" ? profilesHeader : versionsHeader}
        <div className={view === "versions" ? "sx-body sx-locked" : "sx-body"}>
          {view === "profiles" ? profilesBody : versionsBody}
          {view === "profiles" &&
            instances.length > 0 &&
            shownInstances.length === 0 && (
              <div className="empty">
                <div className="big">No profiles match</div>
                Nothing found for “{q}”.
              </div>
            )}
        </div>
      </PageShell>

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
                    if (selectedInstance === confirming) setSelectedInstance(null);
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
