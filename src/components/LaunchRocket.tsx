import { useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import * as THREE from "three";
import { useApp } from "../stores/app";
import { stopGame } from "../lib/actions";
import { api } from "../lib/tauri";

// Minimum on-screen time so the ascent always gets to play out
// (idle on the pad → liftoff once the game is up ≈ 5.8s).
const MIN_MS = 5800;

type Phase = "idle" | "launch";

/**
 * Full-screen launch sequence shown between clicking Play and Minecraft's
 * window appearing. The centrepiece is a real Three.js scene: a low-poly
 * rocket idling on a glowing launch pad (flickering flame, orbiting camera,
 * exhaust puffs, starfield) that lifts off with a growing flame plume the
 * moment the game process is up. HTML keeps the title / loading dots /
 * check circle from the previous overlay.
 * Closes when the game is up (after the minimum runtime), on launch
 * errors, on game exit, or via the Close button.
 */

/* ------------------------------------------------------------------ *
 * 3D scene — imperative (StrictMode-safe, same pattern as SkinModel) *
 * ------------------------------------------------------------------ */
function createScene(host: HTMLDivElement, phaseRef: { current: Phase }) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 300);

  /* ---- lights ---- */
  scene.add(new THREE.AmbientLight(0x93a4c7, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 1.0);
  key.position.set(6, 10, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x4f8cff, 0.55);
  rim.position.set(-6, 4, -7);
  scene.add(rim);
  const flameLight = new THREE.PointLight(0xff7a18, 9, 18, 2);
  flameLight.position.set(0, 0.5, 0);
  scene.add(flameLight);

  /* ---- ground + pad ---- */
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(16, 56),
    new THREE.MeshStandardMaterial({ color: 0x0a0c11, roughness: 1, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  scene.add(ground);

  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(2.3, 2.55, 0.18, 56),
    new THREE.MeshStandardMaterial({ color: 0x171b23, roughness: 0.7, metalness: 0.45 }),
  );
  pad.position.y = 0.09;
  scene.add(pad);

  // glowing guidance ring around the pad
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(2.75, 0.055, 12, 96),
    new THREE.MeshBasicMaterial({ color: 0xff7a18 }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  scene.add(ring);
  // softer outer echo of the ring
  const ring2 = new THREE.Mesh(
    new THREE.TorusGeometry(3.25, 0.02, 8, 96),
    new THREE.MeshBasicMaterial({ color: 0xff7a18, transparent: true, opacity: 0.4 }),
  );
  ring2.rotation.x = -Math.PI / 2;
  ring2.position.y = 0.02;
  scene.add(ring2);

  /* ---- gantry silhouettes ---- */
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x1d222c, roughness: 0.8, metalness: 0.35 });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xf57c00 });
  for (const sx of [-1, 1]) {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.8, 0.16), towerMat);
    tower.position.set(sx * 2.05, 1.9, -0.4);
    scene.add(tower);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 12), beaconMat);
    beacon.position.set(sx * 2.05, 3.86, -0.4);
    scene.add(beacon);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(4.26, 0.13, 0.13), towerMat);
  bar.position.set(0, 3.74, -0.4);
  scene.add(bar);

  /* ---- rocket ---- */
  const rocket = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf2f3f7, roughness: 0.35, metalness: 0.25 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xf57c00, roughness: 0.45, metalness: 0.2 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x23262e, roughness: 0.6, metalness: 0.5 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0e1a2b,
    roughness: 0.1,
    metalness: 0.3,
    emissive: 0x2b6cb0,
    emissiveIntensity: 0.6,
  });

  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.24, 24), darkMat);
  nozzle.position.y = 0.12;
  rocket.add(nozzle);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 2.0, 32), bodyMat);
  body.position.y = 1.2;
  rocket.add(body);

  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.462, 0.462, 0.2, 32), accentMat);
  stripe.position.y = 0.55;
  rocket.add(stripe);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.95, 32), accentMat);
  nose.position.y = 2.68;
  rocket.add(nose);

  // porthole facing +z
  const port = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.1, 24), glassMat);
  port.rotation.x = Math.PI / 2;
  port.position.set(0, 1.7, 0.42);
  rocket.add(port);
  const portRim = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 10, 24), darkMat);
  portRim.position.set(0, 1.7, 0.46);
  rocket.add(portRim);

  // four fins
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.62, 0.62), accentMat);
    fin.position.set(Math.sin(a) * 0.5, 0.45, Math.cos(a) * 0.5);
    fin.rotation.y = a;
    rocket.add(fin);
  }

  // flame: outer plume + hot inner core (additive, flickered per frame)
  const flame = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.ConeGeometry(0.3, 1.5, 20, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xff8a1f,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  outer.rotation.z = Math.PI; // apex down
  outer.position.y = -0.75;
  flame.add(outer);
  const core = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 1.0, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  core.rotation.z = Math.PI;
  core.position.y = -0.5;
  flame.add(core);
  flame.position.y = 0.02;
  rocket.add(flame);

  rocket.position.y = 0.18; // sit on the pad
  scene.add(rocket);

  /* ---- starfield ---- */
  const starCount = 380;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const r = 70 + Math.random() * 60;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    starPos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.9 + 2;
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({ color: 0xcfd8ff, size: 0.5, sizeAttenuation: true, transparent: true, opacity: 0.85 }),
  );
  scene.add(stars);

  /* ---- exhaust particles (additive points, color = life) ---- */
  const P = 200;
  const pPos = new Float32Array(P * 3);
  const pCol = new Float32Array(P * 3);
  const pVel = new Float32Array(P * 3);
  const pLife = new Float32Array(P); // remaining seconds
  const pMax = new Float32Array(P);
  for (let i = 0; i < P; i++) pPos[i * 3 + 1] = -999;
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute("color", new THREE.BufferAttribute(pCol, 3));
  const pMat = new THREE.PointsMaterial({
    size: 0.22,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const exhaust = new THREE.Points(pGeo, pMat);
  scene.add(exhaust);

  let spawnAcc = 0;
  function spawn(launch: boolean) {
    for (let i = 0; i < P; i++) {
      if (pLife[i] > 0) continue;
      const a = Math.random() * Math.PI * 2;
      const rr = Math.random() * 0.12;
      pPos[i * 3] = Math.cos(a) * rr;
      pPos[i * 3 + 1] = 0.1 + Math.random() * 0.1;
      pPos[i * 3 + 2] = Math.sin(a) * rr;
      if (launch) {
        pVel[i * 3] = (Math.random() - 0.5) * 2.4;
        pVel[i * 3 + 1] = -4.5 - Math.random() * 3.5;
        pVel[i * 3 + 2] = (Math.random() - 0.5) * 2.4;
        pMax[i] = 0.55 + Math.random() * 0.5;
      } else {
        pVel[i * 3] = (Math.random() - 0.5) * 0.5;
        pVel[i * 3 + 1] = -0.5 - Math.random() * 0.6;
        pVel[i * 3 + 2] = (Math.random() - 0.5) * 0.5;
        pMax[i] = 0.7 + Math.random() * 0.6;
      }
      pLife[i] = pMax[i];
      return; // one spawn per call; caller controls the rate
    }
  }

  /* ---- sizing ---- */
  function resize() {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  /* ---- animation loop ---- */
  const clock = new THREE.Clock();
  let raf = 0;
  let orbit = Math.PI * 0.15;
  let launchT = -1; // <0 = not launched yet
  let t = 0;

  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    t += dt;
    const launch = phaseRef.current === "launch";

    // liftoff begins the first frame the game is up
    if (launch && launchT < 0) launchT = 0;
    if (launchT >= 0) launchT += dt;

    /* rocket motion */
    if (launchT >= 0) {
      const p = Math.min(launchT / 3.4, 1);
      const ease = p * p; // accelerating away
      rocket.position.y = 0.18 + ease * 22;
      rocket.position.x = Math.sin(launchT * 18) * 0.04 * (1 - p);
      rocket.rotation.z = Math.sin(launchT * 9) * 0.02 * (1 - p);
      flame.scale.set(1 + p * 1.6, 1 + p * 2.6, 1 + p * 1.6);
      flameLight.intensity = 9 + p * 46;
      flameLight.position.y = 0.5;
      ring.material.color.setHex(p > 0.5 ? 0xffffff : 0xff7a18);
    } else {
      // idle: tiny tremble — it's straining at the leash
      rocket.position.x = reduced ? 0 : Math.sin(t * 31) * 0.006;
      rocket.rotation.z = reduced ? 0 : Math.sin(t * 23) * 0.004;
      flame.scale.set(1, 1, 1);
      flameLight.intensity = 9;
    }

    /* flame flicker (cheap pseudo-noise) */
    if (!reduced) {
      const f = 1 + Math.sin(t * 47) * 0.1 + Math.sin(t * 91) * 0.06;
      const g = 1 + Math.sin(t * 63 + 1.7) * 0.16;
      flame.scale.x *= f;
      flame.scale.z *= f;
      flame.scale.y *= g;
      outer.material.opacity = 0.62 + Math.sin(t * 53) * 0.1;
      flameLight.intensity *= 0.9 + Math.sin(t * 71) * 0.12;
    }

    /* exhaust spawn + integrate */
    spawnAcc += dt * (launch ? 320 : 26);
    while (spawnAcc >= 1) {
      spawnAcc -= 1;
      spawn(launch);
    }
    for (let i = 0; i < P; i++) {
      if (pLife[i] <= 0) continue;
      pLife[i] -= dt;
      if (pLife[i] <= 0 || pPos[i * 3 + 1] < 0.02) {
        pLife[i] = 0;
        pPos[i * 3 + 1] = -999;
        pCol[i * 3] = pCol[i * 3 + 1] = pCol[i * 3 + 2] = 0;
        continue;
      }
      pPos[i * 3] += pVel[i * 3] * dt;
      pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
      pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
      pVel[i * 3] *= 0.985;
      pVel[i * 3 + 2] *= 0.985;
      const k = Math.max(pLife[i] / pMax[i], 0);
      pCol[i * 3] = 1.0 * k; // orange→yellow fade as additive brightness
      pCol[i * 3 + 1] = 0.55 * k;
      pCol[i * 3 + 2] = 0.12 * k;
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;

    /* camera: slow orbit while idle, tilt up and hold on liftoff.
       The idle aim point sits below the rocket's mid-height so the scene
       renders upper-centre and the title/dots at the bottom stay clear
       of the fins. */
    if (launchT >= 0) {
      const p = Math.min(launchT / 3.4, 1);
      const lookY = 1.1 + Math.min(Math.max(rocket.position.y - 0.18, 0), 16) * 0.78;
      camera.position.set(
        Math.sin(orbit) * 8.8,
        3.7 + p * 1.4,
        Math.cos(orbit) * 8.8,
      );
      camera.lookAt(0, lookY, 0);
    } else {
      if (!reduced) orbit += dt * 0.2;
      const bob = reduced ? 0 : Math.sin(t * 0.6) * 0.14;
      camera.position.set(Math.sin(orbit) * 8.8, 3.7 + bob, Math.cos(orbit) * 8.8);
      camera.lookAt(0, 1.1, 0);
    }

    /* slow star drift */
    stars.rotation.y += dt * 0.006;

    /* guidance ring pulse */
    const pulse = 1 + Math.sin(t * 2.2) * 0.015;
    ring.scale.set(pulse, pulse, 1);
    ring2.material.opacity = 0.3 + Math.sin(t * 2.2 + 1) * 0.15;

    renderer.render(scene, camera);
  }
  frame();

  /* ---- cleanup ---- */
  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    renderer.dispose();
    renderer.domElement.remove();
  };
}

/* ------------------------------------------------------------------ *
 * Overlay component — store wiring unchanged from the 2D version.     *
 * ------------------------------------------------------------------ */
export default function LaunchRocket() {
  const launching = useApp((s) => s.launching);
  const gameRunning = useApp((s) => s.gameRunning);
  const [leaving, setLeaving] = useState(false);
  const t0 = useRef(0);
  const liftoffT = useRef(0);
  const hostRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = gameRunning && launching ? "launch" : "idle";

  // (Re)start the sequence whenever a new launch begins.
  useEffect(() => {
    if (!launching) {
      setLeaving(false);
      liftoffT.current = 0;
      return;
    }
    t0.current = Date.now();
    setLeaving(false);
  }, [launching]);

  // Stamp the moment the rocket leaves the pad so the ascent always
  // gets its full run, even when the game process takes longer than
  // MIN_MS to come up.
  useEffect(() => {
    if (launching && gameRunning && liftoffT.current === 0) {
      liftoffT.current = Date.now();
    }
  }, [launching, gameRunning]);

  // Build the 3D scene for this overlay run (StrictMode-safe: full
  // dispose on cleanup, fresh canvas per mount).
  useEffect(() => {
    if (!launching || !hostRef.current) return;
    return createScene(hostRef.current, phaseRef);
  }, [launching]);

  // Game alive + animation had its run → fade out, then clear the store.
  // Both conditions must hold: the minimum on-screen time from the launch
  // click, AND a full ascent (3.4s + margin) from the moment of liftoff.
  useEffect(() => {
    if (!launching || leaving || !gameRunning) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      const minRun = now - t0.current >= MIN_MS;
      const ascentDone =
        liftoffT.current === 0 || now - liftoffT.current >= 4200;
      if (minRun && ascentDone) {
        setLeaving(true);
        window.clearInterval(id);
      }
    }, 150);
    return () => window.clearInterval(id);
  }, [launching, leaving, gameRunning]);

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
      className={`lr-overlay ${leaving ? "out" : ""}`}
      aria-label={`Launching ${launching}`}
    >
      {/* real 3D launch scene (rocket, pad, exhaust, stars) */}
      <div className="lr-canvas" ref={hostRef} aria-hidden />

      <div className="lr-stage">
        <div className="lr-text">
          <div className="lr-title">Launching Minecraft</div>
          <div className="lr-sub">
            {gameRunning ? "Starting game" : "Preparing game"}
          </div>
          {gameRunning ? (
            <div className="lr-check">
              <Check size={16} strokeWidth={2.4} />
            </div>
          ) : (
            <div className="lr-dots">
              <i />
              <i />
              <i />
            </div>
          )}
        </div>
      </div>

      <button
        className={`lr-close${gameRunning ? " running" : ""}`}
        onClick={close}
      >
        <X size={14} aria-hidden /> Close
      </button>
    </div>
  );
}
