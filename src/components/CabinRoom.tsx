import { useEffect, useRef } from "react";
import * as THREE from "three";
import { SkinViewer } from "skinview3d";
import { convertFileSrc } from "@tauri-apps/api/tauri";
import { api } from "../lib/tauri";

// ============================================================
// Cabin-room hero — ported from minecraft_launcher_grounded_in_room.html.
//
// This canvas is both the hero art and the 3D model: a chunky timber cabin
// (back wall, beams, rafters, plank floor, rug, garland, banners, lanterns,
// fireplace, dust motes) with three real Minecraft player models standing
// on the floor, rendered by skinview3d and pinned to their floor anchors by
// projecting those anchors to screen space each frame.
//
// Port notes vs. the original file:
//  - it is fullscreen; here the same room is reframed for the hero panel
//    (lower camera + lookAt so the models' feet land above the Launch CTA
//    instead of behind it), and the skin-upload / hint UI is dropped —
//    the launcher has its own chrome.
//  - the file defines cursor tracking but never calls it; here it is wired
//    (face + pointing arm follow the pointer while it is over the hero) and
//    the pose eases back to the aesthetic stance on leave.
//  - wheel-zoom is deliberately NOT ported: the hero must not steal scroll.
//    Drag-to-look is clamped to ±0.5 rad — the original's unbounded rot
//    walks the camera inside the room.
//  - the file's floor shadows sit under the rug's top surface (invisible);
//    anchors/shadows are lifted to the rug height so contact shadows show.
//  - the three floor positions are ACCOUNT SLOTS: each holds the real
//    account's model with its name below, clicking a model switches to
//    that account instantly, and an empty position renders a "+" tile that
//    opens account creation. The room only rebuilds when the slot *pattern*
//    changes (add/remove account); identity + the active ring hot-swap
//    through a second effect so a switch never tears down the WebGL.
//  - paused while off-screen and under prefers-reduced-motion.
// ============================================================

const SKIN_STEVE = "https://mc-heads.net/skin/Steve";

/** The "+" glyph for an empty account slot. */
const PLUS_SVG =
  '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>';

/** The account's real skin, else the public render for that name. */
async function resolveSkin(name: string): Promise<string> {
  try {
    const info = (await api.getSkinInfo()) as { skin_url?: string } | null;
    const raw = info?.skin_url || "";
    if (raw) {
      return raw.startsWith("http") || raw.startsWith("data:") ? raw : convertFileSrc(raw);
    }
  } catch {
    /* not under Tauri (plain-browser dev) — fall through */
  }
  return `https://mc-heads.net/skin/${encodeURIComponent(name)}`;
}

/** Skin for one hero slot. The uploaded custom skin (getSkinInfo) belongs to
 *  the current offline profile, so it only applies when the slot IS that
 *  profile; every other account uses the public name render (mc-heads sends
 *  `access-control-allow-origin: *`, which WebGL textures need). */
async function slotSkin(
  slot: { username: string; type: string },
  offlineName?: string,
): Promise<string> {
  if (slot.type === "local" && offlineName && slot.username === offlineName) {
    return resolveSkin(slot.username);
  }
  return `https://mc-heads.net/skin/${encodeURIComponent(slot.username)}`;
}

/** Room framing — hero-panel camera (see header note about the CTA). */
const CAM_Y = 3.2;
const CAM_Z = 15.6;
const LOOK_Y = 1.7;
const FOV = 44;

/** Floor anchors the models stand on (rug height — see header note). */
const ANCHORS = [
  new THREE.Vector3(-5, 0.075, 2.7),
  new THREE.Vector3(0, 0.075, 2.7),
  new THREE.Vector3(5, 0.075, 2.7),
];

/** Per-model pose target — every field eases toward it each frame. */
type Pose = {
  headX: number;
  headY: number;
  headZ: number;
  bodyX: number;
  bodyY: number;
  bodyZ: number;
  armLX: number;
  armLZ: number;
  armRX: number;
  armRZ: number;
  legLZ: number;
  legRZ: number;
  playerY: number;
};

