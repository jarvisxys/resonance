import * as THREE from "three/webgpu";
import { Fn, atan, cos, float, mx_noise_float, normalView, positionLocal, positionViewDirection, pow, sin, smoothstep, uniform, uv, vec2, vec3 } from "three/tsl";
import { colors } from "@/styles/tokens";
import type { Nozzle } from "./drive";

// Hand repulsors: a jet of light out of each palm. The Loop line's lift flies Lyra up its shaft on
// them and she flies into the portal on them (BotDrive.thrust; thrustAim turns them from straight
// down, for hovering and climbing, to out of the palms, for flying). Each jet is soft light, not a
// shape: a short white-hot core banded with shock diamonds inside a plume that spreads, churns and
// breaks into tongues as it streams away, both fading out at their silhouettes so they read as
// glowing gas from any side; at the palm
// a white-hot emitter, a disc with a bright ring that carries the look seen end-on (from behind
// her as she flies), and a ball of glow. Built once per bot; nothing is drawn while thrust is zero,
// except while the city's shaders warm up (`prime`): then they are drawn dark, never culled, so they
// compile with everything else and the first lift-off does not stall.

/** sizes (m): the plume (narrow at the palm, spreading as it streams away), the hot core inside it
 *  (narrowing to a point), the emitter disc, the glow at the palm; shock diamonds along the core;
 *  flicker depth and speed; how fast the plume churns along (m/s) */
const JET = {
  plume: { r0: 0.035, r1: 0.17, len: 0.85 },
  core: { r0: 0.026, r1: 0.004, len: 0.3 },
  disc: 0.085,
  glow: 0.065,
  diamonds: 3,
  flicker: 0.18,
  speed: 31,
  churn: 9,
};
const DOWN = new THREE.Vector3(0, -1, 0);

type Level = THREE.Node<"float">;

function additive() {
  return new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
}

/** seen side-on a cone's middle faces the eye and its rim is edge-on: fade the rim out */
const soft = (p: number) => smoothstep(0.0, 1.0, normalView.dot(positionViewDirection).abs()).pow(p);

/** 0 at the palm, 1 at the jet's end (the geometry runs down from the palm) */
const alongJet = (len: number) => positionLocal.y.negate().div(len).clamp(0, 1);

function plumeMaterial(level: Level, time: Level) {
  const m = additive();
  m.colorNode = Fn(() => {
    const along = alongJet(JET.plume.len);
    const a = atan(positionLocal.z, positionLocal.x);
    // churning as it streams away, breaking into tongues (noise on a circle round it: no seam)
    const n = mx_noise_float(vec3(cos(a).mul(1.6), sin(a).mul(1.6), along.mul(6).sub(time.mul(JET.churn))));
    const fade = pow(float(1).sub(along), float(1.4)).mul(smoothstep(0, 0.06, along));
    const c = vec3(...new THREE.Color(colors.ionCyan).toArray()).mul(1.5);
    return c.mul(fade).mul(n.mul(0.5).add(0.5).mul(0.65).add(0.35)).mul(soft(2)).mul(level);
  })();
  return m;
}

function coreMaterial(level: Level, time: Level) {
  const m = additive();
  m.colorNode = Fn(() => {
    const along = alongJet(JET.core.len);
    const fade = float(1).sub(along);
    // standing shock diamonds, shivering a little
    const band = along.mul(JET.diamonds * Math.PI * 2).sub(sin(time.mul(23)).mul(0.25)).cos().mul(0.5).add(0.5);
    const shock = band.pow(2).mul(0.6).add(0.55);
    return vec3(0.85, 0.97, 1.0).mul(3.2).mul(fade).mul(shock).mul(soft(1)).mul(level);
  })();
  return m;
}

function discMaterial(level: Level) {
  const m = additive();
  m.colorNode = Fn(() => {
    const r = uv().sub(vec2(0.5)).length().mul(2);
    const core = r.div(0.42).pow(2).negate().exp();
    const ring = r.sub(0.78).div(0.09).pow(2).negate().exp();
    return vec3(0.9, 0.98, 1.0).mul(core.mul(3.2)).add(vec3(0.45, 0.85, 1.0).mul(ring.mul(2.2))).mul(level);
  })();
  return m;
}

function glowMaterial(level: Level) {
  const m = additive();
  m.side = THREE.FrontSide;
  m.colorNode = vec3(0.8, 0.95, 1.0).mul(3).mul(soft(2.2)).mul(level);
  return m;
}

/** an open tube from radius r0 at the palm to r1 at its end, running down from the palm */
function tube(r0: number, r1: number, len: number) {
  const g = new THREE.CylinderGeometry(r0, r1, len, 24, 8, true);
  g.translate(0, -len / 2, 0);
  return g;
}

