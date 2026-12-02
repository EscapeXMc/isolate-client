/** @type {import('tailwindcss').Config} */

// Full 0–100 opacity scale so the vendored liquid-glass components can use
// any modifier they were written with in Tailwind 4 (e.g. /8, /15, /12).
const opacity = Object.fromEntries(
  Array.from({ length: 101 }, (_, i) => [i, `${i / 100}`]),
);

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  // Keep the base reset OFF: the rest of the app is hand-written plain CSS
  // and a global preflight would clobber it. Utilities are appended after
  // the hand-written rules in styles.css so they win same-specificity ties.
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        iso: "#07d35c", // app accent — LC launcherGreen (10% palette accent)
        // liquid-glass palette (ported from the library's Tailwind-4 @theme)
        "liquid-blue": "#3b82f6",
        "liquid-purple": "#8b5cf6",
        "liquid-pink": "#ec4899",
        "liquid-cyan": "#06b6d4",
        "liquid-emerald": "#10b981",
        "liquid-amber": "#f59e0b",
        "liquid-rose": "#f43f5e",
      },
      opacity,
    },
  },
  plugins: [],
};
