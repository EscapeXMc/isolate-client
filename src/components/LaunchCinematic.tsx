import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import * as THREE from "three";
import { useApp } from "../stores/app";
import { stopGame } from "../lib/actions";
import { api, onEvent } from "../lib/tauri";

// ============================================================
// Launch cinematic — the "Minecraft Launch Cinematic" HTML ported in
// as the launch overlay (replaces the LaunchRocket sequence).
//
// A voxel world (instanced terrain, trees, stones, drifting motes)
// fills the screen; the camera flies INTO the world while Minecraft
// boots, then holds inside it until the game is actually up. The
// panel keeps the original status line, glowing progress bar and
// STARTING button — this is the 1-click flow, so the overlay only
// exists while a launch is already in progress and the button never
// re-enables (the original's pre-click READY state is unreachable).
//
// Progress is REAL, not the HTML's demo timer:
//  - before spawn: gentle time creep while launchGame verifies/spawns
//  - after spawn: game-output lines drive the bar; a boot-marker line
//    ("Setting user" / "Backend library" / "Sound engine"), enough
//    lines, or enough uptime completes it
//  - launch-failed / game-exit clear `launching` (App.tsx) and the
//    overlay simply unmounts
//
// Port notes vs. the original file:
//  - three@0.156 (bundled) instead of the r170 CDN importmap — no
//    network fetch; everything used here exists in both.
//  - ~10k individual block meshes → one InstancedMesh per material
//    (6 draw calls instead of ~10k, identical placement and scale).
//  - the motes are absolute-positioned: the original's per-frame
//    `position.y += sin(...)` accumulates into a random walk.
//  - the sun's shadow camera gets updateProjectionMatrix() after the
//    ±40 bounds (the original skipped it, clamping shadows to ±5).
//  - reduced motion parks the camera and the motes; the status panel
//    and progress keep working.
//  - minimum on-screen time keeps the 7s flight playing out before
//    the overlay may fade (the original stayed up until game-ready).
// ============================================================

/** Earliest the fade-out may begin — the 7s flight + a beat. */
const MIN_MS = 7600;
/** Reduced-motion minimum (no flight to wait for). */
const MIN_MS_REDUCED = 4200;
/** Camera flight duration (original: elapsed / 7). */
const FLIGHT_MS = 7000;
/** A game-output line matching this means the engine itself is up. */
const BOOT_MARKER = /Setting user|Backend library|Sound engine/;

const CAM_FROM = new THREE.Vector3(0, 7, 23);
const CAM_TO = new THREE.Vector3(0, 9, -12);

type Block = { x: number; y: number; z: number; s: number };

/* ------------------------------------------------------------------ *
 *  3D scene — imperative (StrictMode-safe, same pattern as the rocket) *
 * ------------------------------------------------------------------ */
