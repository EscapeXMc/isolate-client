import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * Scarf Run — the voxel runner scene, ported from scarf-run/index.html and
 * re-textured with the *real* Minecraft 1.21.11 block textures pulled out of
 * the instance's client.jar (public/mctex/*.png).
 *
 * It replaces the hero's static wallpaper and the skin preview: this one canvas
 * is both the background art and the 3D model.
 *
 * Notes vs. the original:
 *  - three r156 (bundled) instead of the r128 CDN build → outputColorSpace /
 *    SRGBColorSpace instead of outputEncoding / sRGBEncoding.
 *  - block textures are loaded, not painted into a canvas. grass_block_top is
 *    grayscale in vanilla (it is biome-tinted in game), so we tint it through
 *    the material colour — same trick Minecraft uses.
 *  - water/lava are animated strips (16×512 / 16×320); we scroll repeat.y.
 *  - paused while off-screen and under prefers-reduced-motion.
 */

const TEX = "/mctex/";

/** [file, tint] — tint multiplies the (often grayscale) texture. */
const BLOCKS: Record<string, { file: string; tint?: number }> = {
  turf: { file: "grass_block_top.png", tint: 0x7cbd52 },
  side: { file: "grass_block_side.png" },
  dirt: { file: "dirt.png" },
  stone: { file: "stone.png" },
  plank: { file: "oak_planks.png" },
  bark: { file: "oak_log.png" },
  leaf: { file: "oak_leaves.png", tint: 0x6fae4a },
  sand: { file: "sand.png" },
  cobble: { file: "cobblestone.png" },
};

type Slot = keyof typeof BLOCKS;

