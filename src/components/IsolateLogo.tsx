import type { CSSProperties } from "react";

/**
 * The Isolate mark — inline SVG (viewBox 0 0 110 130) taken from the UI
 * preview's `#logo` symbol. Used everywhere a brand slot appears: titlebar,
 * profile cards, Admin role badges, system-message avatars.
 *
 * Color defaults to `currentColor` so each context tints it (orange mark on
 * dark panels, white mark inside filled badges, etc.).
 */
export default function IsolateLogo({
  size = 36,
  color = "currentColor",
  className,
  style,
}: {
  /** Rendered width in px (height follows the 110:130 aspect). */
  size?: number;
  color?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={(size * 130) / 110}
      viewBox="0 0 110 130"
      fill="none"
      className={className}
      style={style}
      aria-hidden
      focusable="false"
    >
      <g stroke={color} strokeWidth={12} strokeLinecap="round">
        <path d="M55 14v20M16 24l14 14M94 24 80 38" />
        <path d="M26 92c0-22 12-34 29-34s29 12 29 34" />
        <path d="M12 116h86" />
      </g>
    </svg>
  );
}
