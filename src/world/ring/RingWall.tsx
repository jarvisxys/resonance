"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { abs, dot, float, mix, normalView, positionViewDirection, pow, vec3 } from "three/tsl";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { colors } from "@/styles/tokens";
import { withMeshopt } from "../gltf";
import { makeMaterials } from "../kit/KitBuildings";
import { KIT_LOOK } from "../kit/kit";
import { KIT_STREAM, KitStreamer, farUrl, prepTexture, uvDensity } from "../kit/stream";
import { roadDeck } from "../road/config";
import { flipRound, hungKit, sheen } from "../road/sheen";
import { CIRCUMFERENCE, RADIUS } from "./geometry";

// The ring's structure (phase 3 step 2): the habitat wall on the +z side, the window frames
// and sill on the -z side and the hull underneath, as one module modelled in Blender
// (D:\RESONANCE_assets\blender\scripts\ring\ring_lib.py) and repeated round the ring.
//
// The module is authored flat (x along the ring, y up, z across) and baked like the kit
// buildings (lit / emit / albedo atlases, kit/stream.ts streams their sizes). Here each
// vertex is fanned out onto the ring once (x -> angle, height -> radius), so every copy is
// then the same mesh turned about the ring's axis: one geometry per variant, instanced.
// The glass (window panes, balcony rails, lift shafts) is a separate mesh drawn as glass.

export const RING_WALL = {
  /** off: the old flat textured wall band and window rail come back (ring/Surface.tsx) */
  enabled: true,
  /** the wall: "c" dark shell with a pale rib every module (2026-12-30: calm, minimal, behind
   *  the city). Archived, to look at again in the last phase (dev ?wall=a): "a" ceramic decks
   *  (its files stay in public/). Graphite "b" sits in
   *  D:\RESONANCE_assets\blender\export\kit\archive_ring_2026-12-27 (kit_to_web.py RBs RBt RBp) */
  style: "c" as "a" | "b" | "c",
  /** the window side: "open" rim with emitter blades (a pylon every 100 m), "glass" the first
   *  build's full-height glass frames (kept to compare; ?win=glass in dev), "none" just the floor edge */
  window: "open" as "open" | "glass" | "none",
  /** modules round the ring (2 pi R / 100 = 20.1 m each, ten per district) */
  modules: 100,
  /** module k of a district (k = 0 at its centre): the Loop line station's lift sits in k 2,
   *  service portals mark the district boundaries (k -5); window pylons stand at k 3 and -3,
   *  clear of the view out to Earth from the arrival (s 0) */
  station: 2,
  portal: -5,
  pylons: [3, -3],
  /** the bake's light and glow on the site, against the kit buildings' (kit.ts KIT_LOOK) */
  litGain: 1,
  glowGain: 0.75,
  /** the shell wall (c) sits further back still: a darker skin, their few lines kept */
  shell: { litGain: 0.4, glowGain: 0.9 },
  glass: {
    /** tint seen straight on, and toward the edges (fresnel) */
    tint: "#8fa6c8",
    edge: "#d8e4ff",
    /** opacity straight on and at grazing angles */
    face: 0.05,
    graze: 0.5,
    power: 4,
  },
};

/** wall variants s standard, t station, p portal; window w-b blade, w-p pylon, w-g glass */
type Variant = "s" | "t" | "p" | "wb" | "wp" | "wg";
const MODULE_LEN = CIRCUMFERENCE / RING_WALL.modules;
const windowKind = (): typeof RING_WALL.window => {
  if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
    const q = new URLSearchParams(window.location.search).get("win");
    if (q === "open" || q === "glass" || q === "none") return q;
  }
  return RING_WALL.window;
};
const wallStyle = (): typeof RING_WALL.style => {
  if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
    const q = new URLSearchParams(window.location.search).get("wall");
    if (q === "a" || q === "b" || q === "c") return q;
  }
  return RING_WALL.style;
};
// read once per page load (the dev ?wall= switch reloads the page)
const STYLE = wallStyle();
const key = (v: Variant) => (v[0] === "w" ? `r${v}` : `r${STYLE}${v}`);
/** the shell wall has no glass; the decks walls and the window side do */
const hasGlass = (v: Variant) => v[0] === "w" || STYLE === "a" || STYLE === "b";
const files = (v: Variant) => ({
  model: `/models/kit-${key(v)}.glb`,
  glass: `/models/kit-${key(v)}-glass.glb`,
  maps: ["lit", "emit", "albedo"].map((p) => `/textures/kit/${key(v)}-${p}.webp`),
});

