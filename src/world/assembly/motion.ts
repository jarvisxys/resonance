import * as THREE from "three/webgpu";
import { ASSEMBLY } from "./config";
import type { Rig } from "./rigs";

// Joint maths for the two articulated rigs: closed-form inverse kinematics for the 6-axis
// arm, and pose + gait for the biped. Joints are empties in the glTF with identity rest
// rotation: the arm and the biped's limbs run along +y at rest, the front is -z.

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const smooth = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ---------------------------------------------------------------- the arm
const _inv = new THREE.Matrix4();
const _p = new THREE.Vector3();

/**
 * Points the arm's tool tip at `target` (in the space of the arm root's parent). `lean` is
 * the tool's angle from straight up in the arm's vertical plane (pi = pointing down), `roll`
 * turns the tool about its own axis. Elbow-up solution; out-of-reach targets get the
 * closest stretch toward them. Returns false if the target was out of reach.
 */
export function solveArm(rig: Rig, target: THREE.Vector3, lean: number, roll = 0) {
  const A = ASSEMBLY.arm;
  rig.root.updateMatrix();
  _p.copy(target).applyMatrix4(_inv.copy(rig.root.matrix).invert());
  const yaw = Math.atan2(-_p.x, -_p.z);
  const f = Math.hypot(_p.x, _p.z);
  const dx = f - A.tool * Math.sin(lean);
  const dy = _p.y - A.tool * Math.cos(lean) - A.shoulder;
  const raw = Math.hypot(dx, dy);
  const d = clamp(raw, Math.abs(A.upper - A.fore) + 0.05, A.upper + A.fore - 0.002);
  const a3 = Math.acos(clamp((d * d - A.upper ** 2 - A.fore ** 2) / (2 * A.upper * A.fore), -1, 1));
  const a2 = Math.atan2(dx, dy) - Math.atan2(A.fore * Math.sin(a3), A.upper + A.fore * Math.cos(a3));
  const a5 = lean - a2 - a3;
  rig.get("arm_j1").rotation.y = yaw;
  rig.get("arm_j2").rotation.x = -a2;
  rig.get("arm_j3").rotation.x = -a3;
  rig.get("arm_j5").rotation.x = -a5;
  rig.get("arm_j6").rotation.y = roll;
  return raw <= A.upper + A.fore;
}

/** Eases the arm's tool between keyframes: the driver asks `next()` for each new one. */
export type ArmKey = { p: THREE.Vector3; lean: number; dur: number; act?: "weld" | "spin" | "scan" };

export class ArmDriver {
  readonly p = new THREE.Vector3();
  lean = Math.PI * 0.75;
  roll = 0;
  act: ArmKey["act"] = undefined;
  private from = new THREE.Vector3();
  private fromLean = this.lean;
  private key: ArmKey | null = null;
  private t = 0;
  constructor(
    readonly rig: Rig,
    private next: (d: ArmDriver) => ArmKey,
    start: THREE.Vector3,
  ) {
    this.p.copy(start);
    this.from.copy(start);
  }

  update(dt: number) {
    if (!this.key || this.t >= this.key.dur) {
      this.from.copy(this.p);
      this.fromLean = this.lean;
      this.key = this.next(this);
      this.t = 0;
    }
    const k = this.key;
    this.t += dt;
    const e = smooth(this.t / Math.max(k.dur, 1e-3));
    this.p.lerpVectors(this.from, k.p, e);
    this.lean = lerp(this.fromLean, k.lean, e);
    // a key that holds the tool where it already is carries the action (weld, spin, scan)
    this.act = this.from.distanceToSquared(k.p) < 1e-4 ? k.act : undefined;
    if (this.act === "spin") this.roll += dt * 14;
    solveArm(this.rig, this.p, this.lean, this.roll);
  }

  /** hand the arm to someone else (the visitor) and back */
  hold(p: THREE.Vector3, lean: number) {
    this.p.copy(p);
    this.lean = lean;
    this.key = null;
    solveArm(this.rig, this.p, this.lean, this.roll);
  }
}

// ---------------------------------------------------------------- the biped
export type Pose = {
  hipL: number; hipR: number; kneeL: number; kneeR: number; ankleL: number; ankleR: number;
  shL: number; shR: number; abdL: number; abdR: number; elL: number; elR: number;
  waistX: number; waistY: number; waistZ: number; neckX: number; neckY: number;
};

export const STAND: Pose = {
  hipL: 0, hipR: 0, kneeL: 0, kneeR: 0, ankleL: 0, ankleR: 0,
  shL: 0.05, shR: 0.05, abdL: 0.08, abdR: 0.08, elL: 0.15, elR: 0.15,
  waistX: 0, waistY: 0, waistZ: 0, neckX: 0, neckY: 0,
};

