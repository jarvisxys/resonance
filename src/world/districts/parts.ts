import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { colors } from "@/styles/tokens";
import { frameAt } from "../ring/geometry";

// Landmark block-outs are lists of simple parts in a district's local frame:
//   ds = metres along the ring from the district centre, z = across, h = height.
// Every part is placed in its own tangent frame on the ring, so long structures follow
// the curve. Parts merge into one mesh per material role, all districts together, so
// ten landmarks cost a handful of draw calls. Swap a district's list for a Blender
// model later without touching anything else.

export type Role = "ceramic" | "dark" | "glass" | "glow" | "holo" | "plant";

type Axis = "x" | "y" | "z";

export type Shape =
  /** w along s, d across (z), h up; sits on its base. */
  | { kind: "box"; w: number; d: number; h: number }
  /** Sits on its base when the axis is y, else centred. rTop for tapers. */
  | { kind: "cyl"; r: number; h: number; rTop?: number; seg?: number; open?: boolean; axis?: Axis }
  /** Ring of radius R; lies flat (axis y) unless told otherwise. Centred. */
  | { kind: "torus"; R: number; tube: number; axis?: Axis; arc?: number }
  | { kind: "sphere"; r: number }
  /** Parabolic dish opening up +Y, base at the origin. */
  | { kind: "dish"; r: number; depth: number };

export type Part = Shape & {
  at: [ds: number, z: number, h: number];
  role: Role;
  /** Extra rotation in the local frame (radians, XYZ order). */
  rot?: [number, number, number];
  /** Overrides the role colour (glow and holo use the district accent by default). */
  color?: string;
  /** Brightness multiplier for glow / holo. */
  power?: number;
  /** Blocks the Probe. Default: grounded, opaque parts taller than 1.2 m. */
  solid?: boolean;
  /** Not drawn: only its footprint counts (a collider for a crafted model drawn elsewhere). */
  hidden?: boolean;
};

/** A cluster of parts that turns about the local up axis at `at` (orbiting screens, rings). */
export type Spinner = {
  at: [ds: number, z: number, h: number];
  speed: number; // rad/s
  parts: Part[];
};

/** A rectangle in the district frame where the procedural city must not build. */
export type Clear = { ds: [number, number]; z: [number, number] };

export type Landmark = {
  /** Accent for glow lines, holograms, the road name and the ring map highlight. */
  accent: string;
  parts: Part[];
  spinners?: Spinner[];
  clear?: Clear[];
};

// ---------------------------------------------------------------- shorthands

type Opt = Partial<Pick<Part, "rot" | "color" | "power" | "solid" | "hidden">>;
type At = [number, number, number];

export const box = (at: At, w: number, d: number, h: number, role: Role, o: Opt = {}): Part => ({
  kind: "box", w, d, h, at, role, ...o,
});
export const cyl = (
  at: At, r: number, h: number, role: Role,
  o: Opt & { rTop?: number; seg?: number; open?: boolean; axis?: Axis } = {},
): Part => ({ kind: "cyl", r, h, at, role, ...o });
export const torus = (at: At, R: number, tube: number, role: Role, o: Opt & { axis?: Axis; arc?: number } = {}): Part => ({
  kind: "torus", R, tube, at, role, ...o,
});
export const sphere = (at: At, r: number, role: Role, o: Opt = {}): Part => ({ kind: "sphere", r, at, role, ...o });
export const dish = (at: At, r: number, depth: number, role: Role, o: Opt = {}): Part => ({
  kind: "dish", r, depth, at, role, ...o,
});

// ---------------------------------------------------------------- building

const BASE: Record<Role, string> = {
  ceramic: colors.ceramic,
  dark: "#2a2c33",
  glass: "#8fb8c8",
  glow: colors.ionCyan,
  holo: colors.ionCyan,
  plant: colors.garden,
};
/** Glow strength: above the bloom threshold, so lines and beacons halo softly. */
const GLOW = 2.6;
const HOLO = 0.55;

const AXIS_ROT: Record<Axis, THREE.Euler> = {
  y: new THREE.Euler(0, 0, 0),
  x: new THREE.Euler(0, 0, -Math.PI / 2),
  z: new THREE.Euler(Math.PI / 2, 0, 0),
};

