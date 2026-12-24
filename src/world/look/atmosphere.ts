import * as THREE from "three/webgpu";
import { atan, exp, float, fog, length, max, mix, positionView, positionWorld, sin, vec3 } from "three/tsl";
import { RADIUS } from "../ring/geometry";
import { LOOK } from "./look";

// The city's air (phase 3). Two layers, both in the scene's fog node so every lit
// material gets them for free:
//   haze  distance fog whose colour drifts round the ring, so the far side of the ring,
//         seen overhead, sinks into blue-violet air the way a real skyline does at night
//   mist  a low layer that hugs the floor (height is measured toward the ring's axis),
//         thin close by and building up down the boulevard
// Additive materials (holo signs, glows) must not be fogged toward a colour (they would
// add it); they multiply by `airClear()` instead and switch scene fog off.

const col = (hex: string) => vec3(...new THREE.Color(hex).toArray());

/** 0 in clear air .. 1 fully hidden, for the current fragment. */
function airFactors() {
  const d = positionView.z.negate();
  const h = max(float(RADIUS).sub(length(positionWorld.xy)), 0);
  const haze = exp(d.mul(LOOK.haze.density).pow(2).negate()).oneMinus();
  const mist = exp(h.div(LOOK.mist.height).negate())
    .mul(exp(d.div(LOOK.mist.distance).negate()).oneMinus())
    .mul(LOOK.mist.amount);
  return { haze, mist };
}

/** The fog node for the city scene. */
export function cityFog() {
  const { haze, mist } = airFactors();
  const ang = atan(positionWorld.y, positionWorld.x);
  const drift = sin(ang.mul(LOOK.haze.swings)).mul(0.5).add(0.5);
  const hazeColor = mix(col(LOOK.haze.colorA), col(LOOK.haze.colorB), drift);
  // combined cover, and a colour weighted by which layer dominates
  const cover = haze.oneMinus().mul(mist.oneMinus()).oneMinus();
  const w = mist.div(haze.add(mist).max(1e-4));
  return fog(mix(hazeColor, col(LOOK.mist.color), w), cover);
}

/** 1 in clear air .. 0 fully hidden: multiply additive colours by it. */
export function airClear() {
  const { haze, mist } = airFactors();
  return haze.oneMinus().mul(mist.oneMinus());
}
