"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, type RootState } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  abs, atan, attribute, cameraPosition, cameraViewMatrix, exp, float, instancedDynamicBufferAttribute, max, min, mix,
  mx_noise_float, pow, select, sin, smoothstep, time, uniform, uv, vec2, vec3, vec4,
} from "three/tsl";
import { PASS, WINDOW_FIELD, hitWindow, nearWindow } from "../ring/shieldPass";
import { COMET, cometClock, cometCurves, cometTime, mainTimeAt, mainU } from "./flight";
import { COMET_INTRO } from "./intro";
import { COMET_LIGHT } from "./light";
import { STRIKES } from "./strike";
import { SPACE } from "../look/Space";

// Draws the comet (flight.ts has the flight, its pace and the camera's beat), after the
// comet night in "Your Name" (our own build; refs in work/refs/comet):
//   head     a soft glow: a hot nucleus inside a coma inside a wide halo
//   lines    the tail's fine streaks: many hair-thin lines that follow the flight, each
//            leaving the head at its own small angle, so they fan out slowly as they age
//   bands    behind them, soft colour bands (cyan, magenta, violet) the lines sit in
//   pieces   particles shed from the head, moved on the GPU:
//              dash   bits breaking off the core: short streaks that drift apart and fade
//              core   bright, short-lived, close behind the head
//              dust   fine grains drifting back along the lines, softly twinkling
//              gas    big soft puffs that swell and fade
//            a real comet's tail points away from the sun; a wind does that to all of it
//   light    its light sweeps over the city as it passes (comet/light.ts + a PointLight)
//   split    the nucleus flares and bursts: a flash, broken bits thrown on along the flight,
//            the blue fragment and the red one (a flame-shaped head), and a shower of small
//            pieces, thin blue streaks with hot pink tips, falling on toward Earth
//   strike   each fragment heats as it enters the air, a smoky plume behind it, then strikes:
//            a star flare (a pillar, a long streak, a faint rainbow halo), and Earth itself
//            lights up round it, a glow on the clouds and a shockwave running round the
//            sphere (comet/strike.ts, drawn in Earth's shader); the small pieces burn out
//            as sparks in the air
// Everything is additive, so the bloom makes it glow. The CPU writes only new pieces.

type Layer = {
  /** per second; life (s); size (m); sideways speed (m/s); share of the head's speed kept */
  rate: number; life: [number, number]; size: [number, number]; spread: number; carry: number;
  /** drag (1/s): how soon the throw dies; wind: m/s away from the sun */
  drag: number; wind: [number, number];
  /** 0..1 a soft puff that swells .. a sharp twinkling grain; 2 a streak (a dash) */
  kind: number;
  /** a dash's length, as a multiple of its width */
  stretch?: [number, number];
  /** brightness, and the colours it picks from */
  bright: number; colors: string[];
};

type Kind = "dash" | "core" | "dust" | "gas" | "shard";
const MAIN: Record<Kind, Layer> = {
  dash: { rate: 420, life: [0.9, 2.4], size: [0.9, 1.7], spread: 16, carry: 0.04, drag: 0.5, wind: [20, 65], kind: 2, stretch: [5, 13], bright: 1.5, colors: ["#ffffff", "#d0faff", "#9fe4ff", "#ffc8f4"] },
  core: { rate: 650, life: [0.25, 0.7], size: [3, 6], spread: 5, carry: 0.15, drag: 2, wind: [4, 10], kind: 0.55, bright: 0.7, colors: ["#ffffff", "#d8fbff", "#aef0ff"] },
  dust: { rate: 1000, life: [1.8, 4.5], size: [1.0, 2.2], spread: 9, carry: 0.04, drag: 0.6, wind: [25, 90], kind: 0.8, bright: 1.0, colors: ["#ffffff", "#c8f8ff", "#8fdcff", "#ffc0f4", "#d6a8ff"] },
  gas: { rate: 160, life: [3, 5.6], size: [16, 34], spread: 12, carry: 0.05, drag: 0.6, wind: [35, 95], kind: 0, bright: 0.07, colors: ["#5fc8ff", "#7a6bff", "#c060ff", "#3a9dff"] },
  // shards breaking off the nucleus: thin streaks with hot pink tips, like the shower's
  // pieces, thrown out sideways and left behind (the cinematic entry, seen up close)
  shard: { rate: 0, life: [1.2, 2.8], size: [1.0, 1.9], spread: 38, carry: 0.02, drag: 0.35, wind: [8, 26], kind: 3, stretch: [18, 46], bright: 1.5, colors: ["#7fc0ff", "#9fd4ff", "#6a9dff", "#c8e8ff"] },
};

/** The cinematic entry watches the comet side-on and close, in slow motion: there the
 *  white-hot core and the fine lines stack into a solid bar, so they are dimmed (shares),
 *  the head is smaller, and the nucleus throws off shards (per second) and more dashes,
 *  so it reads as pieces breaking and dispersing, like the shower. */
const CINE_LOOK = {
  lines: 0.45, lineCount: 30, lineFan: 3, coreLines: 0.18, bands: 0.4, corePuffs: 0.35, head: 0.7,
  shards: 170, shardSpread: 75, dashes: 1.6, spread: 2.6, wind: 1.6,
};
const CINE = COMET_INTRO.mode === "cinema";
if (CINE) {
  MAIN.core.bright *= CINE_LOOK.corePuffs;
  MAIN.shard.rate = CINE_LOOK.shards;
  MAIN.shard.spread = CINE_LOOK.shardSpread;
  MAIN.dash.rate *= CINE_LOOK.dashes;
  for (const k of ["dash", "dust", "gas"] as const) {
    MAIN[k].spread *= CINE_LOOK.spread;
    MAIN[k].wind = [MAIN[k].wind[0] * CINE_LOOK.wind, MAIN[k].wind[1] * CINE_LOOK.wind];
  }
  COMET.head.px *= CINE_LOOK.head;
  COMET.head.size *= CINE_LOOK.head;
}
/** a fragment sheds like the comet but less and smaller (more as it heats); its colours,
 *  and the hot colours of its plume as it burns into the air */
