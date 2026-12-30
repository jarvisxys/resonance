import * as THREE from "three/webgpu";
import { abs, float, fract, fwidth, max, min, mix, smoothstep, texture, uv, vec2, vec3 } from "three/tsl";
import { colors } from "@/styles/tokens";
import { CIRCUMFERENCE, HALF_WIDTH, STREET } from "../ring/geometry";
import type { Layout } from "../ring/layout";
import { rng } from "../ring/rng";
import { ATLAS_COLS, ATLAS_ROWS, FLOOR_TILE, type CityTextures } from "../ring/textures";
import { roadEnergy } from "./roadEnergy";
import { makeMirror } from "./mirror";

// The wet street (phase 3, refs: rain-soaked Tokyo streets, the SMSY mirror floor).
//   puddles    low-frequency noise picks out standing water; it is dark, mirror-smooth and
//              fully reflective (SSR, see Effects.tsx); the rest is damp, rough concrete
//              that only shows a faint blurred sheen
//   light      every sign and shop front throws a soft pool of its own colour onto the
//              street (painted once into a lightmap from the real layout and sign colours),
//              so the reflections have coloured light around them, as in the refs
// The floor's UVs are (s, z) / FLOOR_TILE (ring/Surface.tsx), so metres come straight out.

export const FLOOR_LOOK = {
  /** the glass road (phase 3 step 2, ref: the SMSY mirror floor): black glass, the boulevard
   *  a near mirror, the rest a touch softer with a quiet tile grid; the energy lines run
   *  under it (roadEnergy.ts). Overrides `wet`. Off for now (2026-12-27): the screen-space
   *  reflections smeared round the Probe; Aditya will revisit the glass and energy lines later. */
  glass: false,
  glassColor: "#030406",
  /** roughness: boulevard, the rest, the tile seams */
  glassRough: [0.035, 0.11, 0.32] as const,
  /** reflectivity (SSR weight): boulevard, the rest, the seams */
  glassReflect: [0.92, 0.7, 0.25] as const,
  /** tile size (m) off the boulevard, and seam width (m) */
  glassTile: 2.4,
  glassSeam: 0.03,
  /** the light pools on glass (they also show in its reflections, so a little less) */
  glassPools: 0.75,
  /** standing water + mirror reflections: off for now (it did not yet read like the refs);
   *  the work stays here for a later pass of phase 3. Off = dry stone with the light pools. */
  wet: false,
  /** puddle noise: two tile sizes (m) blended so the pattern never visibly repeats, and
   *  the noise band that becomes standing water */
  puddleTiles: [96, 37] as const,
  puddleCut: [0.53, 0.63] as const,
  /** extra puddling along the boulevard and its kerbs */
  streetBias: 0.045,
  roughDry: [0.55, 0.78] as const,
  roughWet: 0.05,
  /** metalness = reflectivity for the SSR pass: dry sheen .. puddle */
  reflectDry: 0.14,
  reflectWet: 1,
  /** albedo darkening where wet */
  wetDarken: 0.42,
  /** light pools: overall strength, and the lightmap's size in px (s, z) */
  pools: 1.6,
  /** the broad wash a wall of lit windows throws across the street */
  facadeWash: 0.2,
  mapW: 4096,
  mapH: 256,
};

/** Average glow colour of each sign atlas cell, measured from the atlas canvas. */
function cellColors(signs: THREE.CanvasTexture) {
  const img = signs.image as HTMLCanvasElement;
  const ctx = img.getContext("2d")!;
  const cw = Math.floor(img.width / ATLAS_COLS);
  const ch = Math.floor(img.height / ATLAS_ROWS);
  const d = ctx.getImageData(0, 0, img.width, img.height).data; // one readback for all cells
  const out: THREE.Color[] = [];
  for (let i = 0; i < ATLAS_COLS * ATLAS_ROWS; i++) {
    const x0 = (i % ATLAS_COLS) * cw;
    const y0 = Math.floor(i / ATLAS_COLS) * ch;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let y = y0; y < y0 + ch; y += 2) {
      for (let x = x0; x < x0 + cw; x += 2) {
        const k = (y * img.width + x) * 4;
        r += d[k];
        g += d[k + 1];
        b += d[k + 2];
      }
    }
    const c = new THREE.Color(r, g, b);
    const m = Math.max(c.r, c.g, c.b) || 1;
    // keep the hue, normalise the brightness: the pool's strength comes from the sign's size
    out.push(c.multiplyScalar(1 / m));
  }
  return out;
}

