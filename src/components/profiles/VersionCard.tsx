import { Check } from "lucide-react";
import type { GridItem } from "./shared";

/**
 * One cover-art cell on the Versions grid: real key art thumbnail, version
 * label under it, and the accent border + round check badge when selected.
 */
export default function VersionCard({
  item,
  selected,
  onClick,
}: {
  item: GridItem;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`vf-card${selected ? " sel" : ""}`}
      aria-pressed={selected}
      onClick={onClick}
    >
      <div className="vf-art">
        <img src={item.art} alt="" loading="lazy" draggable={false} />
        {selected && (
          <span className="vf-check" aria-hidden>
            <Check size={13} strokeWidth={3.5} />
          </span>
        )}
      </div>
      <b>{item.title}</b>
      {item.sub && <small>{item.sub}</small>}
    </button>
  );
}