function shapeGeometry(p: Part): THREE.BufferGeometry {
  switch (p.kind) {
    case "box": {
      const g = new THREE.BoxGeometry(p.w, p.h, p.d);
      g.translate(0, p.h / 2, 0);
      return g;
    }
    case "cyl": {
      const g = new THREE.CylinderGeometry(p.rTop ?? p.r, p.r, p.h, p.seg ?? 32, 1, p.open ?? false);
      const axis = p.axis ?? "y";
      if (axis === "y") g.translate(0, p.h / 2, 0);
      else g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(AXIS_ROT[axis]));
      return g;
    }
    case "torus": {
      const g = new THREE.TorusGeometry(p.R, p.tube, 8, Math.min(160, Math.max(24, Math.round(p.R * 6))), p.arc ?? Math.PI * 2);
      // three's torus lies in XY (axis z); turn it to the requested axis
      const axis = p.axis ?? "y";
      if (axis === "y") g.rotateX(Math.PI / 2);
      else if (axis === "x") g.rotateY(Math.PI / 2);
      return g;
    }
    case "sphere":
      return new THREE.SphereGeometry(p.r, 24, 16);
    case "dish": {
      const pts: THREE.Vector2[] = [];
      for (let i = 0; i <= 12; i++) {
        const r = (i / 12) * p.r;
        pts.push(new THREE.Vector2(r, p.depth * (r / p.r) ** 2));
      }
      return new THREE.LatheGeometry(pts, 40);
    }
  }
}

function roleColor(p: Part, accent: string) {
  const glowing = p.role === "glow" || p.role === "holo";
  const c = new THREE.Color(p.color ?? (glowing ? accent : BASE[p.role]));
  if (p.role === "glow") c.multiplyScalar(GLOW * (p.power ?? 1));
  if (p.role === "holo") c.multiplyScalar(HOLO * (p.power ?? 1));
  return c;
}

const euler = new THREE.Euler();
const rotM = new THREE.Matrix4();

/** One part as world-space geometry with a per-vertex colour. `frame` null = local only. */
export function partGeometry(p: Part, accent: string, frame: THREE.Matrix4 | null) {
  const g = shapeGeometry(p);
  if (p.rot) g.applyMatrix4(rotM.makeRotationFromEuler(euler.set(...p.rot)));
  if (frame) g.applyMatrix4(frame);
  else g.translate(...p.at);
  // every shape three builds here is indexed, so the merged meshes stay indexed (fewer vertices)
  return paint(g, roleColor(p, accent));
}

function paint(g: THREE.BufferGeometry, c: THREE.Color) {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.Float32BufferAttribute(arr, 3));
  for (const name of Object.keys(g.attributes)) {
    if (!["position", "normal", "uv", "color"].includes(name)) g.deleteAttribute(name);
  }
  return g;
}

/** Where a part sits on the ring: its own tangent frame at (centre + ds, z, h). */
export const partFrame = (centerS: number, p: Pick<Part, "at">, out = new THREE.Matrix4()) =>
  frameAt(centerS + p.at[0], p.at[1], p.at[2], out);

export function mergeByRole(groups: Map<Role, THREE.BufferGeometry[]>) {
  const out = new Map<Role, THREE.BufferGeometry>();
  for (const [role, list] of groups) {
    if (!list.length) continue;
    const merged = mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    if (merged) {
      merged.computeBoundingSphere();
      out.set(role, merged);
    }
  }
  return out;
}

/** Footprint of a grounded, solid part, for collisions (s, z centre and extents). */
export function footprint(p: Part) {
  const opaque = p.role === "ceramic" || p.role === "dark" || p.role === "glass" || p.role === "plant";
  let w = 0;
  let d = 0;
  let top = p.at[2];
  if (p.kind === "box") {
    const turned = p.rot && Math.abs(Math.sin(p.rot[1])) > 0.7;
    w = turned ? p.d : p.w;
    d = turned ? p.w : p.d;
    top += p.h;
  } else if (p.kind === "cyl" && (p.axis ?? "y") === "y") {
    w = d = 2 * Math.max(p.r, p.rTop ?? p.r) * 0.82;
    top += p.h;
  } else {
    return null;
  }
  const solid = p.solid ?? (opaque && p.at[2] < 1.5 && top - p.at[2] > 1.2);
  if (!solid) return null;
  return { ds: p.at[0], z: p.at[1], ls: w, lz: d, h: top };
}
