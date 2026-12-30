import * as THREE from "three/webgpu";

/**
 * A framed shot the camera glides to while the visitor views something (the Foundry Press's
 * screen or one of its bays). Whoever owns the shot sets `active` and writes pos / look in world
 * space every frame; CameraDirector blends the pilot camera toward it by `k` (0..1, it eases k
 * itself) and the Probe waits in place while it is active.
 */
export const viewFocus = {
  active: false,
  pos: new THREE.Vector3(),
  look: new THREE.Vector3(),
  /** 0 = the pilot camera, 1 = the framed shot */
  k: 0,
  /** seconds to glide in or out */
  glide: 1.1,
};
