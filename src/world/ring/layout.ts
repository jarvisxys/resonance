import { districts } from "@/content";
import { LANDMARKS } from "../districts/landmarks";
import { kitFootprints } from "../kit/kit";
import { footprint } from "../districts/parts";
import { STATION_CLEAR, lineColliders } from "../maglev/structure";
import { CIRCUMFERENCE, HALF_WIDTH, STREET, deltaS, wrapS } from "./geometry";
import { rng } from "./rng";

// Procedural city on the ring's inside surface, in unrolled (s, z, h) coordinates.
// Deterministic: the same seed always builds the same city.

export const DISTRICT_LEN = CIRCUMFERENCE / districts.length;
export const districtCenter = (i: number) => i * DISTRICT_LEN;
export const districtAt = (s: number) => Math.round(wrapS(s) / DISTRICT_LEN) % districts.length;

/** Facade skins: 0 ceramic panels, 1 dark glass tower, 2 industrial strips. */
export type FacadeStyle = 0 | 1 | 2;

/** A solid footprint: what the Probe and the camera collide with. */
export type Box = {
  s: number; // centre along the ring
  z: number; // centre across
  ls: number; // length along s
  lz: number; // depth along z
  h: number; // height
};

export type Building = Box & {
  style: FacadeStyle;
  /** Texture offset in window cells, so neighbours don't share a pattern. */
  u0: number;
  v0: number;
};

export type Sign = {
  s: number;
  z: number;
  h: number; // centre height
  w: number; // width along `axis`
  hgt: number;
  /** "s": flat on a facade, faces the street. "z": blade or banner, seen along the street. */
  axis: "s" | "z";
  /** Which way a facade sign faces across the ring (+1 = toward +z). */
  facing: 1 | -1;
  cell: number; // atlas cell
  holo: boolean; // additive hologram vs opaque screen
  vertical: boolean; // content rotated 90°
};

export const DISTRICT_CELLS = districts.length; // cells 0..9 are district boards
export const ATLAS_CELLS = 32;

type Row = {
  zMin: number;
  zMax: number;
  hMin: number;
  hMax: number;
  front: boolean;
  styles: FacadeStyle[];
};

const ROWS: Row[] = [
  // Tall side (+z), stepping up toward the habitat wall.
  { zMin: STREET + 2, zMax: 21, hMin: 12, hMax: 34, front: true, styles: [0, 1, 1, 2] },
  { zMin: 24, zMax: 38, hMin: 30, hMax: 72, front: false, styles: [1, 1, 2, 0] },
  { zMin: 41, zMax: 56, hMin: 55, hMax: 98, front: false, styles: [1, 2, 1] },
  // Window side (-z): lower terraces so space stays visible.
  { zMin: -21, zMax: -(STREET + 2), hMin: 6, hMax: 20, front: true, styles: [0, 0, 1, 2] },
  { zMin: -38, zMax: -25, hMin: 4, hMax: 12, front: false, styles: [0, 0, 2] },
];

export type Layout = {
  buildings: Building[];
  signs: Sign[];
  /** Grounded landmark parts (districts/landmarks.ts), solid but drawn elsewhere. */
  colliders: Box[];
  /** Footprints bucketed by s for collision lookups. */
  grid: Map<number, Box[]>;
};

export const GRID = 24;
const bucket = (s: number) => Math.floor(wrapS(s) / GRID);

/** Half-length of each district's open plaza, where the front rows step back. */
export const PLAZA = 26;

function inPlaza(s: number) {
  for (let i = 0; i < districts.length; i++) {
    if (Math.abs(deltaS(s, districtCenter(i))) < PLAZA) return true;
  }
  return false;
}

/** Does a building footprint overlap any landmark's (or Loop line station's) keep-clear zone? */
function inLandmark(s: number, ls: number, zMin: number, zMax: number) {
  for (let i = 0; i < LANDMARKS.length; i++) {
    for (const c of [...(LANDMARKS[i].clear ?? []), ...STATION_CLEAR]) {
      const ds = deltaS(districtCenter(i), s);
      if (ds + ls / 2 > c.ds[0] && ds - ls / 2 < c.ds[1] && zMax > c.z[0] && zMin < c.z[1]) return true;
    }
  }
  return false;
}

/** Does a footprint overlap a hand-placed kit building's keep-clear area (kit/kit.ts)? */
function inKit(clears: Box[], s: number, ls: number, zMin: number, zMax: number) {
  for (const c of clears) {
    if (Math.abs(deltaS(c.s, s)) < (c.ls + ls) / 2 && zMax > c.z - c.lz / 2 && zMin < c.z + c.lz / 2) return true;
  }
  return false;
}

function onCrossStreet(s: number, half: number) {
  for (let i = 0; i < districts.length; i++) {
    const border = districtCenter(i) + DISTRICT_LEN / 2;
    if (Math.abs(deltaS(s, border)) < 7 + half) return true;
  }
  return false;
}

