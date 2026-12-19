import type { ReactNode } from "react";
import type { Instance, InstallProgress, Loader } from "../../lib/types";
import {
  Box,
  Check,
  Flame,
  FolderOpen,
  Hammer,
  Layers,
  LayoutGrid,
  Play,
  Plus,
  Settings2,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const LOADERS: { id: Loader; label: string; icon: LucideIcon }[] = [
  { id: "vanilla", label: "Vanilla", icon: Box },
  { id: "fabric", label: "Fabric", icon: Layers },
  { id: "quilt", label: "Quilt", icon: LayoutGrid },
  { id: "forge", label: "Forge", icon: Hammer },
  { id: "neoforge", label: "NeoForge", icon: Flame },
];

/**
 * Full-screen version detail (FastClient §3, expanded): opens inside the
 * main workspace when a version card is clicked, replacing the grid. Big
 * hero banner, loader chips, the PROFILE card, PROFILE NAME, MINECRAFT
 * VERSION + tags, existing profiles with quick actions, and the primary
 * Create/Launch CTA pinned to the bottom so it can never clip.
 * The floating loader pill is hidden while this view is open (parent).
 */
export default function VersionDetail({
  heading,
  title,
  hero,
  showLoader,
  loader,
  onLoader,
  profiles,
  installing,
  launching,
  gameRunning,
  playingInstance,
  pack,
  name,
  onName,
  version,
  onVersion,
  versionOptions,
  tags,
  error,
  busy,
  onCreate,
  onPlay,
  onInstall,
  onEdit,
  onDelete,
  onFolder,
  onBoost,
  boosting,
}: {
  /** Banner headline, e.g. "Minecraft 1.21.11". */
  heading: string;
  /** Short CTA label, e.g. "1.21.11" / pack name. */
  title: string;
  hero: string;
  showLoader: boolean;
  loader: Loader | null;
  onLoader: (l: Loader) => void;
  profiles: Instance[];
  installing: Record<string, InstallProgress>;
  launching: string | null;
  gameRunning: boolean;
  playingInstance: string | null;
  pack: { title: string; desc: string; on: boolean; toggle: () => void };
  name: string;
  onName: (v: string) => void;
  version: string;
  onVersion: (v: string) => void;
  versionOptions: string[];
  tags: ReactNode;
  error: string | null;
  busy: boolean;
  onCreate: () => void;
  onPlay: (i: Instance) => void;
  onInstall: (i: Instance) => void;
  onEdit: (i: Instance) => void;
  onDelete: (i: Instance) => void;
  onFolder: (i: Instance) => void;
  onBoost: (i: Instance) => void;
  boosting: string | null;
}) {
  const launchable = profiles.find((p) => p.installed);

  return (
    <div className="vd-page">
      <div className="vd-scroll">
        {/* hero banner */}
        <div className="vd-banner">
          <img className="vd-hero" src={hero} alt="" draggable={false} />
          <span className="vd-shade" aria-hidden />
          <div className="vd-banner-txt">
            <span className="vd-kicker">Create profile</span>
            <h2>{heading}</h2>
          </div>
        </div>

        <div className="vd-cols">
          {/* left: loader + profile + name */}
          <div className="vd-col">
            {showLoader && (
              <>
                <div className="vf-lbl">Loader</div>
                <div className="vd-loaders" role="radiogroup" aria-label="Loader">
                  {LOADERS.map((l) => {
                    const Icon = l.icon;
                    const on = loader === l.id;
                    return (
                      <button
                        key={l.id}
                        role="radio"
                        aria-checked={on}
                        className={on ? "on" : ""}
                        onClick={() => onLoader(l.id)}
                      >
                        <Icon size={15} aria-hidden />
                        {l.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <div className="vf-lbl">Profile</div>
            <button
              className={`vf-pack${pack.on ? " on" : ""}`}
              aria-pressed={pack.on}
              onClick={pack.toggle}
            >
              <span className="vf-pack-ico" aria-hidden>
                <Zap size={17} />
              </span>
              <span className="vf-pack-meta">
                <b>{pack.title}</b>
                <small>{pack.desc}</small>
              </span>
              <span className="vf-pack-check" aria-hidden>
                <Check size={12} strokeWidth={3.5} />
              </span>
            </button>

            <div className="vf-lbl">Profile name</div>
            <input
              className="vf-name"
              value={name}
              aria-label="Profile name"
              placeholder="My Pack"
              onChange={(e) => onName(e.target.value)}
            />
          </div>

          {/* right: version + tags + existing profiles */}
          <div className="vd-col">
            <div className="vf-lbl">Minecraft version</div>
            <select
              className="vf-sel"
              value={version}
              aria-label="Minecraft version"
              onChange={(e) => onVersion(e.target.value)}
            >
              {versionOptions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <div className="vf-tags">{tags}</div>

            {profiles.length > 0 && (
              <>
                <div className="vf-lbl">Profiles</div>
                <div className="vf-profs">
                  {profiles.map((p) => {
                    const prog = installing[p.name];
                    const active =
                      launching === p.name ||
                      (gameRunning && playingInstance === p.name);
                    return (
                      <div className="vf-prof" key={p.name}>
                        <div className="vf-prof-meta">
                          <b>{p.name}</b>
                          <small>
                            {p.installed
                              ? active
                                ? "Running now"
                                : "Ready to play"
                              : prog
                                ? (prog.error ?? prog.message ?? "Installing…")
                                : "Not installed yet"}
                          </small>
                        </div>
                        <div className="vf-prof-acts">
                          {p.installed ? (
                            <button
                              className={`pf-act${active ? " primary stop" : " primary"}`}
                              title={active ? "Close game" : "Play"}
                              onClick={() => onPlay(p)}
                            >
                              {active ? <X size={14} /> : <Play size={14} />}
                            </button>
                          ) : (
                            <button
                              className="pf-act primary"
                              title="Install"
                              disabled={!!prog}
                              onClick={() => onInstall(p)}
                            >
                              <Plus size={14} />
                            </button>
                          )}
                          <button
                            className="pf-act"
                            title="Max FPS pack (Sodium, Lithium, …)"
                            disabled={boosting === p.name}
                            onClick={() => onBoost(p)}
                          >
                            <Zap size={14} />
                          </button>
                          <button
                            className="pf-act"
                            title="Open folder"
                            onClick={() => onFolder(p)}
                          >
                            <FolderOpen size={14} />
                          </button>
                          <button
                            className="pf-act"
                            title="Profile settings"
                            onClick={() => onEdit(p)}
                          >
                            <Settings2 size={14} />
                          </button>
                          <button
                            className="pf-act"
                            title="Delete"
                            onClick={() => onDelete(p)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                        {prog && (
                          <div className="vf-prog" aria-hidden>
                            <i style={{ width: `${Math.max(2, prog.pct)}%` }} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* pinned action bar — never scrolls away, never clips */}
      <div className="vd-foot">
        {error && <div className="vf-err">{error}</div>}
        {launchable && (
          <button
            className="btn ghost"
            onClick={() => onPlay(launchable)}
            style={{ marginLeft: "auto" }}
          >
            <Play size={15} aria-hidden /> Play {launchable.name}
          </button>
        )}
        <button className="btn primary" disabled={busy} onClick={onCreate}>
          <Plus size={16} aria-hidden />
          {busy ? "Creating…" : `Create Profile (${title})`}
        </button>
      </div>
    </div>
  );
}