export class Repulsors {
  readonly group = new THREE.Group();
  readonly level = uniform(0);
  private time = uniform(0);
  /** per hand: the jet (placed and pointed), its streaming part (stretched with the thrust) and
   *  the emitter at the palm (grown with it) */
  private jets: { jet: THREE.Group; stream: THREE.Group; palm: THREE.Group }[] = [];
  private geos = [tube(JET.plume.r0, JET.plume.r1, JET.plume.len), tube(JET.core.r0, JET.core.r1, JET.core.len), new THREE.CircleGeometry(JET.disc, 32), new THREE.SphereGeometry(JET.glow, 14, 10)];
  private mats = [plumeMaterial(this.level, this.time), coreMaterial(this.level, this.time), discMaterial(this.level), glowMaterial(this.level)];
  private v = new THREE.Vector3();
  private normal = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private inv = new THREE.Matrix4();
  private frameQ = new THREE.Quaternion();
  private invQ = new THREE.Quaternion();

  constructor() {
    for (let k = 0; k < 2; k++) {
      const jet = new THREE.Group();
      const stream = new THREE.Group();
      stream.add(new THREE.Mesh(this.geos[0], this.mats[0]), new THREE.Mesh(this.geos[1], this.mats[1]));
      const palm = new THREE.Group();
      const disc = new THREE.Mesh(this.geos[2], this.mats[2]);
      disc.rotation.x = Math.PI / 2; // facing along the jet
      disc.position.y = -0.012;
      palm.add(disc, new THREE.Mesh(this.geos[3], this.mats[3]));
      jet.add(stream, palm);
      jet.traverse((o) => {
        o.renderOrder = 4;
        o.frustumCulled = false; // tiny, and drawn wherever she is when the shaders warm up
      });
      this.jets.push({ jet, stream, palm });
      this.group.add(jet);
    }
    // drawn (dark) until the first update says otherwise, so a warm-up straight after mounting sees them
    this.group.visible = true;
  }

  /** Places the jets at the hands (in `frame`'s space, which they hang in), points them (aim: 0
   *  straight down in that frame, 1 out of the palms) and sets their strength; `prime` keeps them
   *  drawn, dark, while the shaders warm up. While they fire, `out` gets where they leave the
   *  palms, in world space. */
  update(hands: (THREE.Object3D | undefined)[], frame: THREE.Object3D, thrust: number, t: number, aim = 0, prime = false, out?: Nozzle[]) {
    const on = thrust > 0.01;
    this.group.visible = on || prime;
    if (!this.group.visible) return;
    if (!on) thrust = 0.05; // primed: a real size, no light
    this.time.value = t;
    this.inv.copy(frame.matrixWorld).invert();
    frame.getWorldQuaternion(this.frameQ);
    this.invQ.copy(this.frameQ).invert();
    hands.forEach((h, k) => {
      const { jet, stream, palm } = this.jets[k];
      if (!h) return;
      // the palm faces in toward the body at rest: +x of glTF hand_L (the Probe's right hand,
      // at -x), -x of hand_R
      h.getWorldQuaternion(this.q);
      this.normal.set(k === 0 ? 1 : -1, 0, 0).applyQuaternion(this.q).applyQuaternion(this.invQ);
      this.dir.copy(DOWN).lerp(this.normal, Math.min(1, Math.max(0, aim))).normalize();
      h.getWorldPosition(this.v).applyMatrix4(this.inv);
      jet.position.copy(this.v).addScaledVector(this.dir, 0.06);
      jet.quaternion.setFromUnitVectors(DOWN, this.dir);
      const n = on ? out?.[k] : undefined;
      if (n) {
        this.v.copy(jet.position).applyMatrix4(frame.matrixWorld);
        n.at[0] = this.v.x;
        n.at[1] = this.v.y;
        n.at[2] = this.v.z;
        this.v.copy(this.dir).applyQuaternion(this.frameQ);
        n.dir[0] = this.v.x;
        n.dir[1] = this.v.y;
        n.dir[2] = this.v.z;
      }
      const f = 1 + Math.sin(t * JET.speed + k * 1.7) * JET.flicker * 0.6 + Math.sin(t * JET.speed * 1.9 + k) * JET.flicker * 0.4;
      stream.scale.set(1, Math.max(0.02, thrust * f), 1);
      palm.scale.setScalar(Math.min(1.2, Math.sqrt(thrust)) * (0.94 + (f - 1) * 0.3));
    });
    this.level.value = on ? Math.min(1.4, thrust) : 0;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
  }
}
