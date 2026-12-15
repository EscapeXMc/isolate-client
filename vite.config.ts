import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Isolate Client — minimal Vite config.
// Dev server on the Tauri-standard port; no source maps in release (smaller + faster).
// NOTE: `npm run build` no longer runs `tsc && vite build` serially —
// scripts/build-parallel.mjs runs the type-check and this bundle
// concurrently (tsc is noEmit, so neither consumes the other's output).
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // `site/` is the marketing site, not the launcher — watching it made
      // every save there full-reload the running app.
      ignored: ["**/src-tauri/**", "**/blueprint/**", "**/assets/**", "**/site/**"],
    },
  },
  build: {
    target: "chrome105",
    minify: "esbuild",
    sourcemap: false,
  },
});
