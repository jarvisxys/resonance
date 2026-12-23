import * as THREE from "three/webgpu";
import { float, pow, uniform, uv } from "three/tsl";
import { colors } from "@/styles/tokens";

// Hand repulsors: a jet of light from each palm, pointing down in the bot's frame,
// flickering a little. The Loop line's lift flies Lyra up its shaft on these
// (BotDrive.thrust). Built once per bot; nothing is drawn while thrust is zero.

/** Jet sizes (m): the soft outer flame and the hot core; flicker depth and speed. */
const JET = { outer: { r: 0.09, len: 0.66 }, core: { r: 0.045, len: 0.34 }, flicker: 0.18, speed: 31 };

function jetMaterial(hex: string, k: number, level: Repulsors["level"]) {
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  // bright at the palm, fading to nothing at the tip (cone uv.y runs 0 at the base, 1 at the tip)
  const fade = pow(float(1).sub(uv().y), float(1.7));
  m.colorNode = uniform(new THREE.Color(hex).multiplyScalar(k)).mul(fade).mul(level);
  return m;
}

function cone(r: number, len: number) {
  const g = new THREE.ConeGeometry(r, len, 18, 1, true);
  g.rotateX(Math.PI); // tip down
  g.translate(0, -len / 2, 0); // base at the palm
  return g;
}

export class Repulsors {
  readonly group = new THREE.Group();
  readonly level = uniform(0);
  private jets: THREE.Group[] = [];
  private geos = [cone(JET.outer.r, JET.outer.len), cone(JET.core.r, JET.core.len), new THREE.SphereGeometry(0.05, 12, 8)];
  private mats = [jetMaterial(colors.ionCyan, 2.4, this.level), jetMaterial("#ffffff", 3.2, this.level), jetMaterial("#e6fbff", 3, this.level)];
  private v = new THREE.Vector3();
  private inv = new THREE.Matrix4();

  constructor() {
    for (let k = 0; k < 2; k++) {
      const jet = new THREE.Group();
      jet.add(new THREE.Mesh(this.geos[0], this.mats[0]), new THREE.Mesh(this.geos[1], this.mats[1]), new THREE.Mesh(this.geos[2], this.mats[2]));
      jet.renderOrder = 4;
      this.jets.push(jet);
      this.group.add(jet);
    }
    this.group.visible = false;
  }

  /** Places the jets under the hands (in `frame`'s space, which they hang in) and sets their strength. */
  update(hands: (THREE.Object3D | undefined)[], frame: THREE.Object3D, thrust: number, t: number) {
    this.group.visible = thrust > 0.01;
    if (!this.group.visible) return;
    this.inv.copy(frame.matrixWorld).invert();
    hands.forEach((h, k) => {
      const jet = this.jets[k];
      if (!h) return;
      h.getWorldPosition(this.v).applyMatrix4(this.inv);
      jet.position.copy(this.v);
      jet.position.y -= 0.06;
      const f = 1 + Math.sin(t * JET.speed + k * 1.7) * JET.flicker * 0.6 + Math.sin(t * JET.speed * 1.9 + k) * JET.flicker * 0.4;
      jet.scale.set(1, thrust * f, 1);
    });
    this.level.value = thrust;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
  }
}
