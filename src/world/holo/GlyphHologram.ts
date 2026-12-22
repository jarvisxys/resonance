import * as THREE from "three/webgpu";
import {
  abs, attribute, clamp, float, floor, fract, hash, max, mix, mod, positionGeometry, sin, smoothstep, step, texture, time,
  uniform, uv, vec2, vec3,
} from "three/tsl";
import { rng } from "../ring/rng";
import { drawGlyph } from "../ring/textures";

// RESONANCE's holograms (idea #15): a picture drawn on a canvas is sampled into a field
// of tiny glyphs from the ring's own script, like the ASCII and point-cloud figures in
// the references. Up close you see the glyphs flicker and change; from a distance they
// read as letters (or a figure). They stream up out of a projector to build the picture,
// with a scanline sweeping up through it, a little flicker and the odd glitch slice.
// Reusable: give it any layout (text now, the Aditya host and Probe ads later).

export type HoloLayout = {
  /** Size of the picture in metres. */
  width: number;
  height: number;
  /** Metres between glyph cells: smaller = finer and more glyphs. */
  spacing: number;
  /** Draws the picture in white on black; the canvas is width*pxPerM x height*pxPerM. */
  draw: (ctx: CanvasRenderingContext2D, pxPerM: number) => void;
};

export type HoloStyle = {
  color: THREE.ColorRepresentation;
  /** Overall brightness (bloom picks up anything over ~0.85). */
  intensity: number;
  /** Extra glyph layers behind and in front, for depth: count and spread (m). */
  depthLayers: number;
  depth: number;
  /** Where the glyphs stream up from, in the hologram's own frame (x right, y up, z out). */
  emitter: THREE.Vector3;
  /** Share of glyphs that keep changing. */
  cycling: number;
  reducedMotion: boolean;
};

let fonts: Promise<unknown> | null = null;
/** Resolves once the display fonts can be drawn on a canvas (layouts use them). */
export const holoFonts = () =>
  (fonts ??= Promise.all([
    document.fonts.load('800 64px "Syne"'),
    document.fonts.load('600 24px "JetBrains Mono"'),
  ]).catch(() => {}));

/** Canvas resolution used to sample the layout. */
const PX_PER_M = 24;
/** The glyph atlas: 8 x 8 glyphs. */
const ATLAS = 8;
const GLYPH_PX = 64;
/** Reveal: how long one glyph's flight is, as a share of the whole build. */
const FLY = 0.45;

let atlas: THREE.CanvasTexture | null = null;
function glyphAtlas() {
  if (atlas) return atlas;
  const c = document.createElement("canvas");
  c.width = c.height = ATLAS * GLYPH_PX;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = "white";
  ctx.lineWidth = 7; // bold strokes, so glyphs still add up to letters from afar
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 0; i < ATLAS * ATLAS; i++) {
    const x = (i % ATLAS) * GLYPH_PX;
    const y = Math.floor(i / ATLAS) * GLYPH_PX;
    // a header bar, then the glyph hanging from it, like the signs' script
    ctx.beginPath();
    ctx.moveTo(x + 10, y + 12);
    ctx.lineTo(x + GLYPH_PX - 10, y + 12);
    ctx.stroke();
    drawGlyph(ctx, x + 12, y + 12, 44, 900 + i);
  }
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.NoColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}

/** Samples the layout into glyph cells: local position (x, y, z) and data (seed, brightness, glyph, layer). */
function sample(layout: HoloLayout, style: HoloStyle) {
  const c = document.createElement("canvas");
  c.width = Math.round(layout.width * PX_PER_M);
  c.height = Math.round(layout.height * PX_PER_M);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = ctx.strokeStyle = "white";
  layout.draw(ctx, PX_PER_M);
  const px = ctx.getImageData(0, 0, c.width, c.height).data;

  const r = rng(4711);
  const pos: number[] = [];
  const data: number[] = [];
  const nx = Math.floor(layout.width / layout.spacing);
  const ny = Math.floor(layout.height / layout.spacing);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const mx = (i + 0.5) * layout.spacing;
      const my = (j + 0.5) * layout.spacing;
      const v = px[(Math.floor(my * PX_PER_M) * c.width + Math.floor(mx * PX_PER_M)) * 4] / 255;
      if (v < 0.3) continue;
      const x = mx - layout.width / 2;
      const y = layout.height - my; // canvas y runs down
      pos.push(x, y, 0);
      data.push(r.next(), v, r.int(0, ATLAS * ATLAS - 1), 0);
      for (let k = 0; k < style.depthLayers; k++) {
        if (!r.chance(0.55)) continue;
        pos.push(x + r.range(-0.05, 0.05), y + r.range(-0.05, 0.05), r.range(-style.depth, style.depth));
        data.push(r.next(), v * r.range(0.4, 0.75), r.int(0, ATLAS * ATLAS - 1), 1);
      }
    }
  }
  return { pos: new Float32Array(pos), data: new Float32Array(data), count: pos.length / 3 };
}

