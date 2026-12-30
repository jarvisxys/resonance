import * as THREE from "three/webgpu";
import { float, mix, positionView, positionViewDirection, normalView, pow, screenUV, smoothstep, texture, vec2, vec3 } from "three/tsl";
import { reflector } from "three/tsl";
import { RADIUS, tangentAt, toWorld, upAt, wrapS } from "../ring/geometry";
import type { Tier } from "../store";

// The mirror floor (2026-12-30, Aditya: "the reflection you made for the big screen is the
// reflection I want for the whole city, instead of wet and glassy"). The city is drawn a second
// time from the camera mirrored in the floor (a planar reflector), and the floor shows that
// image: true to the camera like a mirror, softened (a blurred mip and a short vertical smear,
// like polished stone), fading with distance and stronger at grazing angles.
//
// The deck is the inside of a cylinder, so no one plane fits all of it: the mirror is the floor's
// tangent plane at a point a little ahead of the camera, where it is looking (`ahead`), moved
// every frame. Around that point it is exact; further along the ring either way the deck curves
// up away from it (about d^2 / 640 m at d metres), so the reflection fades out by `fade[1]` m.
// Things lying on the floor that should not show twice (glows painted on it) go on SKIP_LAYER:
// the main camera sees that layer, the mirror's camera does not.

export const MIRROR = {
  /** off (2026-12-30): Aditya tried it on the whole city and did not like it; only the big
   *  screen keeps a reflection (its own, foundry/monitor.ts). Kept here to revisit. */
  enabled: false,
  /** render size of the mirror image per tier (relative to the screen); 0 = off on that tier */
  scale: { high: 0.5, medium: 0.33, low: 0 } as Record<Tier, number>,
  /** how strongly the mirror image is added over the floor */
  strength: 0.62,
  /** at a grazing angle .. looking straight down: a real floor reflects more at grazing angles */
  fresnel: [1, 0.3] as const,
  /** blur: the mip level sampled, and the vertical smear (share of the screen height) */
  lod: 1.6,
  smear: 0.008,
  /** metres from the camera where it starts to fade, and where it is gone */
  fade: [40, 100] as const,
  /** the mirror plane touches the floor where the view meets it, kept this far ahead (m) */
  ahead: [6, 26] as const,
  /** a faint smudge from the floor's own noise, so it reads as a polished floor, not glass */
  smudge: 0.25,
};

/** the layer for floor glows the mirror must not show twice (the main camera enables it) */
export const SKIP_LAYER = 5;

/** whether the city's mirror floor is on right now (the big screen drops its own reflection then) */
export const mirrorState = { active: false };

export const mirrorOn = (tier: Tier) => MIRROR.enabled && MIRROR.scale[tier] > 0;

/**
 * The mirror image node and what the floor adds from it. `noise` is the floor's baked noise
 * texture and `sz` its (s, z) in metres, for the smudge.
 */
export function makeMirror(noise: THREE.Texture, sz: THREE.Node<"vec2">) {
  const M = MIRROR;
  const refl = reflector({ resolutionScale: M.scale.high, generateMipmaps: true, bounces: false });
  const target = refl.target;
  target.matrixAutoUpdate = false;
  const base = screenUV.flipX();
  // a short vertical smear: five taps, more below than above (the light runs toward the viewer)
  const offs = [-1, -0.45, 0, 0.5, 1.2];
  let sum: THREE.Node<"vec3"> = vec3(0);
  for (const o of offs) sum = sum.add(refl.sample(base.add(vec2(0, o * M.smear))).level(float(M.lod)).rgb);
  const image = sum.div(offs.length);
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  const fres = mix(float(M.fresnel[0]), float(M.fresnel[1]), pow(facing, 0.6));
  const dist = positionView.z.negate();
  const fade = smoothstep(float(M.fade[1]), float(M.fade[0]), dist);
  const smudge = mix(float(1 - M.smudge), float(1), texture(noise, sz.div(5.5)).g);
  const add = image.mul(fres).mul(fade).mul(smudge).mul(M.strength);

  const _m = new THREE.Matrix4();
  const _t = new THREE.Vector3();
  const _u = new THREE.Vector3();
  const _a = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _f = new THREE.Vector3();
  return {
    node: add,
    /** each frame, before the city is drawn: the mirror plane under the camera, its image size */
    place(camera: THREE.Camera, tier: Tier) {
      const c = camera.position;
      const sc = Math.atan2(c.x, -c.y) * RADIUS;
      tangentAt(sc, _t);
      upAt(sc, _u);
      // where the view meets the floor, along the ring (the deck is straight across, so only the
      // distance along s matters), kept within `ahead`
      const h = RADIUS - Math.hypot(c.x, c.y);
      camera.getWorldDirection(_f);
      const down = -_f.dot(_u);
      const flat = Math.max(1e-3, Math.sqrt(Math.max(0, 1 - down * down)));
      const reach = down > 0.01 ? Math.min(M.ahead[1], Math.max(M.ahead[0], (h / down) * flat)) : M.ahead[1];
      const s = wrapS(sc + (reach * _f.dot(_t)) / flat);
      tangentAt(s, _t);
      upAt(s, _u);
      // the reflector's normal is its local +z: (tangent, up x tangent, up)
      _a.crossVectors(_u, _t);
      _m.makeBasis(_t, _a, _u).setPosition(toWorld(s, 0, 0, _p));
      target.matrixWorld.copy(_m);
      refl.reflector.resolutionScale = M.scale[tier] || M.scale.high;
    },
    dispose() {
      refl.dispose();
    },
  };
}
