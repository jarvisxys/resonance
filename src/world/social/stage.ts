import * as THREE from "three/webgpu";
import { LAYER, SOCIAL } from "./config";

// The social world's own scene and camera (as the loader has its own: loader/stage.ts). Effects
// draws it instead of the city while `active`; it is mounted with the city and its shaders are
// compiled in the background straight after the city's (`warming`: everything in it stays drawn
// meanwhile), so stepping through the portal does not wait on a compile.

export const socialStage = {
  scene: new THREE.Scene(),
  camera: new THREE.PerspectiveCamera(62, 1, 0.1, 900),
  /** drawn instead of the city */
  active: false,
  /** shaders warming (loading): keep every part of it drawn, whatever the phase */
  warming: true,
  /** mounted, built and warm: the portal may lead here (else the flight's old white hold) */
  ready: false,
  /** Lyra's model is in (the warm-up waits for her) */
  built: false,
  /** the warm-up has begun (it runs once) */
  warmStarted: false,
};

socialStage.scene.fog = new THREE.FogExp2(SOCIAL.fog.color, SOCIAL.fog.density);
socialStage.camera.layers.enable(LAYER.tunnel);
socialStage.camera.layers.enable(LAYER.lyra);

/** the views to compile it from (compileAsync draws only what a camera sees) */
export const SOCIAL_VIEWS: { from: [number, number, number]; to: [number, number, number] }[] = [
  // in the tunnel, looking down it toward the exit
  { from: [0, 2.4, SOCIAL.gate.z - 40], to: [0, 2.0, SOCIAL.gate.z] },
  // just out of the portal, over Lyra at the arc of displays and the sign
  { from: [0, 2.2, SOCIAL.gate.z + 1], to: [0, 2.2, 8] },
  // from the arc back at the portal
  { from: [0, 2.0, 2], to: [0, 2.6, SOCIAL.gate.z] },
];