const FRAG = {
  rate: 0.32, size: 0.8,
  blue: ["#ffffff", "#bfeaff", "#6fb8ff", "#4a6bff"], red: ["#fff2e0", "#ffb070", "#ff6a3a", "#ff3a6a"],
  plume: ["#ffe6c8", "#ffb27a", "#ff7a8a", "#d8b8ff"],
};
/** the split and the strikes */
const BURST = {
  split: { dashes: 220, speed: [30, 90] as [number, number], puffs: 90 },
  strike: { sparks: 140, puffs: 50 },
};
/** the shower: streak width (m), length (m), colours; the tip is hot pink */
const SHOWER = { width: [1.2, 2.2] as const, length: [45, 110] as const, colors: ["#7fc0ff", "#9fd4ff", "#6a9dff"], tip: "#ff9ad0" };

/** A set of fine lines: how many; how fast each fans away from the flight (m/s of age);
 *  wind (m/s away from the sun); width (px, never under `min` m); brightness; colour pairs
 *  (at the head, as it ages); how long a stretch stays lit (s); spine samples. */
type LineSet = {
  count: number; fan: [number, number]; wind: [number, number]; px: [number, number]; min: number;
  bright: [number, number]; colors: [string, string][]; ttl: number; points: number;
};
const LINES: Record<"main" | "blue" | "red", LineSet> = {
  main: {
    count: 46, fan: [0.3, 7], wind: [35, 70], px: [0.8, 1.8], min: 0.5, bright: [0.22, 0.75], ttl: 5.5, points: 190,
    colors: [["#ffffff", "#9fefff"], ["#bff6ff", "#3a9dff"], ["#8fd0ff", "#6a5bff"], ["#ffd0f6", "#ff4fc0"], ["#e8e0ff", "#9a6bff"], ["#a8f4ff", "#2f7dff"]],
  },
  blue: { count: 12, fan: [0.4, 8], wind: [6, 24], px: [0.8, 1.7], min: 0.3, bright: [0.4, 1.1], ttl: 4, points: 90, colors: [["#ffffff", "#8af2ff"], ["#bfeaff", "#4a6bff"], ["#9fdcff", "#6a5bff"]] },
  red: { count: 12, fan: [0.4, 8], wind: [6, 24], px: [0.8, 1.7], min: 0.3, bright: [0.4, 1.1], ttl: 4, points: 90, colors: [["#fff2e0", "#ffa060"], ["#ffc090", "#ff3a4a"], ["#ff9a6a", "#ff3a9a"]] },
};
/** the soft colour bands behind the main lines: world width at the head, growth per second
 *  of age, cap, and a cap as a share of the distance to the camera (never a searchlight) */
type BandDef = { phase: number; fan: number; wind: number; bright: number; c0: string; c1: string; w: [number, number, number, number] };
const BANDS: BandDef[] = [
  { phase: 0, fan: 2, wind: 50, bright: 0.34, c0: "#d8fcff", c1: "#2f9dff", w: [3, 13, 80, 0.045] },
  { phase: 0.12, fan: 8, wind: 58, bright: 0.3, c0: "#ffb0ee", c1: "#c03fff", w: [2, 11, 70, 0.04] },
  { phase: 0.35, fan: 14, wind: 66, bright: 0.1, c0: "#a88bff", c1: "#4a3bff", w: [6, 26, 160, 0.1] },
];
/** the white-hot core: a few bright lines that hardly fan at all */
const CORE_LINES = { count: 5, px: [1.5, 2.4] as const, bright: [1.2, 1.9] as const, fan: 0.5, wind: 45 };
if (CINE) {
  LINES.main.count = CINE_LOOK.lineCount;
  LINES.main.fan = [LINES.main.fan[0] * CINE_LOOK.lineFan, LINES.main.fan[1] * CINE_LOOK.lineFan];
}

/** away from the sun (look/Space.tsx) */
const ANTI_SUN = SPACE.sun.clone().negate();
/** pieces in the pool (oldest reused first); smallest a piece draws, and the largest a soft
 *  puff may cover (px), so a puff never floods the screen as the comet passes close */
const POOL = 49152;
const MIN_PX = 2.1;
const MAX_SOFT_PX = 150;
/** its light: on the baked city (comet/light.ts) and the PointLight's candela */
const LIGHT = { peak: 1.6, cd: 140000 };

const fxClock = () => cometClock.fx;
const lin = (hex: string) => vec3(...new THREE.Color(hex).toArray());
const V = () => new THREE.Vector3();
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const palette = (hexes: string[]) => hexes.map((h) => new THREE.Color(h));
const pick = <T,>(a: T[]) => a[(Math.random() * a.length) | 0];

/** The pool: a0 start + birth time, a1 throw + life, a2 colour + size, a3 drag, seed, kind,
 *  wind, a4 the streak's direction + length (as a multiple of its width). */