/** Module i's place in its district (k = 0 at the centre; module 0 is centred on district 0's centre). */
function slot(i: number) {
  const per = RING_WALL.modules / 10;
  return ((((i + per / 2) % per) + per) % per) - per / 2;
}

/** whether the window post of module i is one of the tall ones */
export const pylonAt = (i: number) => RING_WALL.pylons.includes(slot(i));

/** The variants module i is built from: its wall, and its window side (if any). */
function variantsOf(i: number, win: typeof RING_WALL.window): Variant[] {
  const k = slot(i);
  const wall: Variant = k === RING_WALL.station ? "t" : k === RING_WALL.portal ? "p" : "s";
  if (win === "none") return [wall];
  if (win === "glass") return [wall, "wg"];
  return [wall, pylonAt(i) ? "wp" : "wb"];
}

/**
 * The hull is a closed box under the floor. Its lid is left out between two lines across the ring, where the
 * floor always hides it: the giant hand's shaft goes down through there (assembly/hand).
 */
const LID = { h: [-0.7, -0.5], open: [-41, -18] };
function openSlab(g: THREE.BufferGeometry) {
  const idx = g.getIndex();
  const P = g.getAttribute("position");
  if (!idx) return g;
  const lid = (i: number) => P.getY(i) > LID.h[0] && P.getY(i) < LID.h[1];
  const names = Object.keys(g.attributes);
  const extra: Record<string, number[]> = Object.fromEntries(names.map((n) => [n, []]));
  const out: number[] = [];
  let made = 0;
  for (let i = 0; i < idx.count; i += 3) {
    const t = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
    const z = t.map((k) => P.getZ(k));
    if (!t.every(lid) || Math.min(...z) >= LID.open[1] || Math.max(...z) <= LID.open[0]) {
      out.push(...t);
      continue;
    }
    // what is left of this triangle on either side of the gap
    for (const [edge, side] of [[LID.open[0], -1], [LID.open[1], 1]]) {
      const poly: number[][] = [];
      for (let k = 0; k < 3; k++) {
        const [a, b] = [t[k], t[(k + 1) % 3]];
        const [da, db] = [(P.getZ(a) - edge) * side, (P.getZ(b) - edge) * side];
        if (da >= 0) poly.push([a, a, 0]);
        if (da * db < 0) poly.push([a, b, da / (da - db)]);
      }
      if (poly.length < 3) continue;
      for (const [a, b, f] of poly)
        for (const n of names) {
          const A = g.getAttribute(n);
          for (let c = 0; c < A.itemSize; c++) extra[n].push(A.getComponent(a, c) * (1 - f) + A.getComponent(b, c) * f);
        }
      for (let k = 2; k < poly.length; k++) out.push(P.count + made, P.count + made + k - 1, P.count + made + k);
      made += poly.length;
    }
  }
  if (!made) return g;
  const to = new THREE.BufferGeometry();
  for (const n of names) {
    const A = g.getAttribute(n);
    const all = new Float32Array((A.count + made) * A.itemSize);
    for (let i = 0; i < A.count; i++) for (let c = 0; c < A.itemSize; c++) all[i * A.itemSize + c] = A.getComponent(i, c);
    all.set(extra[n], A.count * A.itemSize);
    to.setAttribute(n, new THREE.BufferAttribute(all, A.itemSize));
  }
  to.setIndex(out);
  return to;
}

