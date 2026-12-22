import * as THREE from "three/webgpu";
import { districts } from "@/content";
import { colors } from "@/styles/tokens";
import { markLoad } from "../load";
import { ATLAS_CELLS, DISTRICT_CELLS } from "./layout";
import { rng, type Rng } from "./rng";

// All city "skins" are drawn procedurally on canvases: no downloads, no licences,
// a few hundred KB of GPU memory, and they stay crisp because they repeat in metres.

/** One facade texture tile covers 40 m x 96 m: 32 x 32 window bays of 1.25 m x 3 m. */
export const FACADE_TILE_W = 40;
export const FACADE_TILE_H = 96;
const FACADE_PX = 1024;
const BAY = FACADE_PX / 32;

/** Sign atlas: 4 x 8 cells of 512 x 256 px. */
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 8;
const CELL_W = 512;
const CELL_H = 256;

/** Floor tile size in metres. */
export const FLOOR_TILE = 8;

export type CityTextures = {
  facades: { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture }[];
  signs: THREE.CanvasTexture;
  floor: { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture };
};

const canvas = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  return { c, ctx };
};

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

const shade = (hex: string, k: number) => {
  const col = new THREE.Color(hex).multiplyScalar(k);
  return `#${col.getHexString()}`;
};

const mix = (a: string, b: string, t: number) =>
  `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;

function toTexture(c: HTMLCanvasElement, repeat: boolean) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- constructed script

/**
 * The ring's own script: each glyph joins nodes on a 3 x 4 grid; glyphs in a word
 * hang from a shared header line.
 */
export function drawGlyph(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, seed: number) {
  const r = rng(seed * 7919 + 13);
  const gx = (i: number) => x + (i / 2) * size * 0.7;
  const gy = (j: number) => y + (j / 3) * size;
  const strokes = r.int(2, 4);
  ctx.beginPath();
  // a spine from the header line
  const spine = r.int(0, 2);
  ctx.moveTo(gx(spine), gy(0));
  ctx.lineTo(gx(spine), gy(r.int(1, 3)));
  for (let k = 0; k < strokes; k++) {
    const i = r.int(0, 2);
    const j = r.int(1, 3);
    const di = r.pick([-1, 0, 1]);
    const dj = r.pick([-1, 0, 1]);
    const i2 = Math.min(2, Math.max(0, i + di));
    const j2 = Math.min(3, Math.max(1, j + dj));
    if (r.chance(0.25)) {
      ctx.moveTo(gx(i) + size * 0.12, gy(j));
      ctx.arc(gx(i), gy(j), size * 0.12, 0, Math.PI * 2);
    } else {
      ctx.moveTo(gx(i), gy(j));
      ctx.lineTo(gx(i2), gy(j2));
    }
  }
  ctx.stroke();
}

export function drawWord(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  count: number,
  seed: number,
) {
  const step = size * 0.95;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x - size * 0.1, y);
  ctx.lineTo(x + count * step - size * 0.2, y);
  ctx.stroke();
  for (let i = 0; i < count; i++) drawGlyph(ctx, x + i * step, y, size, seed * 31 + i);
  return count * step;
}

// ---------------------------------------------------------------- facades

function drawFacade(style: 0 | 1 | 2, seed: number) {
  const r = rng(seed);
  const albedo = canvas(FACADE_PX, FACADE_PX);
  const glow = canvas(FACADE_PX, FACADE_PX);
  const a = albedo.ctx;
  const g = glow.ctx;
  g.fillStyle = "black";
  g.fillRect(0, 0, FACADE_PX, FACADE_PX);

  const base = [colors.ceramic, shade(colors.graphite, 0.9), shade(colors.graphite, 1.25)][style];
  a.fillStyle = base;
  a.fillRect(0, 0, FACADE_PX, FACADE_PX);

  const warm = [colors.sodiumAmber, colors.ceramic, mix(colors.ceramic, colors.sodiumAmber, 0.45)];
  const cool = [colors.ionCyan, mix(colors.ionCyan, colors.ceramic, 0.5)];

  // Most windows glow dim; a few rooms are bright. Blinds and silhouettes break up
  // each pane so close-ups read as rooms, not flat tiles.
  const level = () => (r.chance(0.1) ? r.range(0.75, 1) : 0.1 + Math.pow(r.next(), 2.2) * 0.5);
  const pane = (x: number, y: number, w: number, h: number, color: string) => {
    const alpha = level();
    g.fillStyle = rgba(color, alpha);
    g.fillRect(x, y, w, h);
    if (r.chance(0.55)) {
      // blinds
      g.fillStyle = "rgba(0, 0, 0, 0.45)";
      const drop = r.range(0.15, 0.7) * h;
      for (let k = y; k < y + drop; k += 3) g.fillRect(x, k, w, 1.5);
    }
    if (r.chance(0.18)) {
      // a figure or plant against the light
      g.fillStyle = "rgba(0, 0, 0, 0.7)";
      const sx = x + r.range(0.1, 0.6) * w;
      g.fillRect(sx, y + h * 0.45, w * 0.22, h * 0.55);
    }
  };

  for (let row = 0; row < 32; row++) {
    const floorLit = r.chance(style === 1 ? 0.08 : 0.04); // whole floors switched on
    for (let col = 0; col < 32; col++) {
      const x = col * BAY;
      const y = row * BAY;

      if (style === 0) {
        // ceramic panels with recessed windows
        a.fillStyle = shade(colors.ceramic, r.range(0.8, 0.95));
        a.fillRect(x + 1, y + 1, BAY - 2, BAY - 2);
        a.fillStyle = shade(colors.graphite, 1.5);
        a.fillRect(x + 7, y + 6, BAY - 14, BAY - 12);
        if (floorLit || r.chance(0.32)) pane(x + 7, y + 6, BAY - 14, BAY - 12, r.pick(warm));
      } else if (style === 1) {
        // dark glass curtain wall with mullions
        a.fillStyle = shade(colors.graphite, r.range(0.7, 1.05));
        a.fillRect(x + 2, y + 3, BAY - 4, BAY - 6);
        if (floorLit || r.chance(0.4)) {
          pane(x + 3, y + 4, BAY - 6, BAY - 8, r.chance(0.82) ? r.pick(warm) : r.pick(cool));
        }
      } else {
        // industrial ribs, few small portholes
        a.fillStyle = shade(colors.graphite, r.range(1.1, 1.5));
        a.fillRect(x, y, BAY - 4, BAY);
        if (r.chance(0.1)) pane(x + 8, y + 10, BAY - 20, 7, r.pick(warm));
      }
    }
    // floor slab
    a.fillStyle = shade(colors.graphite, 0.6);
    a.fillRect(0, row * BAY, FACADE_PX, 2);
    // light ribbons between floors
    if (style !== 2 && row % 8 === 7) {
      g.fillStyle = rgba(style === 0 ? colors.ionCyan : colors.sodiumAmber, 0.85);
      g.fillRect(0, row * BAY + BAY - 3, FACADE_PX, 2);
    }
  }

  if (style === 2) {
    // vertical light strips and hazard bands
    for (let col = 0; col < 32; col++) {
      if (r.chance(0.22)) {
        g.fillStyle = rgba(r.chance(0.6) ? colors.ionCyan : colors.sodiumAmber, 0.95);
        g.fillRect(col * BAY + BAY - 5, 0, 3, FACADE_PX);
      }
    }
    for (let k = 0; k < 3; k++) {
      const y = r.int(2, 29) * BAY;
      a.save();
      a.beginPath();
      a.rect(0, y, FACADE_PX, 14);
      a.clip();
      for (let x = -40; x < FACADE_PX + 40; x += 28) {
        a.fillStyle = colors.sodiumAmber;
        a.beginPath();
        a.moveTo(x, y + 14);
        a.lineTo(x + 14, y);
        a.lineTo(x + 28, y);
        a.lineTo(x + 14, y + 14);
        a.fill();
      }
      a.restore();
    }
  }

  // Bottom-left bay is the roof swatch (roof UVs point here): dark, unlit.
  a.fillStyle = shade(colors.graphite, 1.1);
  a.fillRect(0, FACADE_PX - BAY, BAY, BAY);
  g.fillStyle = "black";
  g.fillRect(0, FACADE_PX - BAY, BAY, BAY);

  return { map: toTexture(albedo.c, true), emissive: toTexture(glow.c, true) };
}

// ---------------------------------------------------------------- signs

type Painter = (ctx: CanvasRenderingContext2D, color: string, r: Rng, i: number) => void;

const W = CELL_W;
const H = CELL_H;

function frame(ctx: CanvasRenderingContext2D, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  const k = 26;
  for (const [x, y, dx, dy] of [
    [10, 10, 1, 1],
    [W - 10, 10, -1, 1],
    [10, H - 10, 1, -1],
    [W - 10, H - 10, -1, -1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(x + dx * k, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * k);
    ctx.stroke();
  }
}

function mono(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number) {
  ctx.font = `500 ${size}px "JetBrains Mono", monospace`;
  ctx.fillText(text, x, y);
}

function fitText(ctx: CanvasRenderingContext2D, text: string, family: string, weight: number, maxW: number, start: number) {
  let size = start;
  do {
    ctx.font = `${weight} ${size}px ${family}`;
    size -= 4;
  } while (ctx.measureText(text).width > maxW && size > 20);
  return size + 4;
}

const painters: Painter[] = [
  // waveform readout
  (ctx, color, r, i) => {
    ctx.lineWidth = 4;
    ctx.beginPath();
    const f1 = r.range(2, 5);
    const f2 = r.range(7, 13);
    for (let x = 30; x <= W - 30; x += 3) {
      const t = (x - 30) / (W - 60);
      const env = Math.sin(t * Math.PI);
      const y = H * 0.48 + env * (Math.sin(t * Math.PI * 2 * f1) * 46 + Math.sin(t * Math.PI * 2 * f2) * 16);
      if (x === 30) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    mono(ctx, `RES-${String(i).padStart(2, "0")}`, 30, 46, 26);
    mono(ctx, `${r.int(84, 128)} BPM`, W - 170, H - 26, 26);
  },
  // EQ bars
  (ctx, color, r) => {
    const n = 18;
    const bw = (W - 80) / n;
    for (let k = 0; k < n; k++) {
      const hgt = r.range(0.15, 1) * (H - 90);
      ctx.fillRect(40 + k * bw, H - 40 - hgt, bw - 8, hgt);
    }
    mono(ctx, "LAYER / BASS", 40, 44, 24);
  },
  // headline in the ring's script + English line
  (ctx, color, r, i) => {
    ctx.lineWidth = 7;
    drawWord(ctx, 40, 50, 92, r.int(3, 4), i);
    mono(ctx, r.pick(["ALL DECKS", "LOOP LINE", "SKY LANE 2", "HARMONY", "NIGHT SHIFT"]), 40, H - 34, 30);
  },
  // wayfinding arrow
  (ctx, color, r) => {
    ctx.beginPath();
    ctx.moveTo(60, H / 2);
    ctx.lineTo(130, H / 2 - 60);
    ctx.lineTo(130, H / 2 - 24);
    ctx.lineTo(200, H / 2 - 24);
    ctx.lineTo(200, H / 2 + 24);
    ctx.lineTo(130, H / 2 + 24);
    ctx.lineTo(130, H / 2 + 60);
    ctx.closePath();
    if (r.chance(0.5)) {
      ctx.save();
      ctx.translate(W / 2 - 120, 0);
      ctx.scale(-1, 1);
      ctx.translate(-260, 0);
      ctx.fill();
      ctx.restore();
    } else ctx.fill();
    const d = r.int(1, 10);
    ctx.font = `800 64px Syne, sans-serif`;
    ctx.fillText(String(d).padStart(2, "0"), 250, H / 2 + 22);
    mono(ctx, r.pick(["LOOP LINE", "STATION", "DOCK", "CORE"]), 250, H / 2 + 70, 26);
  },
  // hazard band
  (ctx, color, r) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(20, 20, W - 40, 70);
    ctx.clip();
    for (let x = 0; x < W; x += 56) {
      ctx.beginPath();
      ctx.moveTo(x, 90);
      ctx.lineTo(x + 28, 20);
      ctx.lineTo(x + 56, 20);
      ctx.lineTo(x + 28, 90);
      ctx.fill();
    }
    ctx.restore();
    mono(ctx, r.pick(["CLEARANCE 40 M", "SHUTTER BAY", "NO PROBES", "ZERO-G HALL"]), 24, 150, 34);
    mono(ctx, `SEG ${r.int(100, 999)}`, 24, 205, 26);
  },
  // big sector number
  (ctx, color, r) => {
    ctx.font = `800 170px Syne, sans-serif`;
    ctx.fillText(String(r.int(1, 99)).padStart(2, "0"), 30, H - 50);
    mono(ctx, "SECTOR", 330, 80, 28);
    ctx.lineWidth = 5;
    drawWord(ctx, 330, 130, 44, 3, r.int(1, 999));
  },
  // ring map
  (ctx, color, r) => {
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(128, H / 2, 90, 0, Math.PI * 2);
    ctx.stroke();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(128 + Math.cos(a) * 90, H / 2 + Math.sin(a) * 90, k === r.int(0, 9) ? 12 : 6, 0, Math.PI * 2);
      ctx.fill();
    }
    mono(ctx, "RESONANCE", 260, H / 2 - 10, 34);
    mono(ctx, "RING MAP", 260, H / 2 + 34, 26);
  },
  // barcode / serial
  (ctx, color, r) => {
    let x = 30;
    while (x < W - 30) {
      const w = r.int(2, 9);
      if (r.chance(0.6)) ctx.fillRect(x, 30, w, 140);
      x += w + r.int(2, 6);
    }
    mono(ctx, `MK-${r.int(1, 10)}  ${r.int(1000, 9999)}-${r.int(10, 99)}`, 30, 220, 30);
  },
  // data table
  (ctx, color, r) => {
    mono(ctx, "QUEUE / AGENT", 30, 44, 26);
    for (let k = 0; k < 5; k++) {
      const y = 86 + k * 34;
      mono(ctx, `L${k + 1}`, 30, y, 24);
      ctx.fillRect(90, y - 16, r.range(60, 360), 14);
    }
  },
];

const SIGN_COLORS = [colors.ionCyan, colors.sodiumAmber, colors.pulseMagenta, colors.ceramic, colors.ionCyan];

function drawDistrictBoard(ctx: CanvasRenderingContext2D, i: number) {
  const d = districts[i];
  const color = d.id === "resonance-core" ? colors.signalOrange : d.id === "assembly-district" ? colors.sodiumAmber : colors.ionCyan;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  frame(ctx, color);
  mono(ctx, `${String(i + 1).padStart(2, "0")} / DISTRICT`, 34, 58, 24);
  const size = fitText(ctx, d.name.toUpperCase(), "Syne, sans-serif", 800, W - 68, 70);
  ctx.font = `800 ${size}px Syne, sans-serif`;
  ctx.fillText(d.name.toUpperCase(), 34, 140);
  ctx.lineWidth = 5;
  const wordW = drawWord(ctx, 36, 172, 40, 4, i + 101);
  mono(ctx, d.holds.toUpperCase(), 36 + wordW + 20, 208, 22);
}

function drawSignAtlas() {
  const { c, ctx } = canvas(CELL_W * ATLAS_COLS, CELL_H * ATLAS_ROWS);
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, c.width, c.height);
  const r = rng(4242);

  for (let i = 0; i < ATLAS_CELLS; i++) {
    const col = i % ATLAS_COLS;
    const row = Math.floor(i / ATLAS_COLS);
    ctx.save();
    ctx.translate(col * CELL_W, row * CELL_H);
    ctx.beginPath();
    ctx.rect(0, 0, CELL_W, CELL_H);
    ctx.clip();
    if (i < DISTRICT_CELLS) {
      drawDistrictBoard(ctx, i);
    } else {
      const color = SIGN_COLORS[i % SIGN_COLORS.length];
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      if (r.chance(0.5)) frame(ctx, rgba(color, 0.7));
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      painters[(i - DISTRICT_CELLS) % painters.length](ctx, color, r, i);
    }
    ctx.restore();
  }
  const t = toTexture(c, false);
  t.generateMipmaps = true;
  return t;
}

export function atlasUV(cell: number) {
  const col = cell % ATLAS_COLS;
  const row = Math.floor(cell / ATLAS_COLS);
  const pad = 2 / (CELL_W * ATLAS_COLS);
  const padV = 2 / (CELL_H * ATLAS_ROWS);
  return {
    u0: col / ATLAS_COLS + pad,
    u1: (col + 1) / ATLAS_COLS - pad,
    v0: 1 - (row + 1) / ATLAS_ROWS + padV,
    v1: 1 - row / ATLAS_ROWS - padV,
  };
}

// ---------------------------------------------------------------- floor

function drawFloor() {
  const px = 512;
  const albedo = canvas(px, px);
  const glow = canvas(px, px);
  const a = albedo.ctx;
  const g = glow.ctx;
  const r = rng(99);
  a.fillStyle = shade(colors.graphite, 0.75);
  a.fillRect(0, 0, px, px);
  g.fillStyle = "black";
  g.fillRect(0, 0, px, px);
  const n = 4; // 2 m panels
  const p = px / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      a.fillStyle = shade(colors.graphite, r.range(0.72, 1.05));
      a.fillRect(i * p + 2, j * p + 2, p - 4, p - 4);
    }
  }
  // seam light studs
  g.fillStyle = rgba(colors.ionCyan, 0.8);
  for (let i = 0; i < n; i++) g.fillRect(i * p - 3, -3, 6, 6);
  return { map: toTexture(albedo.c, true), emissive: toTexture(glow.c, true) };
}

// ---------------------------------------------------------------- entry

let pending: Promise<CityTextures> | null = null;

/** Builds every city texture once, after the display fonts are ready. */
export function loadCityTextures() {
  pending ??= (async () => {
    await Promise.all([
      document.fonts.load('800 64px "Syne"'),
      document.fonts.load('500 24px "JetBrains Mono"'),
    ]).catch(() => {});
    const textures = {
      facades: [drawFacade(0, 11), drawFacade(1, 23), drawFacade(2, 37)],
      signs: drawSignAtlas(),
      floor: drawFloor(),
    };
    markLoad("textures");
    return textures;
  })();
  return pending;
}
