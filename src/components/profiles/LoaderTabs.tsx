import { TABS, type TabId } from "./shared";

/**
 * Floating pill-shaped tab bar under the Versions grid — icon + label per
 * loader, accent fill on the active tab. Filtering happens in the parent.
 */
export default function LoaderTabs({
  tab,
  onChange,
}: {
  tab: TabId;
  onChange: (id: TabId) => void;
}) {
  return (
    <div className="vf-tabs" role="tablist" aria-label="Version type">
      {TABS.map((t) => {
        const Icon = t.icon;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={t.id === tab}
            className={t.id === tab ? "on" : ""}
            onClick={() => onChange(t.id)}
          >
            <Icon size={15} aria-hidden />
            {t.name}
          </button>
        );
      })}
    </div>
  );
}
