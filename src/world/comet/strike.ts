import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";

// Where the comet's fragments strike Earth, read by Earth's own shader (look/Space.tsx), so
// the strike lights the planet itself: a hot glow on the clouds, a shockwave that runs
// round the curve of the sphere, and the atmosphere flaring above it. Comet.tsx sets these.

export const STRIKE_LOOK = {
  /** the hot core (m), the wide glow (m), how long the glow lasts (s) */
  core: 80,
  wide: 170,
  glow: 4,
  /** the shockwave: how far it runs (m), its width (m), how fast it slows (1/s) */
  ring: 380,
  ringWidth: 26,
  ringSlow: 0.7,
  /** the atmosphere above the strike: glow size (m) */
  air: 240,
};

const hit = (color: string) => ({
  pos: uniform(new THREE.Vector3(0, 0, 0)),
  /** seconds since it struck; below 0: not struck */
  age: uniform(-1),
  color: uniform(new THREE.Color(color)),
});

export const STRIKES = [hit("#9fd0ff"), hit("#ffa070")];
