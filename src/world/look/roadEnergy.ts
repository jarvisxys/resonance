import * as THREE from "three/webgpu";
import { cameraPosition, cos, exp, float, floor, fract, hash, max, positionWorld, sin, smoothstep, time, vec2, vec3 } from "three/tsl";
import { colors } from "@/styles/tokens";
import { RADIUS, STREET } from "../ring/geometry";

// Energy flowing under the glass road (idea #11): a few light channels set into the
// boulevard, each a dim always-on line with comets of light running along it, the two
// outer ones in opposite directions like traffic. Set a little BELOW the glass (a parallax
// shift with the view), so the reflections sit on top and the light reads as inside the
// road. Kept to three channels: the road should catch the eye, not look busy.

type Channel = {
  /** across the ring (m) */
  z: number;
  /** +1 runs with +s, -1 against */
  dir: 1 | -1;
  /** comet speed (m/s), distance between comets (m), tail length (m) */
  speed: number;
  spacing: number;
  tail: number;
  /** core half-width (m), and how bright the line is between comets */
  width: number;
  base: number;
  color: string;
  /** how hot the comet's white head is (x gain), default 0.5 */
  head?: number;
};

export const ROAD_ENERGY = {
  /** metres under the glass the light sits (parallax only, nothing is drawn below) */
  depth: 0.16,
  /** the soft spill around each core, (m) and strength */
  spill: 0.55,
  spillGain: 0.22,
  /** comet brightness, and how much it varies comet to comet */
  gain: 3.2,
  vary: 0.6,
  channels: [
    // the boulevard's two edges (they replace the old painted cyan edge strips)
    { z: STREET, dir: 1, speed: 24, spacing: 90, tail: 18, width: 0.08, base: 0.55, color: colors.ionCyan },
    { z: -STREET, dir: -1, speed: 19, spacing: 75, tail: 15, width: 0.08, base: 0.55, color: colors.ionCyan },
    // a fine centre line, slow, its comets warm
    { z: 0, dir: 1, speed: 8, spacing: 46, tail: 9, width: 0.03, base: 0.1, color: "#ffd2b0", head: 0.25 },
  ] as Channel[],
};

const lin = (hex: string) => vec3(...new THREE.Color(hex).toArray());

/** Emissive light of the energy channels at floor point `sz` = (s, z) in metres. */
export function roadEnergy(sz: THREE.Node<"vec2">) {
  const E = ROAD_ENERGY;
  // the view ray in the floor's own frame (tangent, up, across), to shift the light as if
  // it lay `depth` under the glass
  const t = sz.x.div(RADIUS);
  const ray = positionWorld.sub(cameraPosition).normalize();
  const along = ray.x.mul(cos(t)).add(ray.y.mul(sin(t)));
  const down = ray.x.mul(sin(t)).sub(ray.y.mul(cos(t))); // > 0 looking at the floor
  const p = sz.add(vec2(along, ray.z).mul(float(E.depth).div(max(down, 0.08))));

  let out: THREE.Node<"vec3"> = vec3(0);
  E.channels.forEach((c, i) => {
    const dz = p.y.sub(c.z).abs();
    const core = smoothstep(c.width, c.width * 0.25, dz);
    const spill = exp(dz.div(E.spill).pow(2).negate()).mul(E.spillGain);
    // distance behind the comet's head, and which comet this is (for its brightness)
    const run = p.x.mul(c.dir).sub(time.mul(c.speed)).div(c.spacing);
    const behind = fract(run).oneMinus().mul(c.spacing);
    const which = hash(floor(run).add(i * 17.3));
    const comet = exp(behind.div(c.tail).negate()).mul(float(1 - E.vary).add(which.mul(E.vary))).mul(E.gain);
    // a bright head that whitens, a coloured tail
    const head = exp(behind.div(1.2).negate());
    const col = lin(c.color).mul(comet.add(c.base)).add(vec3(head.mul(E.gain * (c.head ?? 0.5))));
    out = out.add(col.mul(core.add(spill)));
  });
  return out;
}