const clamp01 = (k: number) => Math.max(0, Math.min(1, k));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export default function ScarfRun({ className }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const loader = new THREE.TextureLoader();
    const disposables: Array<{ dispose(): void }> = [];

    /* ── renderer / scene ─────────────────────────────────────────────── */
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x7ec4f2, 1);
    renderer.domElement.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none";
    el.appendChild(renderer.domElement);
    disposables.push(renderer);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x7ec4f2);
    scene.fog = new THREE.Fog(0x7ec4f2, 34, 78);

    const cam = new THREE.PerspectiveCamera(46, 1, 0.1, 200);

    scene.add(new THREE.HemisphereLight(0xdff1ff, 0x6b5138, 0.85));
    const sun = new THREE.DirectionalLight(0xfff0cf, 0.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16 });
    sun.shadow.camera.updateProjectionMatrix();
    scene.add(sun, sun.target);

    /* ── real Minecraft textures ──────────────────────────────────────── */
    const load = (file: string) => {
      const t = loader.load(`${TEX}${file}`);
      t.magFilter = THREE.NearestFilter;
      t.minFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      disposables.push(t);
      return t;
    };

    const mats: Record<Slot, THREE.MeshLambertMaterial> = {} as never;
    (Object.keys(BLOCKS) as Slot[]).forEach((k) => {
      const spec = BLOCKS[k];
      const m = new THREE.MeshLambertMaterial({ map: load(spec.file) });
      if (spec.tint) m.color.setHex(spec.tint);
      mats[k] = m;
      disposables.push(m);
    });

    /** multi-material box face order: +x, -x, +y, -y, +z, -z */
    const grassFaces = [mats.side, mats.side, mats.turf, mats.dirt, mats.side, mats.side];

    // animated strips: water_still is 16×512 (32 frames), lava_still 16×320 (20)
    const animTex = (file: string, frames: number, repeatX: number) => {
      const t = load(file);
      t.repeat.set(repeatX, 1 / frames);
      return t;
    };
    const waterT = animTex("water_still.png", 32, 6);
    const lavaT = animTex("lava_still.png", 20, 4);

    const mkMat = (t: THREE.Texture, o: THREE.MeshLambertMaterialParameters = {}) => {
      const m = new THREE.MeshLambertMaterial(Object.assign({ map: t }, o));
      disposables.push(m);
      return m;
    };
    const waterMat = mkMat(waterT, { transparent: true, opacity: 0.66, depthWrite: false });
    const lavaMat = mkMat(lavaT);
    const crateMat = mkMat(load("red_wool.png"));
    const snowMat = mkMat(load("snow.png"));
    const whiteMat = mkMat(load("white_concrete.png"));
    const shadeMat = mkMat(load("andesite.png"));
    const scarfMat = mkMat(load("red_wool.png"), { color: 0xd23b3b });
    const faceMat = mkMat(load("white_concrete.png"));

    /* ── terrain (instanced) ──────────────────────────────────────────── */
    const cube = new THREE.BoxGeometry(1, 1, 1);
    disposables.push(cube);
    const dummy = new THREE.Object3D();

    const G: number[][] = [],
      D: number[][] = [],
      St: number[][] = [],
      P: number[][] = [],
      B: number[][] = [],
      L: number[][] = [];

    for (let x = -42; x <= 32; x++)
      for (let z = -7; z <= 6; z++) {
        const pit = x >= -15 && x <= -12;
        const wet = x >= -2 && x <= 11 && Math.abs(z) <= 2;
        if (!pit && !wet) (x >= 14 && x <= 22 && Math.abs(z) <= 2 ? P : G).push([x, -0.5, z]);
        if (!pit) for (let y = -1.5; y > -4; y--) if (!(wet && y > -3)) (y < -2 ? St : D).push([x, y, z]);
        if (pit || wet) (wet ? D : St).push([x, -4.5, z]);
      }

    // trees
    ([[-32, -5], [-22, 4], [-8, -5], [3, -6], [15, -5], [27, -4], [29, 3]] as const).forEach(
      ([x, z]) => {
        for (let y = 0.5; y < 4; y++) B.push([x, y, z]);
        for (let a = -2; a <= 2; a++)
          for (let b = -2; b <= 2; b++)
            for (let c = 3; c <= 5; c++)
              if (Math.abs(a) + Math.abs(b) + (c - 3) < 4 && (a || b || c > 3)) L.push([x + a, c + 0.5, z + b]);
      },
    );

    const block = (
      mat: THREE.Material | THREE.Material[],
      list: number[][],
      opts: { cast?: boolean } = {},
    ) => {
      if (!list.length) return;
      const m = new THREE.InstancedMesh(cube, mat, list.length);
      list.forEach((p, i) => {
        dummy.position.set(p[0], p[1], p[2]);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
      m.receiveShadow = true;
      m.castShadow = !!opts.cast;
      disposables.push(m);
      scene.add(m);
    };

    block(grassFaces, G);
    block(mats.dirt, D);
    block(mats.stone, St);
    block(mats.plank, P);
    block([mats.bark, mats.bark, mats.bark, mats.bark, mats.bark, mats.bark], B, { cast: true });
    block(
      [mats.leaf, mats.leaf, mats.leaf, mats.leaf, mats.leaf, mats.leaf],
      L,
      { cast: true },
    );
    block(snowMat, [[-40, -0.5, -6], [-41, -0.5, -5], [-40, -0.5, 5], [-41, -0.5, 4]]);

    /* ── scenery ──────────────────────────────────────────────────────── */
    const box = (
      w: number,
      h: number,
      d: number,
      mat: THREE.Material | THREE.Material[],
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = scene,
    ) => {
      const g = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(g, mat as THREE.Material);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      disposables.push(g); // Mesh has no dispose() — geometry/material are tracked
      return m;
    };

    // lava pit
    const lava = box(4, 0.2, 14, lavaMat, -13.5, -3.8, -0.5);
    lava.castShadow = false;
    // water
    const water = box(14, 0.05, 5, waterMat, 4.5, -0.18, 0);
    water.castShadow = false;

    // finish gate
    [-3, 3].forEach((z) => box(0.35, 4, 0.35, mats.bark, 17, 2, z));
    box(0.3, 0.8, 6.4, whiteMat, 17, 3.8, 0);

    // blast crate
    box(1, 1, 1, crateMat, 22, 0.5, 0);
    box(0.08, 0.4, 0.08, mats.bark, 22.35, 1.2, -0.35);

    /* ── character ────────────────────────────────────────────────────── */
    const grp = (x: number, y: number, z: number, par: THREE.Object3D) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      par.add(g);
      return g;
    };

    const root = new THREE.Group();
    const flip = new THREE.Group();
    const body = new THREE.Group();
    scene.add(root);
    root.add(flip);
    flip.add(body);
    flip.position.y = 1.1;
    body.position.y = -1.1;
    root.rotation.y = Math.PI / 2;

    const torso = grp(0, 0.8, 0, body);
    box(0.66, 0.75, 0.38, [shadeMat, shadeMat, whiteMat, whiteMat, whiteMat, whiteMat], 0, 0.37, 0, torso);
    box(0.82, 0.22, 0.56, scarfMat, 0, 0.77, 0, torso);
    const tail = grp(0.14, 0.72, 0.3, torso);
    box(0.26, 0.44, 0.07, scarfMat, 0, -0.2, 0, tail);
    box(0.2, 0.2, 0.07, scarfMat, -0.08, -0.5, 0, tail);

    const head = grp(0, 0.8, 0, torso);
    box(0.74, 0.68, 0.68, [whiteMat, whiteMat, whiteMat, whiteMat, faceMat, whiteMat], 0, 0.46, 0, head);
    // antlers
    ([-1, 1] as const).forEach((s) => {
      box(0.11, 0.3, 0.11, shadeMat, s * 0.25, 0.93, 0, head);
      box(0.14, 0.1, 0.1, shadeMat, s * 0.36, 0.97, 0, head);
      box(0.09, 0.17, 0.09, shadeMat, s * 0.41, 1.08, 0, head);
      box(0.12, 0.09, 0.09, shadeMat, s * 0.16, 1.02, 0, head);
    });

    const limb = (x: number, y: number, par: THREE.Object3D, a: THREE.Material, b: THREE.Material, end: THREE.Material) => {
      const u = grp(x, y, 0, par);
      box(0.25, 0.42, 0.27, a, 0, -0.2, 0, u);
      const l = grp(0, -0.4, 0, u);
      box(0.23, 0.4, 0.25, b, 0, -0.19, 0, l);
      box(0.25, 0.14, 0.28, end, 0, -0.38, 0, l);
      return [u, l] as const;
    };
    const arms = [-0.47, 0.47].map((x) => limb(x, 0.7, torso, shadeMat, shadeMat, whiteMat));
    const legs = [-0.17, 0.17].map((x) => limb(x, 0.82, body, shadeMat, whiteMat, snowMat));
    const allJoints: THREE.Object3D[] = [torso, head, ...arms.flat(), ...legs.flat()];

    /* ── particles ────────────────────────────────────────────────────── */
    const pGeo = new THREE.BoxGeometry(1, 1, 1);
    disposables.push(pGeo);
    const pool = Array.from({ length: 220 }, () => {
      const m = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({ visible: false }));
      m.visible = false;
      scene.add(m);
      disposables.push(m.material as THREE.Material);
      return { m, v: new THREE.Vector3(), l: 0, g: 0 };
    });
    let pi = 0;
    const emit = (
      n: number,
      x: number,
      y: number,
      z: number,
      cols: number[],
      spd: number,
      up: number,
      g = 9,
      size = 0.12,
      life = 0.8,
    ) => {
      for (let i = 0; i < n; i++) {
        const p = pool[pi++ % pool.length];
        p.m.position.set(x, y, z);
        (p.m.material as THREE.MeshBasicMaterial).color.setHex(cols[i % cols.length]);
        (p.m.material as THREE.MeshBasicMaterial).visible = true;
        p.m.scale.setScalar(size * (0.5 + Math.random()));
        p.v.set((Math.random() - 0.5) * spd, up * Math.random(), (Math.random() - 0.5) * spd);
        p.l = life * (0.5 + Math.random());
        p.g = g;
        p.m.visible = true;
      }
    };

    /* ── timeline ─────────────────────────────────────────────────────── */
    const sin = Math.sin;
    const PI = Math.PI;
    const seq: [string, number, number, number][] = [
      ["Run", 3.3, -36, -16.2],
      ["Jump the pit", 1.1, -16.2, -10.6],
      ["Run", 1.2, -10.6, -3.2],
      ["Dive", 0.7, -3.2, 0],
      ["Swim", 4, 0, 10.4],
      ["Out", 0.8, 10.4, 13],
      ["Finish!", 1.1, 13, 18],
      ["Backflip", 1.2, 18, 18],
      ["Wave", 2.4, 18, 18],
      ["To the crate", 0.9, 18, 21],
      ["Hop on", 0.8, 21, 22],
      ["Rest", 1e9, 22, 22],
    ];

    const cos = Math.cos;
    const pose = (t: number) => {
      let i = 0;
      let s = 0;
      while (t >= s + seq[i][1]) s += seq[i++][1];
      const [name, d, a, b] = seq[i];
      const u = t - s;
      const k = clamp01(u / d);
      let x = lerp(a, b, k);
      let y = 0;
      let lean = 0;
      let spin = 0;
      let yaw = PI / 2;
      allJoints.forEach((o) => o.rotation.set(0, 0, 0));

      const run = () => {
        const w = t * 12;
        lean = 0.18;
        y = Math.abs(sin(w)) * 0.12;
        legs.forEach(([h, n], j) => {
          const q = sin(w + j * PI);
          h.rotation.x = q * 0.95;
          n.rotation.x = Math.max(0, -cos(w + j * PI)) * 1.3;
        });
        arms.forEach(([h, n], j) => {
          h.rotation.x = -sin(w + j * PI) * 1.1;
          n.rotation.x = -1;
        });
      };
      const tuck = (q: number) => {
        legs.forEach(([h, n]) => {
          h.rotation.x = -1.4 * q;
          n.rotation.x = 1.9 * q;
        });
        arms.forEach(([h]) => (h.rotation.x = -2.4 * q));
      };

      if (i === 0 || i === 2 || i === 6 || i === 9) run();
      if (i === 1) {
        y = sin(PI * k) * 2.6;
        tuck(sin(PI * k));
        lean = 0.25;
      }
      if (i === 3) {
        y = lerp(0, -1.3, k) + sin(PI * k) * 1.8;
        lean = lerp(0.2, 1.4, k);
        arms.forEach(([h]) => (h.rotation.x = -3));
      }
      if (i === 4) {
        y = -1.3 + sin(t * 5) * 0.06;
        lean = 1.4;
        head.rotation.x = -1;
        arms.forEach(([h, n], j) => (h.rotation.x = -((t * 5 + j * PI) % (2 * PI))));
        legs.forEach(([h, n], j) => (h.rotation.x = sin(t * 14 + j * PI) * 0.4));
      }
      if (i === 5) {
        y = lerp(-1.3, 0, k) + sin(PI * k) * 1.5;
        lean = lerp(1.4, 0, k);
        tuck(sin(PI * k) * 0.7);
      }
      if (i === 7) {
        const q = clamp01((k - 0.15) / 0.7);
        y = sin(PI * q) * 2.4;
        spin = -2 * PI * q * q * (3 - 2 * q);
        tuck(sin(PI * q));
      }
      if (i === 8) {
        yaw = lerp(PI / 2, 0, clamp01(u * 4));
        arms[1][0].rotation.z = 2.5;
        arms[1][1].rotation.z = sin(t * 11) * 0.7;
        head.rotation.z = sin(t * 5) * 0.12;
      }
      if (i === 9) yaw = PI / 2;
      if (i >= 10) {
        const q = i === 10 ? k : 1;
        yaw = lerp(PI / 2, 0, q);
        y = lerp(0, 0.32, q) + sin(PI * q) * 1.1;
        legs.forEach(([h, n], j) => {
          h.rotation.x = -1.5 * q;
          n.rotation.x = 1.5 * q + (i === 11 ? sin(t * 3 + j * PI) * 0.3 : 0);
        });
        arms.forEach(([h]) => (h.rotation.x = -0.4 * q));
        if (i === 11) {
          head.rotation.y = sin(t * 0.8) * 0.5;
          torso.rotation.x = -0.08;
        }
      }

      root.position.set(x, y, 0);
      root.rotation.y = yaw;
      flip.rotation.x = lean + spin;
      tail.rotation.x = -0.2 - sin(t * 15) * 0.15;
      return { i, name, x, y, k };
    };

    /* ── loop ─────────────────────────────────────────────────────────── */
    let t = 0;
    let last = 0;
    let prev = -1;
    let acc = 0;
    let fx = -36;
    let running = true;
    let raf = 0;
    // total runtime of every beat before the final endless "Rest" — a hero
    // background has to loop, so we start over a few seconds into the rest.
    const RUNTIME = seq.slice(0, -1).reduce((sum, s) => sum + s[1], 0);
    const REST_S = 6;

    const size = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();

    const io = new IntersectionObserver(
      ([e]) => {
        running = e.isIntersecting;
        if (running && !reduced) start();
      },
      { threshold: 0.01 },
    );
    io.observe(el);

    const start = () => {
      if (raf) return;
      last = performance.now();
      const step = (now: number) => {
        raf = requestAnimationFrame(step);
        if (!running) return;
        const dt = Math.min(0.05, (now - last) / 1000) || 0;
        last = now;
        t += dt;
        acc += dt;
        if (t > RUNTIME + REST_S) {
          t = 0; // loop back to the run-up
          prev = -1;
          fx = -36;
        }

        const p = pose(t);
        const { i, x, y } = p;
        if (i !== prev) {
          if (i === 1) emit(24, x, 0.1, 0, [0xc9a477, 0x8a5a36], 4, 3);
          if (i === 2 || i === 8) emit(24, x, 0.1, 0, [0xc9a477, 0xffffff], 5, 3);
          if (i === 4) emit(70, x, -0.1, 0, [0xffffff, 0x9fd8ff], 5, 6);
          if (i === 6) emit(32, x, -0.1, 0, [0xffffff, 0x9fd8ff], 4, 4);
          if (i === 7) emit(120, 18, 3, 0, [0xffd23f, 0xff4f6d, 0x48e0a4, 0xffffff], 9, 7, 5, 0.14, 2);
          prev = i;
        }
        if (acc > 0.07) {
          acc = 0;
          if (i === 0 || i === 2 || i === 6 || i === 9) emit(2, x - 0.3, 0.1, 0, [0xc9a477], 1.5, 1.5);
          if (i === 4) emit(4, x - 0.8, -0.15, 0, [0xffffff, 0xbfe6ff], 2, 2.5);
          emit(1, 22.35, 1.45, -0.35, [0xffd23f, 0xff6a1f], 1, 1.5, 3, 0.07, 0.4);
          emit(1, -13.5 + Math.random() * 3 - 1.5, -3.6, Math.random() * 8 - 4, [0xff8a1f, 0xffd23f], 0.3, 3, 0, 0.15, 1);
        }
        pool.forEach((q) => {
          if (!q.m.visible) return;
          q.l -= dt;
          q.v.y -= q.g * dt;
          q.m.position.addScaledVector(q.v, dt);
          q.m.visible = q.l > 0;
        });

        // scroll the animated strips
        const frames = Math.floor(t * 6) % 32;
        waterT.offset.y = frames / 32;
        waterT.offset.x = t * 0.05;
        lavaT.offset.y = (Math.floor(t * 5) % 20) / 20;

        fx += (x - fx) * Math.min(1, dt * 6);
        const r = 13 * Math.max(1, 0.95 / cam.aspect);
        cam.position.set(fx + sin(0.32) * Math.cos(0.26) * r, 1.6 + Math.sin(0.26) * r, Math.cos(0.32) * Math.cos(0.26) * r);
        cam.lookAt(fx, 1.1, 0);
        sun.position.set(fx + 6, 14, 8);
        sun.target.position.set(fx, 0, 0);
        renderer.render(scene, cam);
      };
      raf = requestAnimationFrame(step);
    };

    if (reduced) {
      // draw one representative frame, then stop
      running = true;
      const p = pose(1.6);
      fx = p.x;
      const r = 13 * Math.max(1, 0.95 / cam.aspect);
      cam.position.set(fx + sin(0.32) * Math.cos(0.26) * r, 1.6 + Math.sin(0.26) * r, Math.cos(0.32) * Math.cos(0.26) * r);
      cam.lookAt(fx, 1.1, 0);
      renderer.render(scene, cam);
      running = false;
    } else {
      start();
    }

    /* ── cleanup ──────────────────────────────────────────────────────── */
    return () => {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={host} className={className} aria-hidden />;
}