function createScene(host: HTMLDivElement, reduced: boolean) {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
  } catch {
    return; // no WebGL — the status panel still runs on the flat backdrop
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.domElement.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;display:block";
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x91b9d2);
  scene.fog = new THREE.FogExp2(0x91b9d2, 0.013);

  const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 500);
  camera.position.copy(CAM_FROM);

  /* ---- lights (original values) ---- */
  scene.add(new THREE.HemisphereLight(0xc5e5ff, 0x4a5734, 2));
  const sun = new THREE.DirectionalLight(0xffe0a6, 3);
  sun.position.set(-25, 35, 15);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -40;
  sun.shadow.camera.right = 40;
  sun.shadow.camera.top = 40;
  sun.shadow.camera.bottom = -40;
  sun.shadow.camera.updateProjectionMatrix(); // bounds changed — original forgot this
  scene.add(sun);

  /* ---- voxel materials + one shared unit cube ---- */
  const materials = {
    grass: new THREE.MeshStandardMaterial({ color: 0x62a747 }),
    dirt: new THREE.MeshStandardMaterial({ color: 0x79502f }),
    stone: new THREE.MeshStandardMaterial({ color: 0x858585 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x80502b }),
    leaves: new THREE.MeshStandardMaterial({ color: 0x326b35 }),
  };
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const disposables: Array<{ dispose(): void }> = [
    cube,
    ...Object.values(materials),
  ];

  /* ---- collect every block per material, then one InstancedMesh each ---- */
  const piles: Record<keyof typeof materials, Block[]> = {
    grass: [],
    dirt: [],
    stone: [],
    wood: [],
    leaves: [],
  };
  const push = (k: keyof typeof materials, x: number, y: number, z: number, s = 1) =>
    piles[k].push({ x, y, z, s });

  // terrain — same three-noise height function as the original
  for (let x = -25; x <= 25; x++) {
    for (let z = -25; z <= 15; z++) {
      const height = Math.floor(
        2 +
          Math.sin(x * 0.22) * 2 +
          Math.cos(z * 0.18) * 2 +
          Math.sin((x + z) * 0.12) * 1.5,
      );
      for (let y = 0; y <= height; y++) {
        push(y === height ? "grass" : y > height - 3 ? "dirt" : "stone", x, y, z);
      }
    }
  }
  // trees — original's 22 deterministic positions
  for (let i = 0; i < 22; i++) {
    const x = Math.floor(Math.sin(i * 13.4) * 22);
    const z = Math.floor(Math.cos(i * 9.1) * 17);
    const y = 3;
    for (let j = 0; j < 4; j++) push("wood", x, y + j, z);
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dy = 2; dy <= 5; dy++) {
          if (Math.abs(dx) + Math.abs(dz) + Math.abs(dy - 3) < 5) {
            push("leaves", x + dx, y + dy, z + dz);
          }
        }
      }
    }
  }
  // small stone formations
  for (let i = 0; i < 30; i++) {
    push("stone", Math.sin(i * 8.7) * 23, 3.5, Math.cos(i * 4.2) * 17, 1.2);
  }

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  (Object.keys(piles) as (keyof typeof materials)[]).forEach((k) => {
    const list = piles[k];
    if (!list.length) return;
    const im = new THREE.InstancedMesh(cube, materials[k], list.length);
    list.forEach((b, i) => {
      pos.set(b.x, b.y, b.z);
      scl.setScalar(b.s);
      m4.compose(pos, q, scl);
      im.setMatrixAt(i, m4);
    });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true;
    im.receiveShadow = true;
    scene.add(im);
    disposables.push(im);
  });

  /* ---- floating motes (one instanced draw call) ---- */
  const MOTES = 100;
  const moteGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  const moteMat = new THREE.MeshBasicMaterial({
    color: 0xe2f4c7,
    transparent: true,
    opacity: 0.5,
  });
  const motes = new THREE.InstancedMesh(moteGeo, moteMat, MOTES);
  const moteBase: THREE.Vector3[] = [];
  const moteOff: number[] = [];
  for (let i = 0; i < MOTES; i++) {
    moteBase.push(
      new THREE.Vector3(
        (Math.random() - 0.5) * 45,
        Math.random() * 15 + 2,
        (Math.random() - 0.5) * 40,
      ),
    );
    moteOff.push(Math.random() * 10);
  }
  scene.add(motes);
  disposables.push(moteGeo, moteMat, motes);

  /* ---- layout + frame loop ---- */
  const layout = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(layout);
  ro.observe(host);
  layout();

  const UP = new THREE.Vector3(0, 1, 0);
  let raf = 0;
  let flightAt = -1; // timestamp the flight begins on (first frame)
  const t0 = performance.now();

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const t = (now - t0) / 1000;

    // motes drift — absolute positions, parked under reduced motion
    if (!reduced) {
      for (let i = 0; i < MOTES; i++) {
        const b = moteBase[i];
        pos.set(b.x, b.y + Math.sin(t * 0.6 + moteOff[i]) * 0.35, b.z);
        q.setFromAxisAngle(UP, t * 0.2 + moteOff[i]);
        scl.setScalar(1);
        m4.compose(pos, q, scl);
        motes.setMatrixAt(i, m4);
      }
      motes.instanceMatrix.needsUpdate = true;
    }

    // camera — idle sway (original pre-click state, kept as the fallback),
    // then the cinematic flight into the world, pinned on arrival
    if (reduced) {
      camera.position.copy(CAM_FROM);
      camera.lookAt(0, 2, -10);
    } else if (flightAt < 0 || now - flightAt < FLIGHT_MS) {
      if (flightAt < 0) flightAt = now;
      const e = Math.min((now - flightAt) / FLIGHT_MS, 1);
      const ease = 1 - Math.pow(1 - e, 3);
      camera.position.lerpVectors(CAM_FROM, CAM_TO, ease);
      camera.position.y += Math.sin(t * 1.1) * 0.35;
      camera.lookAt(Math.sin(t * 0.2) * 2, 2, -18);
      camera.rotation.z = Math.sin(t * 0.35) * 0.012;
      if (e >= 1) camera.position.copy(CAM_TO); // pin after arrival (original)
    } else {
      camera.position.copy(CAM_TO);
      camera.lookAt(Math.sin(t * 0.2) * 2, 2, -18);
      camera.rotation.z = Math.sin(t * 0.35) * 0.012;
    }

    renderer.render(scene, camera);
  };
  frame(performance.now());

  /* ---- cleanup ---- */
  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    disposables.forEach((d) => d.dispose());
    renderer.dispose();
    renderer.domElement.remove();
  };
}

/* ------------------------------------------------------------------ *
 *  Overlay component — store wiring unchanged from the rocket.        *
 * ------------------------------------------------------------------ */