/** Paints the street's light pools into an (s, z) lightmap. */
function drawPools(layout: Layout, signs: THREE.CanvasTexture) {
  const W = FLOOR_LOOK.mapW;
  const H = FLOOR_LOOK.mapH;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = "lighter";
  const px = (s: number) => (s / CIRCUMFERENCE) * W;
  const pz = (z: number) => ((z + HALF_WIDTH) / (2 * HALF_WIDTH)) * H;
  const mPerPxS = CIRCUMFERENCE / W;
  const mPerPxZ = (2 * HALF_WIDTH) / H;

  /** a soft elliptical pool, drawn twice near the seam so it wraps */
  const pool = (s: number, z: number, rs: number, rz: number, col: THREE.Color, a: number) => {
    for (const off of [0, -CIRCUMFERENCE, CIRCUMFERENCE]) {
      const x = px(s + off);
      if (x < -rs / mPerPxS - 2 || x > W + rs / mPerPxS + 2) continue;
      ctx.save();
      ctx.translate(x, pz(z));
      ctx.scale(rs / mPerPxS, rz / mPerPxZ);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      const rgb = `${Math.round(col.r * 255)}, ${Math.round(col.g * 255)}, ${Math.round(col.b * 255)}`;
      g.addColorStop(0, `rgba(${rgb}, ${a})`);
      g.addColorStop(0.45, `rgba(${rgb}, ${a * 0.45})`);
      g.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  const cells = cellColors(signs);
  for (const sg of layout.signs) {
    const col = cells[sg.cell] ?? new THREE.Color(colors.ionCyan);
    // low, big signs light the street hardest; high ones only wash it faintly
    const fall = 1 / (1 + (sg.h / 20) ** 2);
    const size = Math.min(1, (sg.w * sg.hgt) / 12);
    const a = Math.min(0.9, 0.3 + 0.8 * size) * fall * (sg.holo ? 0.8 : 1);
    if (sg.axis === "s") {
      // a facade sign throws its light out into the street in front of it: a bright core
      // close to the wall and a wide faint spill that reaches across the boulevard
      const out = Math.min(18, 4 + sg.h * 0.45);
      pool(sg.s, sg.z + sg.facing * out * 0.45, sg.w * 0.6 + 1.5, out * 0.55, col, a);
      pool(sg.s, sg.z + sg.facing * out * 0.8, sg.w * 1.1 + sg.h * 0.4, out * 1.1, col, a * 0.35);
    } else {
      pool(sg.s, sg.z, 2.5 + sg.h * 0.3, sg.w * 0.7 + sg.h * 0.35, col, a);
    }
  }

  // front rows: the lit windows wash the street broadly, and the ground floor leaks
  // lobby light in pools along the shop fronts
  const warm = new THREE.Color("#ffb877");
  const cool = new THREE.Color("#9fe8ff");
  const glass = new THREE.Color("#7fb8d8");
  const amber = new THREE.Color("#e9a868");
  for (const b of layout.buildings) {
    const near = Math.abs(b.z) - b.lz / 2;
    if (near > STREET + 4) continue;
    const face = Math.sign(b.z) * near;
    const reach = Math.min(16, 5 + b.h * 0.25);
    pool(b.s, face - Math.sign(b.z) * reach * 0.5, b.ls * 0.62, reach, b.style === 1 ? glass : amber, FLOOR_LOOK.facadeWash);
    const col = (Math.round(b.s * 13.7) & 1) === 0 ? warm : cool;
    const n = Math.max(1, Math.round(b.ls / 6));
    for (let i = 0; i < n; i++) {
      const s = b.s - b.ls / 2 + ((i + 0.5) * b.ls) / n;
      pool(s, face - Math.sign(b.z) * 1.6, 3.2, 2.6, col, 0.16 + 0.1 * ((i * 7 + Math.round(b.s)) % 3 === 0 ? 1 : 0));
    }
  }

  // the boulevard's cyan edge lines glow on the wet stone either side
  const edge = new THREE.Color(colors.ionCyan);
  ctx.globalAlpha = 1;
  for (const z of [STREET, -STREET]) {
    const g = ctx.createLinearGradient(0, pz(z - 1.6), 0, pz(z + 1.6));
    const rgb = `${Math.round(edge.r * 255)}, ${Math.round(edge.g * 255)}, ${Math.round(edge.b * 255)}`;
    g.addColorStop(0, `rgba(${rgb}, 0)`);
    g.addColorStop(0.5, `rgba(${rgb}, 0.22)`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, pz(z - 1.6), W, pz(z + 1.6) - pz(z - 1.6));
  }

  if (process.env.NODE_ENV !== "production") Object.assign(window, { __pools: c });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}

/**
 * A small tiling noise texture, baked once, so the floor costs a few texture reads instead
 * of per-pixel noise: R broad fBm (puddles), G fine fBm (ragged edges), B medium fBm (how
 * rough the dry stone is). Value noise on a wrapping lattice, so every channel tiles.
 */
function bakeNoise(size = 256) {
  const r = rng(2026);
  const lattice = (n: number) => Array.from({ length: n * n }, () => r.next());
  const fbm = (base: number, octaves: number) => {
    const layers = Array.from({ length: octaves }, (_, o) => ({ n: base << o, v: lattice(base << o) }));
    const out = new Float32Array(size * size);
    const sm = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let v = 0;
        let amp = 0.5;
        let norm = 0;
        for (const { n, v: L } of layers) {
          const fx = (x / size) * n;
          const fy = (y / size) * n;
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const tx = sm(fx - x0);
          const ty = sm(fy - y0);
          const at = (i: number, j: number) => L[((j % n) * n + (i % n)) >>> 0];
          const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
          const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
          v += (a + (b - a) * ty) * amp;
          norm += amp;
          amp *= 0.5;
        }
        out[y * size + x] = v / norm;
      }
    }
    return out;
  };
  const R = fbm(4, 4);
  const G = fbm(16, 3);
  const B = fbm(8, 3);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = R[i] * 255;
    data[i * 4 + 1] = G[i] * 255;
    data[i * 4 + 2] = B[i] * 255;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** The wet floor material. */
export function makeFloorMaterial(tex: CityTextures, layout: Layout) {
  const F = FLOOR_LOOK;
  const poolsTex = drawPools(layout, tex.signs);
  const m = new THREE.MeshStandardNodeMaterial();

  const noise = bakeNoise();
  const sz = uv().mul(FLOOR_TILE); // (s, z) in metres
  // standing water: broad shapes at two unrelated scales, ragged edges
  const broad = texture(noise, sz.div(F.puddleTiles[0])).r.mul(0.62).add(texture(noise, sz.div(F.puddleTiles[1]).add(0.37)).r.mul(0.38));
  const fine = texture(noise, sz.div(9)).g.sub(0.5);
  const street = smoothstep(STREET + 3, STREET - 1, sz.y.abs()).mul(F.streetBias);
  const wet = (F.wet ? smoothstep(F.puddleCut[0], F.puddleCut[1], broad.add(fine.mul(0.08)).add(street)) : float(0)).toVar();

  const dryRough = mix(F.roughDry[0], F.roughDry[1], texture(noise, sz.div(23).add(0.71)).b);
  const rough = mix(dryRough, float(F.roughWet), wet).toVar();

  const albedo = texture(tex.floor.map).rgb;
  m.colorNode = albedo.mul(mix(float(1), float(F.wetDarken), wet));
  m.roughnessNode = rough;
  // metalness doubles as reflectivity for the SSR pass (Effects.tsx reads metalness, roughness):
  // a puddle is a black mirror, damp stone only sheens
  m.metalnessNode = F.wet ? mix(float(F.reflectDry), float(F.reflectWet), wet) : float(0);

  // seam studs, plus the light pools (metres -> lightmap uv)
  const poolUv = vec2(sz.x.div(CIRCUMFERENCE), sz.y.add(HALF_WIDTH).div(2 * HALF_WIDTH));
  const pools = texture(poolsTex, poolUv).rgb.mul(F.pools);
  m.emissiveNode = texture(tex.floor.emissive).rgb.mul(1.4).add(pools.mul(mix(float(1), float(0.7), wet)));

  if (F.glass) {
    // the boulevard (|z| < STREET) is one polished sheet; elsewhere glass tiles with fine seams
    const road = smoothstep(STREET + 0.4, STREET - 0.2, abs(sz.y));
    const cell = fract(sz.div(F.glassTile));
    const edge = min(min(cell.x, cell.oneMinus().x), min(cell.y, cell.oneMinus().y)).mul(F.glassTile);
    const aa = max(fwidth(edge), 0.002);
    const seam = smoothstep(aa.add(F.glassSeam), aa.negate().add(F.glassSeam), edge).mul(road.oneMinus());
    const glassCol = vec3(...new THREE.Color(F.glassColor).toArray());
    m.colorNode = mix(glassCol, glassCol.mul(2.2), seam);
    m.roughnessNode = mix(mix(float(F.glassRough[1]), float(F.glassRough[0]), road), float(F.glassRough[2]), seam);
    m.metalnessNode = mix(mix(float(F.glassReflect[1]), float(F.glassReflect[0]), road), float(F.glassReflect[2]), seam);
    m.emissiveNode = pools.mul(F.glassPools).add(roadEnergy(sz));
  }

  // dev-only views for tuning: ?look=wet (puddle mask) or ?look=pools (the lightmap alone)
  const debug = process.env.NODE_ENV !== "production" ? new URLSearchParams(window.location.search).get("look") : null;
  if (debug === "wet" || debug === "pools") {
    m.colorNode = vec3(0);
    m.emissiveNode = debug === "wet" ? vec3(wet) : pools;
  }


  // the mirror floor (look/mirror.ts): the same floor with the city's mirror image over it,
  // for the tiers that draw the mirror (ring/Surface.tsx picks the material)
  const mirror = makeMirror(noise, sz);
  const mm = new THREE.MeshStandardNodeMaterial();
  mm.copy(m);
  mm.emissiveNode = (m.emissiveNode as THREE.Node<"vec3">).add(mirror.node);

  return {
    material: m,
    mirrorMaterial: mm,
    mirror,
    dispose() {
      poolsTex.dispose();
      noise.dispose();
      m.dispose();
      mm.dispose();
      mirror.dispose();
    },
  };
}