function particles() {
  const attr = () => new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const A = [attr(), attr(), attr(), attr(), attr()] as const;
  for (let i = 0; i < POOL; i++) {
    A[0].array[i * 4 + 3] = -1e6;
    A[1].array[i * 4 + 3] = 1;
    A[3].array[i * 4] = 1;
    A[4].array[i * 4 + 3] = 1;
  }
  const uTime = uniform(0);
  const uPx = uniform(0.001); // metres per pixel at 1 m
  const [a0, a1, a2, a3, a4] = A.map((a) => instancedDynamicBufferAttribute<"vec4">(a, "vec4"));

  const mat = new THREE.SpriteNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const age = uTime.sub(a0.w);
  const f = age.div(a1.w);
  const alive = age.greaterThanEqual(0).and(f.lessThan(1));
  const drag = a3.x;
  const kind = a3.z;
  const soft = kind.lessThan(0.5);
  const streak = kind.greaterThan(1.5);
  const meteor = kind.greaterThan(2.5);
  // thrown, slowing under drag, and blown steadily away from the sun
  const pos = a0.xyz
    .add(a1.xyz.mul(float(1).sub(exp(drag.mul(age).negate())).div(drag)))
    .add(vec3(ANTI_SUN.x, ANTI_SUN.y, ANTI_SUN.z).mul(a3.w.mul(age)));
  // soft puffs swell as they age; grains and streaks stay as they are
  const swell = float(1).add(select(streak, float(0), mix(float(1.8), float(0.15), kind.min(1))).mul(f));
  const want = a2.w.mul(swell);
  const d = cameraPosition.sub(pos).length();
  const floorW = max(want, d.mul(uPx).mul(MIN_PX));
  const width = select(soft, min(floorW, d.mul(uPx).mul(MAX_SOFT_PX)), floorW);
  const len = width.mul(a4.w);
  // a meteor's hot tip sits on its place, the streak trailing behind it
  mat.positionNode = select(meteor, pos.sub(a4.xyz.mul(len.mul(0.5))), pos);
  mat.scaleNode = select(alive, vec2(width, len), vec2(0, 0));
  const dv = cameraViewMatrix.mul(vec4(a4.xyz, 0)).xy;
  mat.rotationNode = atan(dv.y, dv.x).sub(Math.PI / 2);

  const p = uv().sub(0.5).mul(2);
  const r2 = p.dot(p);
  const puff = exp(r2.mul(-4.5));
  const grain = exp(r2.mul(-42)).add(exp(r2.mul(-7)).mul(0.22));
  const across = p.x.mul(p.x);
  const dash = exp(across.mul(-5)).mul(smoothstep(1, 0.25, abs(p.y)));
  const along = p.y.add(1).mul(0.5);
  const body = exp(across.mul(-6)).mul(pow(along, 2)).mul(smoothstep(1, 0.85, p.y));
  const tip = exp(across.mul(-5)).mul(exp(float(1).sub(p.y).mul(a4.w).mul(-0.6))).mul(2.6);
  const round = mix(puff, grain, kind.min(1)).mul(smoothstep(1, 0.7, r2.sqrt()));
  const shape = select(streak, select(meteor, body, dash), round);
  const fade = select(
    meteor,
    smoothstep(0, 0.15, age).mul(smoothstep(1, 0.9, f)),
    smoothstep(0, 0.1, age).mul(float(1).sub(f).max(0).pow(1.5)),
  );
  const twinkle = mix(float(1), sin(uTime.mul(9).add(a3.y.mul(40))).mul(0.45).add(0.55), select(streak, float(0), kind.mul(0.85)));
  // a swelling puff spreads its light; one held at its smallest size dims a little; puffs
  // right by the camera fade out
  const energy = float(1)
    .div(mix(swell, float(1), kind.min(1)))
    .mul(want.div(width).sqrt())
    .mul(select(soft, smoothstep(40, 160, d), float(1)));
  const hot = select(meteor, lin(SHOWER.tip).mul(tip).mul(a2.xyz.length()), vec3(0, 0, 0));
  mat.colorNode = a2.xyz.mul(shape).add(hot).mul(fade).mul(twinkle).mul(energy);

  const sprite = new THREE.Sprite(mat);
  sprite.count = POOL;
  sprite.frustumCulled = false;
  sprite.renderOrder = 21;
  return { A, mat, sprite, uTime, uPx, next: 0, wrote: 0 };
}

/** a small seeded random, so the lines are the same every visit */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type LineDef = {
  phase: number; fan: number; wind: number; px: number; bright: number; wave: number; c0: THREE.Color; c1: THREE.Color;
  /** a band: world width at the head, growth per second of age, cap, cap as a share of distance */
  w?: [number, number, number, number];
};

function randomLines(set: LineSet, seed: number): LineDef[] {
  const r = seeded(seed);
  return Array.from({ length: set.count }, (_, i) => {
    // most lines stay close to the core; a few fan wide, and those are fainter
    const k = Math.pow(r(), 1.8);
    const [c0, c1] = set.colors[i % set.colors.length];
    const b = set.bright[0] + r() * (set.bright[1] - set.bright[0]);
    return {
      phase: r() * Math.PI * 2, fan: set.fan[0] + k * (set.fan[1] - set.fan[0]),
      wind: set.wind[0] + r() * (set.wind[1] - set.wind[0]), px: set.px[0] + r() * (set.px[1] - set.px[0]),
      bright: b * (1 - 0.45 * k), wave: r() * 6.28, c0: new THREE.Color(c0), c1: new THREE.Color(c1),
    };
  });
}

const coreLines = (): LineDef[] => {
  const r = seeded(3);
  const K = CORE_LINES;
  return Array.from({ length: K.count }, () => ({
    phase: r() * 6.28, fan: r() * K.fan, wind: K.wind, px: K.px[0] + r() * (K.px[1] - K.px[0]),
    bright: K.bright[0] + r() * (K.bright[1] - K.bright[0]), wave: r() * 6.28,
    c0: new THREE.Color("#ffffff"), c1: new THREE.Color("#9feaff"),
  }));
};

const dim = (k: number) => (d: LineDef): LineDef => ({ ...d, bright: d.bright * k });

const bandLines = (): LineDef[] =>
  BANDS.map((b) => ({
    phase: b.phase * Math.PI * 2, fan: b.fan, wind: b.wind, px: 0, bright: b.bright, wave: 0,
    c0: new THREE.Color(b.c0), c1: new THREE.Color(b.c1), w: b.w,
  }));

