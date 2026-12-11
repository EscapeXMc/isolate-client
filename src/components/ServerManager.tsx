// Self-hosted server manager — friendly edition: plain language, big obvious
// buttons, a 3-step empty state, a join-address card, and confirm dialogs
// instead of window.prompt. All backend calls unchanged.
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, File, Folder, Play, Server as ServerIcon, Square } from "lucide-react";
import { api } from "../lib/tauri";
import { useApp } from "../stores/app";
import type { ManagedServer, PackFile, ServerFileEntry } from "../lib/types";

type Tab = "list" | "console" | "properties" | "plugins" | "files" | "backups";

interface ServerStats {
  running: boolean;
  pid?: number;
  uptime_secs?: number;
  memory_kb?: number;
}

/** Tabs with a plain-language hint shown under the bar. */
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "list", label: "Overview", hint: "The basics: version, memory, and the message players see." },
  { id: "console", label: "Console", hint: "Live output from your server — send commands just like in game (no slash needed)." },
  { id: "properties", label: "Settings", hint: "Change how the game plays: game mode, difficulty, who can join…" },
  { id: "plugins", label: "Plugins", hint: "Plugins are like apps for your server — one click to install." },
  { id: "files", label: "Files", hint: "Every file your server owns. Be careful in here!" },
  { id: "backups", label: "Backups", hint: "Save copies so you can undo mistakes later." },
];

/** Plain-words fallback when the API doesn't describe a server kind. */
const TYPE_HINTS: Record<string, string> = {
  paper: "The most popular kind — fast and works with most plugins.",
  purpur: "Like Paper, with extra tweaks and tricks.",
  fabric: "Light and modern — great for modded play.",
  forge: "The classic mod loader for big modpacks.",
  spigot: "Old-school and compatible with lots of plugins.",
  vanilla: "Plain Minecraft, exactly as the makers made it.",
};

/** Friendly one-liners for the settings people actually touch. */
const PROP_HELP: Record<string, string> = {
  gamemode: "How players play: survival, creative, adventure…",
  difficulty: "How tough the monsters are.",
  "max-players": "How many friends can join at once.",
  pvp: "Can players fight each other? true or false.",
  "level-name": "The name of the world folder.",
  motd: "The message players see in their server list.",
  "server-port": "The number players connect to (default 25565).",
  "view-distance": "How far players can see, in chunks.",
  "online-mode": "Only real Minecraft accounts can join when true.",
  "spawn-protection": "How big the safe zone around spawn is.",
  "enable-command-block": "Allows command blocks in the world.",
  "white-list": "Only allowed players can join when true.",
};

/** One-click commands for the console tab. */
const QUICK_CMDS: { label: string; cmd: string }[] = [
  { label: "Say hello", cmd: "say Hello everyone!" },
  { label: "Who's online?", cmd: "list" },
  { label: "Save now", cmd: "save-all" },
  { label: "Stop safely", cmd: "stop" },
];

/* ---------------- confirm dialog (replaces window.prompt) ---------------- */

type ConfirmReq = {
  title: string;
  body: string;
  confirmLabel?: string;
  requireText?: string;
  run: () => void;
};

function ConfirmDialog({ req, close }: { req: ConfirmReq; close: () => void }) {
  const [txt, setTxt] = useState("");
  const ok = !req.requireText || txt.trim() === req.requireText;
  return (
    <div className="overlay" onClick={close}>
      <div className="modal" style={{ maxWidth: 430 }} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{req.title}</h2>
          <button className="iconbtn" onClick={close} aria-label="Close">
            ×
          </button>
        </header>
        <div className="body">
          <p className="sm-confirm-body">{req.body}</p>
          {req.requireText && (
            <label className="field">
              <span>Type “{req.requireText}” to confirm</span>
              <input
                type="text"
                value={txt}
                autoFocus
                onChange={(e) => setTxt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && ok) {
                    req.run();
                    close();
                  }
                }}
              />
            </label>
          )}
        </div>
        <footer>
          <button className="btn ghost" onClick={close}>
            Cancel
          </button>
          <button
            className="btn danger"
            disabled={!ok}
            onClick={() => {
              req.run();
              close();
            }}
          >
            {req.confirmLabel ?? "Delete"}
          </button>
        </footer>
      </div>
    </div>
  );
}

/* ---------------- page ---------------- */