/** Relaxed hero stance (the file's setAestheticPose values). */
function basePose(i: number): Pose {
  return {
    headX: -0.08,
    headY: i === 1 ? -0.1 : 0.08,
    headZ: i === 0 ? -0.055 : 0.045,
    bodyX: 0.035,
    bodyY: i === 1 ? -0.1 : 0.075,
    bodyZ: i === 0 ? -0.045 : 0.045,
    armLX: -0.04,
    armLZ: 0.08,
    armRX: 0.02,
    armRZ: 0.12,
    legLZ: -0.035,
    legRZ: 0.055,
    playerY: i === 1 ? -0.16 : 0.12,
  };
}

/** Shortest-path angle blend so arm/head yaw never spins the long way. */
function angleLerp(current: number, target: number, amount: number): number {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * amount;
}

/** One of the hero's three floor positions: a real account (player model +
 *  name label, click → switch) or empty ("+" tile → account creation). */
export type CabinSlot =
  | {
      kind: "account";
      id: string;
      username: string;
      type: "local" | "microsoft";
      active: boolean;
    }
  | { kind: "empty" };

/** Ease every joint of `v` toward pose `t` (k=1 snaps, k<1 blends).
 *  Module-scope so the slot-sync effect can settle a hot-swapped skin too. */
function applyPose(v: SkinViewer, t: Pose, k: number) {
  const s = v.playerObject.skin;
  s.head.rotation.x = angleLerp(s.head.rotation.x, t.headX, k);
  s.head.rotation.y = angleLerp(s.head.rotation.y, t.headY, k);
  s.head.rotation.z = angleLerp(s.head.rotation.z, t.headZ, k);
  s.body.rotation.x = angleLerp(s.body.rotation.x, t.bodyX, k);
  s.body.rotation.y = angleLerp(s.body.rotation.y, t.bodyY, k);
  s.body.rotation.z = angleLerp(s.body.rotation.z, t.bodyZ, k);
  s.leftArm.rotation.x = angleLerp(s.leftArm.rotation.x, t.armLX, k);
  s.leftArm.rotation.z = angleLerp(s.leftArm.rotation.z, t.armLZ, k);
  s.rightArm.rotation.x = angleLerp(s.rightArm.rotation.x, t.armRX, k);
  s.rightArm.rotation.z = angleLerp(s.rightArm.rotation.z, t.armRZ, k);
  s.leftLeg.rotation.z = angleLerp(s.leftLeg.rotation.z, t.legLZ, k);
  s.rightLeg.rotation.z = angleLerp(s.rightLeg.rotation.z, t.legRZ, k);
  v.playerObject.rotation.y = angleLerp(v.playerObject.rotation.y, t.playerY, k);
}

