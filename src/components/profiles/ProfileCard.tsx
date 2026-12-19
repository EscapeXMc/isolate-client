import { useEffect, useRef, useState } from "react";
import { useApp } from "../../stores/app";
import { api } from "../../lib/tauri";
import type { Instance } from "../../lib/types";
import IsolateLogo from "../IsolateLogo";
import {
  Check,
  Copy,
  Download,
  FolderOpen,
  MoreHorizontal,
  Pencil,
  Play,
  Settings2,
  Trash2,
  X,
} from "lucide-react";

const LOADER_LABEL: Record<string, string> = {
  vanilla: "Vanilla",
  fabric: "Fabric",
  quilt: "Quilt",
  forge: "Forge",
  neoforge: "NeoForge",
};

/**
 * One card on the "Your Profiles" grid: loader icon, name + subtitle
 * (`<client> + <loader> <version>`), install progress, and the
 * Explore / Settings / ⋯ action row. The selected card gets the accent
 * ring + round check badge; ⋯ opens the overflow menu (play, folder,
 * rename, settings, delete).
 */
export default function ProfileCard({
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
  onRenamed,
  onDuplicate,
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
  onRenamed: () => void;
  onDuplicate: () => void;
}) {
  const launching = useApp((s) => s.launching);
  const gameRunning = useApp((s) => s.gameRunning);
  const playingInstance = useApp((s) => s.playingInstance);
  const notify = useApp((s) => s.notify);

  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(i.name);
  const renameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renaming) {
      renameRef.current?.focus();
      renameRef.current?.select();
    }
  }, [renaming]);

  const loaderLabel = LOADER_LABEL[i.loader] ?? i.loader;
  const active =
    launching === i.name || (gameRunning && playingInstance === i.name);

  async function commitRename() {
    const next = draft.trim();
    setRenaming(false);
    if (!next || next === i.name) return setDraft(i.name);
    const r = await api.renameInstance(i.name, next);
    if (r.error) notify("err", r.error);
    else {
      onRenamed();
      notify("ok", `Renamed to "${next}"`);
    }
  }

  return (
    <div
      className={`pf-card${selected ? " sel" : ""}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {selected && (
        <span className="pf-check" aria-hidden>
          <Check size={12} strokeWidth={3.5} />
        </span>
      )}

      <div className="pf-head">
        <span className="pf-ico" aria-hidden>
          <IsolateLogo size={42} color="var(--accent)" />
        </span>
        <div className="pf-meta">
          {renaming ? (
            <input
              ref={renameRef}
              className="pf-rename"
              value={draft}
              aria-label="Rename profile"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") void commitRename();
                if (e.key === "Escape") {
                  setDraft(i.name);
                  setRenaming(false);
                }
              }}
              onBlur={() => void commitRename()}
            />
          ) : (
            <div className="pf-name">{i.name}</div>
          )}
          <div className="pf-sub">
            {clientName} + {loaderLabel} {i.version}
          </div>
        </div>
      </div>

      {prog && (
        <div className="vf-prog" aria-hidden>
          <i style={{ width: `${Math.max(2, prog.pct)}%` }} />
        </div>
      )}

      <div className="pf-actions">
        <button
          className="pf-act"
          title="Mods and resources for this profile"
          onClick={(e) => {
            e.stopPropagation();
            onExplore();
          }}
        >
          Explore
        </button>
        <button
          className="pf-act"
          title="Profile settings"
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          Settings
        </button>
        <button
          className="pf-act icon"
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
          <div className="pf-menu">
            {i.installed ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onPlay();
                }}
              >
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
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onInstall();
                }}
                disabled={!!prog}
              >
                <Download size={14} aria-hidden />
                {prog ? "Installing…" : "Install"}
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCloseMenu();
                void api.openInstanceFolder(i.name);
              }}
            >
              <FolderOpen size={14} aria-hidden /> Open folder
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCloseMenu();
                setDraft(i.name);
                setRenaming(true);
              }}
            >
              <Pencil size={14} aria-hidden /> Rename
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDuplicate();
              }}
            >
              <Copy size={14} aria-hidden /> Duplicate
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
            >
              <Settings2 size={14} aria-hidden /> Profile settings
            </button>
            <button
              className="danger"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
            >
              <Trash2 size={14} aria-hidden /> Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}
