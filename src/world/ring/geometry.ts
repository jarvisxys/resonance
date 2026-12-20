import { Matrix4, Vector3 } from "three/webgpu";

// The ring is a cylinder around the world Z axis. People stand on the INSIDE
// surface, so "down" points away from the axis and "up" points toward it.
//
// Everything on the ring is described in unrolled surface coordinates:
//   s: distance along the ring (0 .. CIRCUMFERENCE), wraps around
//   z: distance across the ring (-HALF_WIDTH .. HALF_WIDTH); +z is the tall side wall,
//      -z is the window onto space
//   h: height above the floor (toward the axis)
// The local frame at any point is X = tangent (+s), Y = up, Z = across (+z).

export const RADIUS = 320;
export const HALF_WIDTH = 60;
export const CIRCUMFERENCE = Math.PI * 2 * RADIUS;

/** Boulevard half-width: the open street down the middle of the ring. */
export const STREET = 9;
/** Where the floor ends on the window side (a glowing rail, then space). */
export const WINDOW_EDGE = -58;

export const wrapS = (s: number) => ((s % CIRCUMFERENCE) + CIRCUMFERENCE) % CIRCUMFERENCE;

/** Shortest signed distance from a to b along the ring. */
export const deltaS = (a: number, b: number) => {
  let d = wrapS(b) - wrapS(a);
  if (d > CIRCUMFERENCE / 2) d -= CIRCUMFERENCE;
  if (d < -CIRCUMFERENCE / 2) d += CIRCUMFERENCE;
  return d;
};

export function toWorld(s: number, z: number, h: number, out = new Vector3()) {
  const t = s / RADIUS;
  const r = RADIUS - h;
  return out.set(r * Math.sin(t), -r * Math.cos(t), z);
}

export function upAt(s: number, out = new Vector3()) {
  const t = s / RADIUS;
  return out.set(-Math.sin(t), Math.cos(t), 0);
}

export function tangentAt(s: number, out = new Vector3()) {
  const t = s / RADIUS;
  return out.set(Math.cos(t), Math.sin(t), 0);
}

/** Matrix that maps a local (tangent, up, across) frame at (s, z, h) into world space. */
export function frameAt(s: number, z: number, h: number, out = new Matrix4()) {
  const t = s / RADIUS;
  const c = Math.cos(t);
  const n = Math.sin(t);
  const r = RADIUS - h;
  // columns: tangent, up, across, position
  return out.set(c, -n, 0, r * n, n, c, 0, -r * c, 0, 0, 1, z, 0, 0, 0, 1);
}
