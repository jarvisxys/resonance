import * as THREE from "three/webgpu";
import { exp, mix, vec3 } from "three/tsl";
import { SOCIAL, screensOn, towersOn } from "./config";

// The light of the social world's sky, shared by the dome (sky.ts), the towers under it
// (skyline.ts) and the banks of cloud (banks.ts), so a tower's top fades into exactly the cloud it
// meets and its foot into the haze behind it.

type V = THREE.Node<"vec3">;
type F = THREE.Node<"float">;
const sq = (x: F) => x.mul(x);

type Pool = [number, number, number, [number, number, number]];

/** the neon pooled under the clouds (x, z, radius m, colour): over the plaza and the sign, and
 *  over the towers that glow most (their screens and signs: skyline.ts) */
export const POOLS: Pool[] = [
  [0, 4, 46, [0.5, 0.16, 0.75]],
  [0, 18, 26, [0.9, 0.22, 0.6]],
  [59, 99, 52, [0.85, 0.2, 0.7]],
  [34, -88, 50, [0.35, 0.25, 0.95]],
  [-92, 18, 58, [0.95, 0.18, 0.55]],
  [118, -20, 60, [0.12, 0.6, 0.9]],
  [-70, -88, 62, [0.15, 0.35, 0.95]],
  [122, 26, 50, [0.9, 0.5, 0.2]],
];

/** the pools there are: with the towers, POOLS; without, the plaza's and the sign's, one over
 *  each big screen (its light, when they stand), and the cloud banks' own glow from beneath, faint,
 *  round the ring */
export function pools(): Pool[] {
  if (towersOn()) return POOLS;
  const screens: Pool[] = (screensOn() ? SOCIAL.screens : []).map((s) => {
    const a = (s.angle * Math.PI) / 180;
    return [Math.sin(a) * s.r * 0.92, Math.cos(a) * s.r * 0.92, s.w * 1.5, [s.glow[0] * 0.75, s.glow[1] * 0.75, s.glow[2] * 0.75]];
  });
  return [
    ...POOLS.slice(0, 2),
    ...screens,
    [-120, -60, 80, [0.55, 0.12, 0.45]],
    [110, -90, 80, [0.08, 0.32, 0.5]],
    [-60, 140, 70, [0.4, 0.1, 0.42]],
  ];
}

/** the neon under the clouds at (x, z) */
export function underglow(x: F, z: F) {
  let acc: V = vec3(0);
  for (const [px, pz, r, c] of pools()) {
    const d2 = sq(x.sub(px)).add(sq(z.sub(pz))).div(r * r);
    acc = acc.add(vec3(c[0], c[1], c[2]).mul(exp(d2.negate())));
  }
  return acc;
}

/** the lit haze looking along d (unit): the far city's glow low down, pink one way round and teal
 *  the other, dark higher up */
export function horizonHaze(d: V) {
  const az = d.x.atan(d.z);
  const tint = mix(vec3(0.42, 0.1, 0.36), vec3(0.08, 0.32, 0.42), az.sin().mul(0.5).add(0.5));
  const band = exp(d.y.abs().div(-0.09));
  return vec3(0.022, 0.014, 0.04).add(tint.mul(band.mul(0.16)));
}

/** the cloud ceiling's underside at (x, z), lit from below (what a tower's top vanishes into: its
 *  darker, thicker parts, so a tower never stands out paler than the sky round it) */
export function cloudBase(x: F, z: F) {
  return vec3(0.012, 0.009, 0.022).add(underglow(x, z).mul(0.2));
}