export class GlyphHologram {
  readonly mesh: THREE.Mesh;
  /** 0..1: the build, glyphs streaming up from the emitter into place. */
  readonly reveal = uniform(0);
  /** Overall brightness multiplier (fade the whole thing in or out). */
  readonly level = uniform(1);
  readonly count: number;

  constructor(layout: HoloLayout, style: HoloStyle) {
    const { pos, data, count } = sample(layout, style);
    this.count = count;

    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    geo.index = quad.index;
    geo.setAttribute("position", quad.getAttribute("position"));
    geo.setAttribute("uv", quad.getAttribute("uv"));
    geo.setAttribute("hpos", new THREE.InstancedBufferAttribute(pos, 3));
    geo.setAttribute("hdata", new THREE.InstancedBufferAttribute(data, 4));
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, layout.height / 2, 0), Math.hypot(layout.width, layout.height));

    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const still = style.reducedMotion;
    const t = still ? float(0) : time;
    const target = attribute("hpos", "vec3");
    const d = attribute("hdata", "vec4");
    const seed = d.x;
    const bright = d.y;
    const layer = d.w;
    const y01 = target.y.div(layout.height);

    // ---- the build: each glyph flies up from the emitter, bottom rows first ----
    const delay = y01.mul(0.7).add(seed.mul(0.3)).mul(1 - FLY);
    const k = clamp(this.reveal.sub(delay).div(FLY), 0, 1);
    const e = k.mul(k).mul(float(3).sub(k.mul(2)));
    const spread = vec3(hash(seed.mul(17.1)).sub(0.5), 0, hash(seed.mul(29.3)).sub(0.5)).mul(1.4);
    const start = vec3(style.emitter.x, style.emitter.y, style.emitter.z).add(spread);
    const flying = mix(start, target, e);

    // ---- glitch: now and then, a few horizontal slices jump sideways ----
    const burst = still ? float(0) : step(0.86, hash(floor(t.mul(1.7))));
    const slice = floor(target.y.div(1.3));
    const jump = step(0.72, hash(slice.add(floor(t.mul(11)).mul(7.31)))).mul(burst);
    const shift = hash(slice.mul(3.7).add(floor(t.mul(11)))).sub(0.5).mul(2.2).mul(jump);

    const size = float(layout.spacing * 0.92).mul(mix(0.35, 1, e));
    m.positionNode = flying.add(vec3(shift, 0, 0)).add(positionGeometry.mul(size));

    // ---- the glyph in this cell: some keep changing, like a live readout ----
    const cycles = step(seed, style.cycling);
    const glyph = mod(d.z.add(floor(t.mul(seed.mul(6).add(3))).mul(cycles)), ATLAS * ATLAS);
    const cell = vec2(mod(glyph, ATLAS), floor(glyph.div(ATLAS)));
    const auv = vec2(cell.x.add(uv().x), float(ATLAS - 1).sub(cell.y).add(uv().y)).div(ATLAS);
    const mask = texture(glyphAtlas(), auv).r;

    // ---- light: scanline sweeping up, flicker, brighter while in flight ----
    const scan = smoothstep(0.05, 0, abs(fract(t.mul(0.11)).mul(1.3).sub(0.15).sub(y01))).mul(1.6);
    const flicker = sin(t.mul(13).add(seed.mul(40))).mul(0.12).add(0.88).mul(sin(t.mul(2.3)).mul(0.05).add(0.95));
    const inFlight = float(1).sub(e).mul(step(0.001, k)).mul(1.5);
    const layerDim = mix(float(1), float(0.5), layer);
    const glow = bright.mul(layerDim).mul(flicker).mul(float(1).add(scan).add(inFlight)).mul(step(0.001, k));
    const color = new THREE.Color(style.color);
    m.colorNode = vec3(color.r, color.g, color.b).mul(mask.mul(glow).mul(style.intensity).mul(this.level).mul(max(e, 0.25)));

    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.renderOrder = 4;
    this.mesh.frustumCulled = false;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
