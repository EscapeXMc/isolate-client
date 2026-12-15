#!/usr/bin/env node
// Parallel build: run the type-check and the bundle at the same time.
// `tsc` is noEmit (tsconfig.json) so vite never consumes its output —
// wall time drops from tsc+vite to max(tsc, vite).
// Exit code stays honest: build fails if EITHER step fails.
import { spawn } from "node:child_process";
import path from "node:path";

// npm run puts node_modules/.bin on PATH; do the same so this file also
// works when invoked directly.
const binDir = path.join(process.cwd(), "node_modules", ".bin");
const env = {
  ...process.env,
  PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
};

const run = (cmd, args) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: "inherit",
      env,
      // Windows needs the shell for .cmd shims; POSIX spawns directly.
      shell: process.platform === "win32",
    });
    child.on("error", () => resolve(127));
    child.on("close", (code) => resolve(code ?? 1));
  });

const [tscCode, viteCode] = await Promise.all([
  run("tsc", []),
  run("vite", ["build"]),
]);

process.exit(tscCode || viteCode);
