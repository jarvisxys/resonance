import type * as THREE from "three/webgpu";

// When something else owns Lyra for a while (the tether's elevator, a trip to another place): it
// steps or places her itself, and may give the flat local frame she lives in. Probe.tsx reads it.

export const probeAway = {
  /** something else steps or places her each frame: the Probe leaves her physics alone */
  hold: false,
  /** a flat local frame: world = frame · (s − s0, h, z); null = on the ring */
  frame: null as THREE.Matrix4 | null,
  s0: 0,
  /** a scene is showing her: she never turns see-through for the camera */
  posed: false,
};