/** a few poses for the gallery and the idle robots */
export const POSES: Record<string, Pose> = {
  stand: STAND,
  ready: { ...STAND, hipL: 0.25, hipR: 0.25, kneeL: -0.5, kneeR: -0.5, ankleL: 0.25, ankleR: 0.25, shL: 0.5, shR: 0.5, elL: 1.2, elR: 1.2, waistX: 0.12 },
  wave: { ...STAND, abdR: 2.6, elR: 0.7, neckY: -0.3, waistY: -0.1 },
  tpose: { ...STAND, abdL: 1.5, abdR: 1.5, elL: 0, elR: 0 },
  look: { ...STAND, shL: -0.2, abdL: 0.3, elL: 1.9, neckY: 0.6, neckX: -0.15, waistY: 0.25 },
  hero: { ...STAND, hipL: -0.15, hipR: 0.3, kneeL: -0.15, kneeR: -0.2, abdL: 0.45, abdR: 0.45, elL: 0.4, elR: 0.4, neckX: -0.12 },
  arms_up: { ...STAND, abdL: 2.7, abdR: 2.7, elL: 0.2, elR: 0.2, neckX: -0.3 },
  charge: { ...STAND, shL: 0.1, shR: 0.1, abdL: 0.18, abdR: 0.18, elL: 0.5, elR: 0.5, neckX: 0.25 },
};

export function mixPose(a: Pose, b: Pose, t: number, out: Pose = { ...a }) {
  for (const k in a) (out as Record<string, number>)[k] = lerp((a as Record<string, number>)[k], (b as Record<string, number>)[k], t);
  return out;
}

const THIGH = 0.42;
const SHIN = 0.41;
const PELVIS_Y = 0.95;

/** Puts a pose on a biped rig; the pelvis drops so the lower foot stays on the ground. */
export function applyPose(rig: Rig, p: Pose, plant = true) {
  rig.get("bip_hip_l").rotation.x = p.hipL;
  rig.get("bip_hip_r").rotation.x = p.hipR;
  rig.get("bip_knee_l").rotation.x = p.kneeL;
  rig.get("bip_knee_r").rotation.x = p.kneeR;
  rig.get("bip_ankle_l").rotation.x = p.ankleL;
  rig.get("bip_ankle_r").rotation.x = p.ankleR;
  const sl = rig.get("bip_shoulder_l");
  const sr = rig.get("bip_shoulder_r");
  sl.rotation.set(p.shL, 0, -p.abdL, "ZXY");
  sr.rotation.set(p.shR, 0, p.abdR, "ZXY");
  rig.get("bip_elbow_l").rotation.x = p.elL;
  rig.get("bip_elbow_r").rotation.x = p.elR;
  rig.get("bip_waist").rotation.set(-p.waistX, p.waistY, p.waistZ);
  rig.get("bip_neck").rotation.set(-p.neckX, p.neckY, 0);
  if (plant) {
    const ext = (h: number, k: number) => THIGH * Math.cos(h) + SHIN * Math.cos(h + k);
    const reach = Math.max(ext(p.hipL, p.kneeL), ext(p.hipR, p.kneeR));
    rig.get("bip_pelvis").position.y = PELVIS_Y - (THIGH + SHIN - reach);
  }
}

/**
 * A walking pose at gait phase `ph` (radians) with stride amplitude `a` (0..1) and a
 * wobble `w` (0 = composed, 1 = barely in control) driven by the noise value `n` (-1..1).
 */
export function walkPose(ph: number, a: number, w: number, n: number, out: Pose) {
  const leg = (phase: number) => {
    const hip = (0.22 + 0.3 * a) * Math.sin(phase);
    const knee = -(0.12 + (0.45 + 0.35 * a) * Math.max(0, Math.sin(phase + 1.25)));
    const ankle = 0.18 * Math.sin(phase - 0.6) * a;
    return [hip, knee, ankle];
  };
  const [hl, kl, al] = leg(ph);
  const [hr, kr, ar] = leg(ph + Math.PI);
  out.hipL = hl; out.kneeL = kl; out.ankleL = al;
  out.hipR = hr; out.kneeR = kr; out.ankleR = ar;
  const swing = (0.18 + 0.32 * a) * (1 - w * 0.5);
  out.shL = swing * Math.sin(ph + Math.PI);
  out.shR = swing * Math.sin(ph);
  // a policy that hasn't learnt balance yet holds its arms out like a beginner on ice
  out.abdL = 0.1 + w * (0.7 + 0.4 * n);
  out.abdR = 0.1 + w * (0.7 - 0.4 * n);
  out.elL = 0.35 + w * 0.5;
  out.elR = 0.35 + w * 0.5;
  out.waistX = 0.06 + 0.04 * a + w * 0.12 * n;
  out.waistZ = 0.04 * Math.sin(ph) + w * 0.22 * n;
  out.waistY = 0.08 * Math.sin(ph);
  out.neckX = 0.05;
  out.neckY = w * 0.25 * n;
  return out;
}

/** smooth noise in -1..1 (two incommensurate sines: cheap and never repeats visibly) */
export const wob = (t: number, seed: number) =>
  0.6 * Math.sin(t * 1.7 + seed * 12.9) + 0.4 * Math.sin(t * 3.1 + seed * 7.3 + 1.1);
