import * as THREE from "three/webgpu";
import table from "../surface.json";

// Points on the portal tower's stone, from its Blender build (portal_tower.py writes surface.json):
// rays in toward the axis every 2 m of height and 15 deg round. The summon's lightning crawls over
// these, so it hugs the real faces. Everything here is in the tower group's frame (glTF: x along,
// y up, z = -toward the boulevard), converted from Blender's (x, y toward the boulevard, z up).

type Hit = { p: THREE.Vector3; n: THREE.Vector3 };

const H: number[] = table.h;
const A: number[] = table.ang;
const toLocal = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);

const rows: (Hit | null)[][] = (table.pts as (number[] | null)[][]).map((row) =>
  row.map((v) => (v ? { p: toLocal(v[0], v[1], v[2]), n: toLocal(v[3], v[4], v[5]).normalize() } : null)),
);

/** the crystal's tip */
export const TIP = toLocal(table.tip[0], table.tip[1], table.tip[2]);
/** where the outer cables plug into the ring */
export const PLUGS = (table.plugs as number[][]).map((v) => toLocal(v[0], v[1], v[2]));
/** the stone's top */
export const STONE_TOP = H[H.length - 1];

/** the nearest recorded point on the stone at height h (m) and angle (deg, 0 = +x, 90 = toward the
 *  boulevard), lifted `lift` m off the face; out receives it, returns the face's normal or null */
export function onStone(h: number, angDeg: number, out: THREE.Vector3, lift = 0.25): THREE.Vector3 | null {
  const i = Math.max(0, Math.min(H.length - 1, Math.round((h - H[0]) / (H[1] - H[0]))));
  const step = A[1] - A[0];
  const a = ((angDeg % 360) + 360) % 360;
  const j0 = Math.round(a / step) % A.length;
  // the nearest hit, searching outward from the asked-for cell
  for (let r = 0; r < 4; r++) {
    for (const [di, dj] of [
      [0, r],
      [0, -r],
      [r, 0],
      [-r, 0],
    ]) {
      const ii = i + di;
      if (ii < 0 || ii >= H.length) continue;
      const hit = rows[ii][(j0 + dj + A.length) % A.length];
      if (hit) {
        out.copy(hit.p).addScaledVector(hit.n, lift);
        return hit.n;
      }
    }
  }
  return null;
}