/**
 * Fan a flat module geometry onto the ring at s = 0. The bake turns the model 180 degrees
 * (kit frame: x_gltf = -x_blender), so s = -x puts Blender's +x along +s; that mirror
 * reverses the winding, so the triangles are flipped back.
 */
function fan(src: THREE.BufferGeometry, local: THREE.Matrix4) {
  const flat = src.clone();
  flat.applyMatrix4(local);
  const g = openSlab(flat);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const nor = g.getAttribute("normal") as THREE.BufferAttribute | undefined;
  for (let i = 0; i < pos.count; i++) {
    const s = -pos.getX(i);
    const h = pos.getY(i);
    const z = pos.getZ(i);
    const t = s / RADIUS;
    const c = Math.cos(t), n = Math.sin(t);
    const r = RADIUS - h;
    pos.setXYZ(i, r * n, -r * c, z);
    if (nor) {
      // (s, h, z) components into the local frame at t: tangent (c, n, 0), up (-n, c, 0), across
      const ns = -nor.getX(i), nh = nor.getY(i), nz = nor.getZ(i);
      nor.setXYZ(i, ns * c - nh * n, ns * n + nh * c, nz);
    }
  }
  const idx = g.getIndex();
  if (idx) {
    for (let i = 0; i < idx.count; i += 3) {
      const b = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, b);
    }
    idx.needsUpdate = true;
  }
  pos.needsUpdate = true;
  if (nor) nor.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function glassMaterial() {
  const G = RING_WALL.glass;
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const facing = abs(dot(normalView, positionViewDirection));
  const f = pow(float(1).sub(facing), G.power);
  const col = (hex: string) => vec3(...new THREE.Color(hex).toArray());
  m.colorNode = mix(col(G.tint), col(G.edge), f).mul(mix(vec3(1), col(colors.hazeLilac), 0.3));
  m.opacityNode = mix(float(G.face), float(G.graze), f);
  return m;
}

type Piece = { geo: THREE.BufferGeometry; mat: THREE.Material; order: number };

// read once per page load (the dev ?win= switch reloads the page)
const WIN = windowKind();
const VARIANTS = [...new Set(Array.from({ length: RING_WALL.modules }, (_, i) => variantsOf(i, WIN)).flat())];

