import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CIRCUMFERENCE, tangentAt, toWorld, upAt } from "../ring/geometry";
import { MeshBuilder } from "../ring/meshBuilder";
import type { Role } from "../districts/parts";

// Geometry helpers for the Loop line: cross-sections swept along the ring, flat light
// strips, and vertex colours in the same scale as districts/parts.ts (so every glow
// line in the city blooms alike).

/** Sweep resolution: about 1.8 m per segment. */
const STEP = CIRCUMFERENCE / 1100;

export type Span = [s0: number, s1: number];
/** The whole ring. */
export const ALL: Span = [0, CIRCUMFERENCE];

/**
 * Sweeps a 2D (z, h) polyline along the ring over `span`. Each edge faces to the right
 * of its direction of travel in (z, h): walking +z the face looks down, walking +h it looks +z.
 */
export function sweep(profile: [number, number][], span: Span = ALL, closed = false) {
  const mb = new MeshBuilder();
  const [a, b] = span;
  const n = Math.max(1, Math.round((b - a) / STEP));
  const step = (b - a) / n;
  const up = new THREE.Vector3();
  const across = new THREE.Vector3(0, 0, 1);
  const nrm = new THREE.Vector3();
  const edges = closed ? profile.length : profile.length - 1;
  for (let i = 0; i < n; i++) {
    const s0 = a + i * step;
    const s1 = s0 + step;
    upAt(s0 + step / 2, up);
    for (let e = 0; e < edges; e++) {
      const [z0, h0] = profile[e];
      const [z1, h1] = profile[(e + 1) % profile.length];
      const dz = z1 - z0;
      const dh = h1 - h0;
      const l = Math.hypot(dz, dh) || 1;
      nrm.copy(across).multiplyScalar(dh / l).addScaledVector(up, -dz / l);
      mb.quad(toWorld(s0, z0, h0), toWorld(s1, z0, h0), toWorld(s1, z1, h1), toWorld(s0, z1, h1), nrm, [s0, z0, s1, z0, s1, z1, s0, z1]);
    }
  }
  return mb.build();
}

/** A flat strip centred at (z, h), `w` wide, facing `face`: 1 up, -1 down, 2 toward +z, -2 toward -z. */
export function strip(z: number, h: number, w: number, face: 1 | -1 | 2 | -2, span: Span = ALL) {
  const k = w / 2;
  if (face === 1) return sweep([[z + k, h], [z - k, h]], span);
  if (face === -1) return sweep([[z - k, h], [z + k, h]], span);
  if (face === 2) return sweep([[z, h - k], [z, h + k]], span);
  return sweep([[z, h + k], [z, h - k]], span);
}

/**
 * A solid bar swept along the ring over `span`, from (z0, h0) to (z1, h1), with end
 * caps: slabs, beams, fascias and walls that must follow the curve exactly (a straight
 * 48 m box would sag over a metre below the train at its ends).
 */
export function bar(span: Span, z0: number, z1: number, h0: number, h1: number) {
  const g = sweep([[z0, h0], [z1, h0], [z1, h1], [z0, h1]], span, true);
  const mb = new MeshBuilder();
  const t = new THREE.Vector3();
  for (const [s, dir] of [[span[0], -1], [span[1], 1]] as const) {
    tangentAt(s, t).multiplyScalar(dir);
    const q = [toWorld(s, z0, h0), toWorld(s, z1, h0), toWorld(s, z1, h1), toWorld(s, z0, h1)];
    // seen from outside the +s end, +z runs to the left (z0 < z1, h0 < h1)
    if (dir > 0) mb.quad(q[1], q[0], q[3], q[2], t, [0, 0, 0, 0, 0, 0, 0, 0]);
    else mb.quad(q[0], q[1], q[2], q[3], t, [0, 0, 0, 0, 0, 0, 0, 0]);
  }
  const caps = mb.build();
  const merged = mergeGeometries([g, caps], false)!;
  g.dispose();
  caps.dispose();
  return merged;
}

/** Splits the ring into the spans between `gaps` (each [s0, s1], sorted, not wrapping). */
export function between(gaps: Span[]): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const [g0, g1] of gaps) {
    if (g0 > at) out.push([at, g0]);
    at = Math.max(at, g1);
  }
  if (at < CIRCUMFERENCE) out.push([at, CIRCUMFERENCE]);
  return out;
}

const GLOW = 2.6;
/** A role's vertex colour: glow lines are lifted above the bloom threshold. */
export function tint(role: Role, hex: string, power = 1) {
  const c = new THREE.Color(hex);
  if (role === "glow") c.multiplyScalar(GLOW * power);
  return c;
}

export function paint(g: THREE.BufferGeometry, color: THREE.Color) {
  const count = g.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) arr.set([color.r, color.g, color.b], i * 3);
  g.setAttribute("color", new THREE.Float32BufferAttribute(arr, 3));
  return g;
}

export type Groups = Map<Role, THREE.BufferGeometry[]>;
export const newGroups = (): Groups =>
  new Map<Role, THREE.BufferGeometry[]>((["ceramic", "dark", "plant", "glass", "glow", "holo"] as Role[]).map((r) => [r, []]));

/** Adds swept geometry to a role, painted. */
export function add(groups: Groups, role: Role, g: THREE.BufferGeometry, hex: string, power = 1) {
  groups.get(role)!.push(paint(g, tint(role, hex, power)));
}