export default function CabinRoom({
  className,
  name = "Steve",
  offlineName,
  slots,
  onPick,
}: {
  className?: string;
  name?: string;
  offlineName?: string;
  slots?: CabinSlot[];
  onPick?: (index: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);

  // Latest-ref values: the scene rebuilds only when the slot *pattern*
  // changes (sceneKey) — a mere account switch flows through the sync
  // effect below instead of tearing down WebGL.
  const slotsRef = useRef<CabinSlot[]>(slots ?? []);
  slotsRef.current = slots ?? [];
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const nameRef = useRef(name);
  nameRef.current = name;
  const offlineRef = useRef(offlineName);
  offlineRef.current = offlineName;

  const wrapsRef = useRef<HTMLDivElement[]>([]);
  const viewersRef = useRef<SkinViewer[]>([]);
  const loadedRef = useRef<(string | null)[]>([]);

  // "aea" — which positions hold a model vs a "+". Only a change here
  // rebuilds the room (an account was added/removed).
  const sceneKey = slots
    ? slots.map((s) => (s.kind === "empty" ? "e" : "a")).join("")
    : `n:${name}`;

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    let dead = false;
    const reduced =
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    const disposables: Array<{ dispose(): void }> = [];
    const wraps: HTMLDivElement[] = [];
    const viewers: SkinViewer[] = [];
    const loaded: (string | null)[] = [];

    /* ── renderer ─────────────────────────────────────────────────────── */
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      return; // no WebGL — hero keeps its flat fallback background
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setClearColor(0x160d08, 1);
    renderer.domElement.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none";
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x160d08);
    scene.fog = new THREE.Fog(0x160d08, 18, 38);

    const cam = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    cam.position.set(0, CAM_Y, CAM_Z);
    cam.lookAt(0, LOOK_Y, 0);

    /* ── lights (file values) ─────────────────────────────────────────── */
    scene.add(new THREE.HemisphereLight(0x9aa8a0, 0x241007, 1.7));
    const key = new THREE.PointLight(0xffa044, 95, 22);
    key.position.set(0, 7, 5);
    scene.add(key);
    const warm = new THREE.PointLight(0xff7a24, 60, 14);
    warm.position.set(6, 3, 1);
    scene.add(warm);
    const front = new THREE.DirectionalLight(0xd8e0ff, 1.3);
    front.position.set(-5, 8, 10);
    front.castShadow = true;
    front.shadow.mapSize.set(2048, 2048);
    scene.add(front);

    /* ── materials + one shared unit box ──────────────────────────────── */
    const mat = (c: number, rough = 0.9) => {
      const m = new THREE.MeshStandardMaterial({ color: c, roughness: rough });
      disposables.push(m);
      return m;
    };
    const wood1 = mat(0x3a1c0e),
      wood2 = mat(0x512812),
      wood3 = mat(0x2a140c),
      dark = mat(0x170c08),
      red = mat(0x690b12),
      leaf = mat(0x17280d),
      leaf2 = mat(0x243711),
      iron = mat(0x282a2c, 0.5);

    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    disposables.push(boxGeo);

    const cube = (
      parent: THREE.Object3D,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      material: THREE.Material,
      cast = true,
    ) => {
      const m = new THREE.Mesh(boxGeo, material);
      m.position.set(x, y, z);
      m.scale.set(w, h, d);
      m.castShadow = cast;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    /* ── the room (file values) ───────────────────────────────────────── */
    // cabin back wall: layered chunky horizontal timber
    for (let y = 0.25; y < 9; y += 0.72) {
      cube(scene, 0, y, -3.2, 19, 0.68, 0.45, Math.round(y * 10) % 3 === 0 ? wood2 : wood1);
      cube(scene, 0, y, -3.48, 19, 0.12, 0.12, wood3);
    }
    // side wall hints
    for (const x of [-9.3, 9.3]) cube(scene, x, 4, -0.2, 0.45, 8, 6, wood3);
    // ceiling beams and rafters
    for (let x = -9; x <= 9; x += 3) cube(scene, x, 8.25, -0.2, 0.45, 0.5, 7, wood2);
    for (let z = -2; z < 5; z += 2.6) cube(scene, 0, 8.65, z, 19, 0.28, 0.28, wood3);
    // floor planks
    for (let z = -1; z < 11; z += 0.62) {
      cube(scene, 0, -0.18, z, 19, 0.35, 0.58, Math.round(z * 10) % 3 === 0 ? wood2 : wood1);
    }
    // rug
    cube(scene, 0, 0.015, 4.6, 12, 0.08, 4.4, mat(0x26090d));
    cube(scene, 0, 0.06, 4.6, 11.6, 0.025, 4.0, mat(0x310b10));
    // leafy garland in block clusters
    for (let x = -8.5; x <= 8.5; x += 0.8) {
      const yy = 7.05 + Math.sin(x * 1.2) * 0.2;
      cube(scene, x, yy, -2.8, 0.8, 0.8, 0.75, Math.sin(x * 2) > 0 ? leaf : leaf2);
      if (Math.round(x) % 2 === 0) cube(scene, x + 0.28, yy - 0.42, -2.75, 0.55, 0.45, 0.7, leaf);
    }
    // banners
    const banner = (x: number) => {
      cube(scene, x, 6.15, -2.35, 0.18, 1.9, 0.16, iron);
      cube(scene, x, 5.25, -2.2, 0.8, 1.8, 0.16, red);
      cube(scene, x - 0.22, 4.38, -2.2, 0.36, 0.35, 0.17, red);
      cube(scene, x + 0.22, 4.38, -2.2, 0.36, 0.35, 0.17, red);
    };
    banner(-7.3);
    banner(0);
    banner(7.3);
    // lanterns, suspended from ceiling (each carries its own warm light)
    const lantern = (x: number) => {
      cube(scene, x, 7.9, -0.5, 0.18, 0.7, 0.18, iron);
      cube(scene, x, 6.95, -0.5, 0.95, 0.95, 0.8, mat(0x3a2a19));
      cube(scene, x, 6.95, -0.91, 0.58, 0.62, 0.08, mat(0xffa52c, 0.45));
      cube(scene, x, 6.95, -0.08, 0.58, 0.62, 0.08, mat(0xffb53c, 0.45));
      cube(scene, x, 6.95, -0.5, 0.55, 0.62, 0.55, mat(0xff9a20, 0.35));
      const l = new THREE.PointLight(0xffa32e, 35, 8);
      l.position.set(x, 6.7, -0.1);
      scene.add(l);
    };
    lantern(-6.1);
    lantern(6.1);
    // fireplace on right side
    cube(scene, 8.1, 1.55, -0.2, 2.4, 2.9, 1.4, wood2);
    cube(scene, 8.1, 1.55, 0.56, 1.8, 2.1, 0.12, dark);
    cube(scene, 8.1, 0.65, 0.66, 1.45, 0.55, 0.1, mat(0xff5a08));
    for (let i = 0; i < 7; i++) {
      const f = cube(
        scene,
        7.5 + (i % 3) * 0.48,
        0.85 + Math.floor(i / 3) * 0.5,
        0.75,
        0.22,
        0.7,
        0.13,
        mat(i % 2 ? 0xff8b08 : 0xffc02b),
      );
      f.rotation.z = i % 2 ? -0.25 : 0.25;
    }
    // stacked logs / hearth
    cube(scene, 8.1, 0.22, 0.55, 2.7, 0.3, 1.6, wood3);
    cube(scene, 8.1, 2.95, 0.45, 2.5, 0.25, 1.3, wood3);
    // small candle at back right
    cube(scene, 7.1, 4.1, -2.2, 0.35, 0.85, 0.35, mat(0xc3a06a));
    cube(scene, 7.1, 4.62, -2.2, 0.08, 0.38, 0.08, mat(0xffa51b));

    // ambient dust motes
    const dustGeo = new THREE.BufferGeometry();
    const dust: number[] = [];
    for (let i = 0; i < 150; i++) dust.push((Math.random() - 0.5) * 18, Math.random() * 7, (Math.random() - 0.5) * 7);
    dustGeo.setAttribute("position", new THREE.Float32BufferAttribute(dust, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xffd49a,
      size: 0.025,
      transparent: true,
      opacity: 0.42,
    });
    disposables.push(dustGeo, dustMat);
    scene.add(new THREE.Points(dustGeo, dustMat));

    /* ── contact shadows under each model ─────────────────────────────── */
    ANCHORS.forEach((p, i) => {
      const g = new THREE.CircleGeometry(i === 1 ? 0.82 : 0.72, 40);
      const m = new THREE.MeshBasicMaterial({
        color: 0x080504,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      disposables.push(g, m);
      const shadow = new THREE.Mesh(g, m);
      shadow.rotation.x = -Math.PI / 2;
      shadow.scale.set(1.0, 0.34, 1);
      shadow.position.set(p.x, 0.082, p.z); // just above the rug top
      shadow.renderOrder = 2;
      scene.add(shadow);
    });

    /* ── account slots: a skinview3d model per account, a "+" per empty
       position; wraps stay index-aligned with ANCHORS even if a viewer
       fails to create (viewers is then sparse) — place() and the pose
       loop skip the missing slots ───────────────────────────────────── */
    const slotList: CabinSlot[] = slotsRef.current;
    ANCHORS.forEach((_, i) => {
      const slot: CabinSlot = slotList[i] ?? { kind: "empty" };
      const wrap = document.createElement("div");
      wrap.className = slot.kind === "account" ? "cr-av" : "cr-av cr-empty";
      el.appendChild(wrap);
      wraps.push(wrap);
      loaded.push(slot.kind === "account" ? slot.id : null);

      if (slot.kind === "empty") {
        // "+" tile → Home opens account creation on the "add" step
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cr-plus";
        btn.title = "Add account";
        btn.setAttribute("aria-label", "Add account");
        btn.innerHTML = PLUS_SVG;
        btn.addEventListener("click", () => {
          if (moved) return; // a camera drag that started on the tile
          pickRef.current?.(i);
        });
        wrap.appendChild(btn);
        return;
      }

      const label = document.createElement("div");
      label.className = "cr-label";
      label.textContent = slot.username;
      if (slot.active) wrap.classList.add("cr-active");
      wrap.appendChild(label);

      const canvas = document.createElement("canvas");
      wrap.appendChild(canvas);

      let viewer: SkinViewer;
      try {
        viewer = new SkinViewer({
          canvas,
          width: 180,
          height: 270,
          fov: 48,
          zoom: i === 1 ? 0.72 : 0.78,
          enableControls: false,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
          // stay dark until the skin lands — no blank white mannequin flash
          renderPaused: true,
        });
      } catch {
        wrap.innerHTML = ""; // no WebGL for this one — the room still renders
        return;
      }
      viewer.globalLight.intensity = 2.1;
      viewer.cameraLight.intensity = 0.75;
      viewer.animation = null;
      viewers[i] = viewer;

      /** Pose settled + skin visible → let it render (once if reduced). */
      const ready = () => {
        applyPose(viewer, basePose(i), 1); // settle into the hero stance
        if (reduced) {
          viewer.render();
        } else {
          viewer.renderPaused = !running;
        }
      };

      void slotSkin(slot, offlineRef.current)
        .then((url) => (dead ? null : viewer.loadSkin(url)))
        .then(() => {
          if (!dead) ready();
        })
        .catch(() => {
          if (dead) return;
          // public Steve render as the last resort (mc-heads sends CORS *)
          void viewer.loadSkin(SKIN_STEVE).then(
            () => {
              if (!dead) ready();
            },
            () => undefined,
          );
        });
    });

    wrapsRef.current = wraps;
    viewersRef.current = viewers;
    loadedRef.current = loaded;

    /* ── layout: renderer size + model box sizes ──────────────────────── */
    const layout = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      // models sized off the panel height (file proportions: centre 1.16×)
      const sideH = Math.round(Math.max(96, Math.min(h * 0.36, 240)));
      const midH = Math.round(sideH * 1.16);
      wraps.forEach((wrap, i) => {
        const ph = i === 1 ? midH : sideH;
        const pw = Math.round((ph * 260) / 390);
        wrap.style.width = `${pw}px`;
        wrap.style.height = `${ph}px`;
        try {
          viewers[i]?.setSize(pw, ph);
        } catch {
          /* disposed mid-resize */
        }
      });
      place();
    };

    /** Pin each model's soles to its projected floor anchor. */
    const place = () => {
      cam.updateMatrixWorld();
      const w = el.clientWidth;
      const h = el.clientHeight;
      ANCHORS.forEach((anchor, i) => {
        const wrap = wraps[i];
        if (!wrap) return;
        const p = anchor.clone().project(cam);
        const sx = (p.x * 0.5 + 0.5) * w;
        const sy = (-p.y * 0.5 + 0.5) * h;
        // skinview3d leaves a small transparent margin under the feet
        wrap.style.left = `${sx}px`;
        wrap.style.top = `${sy - wrap.offsetHeight * 0.965}px`;
      });
    };

    /* ── pointer: hover tracking + drag-to-look ───────────────────────── */
    let pointerX = window.innerWidth * 0.5;
    let pointerY = window.innerHeight * 0.3;
    let hovered = false;
    let dragging = false;
    let moved = false; // travelled far enough to count as a drag, not a click
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    let rot = 0;
    let tilt = 0;

    const canvas = renderer.domElement;
    const onMove = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
      hovered = true;
      if (!dragging) return;
      if (!moved && Math.hypot(e.clientX - downX, e.clientY - downY) > 6) {
        moved = true;
      }
      // clamp the sway: the file's unbounded rot walks into the room
      rot = Math.max(-0.5, Math.min(0.5, rot + (e.clientX - lastX) * 0.004));
      tilt = Math.max(-0.22, Math.min(0.22, tilt + (e.clientY - lastY) * 0.002));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onEnter = () => {
      hovered = true;
    };
    const onLeave = () => {
      hovered = false;
      // dragging deliberately survives leaving the element — a rotation
      // started on a model must not die at its edge; window pointerup
      // (attached below) always ends it.
    };
    const onDown = (e: PointerEvent) => {
      dragging = true;
      moved = false;
      downX = e.clientX;
      downY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      // capture only from the room canvas: capturing a slot's pointerdown
      // would retarget the following click to the canvas and the model
      // could never receive it
      if (e.target === canvas) {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          /* capture unsupported — move/up still land on the canvas */
        }
      }
    };
    const onUp = () => {
      dragging = false;
    };
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerenter", onEnter);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);

    // every slot (model or "+") shares the same hover/drag state; the click
    // handler only turns a still click on an occupied slot into a switch
    wraps.forEach((wrap, i) => {
      wrap.addEventListener("pointermove", onMove);
      wrap.addEventListener("pointerenter", onEnter);
      wrap.addEventListener("pointerleave", onLeave);
      wrap.addEventListener("pointerdown", onDown);
      wrap.addEventListener("pointerup", onUp);
      wrap.addEventListener("pointercancel", onUp);
      wrap.addEventListener("click", () => {
        if (moved) return; // that was a camera drag
        if (slotsRef.current[i]?.kind !== "account") return; // "+" has its own button
        pickRef.current?.(i);
      });
    });
    // a drag that ends outside the hero must not stay stuck
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);

    /** Cursor-driven target: face + one arm point at the pointer. */
    const pointerArm = ["leftArm", "rightArm"] as const;
    const activeArm: (typeof pointerArm)[number][] = ["leftArm", "leftArm", "leftArm"];

    const cursorPose = (i: number): Pose => {
      const t = basePose(i);
      const wrap = wraps[i];
      if (!wrap) return t;
      const rect = wrap.getBoundingClientRect();
      const centerX = rect.left + rect.width * 0.5;
      const centerY = rect.top + rect.height * 0.42;
      const dx = pointerX - centerX;
      const dy = pointerY - centerY;
      const distance = Math.max(1, Math.hypot(dx, dy));

      // switch pointing arm as the pointer crosses the model's centre
      if (Math.abs(dx) > 18) {
        activeArm[i] = dx < -18 ? "rightArm" : "leftArm";
      }
      const pointing = activeArm[i];
      const targetZ = Math.atan2(dx, dy);
      const targetX = Math.max(-0.28, Math.min(0.28, (dx / distance) * 0.2));

      if (pointing === "leftArm") {
        t.armLZ = targetZ;
        t.armLX = targetX;
      } else {
        t.armRZ = targetZ;
        t.armRX = targetX;
      }

      // face tracks the cursor: yaw left/right, pitch up/down
      const nx = Math.max(-1, Math.min(1, dx / Math.max(rect.width * 0.72, 1)));
      const ny = Math.max(-1, Math.min(1, dy / Math.max(rect.height * 0.58, 1)));
      t.headY = nx * 0.62;
      t.headX = -ny * 0.38;
      // slight shoulder/torso follow-through
      t.bodyY = nx * 0.16;
      t.bodyZ = nx * 0.09;
      return t;
    };

    /* ── frame loop ───────────────────────────────────────────────────── */
    let raf = 0;
    let last = 0;
    let running = true;
    // Backgrounded (minimised, or another window focused): an unfocused
    // launcher otherwise keeps rendering the room at full rate behind
    // whatever the user is doing — the top idle-GPU cost on Windows.
    let bg = document.hidden;
    const camTarget = new THREE.Vector3();

    const step = (now: number) => {
      if (bg) {
        raf = 0; // stop scheduling; resume restarts through start()
        return;
      }
      raf = requestAnimationFrame(step);
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000) || 0;
      last = now;

      camTarget.set(Math.sin(rot) * 2.2, CAM_Y + tilt * 5, Math.cos(rot) * CAM_Z);
      cam.position.lerp(camTarget, 0.045);
      cam.lookAt(0, LOOK_Y, 0);

      viewers.forEach((v, i) => {
        if (!v || v.disposed) return;
        const t = hovered ? cursorPose(i) : basePose(i);
        applyPose(v, t, hovered ? 0.15 : 0.06);
      });

      place();
      renderer.render(scene, cam);
    };

    /* ── observers: resize + off-screen pause ─────────────────────────── */
    const ro = new ResizeObserver(layout);
    ro.observe(el);
    const io = new IntersectionObserver(
      ([e]) => {
        running = e.isIntersecting;
        applyViewerPause();
        if (running && !reduced && !raf) start();
      },
      { threshold: 0.01 },
    );
    io.observe(el);

    const start = () => {
      if (raf || bg) return;
      last = performance.now();
      raf = requestAnimationFrame(step);
    };

    /* ── background pause: hidden window / focus lost → stop rendering ── */
    const applyViewerPause = () => {
      const paused = !running || bg || reduced;
      viewers.forEach((v) => {
        if (!v.disposed) v.renderPaused = paused;
      });
    };
    const setBg = (next: boolean) => {
      if (next === bg) return;
      bg = next;
      applyViewerPause();
      if (!bg && running && !reduced && !raf) start();
    };
    const onVisChange = () => setBg(document.hidden || !document.hasFocus());
    const onWinBlur = () => setBg(true);
    const onWinFocus = () => setBg(document.hidden);
    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("blur", onWinBlur);
    window.addEventListener("focus", onWinFocus);

    layout();
    if (reduced) {
      // one representative frame, then stop
      running = true;
      camTarget.set(0, CAM_Y, CAM_Z);
      cam.position.copy(camTarget);
      cam.lookAt(0, LOOK_Y, 0);
      place();
      renderer.render(scene, cam);
      running = false;
    } else {
      start();
    }

    /* ── cleanup ──────────────────────────────────────────────────────── */
    return () => {
      dead = true;
      running = false;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("blur", onWinBlur);
      window.removeEventListener("focus", onWinFocus);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerenter", onEnter);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      viewers.forEach((v) => {
        try {
          v.dispose();
        } catch {
          /* already gone */
        }
      });
      wraps.forEach((w) => w.remove());
      wrapsRef.current = [];
      viewersRef.current = [];
      loadedRef.current = [];
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (canvas.parentNode === el) el.removeChild(canvas);
    };
  }, [sceneKey]);

  // The slot pattern did NOT change (an account switch, or the active ring
  // moved): hot-swap that position's skin and move the ring — never
  // rebuild the room for a mere switch.
  useEffect(() => {
    const list = slots ?? [];
    const reduced =
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    list.forEach((s, i) => {
      if (s.kind !== "account") return;
      const wrap = wrapsRef.current[i];
      const v = viewersRef.current[i];
      if (!wrap) return;
      wrap.classList.toggle("cr-active", s.active);
      const label = wrap.querySelector(".cr-label");
      if (label && label.textContent !== s.username) {
        label.textContent = s.username;
      }
      if (!v || v.disposed || loadedRef.current[i] === s.id) return;
      loadedRef.current[i] = s.id;
      const mine = s.id;
      void slotSkin(s, offlineName)
        .then((url) =>
          v.disposed || loadedRef.current[i] !== mine ? null : v.loadSkin(url),
        )
        .then(() => {
          if (v.disposed || loadedRef.current[i] !== mine) return;
          applyPose(v, basePose(i), 1);
          if (reduced) v.render();
        })
        .catch(() => undefined);
    });
  }, [slots, offlineName]);

  return <div ref={host} className={className} />;
}