function RingModules() {
  const f = VARIANTS.map(files);
  const gltfs = useLoader(GLTFLoader, f.flatMap((x, i) => (hasGlass(VARIANTS[i]) ? [x.model, x.glass] : [x.model])), withMeshopt);
  const texes = useLoader(THREE.TextureLoader, f.flatMap((x) => x.maps.map(farUrl)));
  const gl = useThree((s) => s.gl) as unknown as { initTexture?: (t: THREE.Texture) => void; domElement: HTMLCanvasElement };

  // every module's turn about the ring's axis, by variant
  const turns = useMemo(() => {
    const by = new Map<Variant, THREE.Matrix4[]>();
    for (let i = 0; i < RING_WALL.modules; i++) {
      for (const v of variantsOf(i, WIN)) {
        if (!by.has(v)) by.set(v, []);
        by.get(v)!.push(new THREE.Matrix4().makeRotationZ((i * MODULE_LEN) / RADIUS));
      }
    }
    return by;
  }, []);

  const { pieces, streamer, glass, fars } = useMemo(() => {
    const fars = new Map<Variant, { far: THREE.Texture[]; look: typeof KIT_LOOK }>();
    const streamer = new KitStreamer();
    const glass = glassMaterial();
    const pieces = new Map<Variant, Piece[]>();
    let g = 0; // the next model in gltfs
    VARIANTS.forEach((v, i) => {
      const far = texes.slice(i * 3, i * 3 + 3).map(prepTexture);
      const shell = v[0] !== "w" && STYLE === "c";
      const G = shell ? RING_WALL.shell : RING_WALL;
      const look = { ...KIT_LOOK, litGain: KIT_LOOK.litGain * G.litGain, glowGain: KIT_LOOK.glowGain * G.glowGain };
      const { body, sign, nodes } = makeMaterials(far[0], far[1], far[2], look);
      fars.set(v, { far, look });
      const list: Piece[] = [];
      const add = (scene: THREE.Object3D, mat: (m: THREE.Mesh) => [THREE.Material, number]) => {
        scene.updateMatrixWorld(true);
        scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const [m, order] = mat(mesh);
          list.push({ geo: fan(mesh.geometry, mesh.matrixWorld), mat: m, order });
        });
      };
      add(gltfs[g++].scene, (m) => ((m.material as THREE.Material).name === "glow" ? [sign, 2] : [body, 0]));
      if (hasGlass(v)) add(gltfs[g++].scene, () => [glass, 1]);
      pieces.set(v, list);
      const baked = list.filter((p) => p.mat !== glass).map((p) => ({ geo: p.geo, local: new THREE.Matrix4() }));
      const box = new THREE.Box3();
      for (const p of baked) box.union(p.geo.boundingBox!);
      streamer.add(f[i].maps, nodes, far, uvDensity(baked, KIT_STREAM.densityQuantile), box, turns.get(v)!);
    });
    return { pieces, streamer, glass, fars };
    // f is rebuilt each render from the fixed VARIANTS, so it is no real dependency
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltfs, texes, turns]);

  // one instanced mesh per piece; its bounds cover every copy (the ring is seen whole from inside)
  const meshes = useMemo(() => {
    const out: THREE.InstancedMesh[] = [];
    for (const v of turns.keys()) {
      const mats = turns.get(v)!;
      if (!mats.length) continue;
      for (const p of pieces.get(v)!) {
        const im = new THREE.InstancedMesh(p.geo, p.mat, mats.length);
        mats.forEach((m, j) => im.setMatrixAt(j, m));
        im.instanceMatrix.needsUpdate = true;
        im.renderOrder = p.order;
        im.computeBoundingSphere();
        out.push(im);
      }
    }
    return out;
  }, [pieces, turns]);

  useFrame(({ camera }, dt) => streamer.update(dt, camera, gl));
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __ring: streamer });
  }, [streamer]);

  // the window side's rail and posts once more under the floor, for the street to reflect
  // (road/sheen.ts); the habitat wall stands too far behind the city to matter
  useEffect(() => {
    if (!roadDeck()) return;
    const down: (() => void)[] = [];
    for (const v of pieces.keys()) {
      if (v[0] !== "w") continue;
      const { far, look } = fars.get(v)!;
      const m = hungKit(far, look, THREE.DoubleSide);
      const mats = turns.get(v)!;
      for (const p of pieces.get(v)!) {
        if (p.order === 1) continue; // glass
        const geo = flipRound(p.geo);
        const im = new THREE.InstancedMesh(geo, p.order === 2 ? m.sign : m.body, mats.length);
        mats.forEach((t, j) => im.setMatrixAt(j, t));
        im.renderOrder = p.order;
        im.computeBoundingSphere();
        const off = sheen.city.keep(im);
        down.push(() => {
          off();
          geo.dispose();
          im.dispose();
        });
      }
      down.push(() => {
        m.body.dispose();
        m.sign.dispose();
      });
    }
    return () => down.forEach((f) => f());
  }, [pieces, turns, fars]);
  useEffect(() => {
    streamer.start();
    return () => {
      streamer.dispose();
      glass.dispose();
      for (const list of pieces.values()) for (const p of list) p.geo.dispose();
      for (const m of new Set(meshes.map((x) => x.material as THREE.Material))) m.dispose();
    };
  }, [pieces, streamer, glass, meshes]);

  return (
    <group>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  );
}

/** The ring's wall, window frames and hull (null when RING_WALL is off). */
export function RingWall() {
  return RING_WALL.enabled ? <RingModules /> : null;
}
