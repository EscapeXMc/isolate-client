import type { ReactNode } from "react";
import type { Instance, InstallProgress } from "../../lib/types";
import { Check, Download, FolderOpen, Play, Plus, Settings2, Trash2, X, Zap } from "lucide-react";

/**
 * Right-side "Create Profile" panel on the Versions page (FastClient §3):
 * hero banner with the big version number + close, the selectable PROFILE
 * card, PROFILE NAME input, MINECRAFT VERSION dropdown with muted tags, and
 * the accent Create button pinned to the bottom. Existing profiles for the
 * picked version sit right under the hero with quick play/boost/manage actions.
 */
export default function CreateProfilePanel({
  title,
  hero,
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
  onClose,
  onPlay,
  onInstall,
  onEdit,
  onDelete,
  onFolder,
  onBoost,
  boosting,
}: {
  title: string;
  /** Key art for the selected version — fills the hero banner. */
  hero: string;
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
  onClose: () => void;
  onPlay: (i: Instance) => void;
  onInstall: (i: Instance) => void;
  onEdit: (i: Instance) => void;
  onDelete: (i: Instance) => void;
  onFolder: (i: Instance) => void;
  onBoost: (i: Instance) => void;
  boosting: string | null;
}) {
  return (
    <aside className="pf-detail vf-detail" aria-label="Create profile">
      <div className="vf-hero">
        <img className="vf-hero-art" src={hero} alt="" draggable={false} />
        <span className="vf-hero-shade" aria-hidden />
        <span className="vf-hero-num">{title}</span>
        <button className="vf-x" aria-label="Close panel" onClick={onClose}>
          ×
        </button>
      </div>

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
                        <Download size={14} />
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

      {error && <div className="vf-err">{error}</div>}

      <div className="pf-d-actions">
        <button
          className="btn primary block"
          disabled={busy}
          onClick={onCreate}
        >
          <Plus size={16} aria-hidden />
          {busy ? "Creating…" : `Create Profile (${title})`}
        </button>
      </div>
    </aside>
  );
}