export default function LaunchCinematic() {
  const launching = useApp((s) => s.launching);
  const gameRunning = useApp((s) => s.gameRunning);
  const [leaving, setLeaving] = useState(false);
  const [uiFading, setUiFading] = useState(false); // ".started" → UI fades
  const [uiHidden, setUiHidden] = useState(false); // display:none after fade

  const hostRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const t0 = useRef(0);
  const pct = useRef(0);
  const lines = useRef(0);
  const marker = useRef(false);
  const runningAt = useRef(0);
  const finished = useRef(false);
  const leaveStarted = useRef(false);
  const reduced = useRef(false);

  const setBar = (v: number) => {
    if (barRef.current) barRef.current.style.width = `${v}%`;
  };
  const setStatus = (s: string) => {
    if (statusRef.current) statusRef.current.textContent = s;
  };

  // (Re)start the sequence whenever a new launch begins.
  useEffect(() => {
    setLeaving(false);
    setUiFading(false);
    setUiHidden(false);
    finished.current = false;
    leaveStarted.current = false;
    runningAt.current = 0;
    lines.current = 0;
    marker.current = false;
    pct.current = 0;
    t0.current = Date.now();
    reduced.current =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    setBar(0);
    setStatus("PREPARING YOUR WORLD");
  }, [launching]);

  // Build the 3D world for this overlay run (StrictMode-safe: full
  // dispose on cleanup, fresh canvas per mount).
  useEffect(() => {
    if (!launching || !hostRef.current) return;
    return createScene(hostRef.current, reduced.current);
  }, [launching]);

  // Real game output: every line is proof the boot is progressing, and
  // a marker line means the engine itself is up.
  useEffect(() => {
    if (!launching) return;
    let dead = false;
    let un: (() => void) | undefined;
    void onEvent<{ line: string }>("game-output", (p) => {
      if (dead) return;
      lines.current += 1;
      if (BOOT_MARKER.test(p.line)) marker.current = true;
    })
      .then((f) => {
        if (dead) f();
        else un = f;
      })
      .catch(() => undefined); // IPC unavailable (browser dev) — ticker still runs
    return () => {
      dead = true;
      un?.();
    };
  }, [launching]);

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    pct.current = 100;
    setBar(100);
    setStatus("GAME STARTED");
    setUiFading(true);
  };

  // Progress ticker — drives the bar from real state (see header).
  useEffect(() => {
    if (!launching) return;
    const iv = window.setInterval(() => {
      const now = Date.now();
      const el = now - t0.current;
      const gr = useApp.getState().gameRunning;
      if (gr && runningAt.current === 0) runningAt.current = now;

      if (!finished.current) {
        if (!gr) {
          // launchGame is verifying/spawning — honest time creep, capped
          pct.current = Math.min(72, Math.max(pct.current, (el / 6000) * 72));
          setStatus("PREPARING YOUR WORLD");
        } else {
          // JVM alive → real output lines move the bar
          const runFor = now - runningAt.current;
          pct.current = Math.min(
            96,
            Math.max(
              pct.current,
              74 + lines.current * 2 + Math.min(runFor / 9000, 1) * 20,
            ),
          );
          setStatus(`LOADING MINECRAFT • ${Math.floor(pct.current)}%`);
          if (marker.current || lines.current >= 8 || runFor >= 10000) finish();
        }
        setBar(pct.current);
      }

      // game up AND the flight had its run → fade out
      if (finished.current && !leaveStarted.current) {
        const min = reduced.current ? MIN_MS_REDUCED : MIN_MS;
        if (el >= min) {
          leaveStarted.current = true;
          setLeaving(true);
        }
      }
    }, 200);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launching]);

  // The UI has faded — drop it from the layout entirely.
  useEffect(() => {
    if (!uiFading) return;
    const id = window.setTimeout(() => setUiHidden(true), 1600);
    return () => window.clearTimeout(id);
  }, [uiFading]);

  // Fade finished → clear the store (the overlay unmounts).
  useEffect(() => {
    if (!leaving) return;
    const id = window.setTimeout(() => useApp.getState().setLaunching(null), 650);
    return () => window.clearTimeout(id);
  }, [leaving]);

  if (!launching) return null;

  const close = () => {
    const st = useApp.getState();
    if (st.gameRunning) {
      void stopGame();
    } else {
      // Still in the launch sequence — drop the overlay and make a
      // best-effort attempt to catch the process if spawn already happened.
      st.setLaunching(null);
      void api.stopGame().catch(() => undefined);
    }
  };

  return (
    <div
      className={`lc-overlay${leaving ? " out" : ""}${uiFading ? " started" : ""}`}
      aria-label={`Launching ${launching}`}
    >
      {/* real 3D voxel world — the camera flies in while the game boots */}
      <div className="lc-canvas" ref={hostRef} aria-hidden />

      <div className="lc-ui" style={uiHidden ? { display: "none" } : undefined}>
        <div className="lc-logo">
          MINECRAFT
          <span>WORLD INITIALIZATION</span>
        </div>

        <div className="lc-panel">
          <div className="lc-status" ref={statusRef}>
            PREPARING YOUR WORLD
          </div>
          <div className="lc-track">
            <div className="lc-progress" ref={barRef} />
          </div>
          <button className="lc-launch" disabled>
            STARTING...
          </button>
          <div className="lc-hint">A NEW WORLD AWAITS</div>
        </div>
      </div>

      <button
        className={`lc-close${gameRunning ? " running" : ""}`}
        onClick={close}
      >
        <X size={14} aria-hidden /> Close
      </button>
    </div>
  );
}