export default function ServerManager() {
  const notify = useApp((s) => s.notify);
  const [servers, setServers] = useState<ManagedServer[]>([]);
  const [selected, setSelected] = useState("");
  const [tab, setTab] = useState<Tab>("list");
  const [stats, setStats] = useState<ServerStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmReq | null>(null);
  const [copied, setCopied] = useState(false);

  // create form
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: "",
    type: "paper",
    version: "",
    port: "25565",
    motd: "",
    ram: "4096",
  });
  const [types, setTypes] = useState<{ id: string; name: string; desc: string }[]>([]);
  const [versions, setVersions] = useState<string[]>([]);

  // console
  const [lines, setLines] = useState<string[]>([]);
  const [cmd, setCmd] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  // properties
  const [props, setProps] = useState<Record<string, string>>({});
  const [propDraft, setPropDraft] = useState<Record<string, string>>({});
  const [propQuery, setPropQuery] = useState("");

  // plugins
  const [plugins, setPlugins] = useState<PackFile[]>([]);
  const [plugQuery, setPlugQuery] = useState("");
  const [plugHits, setPlugHits] = useState<
    { slug?: string; title?: string; icon_url?: string; downloads?: number; description?: string }[]
  >([]);
  const [plugLoading, setPlugLoading] = useState(false);

  // files
  const [subpath, setSubpath] = useState("");
  const [files, setFiles] = useState<ServerFileEntry[]>([]);
  const [editing, setEditing] = useState<{ path: string; content: string } | null>(null);

  // backups / worlds
  const [backups, setBackups] = useState<{ filename: string; size?: number; modified?: number }[]>([]);
  const [worlds, setWorlds] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    try {
      const r = await api.serverList();
      const list = r.servers ?? [];
      setServers(list);
      if (!selected && list.length > 0) setSelected(list[0].name);
    } catch {
      setServers([]);
    }
  }, [selected]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (creating) {
      void api.serverTypes().then((r) => {
        const t = (r as { types?: typeof types }).types ?? [];
        setTypes(t);
      });
    }
  }, [creating]);

  useEffect(() => {
    if (creating && form.type) {
      void api.serverVersions(form.type).then((r) => {
        setVersions(r.versions ?? []);
        if ((r.versions ?? []).length > 0 && !form.version) {
          setForm((f) => ({ ...f, version: r.versions![0] }));
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creating, form.type]);

  // stats poll (only while a server is selected)
  useEffect(() => {
    if (!selected) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        const s = await api.serverStats(selected);
        if (!stop) setStats(s as unknown as ServerStats);
      } catch {
        /* ignore */
      }
    };
    void tick();
    const id = window.setInterval(tick, 4000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [selected]);

  // console log poll
  useEffect(() => {
    if (tab !== "console" || !selected) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        const r = await api.serverLogs(selected);
        if (!stop && r.lines) setLines(r.lines);
      } catch {
        /* ignore */
      }
    };
    void tick();
    const id = window.setInterval(tick, 1500);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [tab, selected]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [lines]);

  // tab data loaders
  useEffect(() => {
    if (!selected) return;
    if (tab === "properties") {
      void api.serverGetProperties(selected).then((r) => {
        const p = r.properties ?? {};
        setProps(p);
        setPropDraft(p);
      });
    } else if (tab === "plugins") {
      void api.serverListPlugins(selected).then((r) => setPlugins(r.plugins ?? []));
      // Featured banner: auto-load most-downloaded plugins when the tab opens
      // with no search yet (empty query → downloads-sorted on the backend).
      if (plugHits.length === 0) {
        const mc = servers.find((s) => s.name === selected)?.version ?? "";
        setPlugLoading(true);
        void api
          .serverSearchPlugins("", mc, 12)
          .then((r) => {
            const h = (r as { hits?: typeof plugHits }).hits;
            if (Array.isArray(h) && h.length > 0) setPlugHits(h);
          })
          .catch(() => { /* keep the empty search state */ })
          .finally(() => setPlugLoading(false));
      }
    } else if (tab === "files") {
      setSubpath("");
      void api.serverFilesList(selected, "").then((r) => setFiles(r.entries ?? []));
    } else if (tab === "backups") {
      void api.serverBackups(selected).then((r) => setBackups(r.backups ?? []));
      void api.serverWorlds(selected).then((r) => setWorlds(r.worlds ?? []));
    }
  }, [tab, selected]);

  const loadFiles = async (sp: string) => {
    if (!selected) return;
    const r = await api.serverFilesList(selected, sp);
    setFiles(r.entries ?? []);
    setSubpath(sp);
  };

  const create = async () => {
    if (!form.name.trim() || !form.version) return notify("err", "Name and version are required.");
    setBusy(true);
    try {
      const r = await api.serverCreate(
        form.name.trim(),
        form.type,
        form.version,
        Number(form.port) || 25565,
        form.motd || undefined,
        Number(form.ram) || undefined,
      );
      if (r.error) notify("err", String(r.error));
      else {
        notify("ok", `Server "${form.name}" created.`);
        setCreating(false);
        setForm({ name: "", type: "paper", version: "", port: "25565", motd: "", ram: "4096" });
        await refresh();
        setSelected(form.name);
      }
    } catch (e) {
      notify("err", String(e));
    } finally {
      setBusy(false);
    }
  };

  const act = async (fn: () => Promise<{ error?: string }>, ok: string) => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await fn();
      if (r.error) notify("err", String(r.error));
      else notify("ok", ok);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const sendCmd = async (preset?: string) => {
    const text = (preset ?? cmd).trim();
    if (!text || !selected) return;
    const r = await api.serverCommand(selected, text);
    if (r.error) notify("err", String(r.error));
    setCmd("");
    try {
      const l = await api.serverLogs(selected);
      if (l.lines) setLines(l.lines);
    } catch {
      /* ignore */
    }
  };

  const saveProps = async () => {
    if (!selected) return;
    const changed: Record<string, string> = {};
    for (const k of Object.keys(propDraft)) {
      if (propDraft[k] !== props[k]) changed[k] = propDraft[k];
    }
    if (Object.keys(changed).length === 0) return notify("ok", "No changes.");
    const r = await api.serverSetProperties(selected, changed);
    if (r.error) notify("err", String(r.error));
    else notify("ok", "Settings saved.");
    setProps(propDraft);
  };

  const searchPlugins = async (q?: string) => {
    if (!selected) return;
    const query = (q ?? plugQuery).trim();
    const mc = servers.find((s) => s.name === selected)?.version ?? "";
    setPlugLoading(true);
    try {
      // empty query = featured (backend sorts by downloads)
      const r = await api.serverSearchPlugins(query, mc, 12);
      const hits = (r as { hits?: typeof plugHits }).hits;
      setPlugHits(Array.isArray(hits) ? hits : []);
    } finally {
      setPlugLoading(false);
    }
  };

  const installPlugin = async (slug: string) => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await api.serverInstallPlugin(selected, slug, "");
      if (r.error) notify("err", String(r.error));
      else {
        notify("ok", `Installed ${slug}`);
        const pl = await api.serverListPlugins(selected);
        setPlugins(pl.plugins ?? []);
      }
    } finally {
      setBusy(false);
    }
  };

  const openFile = async (e: ServerFileEntry) => {
    if (!selected) return;
    const path = subpath ? `${subpath}/${e.name}` : e.name;
    if (e.is_dir) return void loadFiles(path);
    const r = await api.serverFileRead(selected, path);
    if (r.error) notify("err", r.error);
    else setEditing({ path, content: r.content ?? "" });
  };

  const saveFile = async () => {
    if (!selected || !editing) return;
    const r = await api.serverFileWrite(selected, editing.path, editing.content);
    if (r.error) notify("err", String(r.error));
    else {
      notify("ok", "Saved.");
      setEditing(null);
    }
  };

  const copyAddr = async () => {
    const addr = `localhost:${selectedServer?.port ?? 25565}`;
    try {
      await navigator.clipboard.writeText(addr);
    } catch {
      /* clipboard unavailable — still show the address on screen */
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const selectedServer = servers.find((s) => s.name === selected);
  const running = !!stats?.running;

  const fmtSize = (n?: number) =>
    !n ? "0 B" : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 1e3 ? `${(n / 1e3).toFixed(1)} KB` : `${n} B`;

  const fmtUptime = (secs?: number) => {
    if (!secs) return "—";
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${secs % 60}s`;
    return `${secs}s`;
  };

  const propKeys = Object.keys(propDraft)
    .filter((k) => !propQuery.trim() || k.toLowerCase().includes(propQuery.trim().toLowerCase()))
    .sort();

  return (
    <div className="page scroll">
      {/* ---------- hero ---------- */}
      <section className="sm-hero">
        <div className="vp-grid" aria-hidden />
        <div className="sm-hero-body">
          <div className="sm-hero-txt">
            <div className="tinycaps">Self-hosted</div>
            <h2>Your Servers</h2>
            <p className="sm-hero-sub">
              Make a Minecraft world your friends can join — start it, stop it,
              and watch it live, all from here.
            </p>
          </div>
          <div className="sm-hero-actions">
            <span className={`sm-chip ${selected && running ? "on" : ""}`}>
              <span className={`led ${selected && running ? "on" : ""}`} />
              {selected
                ? running
                  ? `${selected} — running`
                  : `${selected} — stopped`
                : servers.length > 0
                  ? "Pick a server below"
                  : "No servers yet"}
            </span>
            <button className="btn primary" onClick={() => setCreating((v) => !v)}>
              {creating ? "Cancel" : servers.length === 0 ? "Create server" : "+ New server"}
            </button>
          </div>
        </div>
      </section>

      {/* ---------- first-run empty state ---------- */}
      {servers.length === 0 && !creating && (
        <div className="sm-empty">
          <div className="sm-empty-ico" aria-hidden>
            <ServerIcon size={40} strokeWidth={1.6} />
          </div>
          <h3>No servers yet — let's make your first one</h3>
          <p>
            A server is a Minecraft world that lives on your computer, so your
            friends can drop in and play. It's three easy steps:
          </p>
          <ol className="sm-steps">
            <li>
              <b>1. Name it</b>
              <span>Call it whatever you like — “Backyard World”, “Sky Base”…</span>
            </li>
            <li>
              <b>2. Create it</b>
              <span>We download everything it needs, automatically.</span>
            </li>
            <li>
              <b>3. Start it &amp; share</b>
              <span>Press the big Start button, then send friends the join address.</span>
            </li>
          </ol>
          <button className="btn primary" onClick={() => setCreating(true)}>
            Create my first server
          </button>
        </div>
      )}

      {/* ---------- create form ---------- */}
      {creating && (
        <div className="panel sm-create">
          <div className="sm-create-head">
            <strong>Create a new server</strong>
            <span className="faint">Takes about a minute — we do the heavy lifting.</span>
          </div>
          <div className="sm-form">
            <label className="sm-field">
              <span>What's your server called?</span>
              <input
                type="text"
                placeholder="My Awesome World"
                value={form.name}
                autoFocus
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <small>Friends will see this name.</small>
            </label>
            <label className="sm-field">
              <span>What kind of server?</span>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value, version: "" })}
              >
                {(types.length > 0 ? types : [{ id: "paper", name: "Paper", desc: "" }]).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <small>
                {types.find((t) => t.id === form.type)?.desc ||
                  TYPE_HINTS[form.type] ||
                  "Paper is the safest choice — it works with most plugins."}
              </small>
            </label>
            <label className="sm-field">
              <span>Which Minecraft version?</span>
              <select value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })}>
                <option value="">Pick a version…</option>
                {versions.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
              <small>Choose the same version your friends play on.</small>
            </label>

            <details className="sm-adv">
              <summary>Fine-tune it (optional)</summary>
              <div className="sm-form">
                <label className="sm-field">
                  <span>Port</span>
                  <input
                    type="number"
                    value={form.port}
                    onChange={(e) => setForm({ ...form, port: e.target.value })}
                  />
                  <small>Leave this at 25565 unless you know otherwise.</small>
                </label>
                <label className="sm-field">
                  <span>Memory (MB)</span>
                  <input
                    type="number"
                    value={form.ram}
                    onChange={(e) => setForm({ ...form, ram: e.target.value })}
                  />
                  <small>How much of your computer it may use. 4096 is plenty.</small>
                </label>
                <label className="sm-field">
                  <span>Message shown in the server list</span>
                  <input
                    type="text"
                    placeholder="Optional greeting"
                    value={form.motd}
                    onChange={(e) => setForm({ ...form, motd: e.target.value })}
                  />
                  <small>The little text players see before they join.</small>
                </label>
              </div>
            </details>

            <button className="btn primary sm-create-btn" disabled={busy} onClick={() => void create()}>
              {busy ? "Creating your server…" : "Create my server"}
            </button>
          </div>
        </div>
      )}

      {/* ---------- server cards ---------- */}
      {servers.length > 0 && (
        <div className="cards" style={{ marginBottom: 14 }}>
          {servers.map((s) => (
            <button
              key={s.name}
              type="button"
              className={`card srv-card${selected === s.name ? " on" : ""}`}
              onClick={() => setSelected(s.name)}
            >
              <div className="row between">
                <div className="row" style={{ gap: 8 }}>
                  <span className={`led ${s.running ? "on" : ""}`} />
                  <span className="title">{s.name}</span>
                </div>
                <span className={`badge ${s.running ? "ok" : "grey"}`}>
                  {s.running ? "Running" : "Stopped"}
                </span>
              </div>
              <div className="meta">
                <span className="badge grey">{(s.type ?? "server").toUpperCase()}</span>
                <span className="badge grey">MC {s.version ?? "—"}</span>
                <span className="badge grey">:{s.port ?? 25565}</span>
                <span className="badge grey">{s.ram_mb ?? 4096} MB</span>
              </div>
              <div className="playtime">
                {selected === s.name ? "Managing this one ↓" : "Click to open"}
              </div>
            </button>
          ))}
          <button
            type="button"
            className={`card srv-card new${creating ? " on" : ""}`}
            onClick={() => setCreating((v) => !v)}
          >
            <div className="title" style={{ color: "var(--accent-2)" }}>
              {creating ? "Cancel" : "+ Make a new server"}
            </div>
            <div className="playtime">Paper · Purpur · Fabric · Vanilla…</div>
          </button>
        </div>
      )}

      {!selected ? (
        <div className="empty">
          {servers.length === 0
            ? "No self-hosted servers yet — create one above."
            : "Select a server card above to manage it."}
        </div>
      ) : (
        <>
          {/* ---------- status hero: giant LED, plain words, huge button ---------- */}
          <div className={`sm-status${running ? " on" : ""}`}>
            <span className={`sm-status-led${running ? " on" : ""}`} aria-hidden />
            <div className="sm-status-txt">
              <strong>{running ? "Your server is RUNNING" : "Your server is STOPPED"}</strong>
              <p>
                {running
                  ? "It's on right now — friends can join!"
                  : "Nothing is running yet. Press Start to turn it on."}
              </p>
            </div>
            <div className="sm-status-acts">
              <button
                className={`sm-bigbtn${running ? " stop" : " start"}`}
                disabled={busy}
                title={running ? "Stop the server safely" : "Start the server"}
                onClick={() =>
                  void act(
                    () => (running ? api.serverStop(selected) : api.serverStart(selected)),
                    running ? "Stopping your server…" : "Starting your server…",
                  )
                }
              >
                {busy ? (
                  "Working…"
                ) : running ? (
                  <>
                    <Square size={17} fill="currentColor" aria-hidden /> Stop server
                  </>
                ) : (
                  <>
                    <Play size={17} fill="currentColor" aria-hidden /> Start server
                  </>
                )}
              </button>
              {running && (
                <button
                  className="sm-force"
                  disabled={busy}
                  title="Immediately kill the process — use only if Stop doesn't work"
                  onClick={() =>
                    setConfirm({
                      title: "Force stop?",
                      body:
                        "Only do this if the normal Stop button isn't working. Your world saves itself regularly, but a force stop is like pulling the plug.",
                      confirmLabel: "Force stop",
                      run: () => void act(() => api.serverKill(selected), "Server force-stopped."),
                    })
                  }
                >
                  Stop isn't working? Force stop
                </button>
              )}
            </div>
          </div>

          {/* ---------- join address ---------- */}
          <div className="sm-addr">
            <div className="sm-addr-main">
              <span className="sm-addr-cap">Friends join with this address</span>
              <code className="sm-addr-code">{`localhost:${selectedServer?.port ?? 25565}`}</code>
            </div>
            <button className="btn sm primary sm-addr-copy" onClick={() => void copyAddr()}>
              {copied ? (
                <>
                  <Check size={14} aria-hidden /> Copied!
                </>
              ) : (
                <>
                  <Copy size={14} aria-hidden /> Copy
                </>
              )}
            </button>
            <p className="sm-addr-hint">
              In Minecraft go to <b>Multiplayer → Direct Connection</b> and paste it.
              Friends on your network can use your computer's name instead of
              “localhost”.
            </p>
          </div>

          {/* ---------- tabs ---------- */}
          <div className="row between" style={{ marginBottom: 6, flexWrap: "wrap", gap: 8 }}>
            <div className="tabs" style={{ marginBottom: 0 }}>
              {TABS.map((t) => (
                <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
            <span className={`badge ${running ? "ok" : "grey"}`}>
              {running ? "Running" : "Stopped"}
            </span>
          </div>
          <div className="sm-tabhint">{TABS.find((t) => t.id === tab)?.hint}</div>

          {/* ---------- overview ---------- */}
          {tab === "list" && (
            <div className="cards" style={{ marginTop: 10 }}>
              <div className="stat">
                <div className="k">Kind</div>
                <div className="v">{selectedServer?.type ?? "—"}</div>
              </div>
              <div className="stat">
                <div className="k">Minecraft</div>
                <div className="v">{selectedServer?.version ?? "—"}</div>
              </div>
              <div className="stat">
                <div className="k">Port</div>
                <div className="v">{selectedServer?.port ?? "—"}</div>
              </div>
              <div className="stat">
                <div className="k">Memory it can use</div>
                <div className="v">{selectedServer?.ram_mb ?? 4096} MB</div>
              </div>
              <div className="stat">
                <div className="k">How long it's been on</div>
                <div className="v">{running ? fmtUptime(stats?.uptime_secs) : "—"}</div>
              </div>
              <div className="stat">
                <div className="k">Memory in use</div>
                <div className="v">
                  {running ? `${Math.round((stats?.memory_kb ?? 0) / 1024)} MB` : "—"}
                </div>
              </div>

              <div className="card" style={{ gridColumn: "1 / -1" }}>
                <div className="title">Message players see</div>
                <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>
                  The little greeting in their server list before they join.
                </div>
                <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <input
                    type="text"
                    defaultValue={selectedServer?.motd ?? ""}
                    placeholder="MOTD"
                    id="motd-input"
                    style={{ flex: 2, minWidth: 180 }}
                    onKeyDown={async (e) => {
                      if (e.key === "Enter") {
                        const v = (e.target as HTMLInputElement).value;
                        await act(() => api.serverSetMeta(selected, null, v, null), "Message updated.");
                      }
                    }}
                  />
                  <button
                    className="btn sm primary"
                    onClick={() => {
                      const m = document.getElementById("motd-input") as HTMLInputElement | null;
                      const v = m?.value ?? "";
                      void act(() => api.serverSetMeta(selected, null, v, null), "Message updated.");
                    }}
                  >
                    Save message
                  </button>
                </div>
                <div className="title" style={{ marginTop: 16 }}>
                  Memory (MB)
                </div>
                <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>
                  How much of your computer the server may use. Changes apply on
                  the next start.
                </div>
                <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <input
                    type="number"
                    defaultValue={selectedServer?.ram_mb ?? 4096}
                    placeholder="RAM MB"
                    style={{ width: 140 }}
                    onKeyDown={async (e) => {
                      if (e.key === "Enter") {
                        const v = Number((e.target as HTMLInputElement).value);
                        await act(() => api.serverSetMeta(selected, v, null, null), "Memory updated.");
                      }
                    }}
                  />
                  <button
                    className="btn sm primary"
                    onClick={async (e) => {
                      const input = (e.currentTarget.parentElement?.querySelector("input") as HTMLInputElement | null);
                      const v = Number(input?.value);
                      await act(() => api.serverSetMeta(selected, v, null, null), "Memory updated.");
                    }}
                  >
                    Save memory
                  </button>
                </div>
              </div>

              <div className="card" style={{ gridColumn: "1 / -1" }}>
                <div className="row between">
                  <div>
                    <div className="title">Danger zone</div>
                    <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>
                      Deleting removes the folder, worlds and backups forever.
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      className="btn sm"
                      disabled={busy}
                      onClick={() =>
                        setConfirm({
                          title: "Clone this server?",
                          body:
                            "A clone is an exact copy — worlds, settings and plugins. Perfect for testing something risky on a spare world.",
                          confirmLabel: "Make the copy",
                          run: () => {
                            const nn = `${selected} (copy)`;
                            void (async () => {
                              const r = await api.serverClone(selected, nn, null);
                              if (r.error) notify("err", String(r.error));
                              else {
                                notify("ok", `Cloned to ${nn}`);
                                await refresh();
                              }
                            })();
                          },
                        })
                      }
                    >
                      Make a copy
                    </button>
                    <button
                      className="btn sm danger"
                      disabled={busy || running}
                      title={running ? "Stop the server first" : ""}
                      onClick={() =>
                        setConfirm({
                          title: `Delete “${selected}”?`,
                          body:
                            "This removes the server's folder, its worlds and its backups. There is no undo — only do this if you're sure.",
                          confirmLabel: "Delete forever",
                          requireText: selected,
                          run: () => {
                            void (async () => {
                              await act(() => api.serverDelete(selected), "Server deleted.");
                              setSelected("");
                              await refresh();
                            })();
                          },
                        })
                      }
                    >
                      Delete server
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ---------- console ---------- */}
          {tab === "console" && (
            <div className="panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="sm-quick">
                <span className="faint" style={{ fontSize: 12 }}>
                  Quick commands:
                </span>
                {QUICK_CMDS.map((q) => (
                  <button key={q.cmd} className="sm-quick-chip" onClick={() => void sendCmd(q.cmd)}>
                    {q.label}
                  </button>
                ))}
              </div>
              <div
                className="console scroll"
                ref={logRef}
                style={{ height: 300, overflowY: "auto", fontFamily: "var(--mono)", fontSize: 12, whiteSpace: "pre-wrap" }}
              >
                {lines.length === 0 ? (
                  <span className="faint">
                    No output yet — press Start above, or send a command below.
                  </span>
                ) : (
                  lines.map((l, i) => <div key={i}>{l}</div>)
                )}
              </div>
              <div className="row" style={{ gap: 8 }}>
                <input
                  type="text"
                  placeholder="Type a command (without /) and press Enter…"
                  value={cmd}
                  onChange={(e) => setCmd(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void sendCmd()}
                  style={{ flex: 1, fontFamily: "var(--mono)" }}
                />
                <button className="btn primary" onClick={() => void sendCmd()}>
                  Send
                </button>
                <button
                  className="btn sm"
                  onClick={async () => {
                    await api.serverClearLogs(selected);
                    setLines([]);
                  }}
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          {/* ---------- settings ---------- */}
          {tab === "properties" && (
            <>
              <div className="row" style={{ marginBottom: 10, gap: 8 }}>
                <input
                  type="text"
                  placeholder="Search settings…"
                  value={propQuery}
                  onChange={(e) => setPropQuery(e.target.value)}
                  style={{ flex: 1, maxWidth: 320 }}
                />
                <button className="btn primary sm" onClick={() => void saveProps()}>
                  Save changes
                </button>
              </div>
              <div className="panel">
                {propKeys.length === 0 ? (
                  <span className="faint">
                    {Object.keys(propDraft).length === 0
                      ? "server.properties not found or empty."
                      : "No settings match that search."}
                  </span>
                ) : (
                  propKeys.map((k) => (
                    <div key={k} className="sm-prop">
                      <div className="sm-prop-meta">
                        <span className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                          {k}
                        </span>
                        {PROP_HELP[k.toLowerCase()] && (
                          <small className="sm-prop-help">{PROP_HELP[k.toLowerCase()]}</small>
                        )}
                      </div>
                      <input
                        type="text"
                        value={propDraft[k]}
                        onChange={(e) => setPropDraft({ ...propDraft, [k]: e.target.value })}
                        style={{ maxWidth: 320, textAlign: "right" }}
                      />
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {/* ---------- plugins ---------- */}
          {tab === "plugins" && (
            <>
              {/* featured plugins banner */}
              <div className="plug-banner">
                <div className="plug-banner-txt">
                  <div className="tinycaps" style={{ color: "rgba(255,255,255,0.55)" }}>
                    Modrinth · {selectedServer?.type ?? "server"}
                  </div>
                  <strong>{plugQuery.trim() ? "Search results" : "Featured plugins"}</strong>
                  <span className="faint" style={{ fontSize: 12 }}>
                    {plugLoading
                      ? "Loading…"
                      : plugQuery.trim()
                        ? `Matches for “${plugQuery.trim()}”`
                        : "Most-downloaded plugins for your server — one click to install."}
                  </span>
                </div>
                <div className="plug-banner-logos" aria-hidden>
                  {plugHits
                    .filter((h) => h.icon_url)
                    .slice(0, 5)
                    .map((h, i) => (
                      <img key={h.slug ?? i} src={h.icon_url} alt="" />
                    ))}
                </div>
              </div>

              <div className="row" style={{ gap: 8, marginBottom: 12 }}>
                <input
                  type="text"
                  placeholder="Search plugins on Modrinth…"
                  value={plugQuery}
                  onChange={(e) => setPlugQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void searchPlugins()}
                  style={{ flex: 1 }}
                />
                <button className="btn primary" disabled={plugLoading} onClick={() => void searchPlugins()}>
                  {plugLoading ? "Searching…" : "Search"}
                </button>
                {plugQuery.trim() && (
                  <button
                    className="btn"
                    onClick={() => {
                      setPlugQuery("");
                      void searchPlugins("");
                    }}
                  >
                    Featured
                  </button>
                )}
              </div>

              {plugHits.length > 0 && (
                <div className="cards" style={{ marginBottom: 14 }}>
                  {plugHits.map((h) => (
                    <div className="card plug-card" key={h.slug}>
                      <div className="row" style={{ gap: 10 }}>
                        {h.icon_url ? (
                          <img className="plug-logo" src={h.icon_url} alt="" />
                        ) : (
                          <div className="plug-logo plug-logo-fb">
                            {(h.title ?? h.slug ?? "?").slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="title">{h.title ?? h.slug}</div>
                          <div className="faint" style={{ fontSize: 11 }}>
                            {(h.downloads ?? 0).toLocaleString()} downloads
                          </div>
                        </div>
                      </div>
                      {(h.description ?? "") !== "" && (
                        <div className="faint" style={{ fontSize: 12, margin: "8px 0 0", lineHeight: 1.45 }}>
                          {(h.description ?? "").slice(0, 110)}
                          {(h.description ?? "").length > 110 ? "…" : ""}
                        </div>
                      )}
                      <div className="actions">
                        <button
                          className="btn primary sm"
                          style={{ flex: 1, justifyContent: "center" }}
                          disabled={busy}
                          onClick={() => void installPlugin(h.slug ?? "")}
                        >
                          Install
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="row between" style={{ marginBottom: 8 }}>
                <span className="faint">{plugins.length} plugin(s) installed</span>
                <button className="btn sm" onClick={() => void api.serverListPlugins(selected).then((r) => setPlugins(r.plugins ?? []))}>
                  Refresh
                </button>
              </div>
              <div className="panel">
                {plugins.length === 0 ? (
                  <span className="faint">No plugins installed yet — search above to add your first.</span>
                ) : (
                  plugins.map((p) => (
                    <div key={p.filename} className="row between" style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                      <div className="row" style={{ gap: 10 }}>
                        <span className={`badge ${p.enabled ? "ok" : "grey"}`}>{p.enabled ? "On" : "Off"}</span>
                        <span style={{ fontSize: 13 }}>{p.filename.replace(/\.jar(\.disabled)?$/i, "")}</span>
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          className="btn sm"
                          onClick={async () => {
                            await api.serverTogglePlugin(selected, p.filename);
                            const r = await api.serverListPlugins(selected);
                            setPlugins(r.plugins ?? []);
                          }}
                        >
                          {p.enabled ? "Turn off" : "Turn on"}
                        </button>
                        <button
                          className="btn sm danger"
                          onClick={() =>
                            setConfirm({
                              title: "Remove this plugin?",
                              body: `“${p.filename.replace(/\.jar(\.disabled)?$/i, "")}” will be deleted from the server. You can install it again later.`,
                              confirmLabel: "Remove",
                              run: () => {
                                void (async () => {
                                  await api.serverDeletePlugin(selected, p.filename);
                                  const r = await api.serverListPlugins(selected);
                                  setPlugins(r.plugins ?? []);
                                })();
                              },
                            })
                          }
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {/* ---------- files ---------- */}
          {tab === "files" && (
            <>
              <div className="row" style={{ gap: 8, marginBottom: 10 }}>
                <button
                  className="btn sm"
                  disabled={!subpath}
                  onClick={() => {
                    const parts = subpath.split("/").filter(Boolean);
                    parts.pop();
                    void loadFiles(parts.join("/"));
                  }}
                >
                  ← Up
                </button>
                <span className="mono faint" style={{ fontSize: 12, flex: 1 }}>
                  /{subpath}
                </span>
              </div>

              {editing ? (
                <div className="panel">
                  <div className="row between" style={{ marginBottom: 8 }}>
                    <strong className="mono" style={{ fontSize: 13 }}>{editing.path}</strong>
                    <div className="row" style={{ gap: 6 }}>
                      <button className="btn sm primary" onClick={() => void saveFile()}>
                        Save
                      </button>
                      <button className="btn sm" onClick={() => setEditing(null)}>
                        Close
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={editing.content}
                    onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                    rows={18}
                    style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 12 }}
                  />
                </div>
              ) : (
                <div className="panel">
                  {files.length === 0 ? (
                    <span className="faint">Empty folder.</span>
                  ) : (
                    files.map((f) => (
                      <div key={f.name} className="row between" style={{ padding: "7px 0", borderBottom: "1px solid var(--border)" }}>
                        <button
                          className="btn sm"
                          style={{ border: "none", background: "transparent", color: "var(--text)", justifyContent: "flex-start" }}
                          onClick={() => void openFile(f)}
                        >
                          {f.is_dir ? <Folder size={14} aria-hidden /> : <File size={14} aria-hidden />}
                          {f.name}
                        </button>
                        <div className="row" style={{ gap: 8 }}>
                          <span className="faint" style={{ fontSize: 11 }}>{fmtSize(f.size)}</span>
                          {!f.is_dir && (
                            <button
                              className="btn sm danger"
                              onClick={() =>
                                setConfirm({
                                  title: `Delete “${f.name}”?`,
                                  body: "This file will be removed from the server. There is no undo.",
                                  confirmLabel: "Delete",
                                  run: () => {
                                    void (async () => {
                                      const p = subpath ? `${subpath}/${f.name}` : f.name;
                                      await api.serverFileDelete(selected, p);
                                      await loadFiles(subpath);
                                    })();
                                  },
                                })
                              }
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}

          {/* ---------- backups & worlds ---------- */}
          {tab === "backups" && (
            <div className="cards">
              <div className="card" style={{ gridColumn: "1 / -1" }}>
                <div className="row between">
                  <div>
                    <div className="title">Backups</div>
                    <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>
                      A backup is a save copy — if something breaks, restore one
                      to turn back the clock.
                    </div>
                  </div>
                  <button
                    className="btn primary sm"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const r = await api.serverBackupCreate(selected);
                        if (r.error) notify("err", String(r.error));
                        else notify("ok", "Backup created.");
                        const b = await api.serverBackups(selected);
                        setBackups(b.backups ?? []);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Create backup
                  </button>
                </div>
                <div style={{ marginTop: 10 }}>
                  {backups.length === 0 ? (
                    <span className="faint" style={{ fontSize: 12 }}>No backups yet — make your first one above.</span>
                  ) : (
                    backups.map((b) => (
                      <div key={b.filename} className="row between" style={{ padding: "7px 0", borderBottom: "1px solid var(--border)" }}>
                        <div>
                          <div className="mono" style={{ fontSize: 12 }}>{b.filename}</div>
                          <div className="faint" style={{ fontSize: 11 }}>
                            {fmtSize(b.size)}
                            {b.modified ? ` · ${new Date(b.modified * 1000).toLocaleString()}` : ""}
                          </div>
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            className="btn sm"
                            disabled={running}
                            title={running ? "Stop the server first" : ""}
                            onClick={() =>
                              setConfirm({
                                title: "Restore this backup?",
                                body:
                                  "Your current world will be replaced by the backup. Stop the server first if it's running — that keeps everything safe.",
                                confirmLabel: "Restore",
                                run: () => {
                                  void (async () => {
                                    const r = await api.serverBackupRestore(selected, b.filename);
                                    if (r.error) notify("err", String(r.error));
                                    else notify("ok", "Backup restored.");
                                  })();
                                },
                              })
                            }
                          >
                            Restore
                          </button>
                          <button
                            className="btn sm danger"
                            onClick={() =>
                              setConfirm({
                                title: "Delete this backup?",
                                body: "The save copy will be gone forever. Your current world stays as it is.",
                                confirmLabel: "Delete",
                                run: () => {
                                  void (async () => {
                                    await api.serverBackupDelete(selected, b.filename);
                                    const r = await api.serverBackups(selected);
                                    setBackups(r.backups ?? []);
                                  })();
                                },
                              })
                            }
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="card" style={{ gridColumn: "1 / -1" }}>
                <div className="title">Worlds</div>
                <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>
                  Every world saved inside this server. Deleting one erases that
                  map forever.
                </div>
                <div style={{ marginTop: 10 }}>
                  {worlds.length === 0 ? (
                    <span className="faint" style={{ fontSize: 12 }}>No worlds found (start the server once to generate one).</span>
                  ) : (
                    worlds.map((w) => (
                      <div key={w} className="row between" style={{ padding: "7px 0", borderBottom: "1px solid var(--border)" }}>
                        <span className="mono" style={{ fontSize: 13 }}>{w}</span>
                        <button
                          className="btn sm danger"
                          disabled={running}
                          title={running ? "Stop the server first" : ""}
                          onClick={() =>
                            setConfirm({
                              title: `Delete the world “${w}”?`,
                              body:
                                "That map and everything built in it will be gone forever. Make a backup first if you might want it back.",
                              confirmLabel: "Delete world",
                              requireText: w,
                              run: () => {
                                void (async () => {
                                  const r = await api.serverDeleteWorld(selected, w);
                                  if (r.error) notify("err", String(r.error));
                                  else {
                                    notify("ok", `Deleted ${w}`);
                                    const wr = await api.serverWorlds(selected);
                                    setWorlds(wr.worlds ?? []);
                                  }
                                })();
                              },
                            })
                          }
                        >
                          Delete
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {confirm && <ConfirmDialog req={confirm} close={() => setConfirm(null)} />}
    </div>
  );
}