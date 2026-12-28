import * as THREE from "three/webgpu";
import { float, max, normalWorld, positionWorld, uniform } from "three/tsl";

// The comet's light on the city. The kit buildings and the ring are unlit (their light is
// baked), so a real point light would pass them by: this adds the comet's light to them
// by hand (their albedo x this), and the scene's lit materials get a real PointLight in
// Comet.tsx that follows the same numbers.

export const COMET_LIGHT = {
  pos: uniform(new THREE.Vector3(0, 0, 5000)),
  color: uniform(new THREE.Color("#a8dcff")),
  /** 0 when the comet is not in the sky */
  power: uniform(0),
  /** distance (m) at which it has fallen to half */
  range: 260,
};

/** The comet's light falling on a surface: multiply by its albedo and add. */
export function cometLightNode() {
  const L = COMET_LIGHT;
  const d = L.pos.sub(positionWorld);
  const dist2 = d.dot(d);
  const lambert = max(normalWorld.dot(d.normalize()), float(0)).mul(0.85).add(0.15);
  const fall = float(L.range * L.range).div(dist2.add(L.range * L.range));
  return L.color.mul(L.power).mul(lambert).mul(fall);
}
