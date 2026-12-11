import type { ReactNode } from "react";
import { Search } from "lucide-react";

/**
 * The single big content panel every non-Play screen sits in (UI spec §0.2):
 * x96→1270, y58→1012, radius 10, 1px --border, 12px padding,
 * grid rows 48px / 1fr with a 12px gap.
 */
export function PageShell({ children }: { children: ReactNode }) {
  return <div className="sx-panel">{children}</div>;
}

/**
 * The 48px header row (§0.4): a flexing bordered box on the left
 * (title | divider | search | optional trailing controls) plus an optional
 * fixed box on the right (Sort box / TabBar).
 */
export function HeaderRow({
  title,
  search,
  tail,
  right,
}: {
  title: string;
  /** A wired <SearchField/> (or other controls) after the divider. */
  search?: ReactNode;
  /** Trailing controls inside the left box (e.g. the view toggle). */
  tail?: ReactNode;
  /** The separate trailing box (Sort box / TabBar). */
  right?: ReactNode;
}) {
  return (
    <div className="sx-hr">
      <div className="sx-hb">
        <span className="sx-t">{title}</span>
        <span className="sx-v" aria-hidden />
        {search}
        {tail && (
          <>
            <span className="sx-v bare" aria-hidden />
            <div className="sx-hb-tail">{tail}</div>
          </>
        )}
      </div>
      {right}
    </div>
  );
}

/**
 * Outline magnifier + transparent borderless input. The placeholder carries a
 * live count: "Search 4 profiles…" / "Search 1 friend…" (singular/plural).
 */
export function SearchField({
  value,
  onChange,
  noun,
  count,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Always the plural form ("profiles" / "friends"). */
  noun: string;
  /** Live count shown in the placeholder. */
  count: number;
}) {
  const one = count === 1 && noun.endsWith("s") ? noun.slice(0, -1) : noun;
  return (
    <>
      <Search className="sx-search-ic" size={18} aria-hidden />
      <input
        className="sx-search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={`Search ${count} ${one}…`}
        spellCheck={false}
        autoComplete="off"
      />
    </>
  );
}

/** Placeholder rail entry — LOOKS (and any future stub) (spec preview §soon). */
export function SoonPage({ title }: { title: string }) {
  return (
    <PageShell>
      <div className="sx-soon">{title.toUpperCase()} — coming soon</div>
    </PageShell>
  );
}
