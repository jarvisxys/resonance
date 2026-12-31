import * as THREE from "three/webgpu";
import { frameAt } from "../../ring/geometry";
import { districtCenter } from "../../ring/layout";
import { PORTAL } from "../config";
import { Mist, STORM, Storm } from "./clouds";
import { Lightning } from "./lightning";
import { Sparks } from "./sparks";
import { TIP } from "./surface";
import { VORTEX, Vortex } from "./vortex";
import { portalGlow } from "../state";

// The summon's effects, all in the portal tower's own frame (glTF: x along, y up, z = -toward the
// boulevard): the storm over the crystal, lightning, sparks, the mist and the portal itself, and a
// real light at the gate for the scene's lit materials (Lyra). summon.ts plays them.

export type FxTier = "high" | "medium" | "low";

export class PortalFx {
  readonly group = new THREE.Group();
  readonly lightning = new Lightning();
  readonly sparks = new Sparks();
  readonly storm: Storm;
  readonly mist: Mist;
  readonly vortex: Vortex;
  /** the portal's light on Lyra and the scene's lit materials (from the start, at 0, so adding it
   *  never recompiles anything) */
  readonly light = new THREE.PointLight("#8fb0ff", 0, 0, 2);
  /** the group's frame inverted (world -> frame) */
  readonly inv = new THREE.Matrix4();
  /** while the loader warms the city's shaders everything stays drawn (empty), so its shaders
   *  compile then and not at the moment the portal bursts */
  warming = true;

  constructor(tier: FxTier) {
    frameAt(districtCenter(PORTAL.district) + PORTAL.ds, PORTAL.z, 0, this.group.matrix);
    this.group.matrixAutoUpdate = false;
    this.group.updateMatrixWorld(true);
    this.inv.copy(this.group.matrix).invert();
    this.storm = new Storm(TIP, STORM.steps[tier], STORM.resolution[tier]);
    this.storm.frame.matrix.copy(this.group.matrix);
    this.storm.frame.updateMatrixWorld(true);
    const G = PORTAL.gate;
    this.mist = new Mist(portalGlow, new THREE.Vector3(0, G.h, -G.y));
    this.vortex = new Vortex(VORTEX.layers[tier]);
    this.light.position.set(0, G.h - 1.5, -G.y - 3.5);
    this.group.add(this.storm.mesh, this.lightning.mesh, this.sparks.mesh, this.mist.mesh, this.vortex.frame, this.light);
  }

  /** a point in the frame to world */
  toWorld(p: THREE.Vector3, out = new THREE.Vector3()) {
    return out.copy(p).applyMatrix4(this.group.matrix);
  }

  /** world to the frame */
  toLocal(p: THREE.Vector3, out = new THREE.Vector3()) {
    return out.copy(p).applyMatrix4(this.inv);
  }

  update(now: number, camera: THREE.Camera) {
    this.lightning.update(now, camera.position, this.inv);
    this.sparks.update(now);
    this.storm.update(now);
    this.mist.update(now);
    this.vortex.update(now);
    this.light.intensity = portalGlow.value * 260;
    if (this.warming) {
      this.storm.mesh.visible = true;
      this.vortex.frame.traverse((o) => (o.visible = true));
      this.prime();
    }
  }

  private primed = false;
  /** one invisible bolt, spark and puff while the city loads (no power, no size): drawn with real
   *  data once, they are ready, and the first strike of a summon does not stall setting them up */
  private prime() {
    if (this.primed) return;
    this.primed = true;
    const o = new THREE.Vector3(0, 5, 0);
    const v = new THREE.Vector3(0, 1, 0);
    this.lightning.strike(o, new THREE.Vector3(0, 6, 0), { power: 0, life: 40 });
    this.sparks.spawn(o, v, { size: 0, life: 40 });
    this.mist.spawn(o, v, [0, 0], 40);
  }

  dispose() {
    this.lightning.dispose();
    this.sparks.dispose();
    this.storm.dispose();
    this.mist.dispose();
    this.vortex.dispose();
  }
}