/** One geometry holds every line of a set (one draw); the CPU lays them out each frame. */
function lineSet(lines: LineDef[], opts: { ttl: number; points: number; min: number; soft: boolean }, order: number) {
  const n = opts.points;
  const count = lines.length;
  const verts = count * n * 2;
  const geo = new THREE.BufferGeometry();
  const buf = (k: number) => new THREE.BufferAttribute(new Float32Array(verts * k), k).setUsage(THREE.DynamicDrawUsage);
  const pos = buf(3), uvs = buf(2), aux = buf(2), col = buf(3), col2 = buf(3);
  geo.setAttribute("position", pos);
  geo.setAttribute("uv", uvs);
  geo.setAttribute("aux", aux);
  geo.setAttribute("col", col);
  geo.setAttribute("col2", col2);
  const idx: number[] = [];
  for (let l = 0; l < count; l++)
    for (let i = 0; i < n - 1; i++) {
      const a = (l * n + i) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  geo.setIndex(idx);
  // colours don't change: write them once
  for (let l = 0; l < count; l++)
    for (let j = 0; j < n * 2; j++) {
      const o = (l * n * 2 + j) * 3;
      const L = lines[l];
      col.array[o] = L.c0.r * L.bright; col.array[o + 1] = L.c0.g * L.bright; col.array[o + 2] = L.c0.b * L.bright;
      col2.array[o] = L.c1.r * L.bright; col2.array[o + 1] = L.c1.g * L.bright; col2.array[o + 2] = L.c1.b * L.bright;
    }

  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const x = uv().x;
  const av = abs(uv().y);
  const age = attribute("aux", "vec2").x;
  const fade = attribute("aux", "vec2").y;
  const profile = exp(av.mul(av).mul(opts.soft ? -2.2 : -3.2)).sub(opts.soft ? 0.11 : 0.04).max(0);
  // a slow shimmer running along each line (fine streaks inside a band)
  const shimmer = mx_noise_float(vec2(x.mul(opts.soft ? 0.006 : 0.012).sub(time.mul(0.5)), uv().y.mul(opts.soft ? 2.6 : 0.2)))
    .mul(opts.soft ? 0.5 : 0.35)
    .add(0.85);
  const c = mix(attribute("col", "vec3"), attribute("col2", "vec3"), smoothstep(0, 2.2, age));
  const life = exp(age.div(opts.ttl).negate()).mul(fade);
  const hot = exp(age.mul(-1.6)).mul(1.3).add(1);
  mat.colorNode = c.mul(profile).mul(shimmer).mul(life).mul(hot);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  return { lines, opts, geo, mat, mesh, pos, uvs, aux };
}

/** A camera-facing glow: a hot nucleus, a coma, a halo; optionally a flame-shaped V. */
function glowMaterial(core: string, outer: string, halo = 0.45, chevron = false) {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const gain = uniform(0);
  const p = uv().sub(0.5).mul(2);
  const r = p.length();
  let shape = exp(r.mul(r).mul(-260)).mul(5).add(exp(r.mul(r).mul(-26)).mul(1.1)).add(exp(r.mul(-4.2)).mul(halo));
  if (chevron) {
    // a V of flame trailing back from the head (its +y points along the flight)
    const vline = abs(abs(p.x).mul(1.25).sub(p.y.negate().add(0.05)));
    shape = shape.add(exp(vline.mul(-26)).mul(smoothstep(0.75, 0.05, r)).mul(smoothstep(0.7, -0.1, p.y)).mul(2.2));
  }
  const c = mix(lin(core), lin(outer), smoothstep(0.03, 0.35, r));
  mat.colorNode = c.mul(shape).mul(gain).mul(smoothstep(1, 0.8, r));
  return { mat, gain };
}

/** The strike's star flare: a hot core, a long level streak, a pillar, four short rays and
 *  a faint rainbow halo ring round it (the entry flare in the refs). */
function flareMaterial(core: string, tint: string) {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const gain = uniform(0);
  const p = uv().sub(0.5).mul(2);
  const r = p.length();
  const ax = abs(p.x), ay = abs(p.y);
  const centre = exp(r.mul(r).mul(-420)).mul(7).add(exp(r.mul(r).mul(-40)).mul(1.1));
  const level = exp(ay.mul(-240)).mul(exp(ax.mul(-1.5))).mul(1.5);
  const pillar = exp(ax.mul(-300)).mul(exp(ay.mul(-1.9))).mul(1.1);
  const qx = abs(p.x.add(p.y).mul(0.7071)), qy = abs(p.x.sub(p.y).mul(0.7071));
  const rays = exp(qx.mul(-170)).mul(exp(qy.mul(-6))).add(exp(qy.mul(-170)).mul(exp(qx.mul(-6)))).mul(0.7);
  const h = r.sub(0.56).div(0.1).clamp(0, 1);
  const rainbow = vec3(float(1).sub(h), float(1).sub(abs(h.mul(2).sub(1))), h);
  const halo = exp(r.sub(0.7).div(0.05).pow(2).negate()).mul(0.1);
  const warm = mix(lin(core), lin(tint), smoothstep(0.02, 0.3, r));
  mat.colorNode = warm.mul(centre.add(level).add(pillar).add(rays)).add(rainbow.mul(halo)).mul(gain).mul(smoothstep(1, 0.85, r));
  return { mat, gain };
}

type Glow = { mesh: THREE.Mesh; gain: { value: number }; mat: THREE.Material };

function buildScene() {
  const quad = new THREE.PlaneGeometry(1, 1);
  const glow = (g: { mat: THREE.Material; gain: { value: number } }, order: number): Glow => {
    const m = new THREE.Mesh(quad, g.mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    return { mesh: m, gain: g.gain, mat: g.mat };
  };
  const heads = {
    halo: glow(glowMaterial("#dff8ff", "#4aa8ff", 0.9), 22),
    main: glow(glowMaterial("#ffffff", "#8feaff"), 23),
    blue: glow(glowMaterial("#ffffff", "#6fb8ff", 0.7), 23),
    red: glow(glowMaterial("#fff2e0", "#ff4a2a", 0.5, true), 23),
    flashSplit: glow(glowMaterial("#ffffff", "#ffc8f0", 1.2), 24),
    flareBlue: glow(flareMaterial("#ffffff", "#8fc8ff"), 24),
    flareRed: glow(flareMaterial("#fffaf0", "#ffb080"), 24),
  };
  const pool = particles();
  const lines = {
    main: lineSet([...randomLines(LINES.main, 7).map(dim(CINE ? CINE_LOOK.lines : 1)), ...coreLines().map(dim(CINE ? CINE_LOOK.coreLines : 1))], { ttl: LINES.main.ttl, points: LINES.main.points, min: LINES.main.min, soft: false }, 20),
    bands: lineSet(bandLines().map(dim(CINE ? CINE_LOOK.bands : 1)), { ttl: 5, points: 150, min: 1, soft: true }, 19),
    blue: lineSet(randomLines(LINES.blue, 11), { ttl: LINES.blue.ttl, points: LINES.blue.points, min: LINES.blue.min, soft: false }, 20),
    red: lineSet(randomLines(LINES.red, 13), { ttl: LINES.red.ttl, points: LINES.red.points, min: LINES.red.min, soft: false }, 20),
  };
  // a real light for the scene's lit materials, in the scene from the start at 0 so the
  // shaders never recompile when it turns on
  const light = new THREE.PointLight(COMET_LIGHT.color.value as THREE.Color, 0, 0, 2);
  const colors = {
    dash: palette(MAIN.dash.colors), core: palette(MAIN.core.colors), dust: palette(MAIN.dust.colors), gas: palette(MAIN.gas.colors),
    shard: palette(MAIN.shard.colors),
    blue: palette(FRAG.blue), red: palette(FRAG.red), plume: palette(FRAG.plume), shower: palette(SHOWER.colors),
    spark: palette(["#ffffff", "#ffd8f0", "#ffb0d8"]),
  };
  return { quad, heads, pool, lines, light, colors };
}

type Scene = ReturnType<typeof buildScene>;
type Tmp = ReturnType<typeof makeTmp>;
type Debt = Record<string, number>;
type Spine = { p: THREE.Vector3[]; t: THREE.Vector3[]; n1: THREE.Vector3[]; n2: THREE.Vector3[]; age: number[]; d: number[] };

function makeTmp() {
  return {
    p: V(), q: V(), t: V(), n1: V(), toCam: V(), side: V(), axis: V(), head: V(), dir: V(), vel: V(), split: V(), fwd: V(),
    spine: { p: [], t: [], n1: [], n2: [], age: [], d: [] } as Spine,
    debt: { main: {} as Debt, blue: {} as Debt, red: {} as Debt, plumeBlue: 0, plumeRed: 0 },
    shieldHit: false, through: V(), burst: false, struck: { blue: false, red: false }, lastT: -1, warm: 0,
    off: typeof window !== "undefined" && new URLSearchParams(window.location.search).get("comet") === "0",
  };
}

/** Write one piece into the pool. */
function emit(
  S: Scene, at: THREE.Vector3, vel: THREE.Vector3, birth: number, life: number, c: THREE.Color, bright: number,
  size: number, drag: number, kind: number, wind: number, dir?: THREE.Vector3, stretch = 1,
) {
  const P = S.pool;
  const o = P.next * 4;
  P.next = (P.next + 1) % POOL;
  P.wrote++;
  const [a0, a1, a2, a3, a4] = P.A.map((a) => a.array as Float32Array);
  a0[o] = at.x; a0[o + 1] = at.y; a0[o + 2] = at.z; a0[o + 3] = birth;
  a1[o] = vel.x; a1[o + 1] = vel.y; a1[o + 2] = vel.z; a1[o + 3] = life;
  a2[o] = c.r * bright; a2[o + 1] = c.g * bright; a2[o + 2] = c.b * bright; a2[o + 3] = size;
  a3[o] = Math.max(drag, 0.005); a3[o + 1] = Math.random(); a3[o + 2] = kind; a3[o + 3] = wind;
  a4[o] = dir ? dir.x : 0; a4[o + 1] = dir ? dir.y : 0; a4[o + 2] = dir ? dir.z : 0; a4[o + 3] = stretch;
}

/** Upload only what was written this frame (one or two ranges of the ring). */
function flush(S: Scene) {
  const P = S.pool;
  if (!P.wrote) return;
  const n = Math.min(P.wrote, POOL);
  const start = (P.next - n + POOL) % POOL;
  for (const a of P.A) {
    a.clearUpdateRanges();
    if (start + n <= POOL) a.addUpdateRange(start * 4, n * 4);
    else {
      a.addUpdateRange(start * 4, (POOL - start) * 4);
      a.addUpdateRange(0, (start + n - POOL) * 4);
    }
    a.needsUpdate = true;
  }
  P.wrote = 0;
}

const randDir = (out: THREE.Vector3) => {
  const z = Math.random() * 2 - 1;
  const a = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  return out.set(s * Math.cos(a), s * Math.sin(a), z);
};

/** Show or hide everything at once (all of it is drawn for a few frames while the site
 *  loads, so its shaders are built then, not the moment the comet appears). */
function showAll(S: Scene, on: boolean) {
  for (const h of Object.values(S.heads)) {
    h.mesh.visible = on;
    if (on) {
      h.gain.value = 0;
      h.mesh.scale.setScalar(1e-3);
    }
  }
  for (const l of Object.values(S.lines)) l.mesh.visible = on;
  S.pool.sprite.visible = on;
}

/** One frame of the comet. */
function updateComet(S: Scene, tmp: Tmp, state: RootState, delta: number) {
  // the comet's own clocks step like the camera's (a stalled frame counts at most 1/20 s),
  // so a hitch never lets it run ahead of the shot that is watching it, and at its rate
  // (slow motion in the cinematic entry): its flight, and its particles' lives
  const step = Math.min(delta, 1 / 20) * cometClock.rate;
  cometClock.now += step;
  cometClock.fx += step;
  const now = cometClock.fx;
  if (!COMET.enabled || tmp.off) {
    showAll(S, false);
    return;
  }
  // it starts once, a moment after the arrival shot has settled
  if (Number.isNaN(cometClock.start) && cometClock.go) cometClock.start = cometClock.now + cometClock.delay;
  const t = cometTime();
  const cam = state.camera.position;
  const P = S.pool;
  const end = COMET.flight + Math.max(COMET.blue.time, COMET.red.time) + 9;
  if (!(t >= 0) || t > end) {
    // warm the shaders up for a few frames, then keep it all hidden
    showAll(S, tmp.warm++ < 4);
    COMET_LIGHT.power.value = 0;
    S.light.intensity = 0;
    if (!(t >= 0)) tmp.lastT = -1;
    for (const s of STRIKES) s.age.value = -1;
    return;
  }
  const fresh = tmp.lastT < 0 || t < tmp.lastT;
  if (fresh) {
    // a fresh start (or a dev replay): empty the pool
    tmp.shieldHit = tmp.burst = tmp.struck.blue = tmp.struck.red = false;
    for (let i = 0; i < POOL; i++) (P.A[0].array as Float32Array)[i * 4 + 3] = -1e6;
    for (const a of P.A) {
      a.clearUpdateRanges();
      a.needsUpdate = true;
    }
    P.wrote = 0;
    tmp.debt = { main: {}, blue: {}, red: {}, plumeBlue: 0, plumeRed: 0 };
    for (const s of STRIKES) s.age.value = -1;
    showAll(S, true);
  }
  const tPrev = fresh ? t : tmp.lastT;
  tmp.lastT = t;

  const fov = THREE.MathUtils.degToRad((state.camera as THREE.PerspectiveCamera).fov);
  const mPerPx = (2 * Math.tan(fov / 2)) / state.size.height;
  P.uTime.value = now;
  P.uPx.value = mPerPx;
  P.sprite.visible = true;

  const place = (h: Glow, at: THREE.Vector3, px: number, size: number, gain: number, dir?: THREE.Vector3) => {
    h.mesh.position.copy(at);
    h.mesh.quaternion.copy(state.camera.quaternion);
    if (dir) {
      // turn it in the screen plane so its +y points along the flight
      const p0 = at.clone().project(state.camera);
      const p1 = at.clone().add(dir).project(state.camera);
      h.mesh.rotateZ(Math.atan2(p1.y - p0.y, (p1.x - p0.x) * (state.size.width / state.size.height)) - Math.PI / 2);
    }
    h.mesh.scale.setScalar(Math.max(size, px * mPerPx * at.distanceTo(cam)));
    h.gain.value = gain;
    h.mesh.visible = gain > 0.002;
  };

  /** Lay out a set of lines along a curve from its start to the head at u1; `timeAt(u)` is
   *  when the head passed u; `gone` (m): once the head has gone, its end dissolves back. */
  const layLines = (L: Scene["lines"]["main"], curve: THREE.CatmullRomCurve3, u1: number, timeAt: (u: number) => number, gone: number) => {
    const n = L.opts.points;
    const len = curve.getLength();
    const sp = tmp.spine;
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * u1;
      sp.p[i] ??= V(); sp.t[i] ??= V(); sp.n1[i] ??= V(); sp.n2[i] ??= V();
      curve.getPointAt(u, sp.p[i]);
      curve.getTangentAt(u, sp.t[i]);
      tmp.axis.set(0, 0, 1);
      if (Math.abs(sp.t[i].z) > 0.9) tmp.axis.set(0, 1, 0);
      sp.n1[i].crossVectors(sp.t[i], tmp.axis).normalize();
      sp.n2[i].crossVectors(sp.t[i], sp.n1[i]).normalize();
      sp.age[i] = Math.max(0, t - timeAt(u));
      sp.d[i] = (u1 - u) * len;
    }
    const pos = L.pos.array as Float32Array, uvs = L.uvs.array as Float32Array, aux = L.aux.array as Float32Array;
    L.lines.forEach((ln, l) => {
      for (let i = 0; i < n; i++) {
        const age = sp.age[i];
        const spread = ln.fan * Math.pow(age, 1.15);
        const ph = ln.phase + 0.15 * Math.sin(age * 0.9 + ln.wave);
        tmp.p.copy(sp.p[i]).addScaledVector(ANTI_SUN, ln.wind * age)
          .addScaledVector(sp.n1[i], Math.cos(ph) * spread).addScaledVector(sp.n2[i], Math.sin(ph) * spread);
        tmp.toCam.subVectors(cam, tmp.p);
        const dist = tmp.toCam.length();
        tmp.side.crossVectors(sp.t[i], tmp.toCam.divideScalar(dist)).normalize();
        const tip = i === n - 1 ? 0.3 : 1;
        const w = (ln.w
          ? Math.min(ln.w[2], ln.w[0] + ln.w[1] * age, ln.w[3] * dist)
          : Math.max(L.opts.min, ln.px * mPerPx * dist)) * tip;
        const melt = gone > 0 ? Math.pow(Math.min(1, sp.d[i] / gone), 1.6) : 1;
        const fade = Math.min(1, i / (n * 0.1)) * melt;
        for (let k = 0; k < 2; k++) {
          const sg = k ? 1 : -1;
          const j = (l * n + i) * 2 + k;
          pos[j * 3] = tmp.p.x + tmp.side.x * w * sg;
          pos[j * 3 + 1] = tmp.p.y + tmp.side.y * w * sg;
          pos[j * 3 + 2] = tmp.p.z + tmp.side.z * w * sg;
          uvs[j * 2] = len - sp.d[i] + l * 97;
          uvs[j * 2 + 1] = sg;
          aux[j * 2] = age;
          aux[j * 2 + 1] = fade;
        }
      }
    });
    L.pos.needsUpdate = L.uvs.needsUpdate = L.aux.needsUpdate = true;
    L.mesh.visible = true;
  };

  /** Shed pieces from a head that moved over (t0, t1], where `at(time)` gives its place. */
  const shed = (
    debt: Debt, at: (time: number, out: THREE.Vector3) => THREE.Vector3, t0: number, t1: number,
    gain: number, colors: Record<Kind, THREE.Color[]>, rateK = 1, sizeK = 1,
  ) => {
    if (t1 <= t0 || gain <= 0) return;
    const span = t1 - t0;
    // the head's speed and heading, for the share each piece keeps and the way a dash lies
    at(t1, tmp.q);
    at(t1 - 0.02, tmp.p);
    tmp.vel.subVectors(tmp.q, tmp.p).divideScalar(0.02);
    tmp.fwd.copy(tmp.vel).normalize();
    for (const name of Object.keys(MAIN) as Kind[]) {
      const L = MAIN[name];
      const owed = (debt[name] ?? 0) + span * L.rate * rateK;
      const n = Math.floor(owed);
      debt[name] = owed - n;
      for (let i = 0; i < n; i++) {
        const tau = t0 + Math.random() * span;
        at(tau, tmp.p);
        randDir(tmp.dir).multiplyScalar(L.spread * (0.3 + Math.random() * 0.7)).addScaledVector(tmp.vel, L.carry);
        emit(S, tmp.p, tmp.dir, now - (t1 - tau), rnd(...L.life), pick(colors[name]), L.bright * gain,
          rnd(...L.size) * sizeK, L.drag, L.kind, rnd(...L.wind), L.stretch ? tmp.fwd : undefined, L.stretch ? rnd(...L.stretch) : 1);
      }
    }
  };

  // ---- the main flight ----
  const C = cometCurves.main;
  const flown = t >= COMET.flight;
  const uHead = Math.max(mainU(t), 1e-4);
  C.getPointAt(uHead, tmp.head);
  const appear = THREE.MathUtils.smoothstep(t, 0, 1.0);
  const flicker = 0.88 + 0.12 * Math.sin(now * 23) * Math.sin(now * 7.1 + 1.7);
  // just before the split the nucleus flares
  const flare = 1 + 1.6 * THREE.MathUtils.smoothstep(t, COMET.flight - COMET.split.flare, COMET.flight);
  place(S.heads.main, tmp.head, COMET.head.px * flare, COMET.head.size, flown ? 0 : appear * flicker * flare);
  place(S.heads.halo, tmp.head, COMET.head.px * 2.6, COMET.head.size * 3.5, flown ? 0 : appear * 0.35);
  const mainAt = (time: number, out: THREE.Vector3) => C.getPointAt(Math.max(mainU(Math.min(time, COMET.flight)), 1e-4), out);
  shed(tmp.debt.main, mainAt, Math.max(0, tPrev), Math.min(t, COMET.flight), appear, S.colors);
  const melt = Math.max(0, t - COMET.flight) * COMET.split.melt;
  layLines(S.lines.main, C, uHead, mainTimeAt, melt);
  layLines(S.lines.bands, C, uHead, mainTimeAt, melt);

  // ---- its light on the city: follows the head, then (dimmer) the blue fragment ----
  const tSplit = t - COMET.flight;
  const lightAt = flown ? cometCurves.blue.getPointAt(Math.min(1, tSplit / COMET.blue.time), tmp.q) : tmp.head;
  const lp = (flown ? Math.max(0, 1 - tSplit / COMET.blue.time) * 0.5 : 1) * appear * flicker;
  COMET_LIGHT.pos.value.copy(lightAt);
  COMET_LIGHT.power.value = LIGHT.peak * lp;
  S.light.position.copy(lightAt);
  S.light.intensity = LIGHT.cd * lp;

  // ---- the split: a flash, broken bits thrown on, the shower, two fragments ----
  const splitAt = C.getPointAt(1, tmp.split);
  if (flown && !tmp.burst) {
    tmp.burst = true;
    const B = BURST.split;
    C.getTangentAt(1, tmp.fwd);
    const all = [...S.colors.dash, ...S.colors.blue, ...S.colors.red];
    for (let i = 0; i < B.dashes; i++) {
      // thrown on along the flight in a cone, each bit a short streak along its own way
      randDir(tmp.dir).multiplyScalar(0.25).add(tmp.fwd).normalize();
      tmp.t.copy(tmp.dir);
      tmp.dir.multiplyScalar(rnd(...B.speed));
      emit(S, splitAt, tmp.dir, now, rnd(1.2, 3), pick(all), 1.4, rnd(0.9, 1.6), 0.7, 2, rnd(10, 35), tmp.t, rnd(5, 10));
    }
    for (let i = 0; i < B.puffs; i++) {
      randDir(tmp.dir).multiplyScalar(rnd(5, 28));
      emit(S, splitAt, tmp.dir, now, rnd(2.5, 4.5), S.colors.gas[i % S.colors.gas.length], 0.12, rnd(24, 50), 0.8, 0, rnd(20, 50));
    }
    // the shower: small pieces that ran on ahead, falling out of the sky above Earth's edge
    // onto its face side by side like rain (all nearly parallel, so they read as a shower,
    // not a burst), each burning out as a spark where it meets the air
    const W = COMET.shower;
    tmp.fwd.set(...W.dir).normalize();
    const R = SPACE.earth.radius * 1.035;
    for (let i = 0; i < W.count; i++) {
      const from = new THREE.Vector3(rnd(...W.x), rnd(...W.y), rnd(...W.z));
      tmp.t.copy(tmp.fwd).addScaledVector(randDir(tmp.dir), W.wobble).normalize();
      const speed = rnd(...W.speed);
      // where it meets the air (or, if it misses Earth, how far it gets)
      tmp.p.subVectors(from, SPACE.earth.centre);
      const bq = tmp.p.dot(tmp.t);
      const disc = bq * bq - (tmp.p.lengthSq() - R * R);
      const dist = disc > 0 ? -bq - Math.sqrt(disc) : speed * 3;
      if (!(dist > 0)) continue;
      const T = dist / speed;
      tmp.vel.copy(tmp.t).multiplyScalar(speed);
      const w = rnd(...SHOWER.width);
      const born = now + rnd(...W.delay);
      emit(S, from, tmp.vel, born, T, pick(S.colors.shower), 2.6, w, 0.005, 3, 0, tmp.t, rnd(...SHOWER.length) / w);
      if (disc > 0) emit(S, from.addScaledVector(tmp.t, dist), tmp.dir.set(0, 0, 0), born + T, 0.7, pick(S.colors.spark), 4, rnd(5, 9), 1, 1, 0);
    }
  }
  if (tSplit >= 0) {
    const f = Math.exp(-tSplit * 2.4) * (1 - Math.exp(-tSplit * 40));
    place(S.heads.flashSplit, splitAt, 200, 170 + tSplit * 110, f * 4.5);
  } else S.heads.flashSplit.mesh.visible = false;

  const EARTH = SPACE.earth.centre;
  const frag = (key: "blue" | "red", i: number, head: Glow, flareGlow: Glow) => {
    const F = COMET[key];
    const curve = cometCurves[key];
    const L = S.lines[key];
    if (tSplit < 0) {
      head.mesh.visible = flareGlow.mesh.visible = L.mesh.visible = false;
      return;
    }
    const u = Math.min(1, tSplit / F.time);
    curve.getPointAt(Math.max(u, 1e-4), tmp.t);
    curve.getTangentAt(Math.max(u, 1e-4), tmp.fwd);
    const burning = u < 1;
    // it heats as it enters the air: brighter, bigger, shedding more, a plume behind it
    const heat = THREE.MathUtils.smoothstep(u, 0.6, 1);
    place(head, tmp.t, COMET.head.fragmentPx * (1 + heat * 1.2), COMET.head.fragmentSize, burning ? flicker * (1 + heat * 2) : 0,
      key === "red" ? tmp.fwd.clone() : undefined);
    const cs = S.colors[key];
    const fragAt = (time: number, out: THREE.Vector3) =>
      curve.getPointAt(Math.max(1e-4, Math.min(1, (time - COMET.flight) / F.time)), out);
    const t0 = Math.max(tPrev, COMET.flight), t1 = Math.min(t, COMET.flight + F.time);
    shed(tmp.debt[key], fragAt, t0, t1, 1, { dash: cs, core: cs, dust: cs, gas: cs, shard: cs }, FRAG.rate * (1 + heat * 2), FRAG.size);
    if (heat > 0 && t1 > t0) {
      // the plume: hot smoke and plasma left in the air
      const pk = key === "blue" ? "plumeBlue" : "plumeRed";
      tmp.debt[pk] += (t1 - t0) * 160 * heat;
      while (tmp.debt[pk] >= 1) {
        tmp.debt[pk] -= 1;
        fragAt(t0 + Math.random() * (t1 - t0), tmp.p);
        randDir(tmp.dir).multiplyScalar(rnd(2, 8));
        emit(S, tmp.p, tmp.dir, now, rnd(2, 4.5), pick(S.colors.plume), 0.18, rnd(6, 16), 0.8, 0.1, 4);
      }
    }
    const ts = tSplit - F.time;
    layLines(L, curve, Math.max(u, 1e-4), (x) => COMET.flight + x * F.time, Math.max(0, ts) * COMET.shock.melt);
    // the strike
    const strike = STRIKES[i];
    if (ts < 0) {
      flareGlow.mesh.visible = false;
      strike.age.value = -1;
      return;
    }
    const at = curve.getPointAt(1, tmp.q);
    strike.pos.value.copy(at);
    strike.age.value = ts;
    if (!tmp.struck[key]) {
      tmp.struck[key] = true;
      tmp.n1.subVectors(at, EARTH).normalize();
      // sparks thrown up out of the air, a puff of glowing plasma
      for (let k = 0; k < BURST.strike.sparks; k++) {
        randDir(tmp.dir).addScaledVector(tmp.n1, 1.5).normalize().multiplyScalar(rnd(20, 90));
        emit(S, at, tmp.dir, now, rnd(1, 2.6), pick(S.colors.spark), 2.6, rnd(1.4, 3), 1.1, 1, 0);
      }
      for (let k = 0; k < BURST.strike.puffs; k++) {
        randDir(tmp.dir).multiplyScalar(rnd(4, 20)).addScaledVector(tmp.n1, rnd(4, 14));
        emit(S, at, tmp.dir, now, rnd(2.5, 5), pick(S.colors.plume), 0.25, rnd(20, 44), 0.5, 0, 0);
      }
    }
    // the star flare: blooms in, holds, fades
    const fl = Math.exp((-ts * 3) / COMET.flash.life) * (1 - Math.exp(-ts * 22));
    place(flareGlow, at, 160, COMET.flash.size * (0.75 + 0.5 * (1 - Math.exp(-ts * 2))), fl * COMET.flash.gain);
  };
  frag("blue", 0, S.heads.blue, S.heads.flareBlue);
  frag("red", 1, S.heads.red, S.heads.flareRed);
  flush(S);

  // ---- the window's field answers as the comet goes through it (ring/shieldPass.ts): its cells light
  // as it nears, fire as it goes through, and pulse while the tail follows ----
  const off = tmp.head.z - WINDOW_FIELD.z;
  if (!flown && off > -PASS.comet.feel && off < PASS.comet.feel) {
    if (off > 0) tmp.through.copy(tmp.head);
    const tail = off > 0 ? 0 : 1 + off / PASS.comet.feel;
    nearWindow("comet", tmp.through.x, tmp.through.y, off, tail, fxClock);
    if (!tmp.shieldHit && off < 0) {
      tmp.shieldHit = true;
      hitWindow("comet", tmp.head.x, tmp.head.y, 1, fxClock);
    }
  }
}

export function Comet({ reducedMotion }: { reducedMotion: boolean }) {
  const scene = useMemo(() => buildScene(), []);

  useEffect(
    () => () => {
      for (const h of Object.values(scene.heads)) h.mat.dispose();
      scene.pool.mat.dispose();
      for (const l of Object.values(scene.lines)) {
        l.geo.dispose();
        l.mat.dispose();
      }
      scene.quad.dispose();
      scene.light.dispose();
    },
    [scene],
  );

  // dev: window.__comet() plays it again from the start; ?comet=0 leaves it out
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    Object.assign(window, { __comet: () => (cometClock.start = cometClock.now + 0.3) });
  }, []);

  const tmp = useMemo(() => makeTmp(), []);
  // the frame loop writes into these; held in a ref, as the hooks' own values are read-only
  const live = useRef({ scene, tmp });
  useEffect(() => {
    live.current = { scene, tmp };
  }, [scene, tmp]);

  useFrame((state, delta) => updateComet(live.current.scene, live.current.tmp, state, delta));
  void reducedMotion;

  return (
    <group>
      {Object.entries(scene.heads).map(([k, h]) => (
        <primitive key={k} object={h.mesh} />
      ))}
      {Object.entries(scene.lines).map(([k, l]) => (
        <primitive key={`l${k}`} object={l.mesh} />
      ))}
      <primitive object={scene.pool.sprite} />
      <primitive object={scene.light} />
    </group>
  );
}