export function buildLayout(seed = 1729): Layout {
  const r = rng(seed);
  const buildings: Building[] = [];
  const signs: Sign[] = [];

  const genericCell = () => r.int(DISTRICT_CELLS, ATLAS_CELLS - 1);
  const kit = kitFootprints(districtCenter);

  for (const row of ROWS) {
    let s = r.range(0, 6);
    while (s < CIRCUMFERENCE - 8) {
      const ls = r.range(9, 19);
      const gap = r.range(1.5, 4.5);
      const cs = s + ls / 2;
      s += ls + gap;

      if (onCrossStreet(cs, ls / 2)) continue;
      if (row.front && inPlaza(cs)) continue;

      const inset = r.range(0, 2.5);
      const lz = row.zMax - row.zMin - inset;
      const toStreet = row.zMin > 0 ? row.zMin : row.zMax; // the face nearer the street
      const z = row.zMin > 0 ? row.zMin + lz / 2 : row.zMax - lz / 2;
      if (inLandmark(cs, ls, z - lz / 2, z + lz / 2)) continue;
      if (inKit(kit.clears, cs, ls, z - lz / 2, z + lz / 2)) continue;
      const h = r.range(row.hMin, row.hMax);
      const style = r.pick(row.styles);
      buildings.push({ s: cs, z, ls, lz, h, style, u0: r.int(0, 31), v0: r.int(0, 20) });

      const facing: 1 | -1 = z > 0 ? -1 : 1;
      const faceZ = toStreet;
      const nearDistrict = districtAt(cs);
      const nearCenter = Math.abs(deltaS(cs, districtCenter(nearDistrict))) < 80;

      // Facade boards and banners on buildings that face the street.
      const visibleFromStreet = row.front || r.chance(0.4);
      if (visibleFromStreet) {
        const count = row.front ? r.int(1, 3) : 1;
        for (let k = 0; k < count; k++) {
          const vertical = r.chance(0.3);
          const minH = row.front ? 4 : 26;
          if (h < minH + 6) break;
          const hgt = vertical ? r.range(6, 13) : r.range(2.6, 5.5);
          const w = vertical ? hgt / 2 : hgt * 2;
          if (w > ls - 1) continue;
          signs.push({
            s: cs + r.range(-(ls - w) / 2, (ls - w) / 2),
            z: (row.front ? toStreet : z + (facing * lz) / 2) + facing * 0.35,
            h: r.range(minH + hgt / 2, h - hgt / 2 - 1),
            w,
            hgt,
            axis: "s",
            facing,
            cell: nearCenter && r.chance(0.35) ? nearDistrict : genericCell(),
            holo: r.chance(0.45),
            vertical,
          });
        }
      }

      // Blade signs sticking out from front-row corners, read along the street.
      if (row.front && r.chance(0.5)) {
        const hgt = r.range(6, 11);
        signs.push({
          s: cs + (r.chance(0.5) ? -1 : 1) * (ls / 2 - 0.6),
          z: faceZ + facing * 1.9,
          h: r.range(5 + hgt / 2, Math.max(6 + hgt / 2, Math.min(h - hgt / 2, 22))),
          w: hgt / 2,
          hgt,
          axis: "z",
          facing,
          cell: genericCell(),
          holo: true,
          vertical: true,
        });
      }
    }
  }

  // Gateway banners over the boulevard at each district's entrances.
  districts.forEach((_, i) => {
    for (const dir of [-1, 1]) {
      signs.push({
        s: districtCenter(i) + dir * 48,
        z: 0,
        h: 14,
        w: 15,
        hgt: 7.5,
        axis: "z",
        facing: 1,
        cell: i,
        holo: true,
        vertical: false,
      });
    }
  });

  const colliders: Box[] = [];
  LANDMARKS.forEach((lm, i) => {
    for (const p of lm.parts) {
      const f = footprint(p);
      if (f) colliders.push({ s: wrapS(districtCenter(i) + f.ds), z: f.z, ls: f.ls, lz: f.lz, h: f.h });
    }
  });
  // hand-placed kit buildings (kit/kit.ts)
  for (const b of kit.boxes) colliders.push({ ...b, s: wrapS(b.s) });
  // the Loop line's pylons, platform legs and lift towers
  for (const c of lineColliders()) colliders.push({ ...c, s: wrapS(c.s) });

  const grid = new Map<number, Box[]>();
  for (const b of [...buildings, ...colliders]) {
    const first = bucket(b.s - b.ls / 2);
    const last = bucket(b.s + b.ls / 2);
    // every bucket it spans (long landmark parts cross more than two)
    const n = Math.ceil(CIRCUMFERENCE / GRID);
    const buckets = new Set<number>();
    for (let k = first; ; k = (k + 1) % n) {
      buckets.add(k);
      if (k === last || buckets.size > n) break;
    }
    for (const k of buckets) {
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(b);
    }
  }

  return { buildings, signs, colliders, grid };
}

let cached: Layout | null = null;
export const getLayout = () => (cached ??= buildLayout());

export const WALL_Z = HALF_WIDTH;
export const nearbyBuildings = (s: number) => {
  const { grid } = getLayout();
  const k = bucket(s);
  const n = Math.ceil(CIRCUMFERENCE / GRID);
  return [
    ...(grid.get((k - 1 + n) % n) ?? []),
    ...(grid.get(k) ?? []),
    ...(grid.get((k + 1) % n) ?? []),
  ];
};
