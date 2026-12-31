import * as THREE from "three/webgpu";
import type { WheelBody } from "../bot/wheel";
import { input } from "../input";
import { SOCIAL } from "./config";

// The social world's camera (socialStage.camera). Driving, it is the city's chase camera
// (CameraDirector's pilot) on flat ground: drag to look, wheel to zoom, Q / E to turn, drifting
// back behind Lyra while she drives, pulling in when a display or the sign is in the way. Viewing a
// display it glides to a framed shot of it and back. The visit's cinematic parts (trip.ts) place
// it themselves (`shot`), and the chase eases in from wherever they left it (`handFrom`).

const HEAD = 0.34;
const PITCH = { min: -0.62, max: 1.2, rest: 0.18 };
const DIST = { min: 1.0, max: 14, rest: 4.6 };

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

export type Blocked = (x: number, y: number, z: number) => boolean;

export class SocialCamera {
  yaw = Math.PI / 2;
  pitch = PITCH.rest;
  dist = DIST.rest;
  yawS = Math.PI / 2;
  pitchS = PITCH.rest;
  distS = DIST.rest;
  distCol = DIST.rest;
  /** 0..1 easing in from the last shot */
  private handoff = 1;
  private fromPos = new THREE.Vector3();
  private fromLook = new THREE.Vector3();
  /** the framed shot of a display: gliding to it (k), where it looks from and at */
  focusOn = false;
  focusK = 0;
  readonly focusPos = new THREE.Vector3();
  readonly focusLook = new THREE.Vector3();
  /** what the camera does this frame */
  readonly pos = new THREE.Vector3();
  readonly look = new THREE.Vector3();
  fov = 62;
  private lastLook = new THREE.Vector3();
  private shake = 0;

  /** the chase takes over from where a shot left the camera, behind her facing `yaw` */
  handFrom(yaw: number, pitch = PITCH.rest) {
    this.fromPos.copy(this.pos);
    this.fromLook.copy(this.lastLook);
    this.yaw = this.yawS = yaw;
    this.pitch = this.pitchS = pitch;
    this.dist = DIST.rest;
    this.handoff = 0;
  }

  /** frame display `i` (or let go: null) */
  frame(slot: { x: number; z: number; nx: number; nz: number } | null) {
    this.focusOn = !!slot;
    if (!slot) return;
    const F = SOCIAL.frame;
    this.focusPos.set(slot.x + slot.nx * F.back, F.eye, slot.z + slot.nz * F.back);
    this.focusLook.set(slot.x, F.aim, slot.z);
  }

  kick(v: number) {
    this.shake = Math.max(this.shake, v);
  }

  /** a placed shot (the cinematic parts) */
  shot(pos: THREE.Vector3, look: THREE.Vector3, fov: number) {
    this.pos.copy(pos);
    this.look.copy(look);
    this.fov = fov;
  }

  /** the chase camera round her; `still`: the visitor may not look round (she is not theirs yet) */
  pilot(dt: number, b: WheelBody, blocked: Blocked, reduced: boolean, still = false) {
    if (still || this.focusOn) {
      input.lookDX = input.lookDY = input.zoom = 0;
    }
    this.yaw += input.lookDX * 0.0045 + (still ? 0 : input.camTurn * 2.2 * dt);
    this.pitch = clamp(this.pitch + input.lookDY * 0.0035, PITCH.min, PITCH.max);
    this.dist = clamp(this.dist * Math.exp(input.zoom * 0.0012), DIST.min, DIST.max);
    input.lookDX = input.lookDY = input.zoom = 0;
    const idleLook = (performance.now() - input.lastLook) / 1000;
    if (idleLook > 1.5 && b.speed > 2) {
      const diff = wrapAngle(b.yaw - this.yaw);
      const k = 1 - Math.exp(-1.2 * dt * Math.min(1, b.speed / 11));
      if (Math.abs(diff) < 2) this.yaw += diff * k;
      this.pitch += (PITCH.rest - this.pitch) * (1 - Math.exp(-0.5 * dt));
    }
    const kr = 1 - Math.exp(-14 * dt);
    this.yawS += wrapAngle(this.yaw - this.yawS) * kr;
    this.pitchS += (this.pitch - this.pitchS) * kr;
    this.distS += (this.dist - this.distS) * (1 - Math.exp(-6 * dt));

    // pull in when something is in the way
    const headH = b.h + HEAD;
    const horiz = this.distS * Math.cos(this.pitchS);
    const ox = -Math.cos(this.yawS) * horiz;
    const oz = -Math.sin(this.yawS) * horiz;
    const oh = this.distS * Math.sin(this.pitchS);
    let free = 1;
    const STEPS = 16;
    for (let i = 1; i <= STEPS; i++) {
      const t = i / STEPS;
      if (blocked(b.s + ox * t, Math.max(0.3, headH + oh * t), b.z + oz * t)) {
        free = (i - 1) / STEPS;
        break;
      }
    }
    const want = this.distS * Math.max(free, 0.1);
    this.distCol += (want - this.distCol) * (1 - Math.exp(-(want < this.distCol ? 30 : 4) * dt));
    const f = this.distCol / Math.max(this.distS, 1e-3);
    this.pos.set(b.s + ox * f, Math.max(0.3, headH + oh * f), b.z + oz * f);
    const lift = Math.max(0, -this.pitchS) * 12;
    this.look.set(b.s + Math.cos(this.yawS) * 1.6, headH + 0.45 + lift, b.z + Math.sin(this.yawS) * 1.6);

    if (this.handoff < 1) {
      this.handoff = Math.min(1, this.handoff + dt / 1.3);
      const k = ease(this.handoff);
      this.look.lerpVectors(this.fromLook, this.look, k);
      this.pos.lerpVectors(this.fromPos, this.pos, k);
    }
    // the framed shot of a display
    this.focusK = clamp(this.focusK + (this.focusOn ? dt : -dt) / SOCIAL.frame.glide, 0, 1);
    if (this.focusK > 0) {
      const k = reduced ? (this.focusOn ? 1 : 0) : ease(this.focusK);
      this.pos.lerp(this.focusPos, k);
      this.look.lerp(this.focusLook, k);
    }
    this.fov += (62 - this.fov) * (1 - Math.exp(-3 * dt));
  }

  /** onto the camera */
  apply(camera: THREE.PerspectiveCamera, dt: number, aspect: number, reduced: boolean) {
    camera.position.copy(this.pos);
    if (this.shake > 0.001 && !reduced) {
      const s = this.shake * 0.05;
      const t = performance.now() / 1000;
      camera.position.x += Math.sin(t * 41) * s;
      camera.position.y += Math.sin(t * 37 + 1) * s;
    }
    this.shake *= Math.exp(-dt * 5);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.look);
    this.lastLook.copy(this.look);
    if (Math.abs(camera.fov - this.fov) > 0.02 || Math.abs(camera.aspect - aspect) > 1e-4) {
      camera.fov = this.fov;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }
}
