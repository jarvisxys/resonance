// Self-balancing wheel physics for the Probe, in unrolled ring coordinates
// (s along the ring, z across it, h = height of the bot's origin above the floor).
//
// The Probe rides one wheel and balances like a Segway: an inverted pendulum on a
// motorised wheel. To speed up it must first lean forward, and to lean forward the
// wheel briefly rolls *backwards* (the real non-minimum-phase move every balancing
// robot makes). The balance controller is underdamped, so starts, stops and bumps leave
// a small wobble. The wheel can't slide sideways: it turns by yawing and leans into
// turns. A sprung suspension fork carries the body: it sags at rest, bobs on landings,
// and loads up for hops, which are a real ballistic arc.

import type { BotDrive } from "./drive";

export const G = 16; // game gravity, a bit stronger than Earth for snappy hops
export const WHEEL_R = 0.167; // tyre contact radius
export const AXLE_DROP = 0.45; // bot origin to axle
const SAG = 0.02; // suspension sag at rest
const TOP = AXLE_DROP + WHEEL_R + SAG; // origin height with the fork fully extended
/** Origin height when standing still. */
export const REST = TOP - SAG;
/** how far she reaches round her axle, for collisions (m) */
export const BODY_R = 0.42;

const L = 0.55; // pendulum length: axle to the centre of mass
const WALK = 9;
const BOOST = 20;
const A_MAX = 7; // m/s^2 the balance controller may plan for
const A_MAX_BOOST = 12;
const A_MOTOR = 26; // what the motor can actually deliver
const VEL_GAIN = 2.6;
const DRAG = 0.12; // rolling resistance and air
const LEAN_MAX = 0.6;
const BAL_K = 64; // balance spring
const BAL_D = 8.5; //  and damper (underdamped: a little wobble reads as mass)
const ROLL_K = 55;
const ROLL_D = 7;
const YAW_K = 60;
const YAW_D = 14;
const SUS_K = G / SAG; // suspension spring, carries the body at SAG
const SUS_D = 19;
const BUMP_STOP = SAG + 0.05;
const HOP_V = 4.9;
const CROUCH = 0.09; // s the fork loads before a hop
const GRIP = 14; // how fast sideways skids die out

export type WheelInput = {
  moveX: number; // -1..1 right of the camera
  moveY: number; // -1..1 away from the camera
  boost: boolean;
  hop: boolean;
  camYaw: number;
};

export type WheelEvent = "hop" | "land" | "hardLand" | "bump" | "boost";

export type Collider = (b: WheelBody) => { nx: number; nz: number } | null;
/** Height of the ground under the body (default: the floor, h = 0). Platforms and train floors raise it. */
export type Ground = (b: WheelBody) => number;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export class WheelBody {
  s = 0;
  z = 0;
  h = REST;
  vs = 0;
  vz = 0;
  vh = 0;
  yaw = 0;
  yawRate = 0;
  /** forward lean, rad (+ = top ahead of the wheel) */
  pitch = 0;
  pitchRate = 0;
  /** sideways lean, rad (+ = top to the Probe's right) */
  roll = 0;
  rollRate = 0;
  /** speed along the heading, and sideways skid */
  v = 0;
  vLat = 0;
  /** rolling angle of the wheel, rad */
  wheel = 0;
  wheelRate = 0;
  /** realised acceleration of the body in its own frame (forward, right) */
  accF = 0;
  accR = 0;
  /** 0..1: braking hard (tail light, braced hands) and fighting for balance (flailing hands) */
  brake = 0;
  flail = 0;
  grounded = true;
  boosting = false;
  /** Height of the ground under the wheel (0 = the floor); set each substep by the ground function. */
  ground = 0;

  private crouchT = 0;
  private airborne = false;
  private minVh = 0;

  constructor(private emit: (e: WheelEvent) => void = () => {}) {}

  get speed() {
    return Math.hypot(this.vs, this.vz);
  }

  get forwardSpeed() {
    return this.v;
  }

  /** How far the wheel is pushed up into the fork (0 = fully extended). */
  get squash() {
    return clamp(this.ground + TOP - this.h, 0, BUMP_STOP);
  }

  /** Height above the ground. */
  get altitude() {
    return this.h - this.ground;
  }

  step(rawDt: number, inp: WheelInput, collide?: Collider, groundOf?: Ground) {
    const total = Math.min(rawDt, 0.1);
    const n = Math.max(1, Math.ceil(total / (1 / 120)));
    for (let i = 0; i < n; i++) {
      this.ground = groundOf ? groundOf(this) : 0;
      this.sub(total / n, inp, collide, i === 0);
    }
  }

  private sub(dt: number, inp: WheelInput, collide: Collider | undefined, first: boolean) {
    const top = this.ground + TOP; // origin height with the fork fully extended, over this ground
    const touching = this.h <= top + 0.002;

    // ---- what the pilot wants ----
    const mag = Math.min(1, Math.hypot(inp.moveX, inp.moveY));
    const moving = mag > 0.05;
    const dir = inp.camYaw + Math.atan2(inp.moveX, inp.moveY);
    const boost = inp.boost && moving;
    if (first && boost && !this.boosting) this.emit("boost");
    this.boosting = boost;
    const err = moving ? wrapAngle(dir - this.yaw) : 0;
    // a wheel only rolls forward: slow down while turning to face the new way
    const vWant = moving ? (boost ? BOOST : WALK) * mag * Math.max(0, Math.cos(err)) ** 2 : 0;

    // ---- heading: turn on the spot or carve, leaning into it ----
    const yawAcc = moving ? YAW_K * err - YAW_D * this.yawRate : -YAW_D * this.yawRate;
    this.yawRate += yawAcc * dt;
    this.yawRate = clamp(this.yawRate, -7, 7);
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);

    // ---- balance: lean to accelerate; the wheel does whatever keeps the top up ----
    const aMax = boost ? A_MAX_BOOST : A_MAX;
    const aWant = clamp(VEL_GAIN * (vWant - this.v) + DRAG * this.v, -aMax, aMax);
    let wheelAcc = 0;
    if (touching) {
      const leanWant = clamp(Math.atan2(aWant, G), -0.5, 0.5);
      const th = this.pitch;
      const ctrl = BAL_K * (th - leanWant) + BAL_D * this.pitchRate;
      wheelAcc = clamp((G * Math.sin(th) + L * ctrl) / Math.cos(th), -A_MOTOR, A_MOTOR);
      // inverted pendulum on an accelerating base
      const thAcc = (G * Math.sin(th) - wheelAcc * Math.cos(th)) / L;
      this.pitchRate += thAcc * dt;
    } else {
      // in the air the wheel spins up or down to rock the body level (reaction torque)
      this.pitchRate += (-24 * this.pitch - 5 * this.pitchRate) * dt;
    }
    this.pitch = clamp(this.pitch + this.pitchRate * dt, -LEAN_MAX, LEAN_MAX);
    if (Math.abs(this.pitch) >= LEAN_MAX) this.pitchRate *= 0.5;

    // sideways: lean into the turn against the centripetal pull, with a little sway
    const rollWant = clamp(Math.atan2(this.v * this.yawRate, G), -0.45, 0.45);
    this.rollRate += (ROLL_K * (rollWant - this.roll) - ROLL_D * this.rollRate) * dt;
    this.roll += this.rollRate * dt;

    // ---- rolling ----
    if (touching) {
      this.v += (wheelAcc - DRAG * this.v) * dt;
      this.vLat *= Math.exp(-GRIP * dt);
    } else {
      this.v -= DRAG * 0.3 * this.v * dt;
    }
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const pvs = this.vs;
    const pvz = this.vz;
    this.vs = this.v * cy - this.vLat * sy;
    this.vz = this.v * sy + this.vLat * cy;
    this.s += this.vs * dt;
    this.z += this.vz * dt;
    const targetRate = touching ? this.v / WHEEL_R : this.wheelRate * Math.exp(-0.8 * dt);
    this.wheelRate += (targetRate - this.wheelRate) * (touching ? 1 : 0.02);
    this.wheel += this.wheelRate * dt;

    // ---- suspension and hops ----
    if (inp.hop && first && this.grounded && this.crouchT <= 0) {
      this.crouchT = CROUCH;
    }
    let ah = -G;
    if (touching) {
      const comp = top - this.h;
      ah += Math.max(0, SUS_K * comp - SUS_D * this.vh);
      if (this.crouchT > 0) {
        this.crouchT -= dt;
        ah -= 30; // load the fork...
        if (this.crouchT <= 0) {
          this.vh = HOP_V; // ...and spring off it
          this.h = Math.max(this.h, top - SAG);
          this.emit("hop");
          ah = -G;
        }
      }
    }
    this.vh += ah * dt;
    this.h += this.vh * dt;
    if (this.h < top - BUMP_STOP) {
      // fork bottoms out
      this.h = top - BUMP_STOP;
      if (this.vh < 0) this.vh = 0;
    }

    // ---- landing ----
    if (this.h > top + 0.12) this.airborne = true;
    if (this.airborne) this.minVh = Math.min(this.minVh, this.vh);
    if (this.airborne && this.h <= top) {
      this.airborne = false;
      const hard = this.minVh < -6.5;
      this.emit(hard ? "hardLand" : "land");
      // the impact rocks the body over the wheel
      this.pitchRate += this.v * 0.06 + (hard ? 1.2 : 0.4) * Math.sign(this.pitch || 1);
      this.minVh = 0;
    }
    this.grounded = !this.airborne && touching && this.crouchT <= 0;

    // ---- collisions ----
    if (collide) {
      const hit = collide(this);
      if (hit) {
        const vn = this.vs * hit.nx + this.vz * hit.nz;
        if (vn < 0) {
          const ns = this.vs - 1.4 * vn * hit.nx;
          const nz = this.vz - 1.4 * vn * hit.nz;
          this.v = ns * cy + nz * sy;
          this.vLat = -ns * sy + nz * cy;
          // the wheel stops, the top carries on: it rocks and wobbles back upright
          const kf = hit.nx * cy + hit.nz * sy;
          const kr = -hit.nx * sy + hit.nz * cy;
          this.pitchRate += vn * kf * 0.5;
          this.rollRate += vn * kr * 0.35;
          if (vn < -5 && first) this.emit("bump");
        }
      }
    }

    // ---- what the body feels, and what the hands and lights show ----
    const axS = (this.vs - pvs) / dt;
    const axZ = (this.vz - pvz) / dt;
    const prevF = this.accF;
    this.accF = prevF + (axS * cy + axZ * sy - prevF) * 0.25;
    this.accR = this.v * this.yawRate;
    const braking = Math.abs(this.v) > 1 && aWant * Math.sign(this.v) < -2 ? 1 : 0;
    this.brake += (braking - this.brake) * (1 - Math.exp(-12 * dt));
    const wobble = clamp(Math.abs(this.pitchRate) * 0.22 + Math.abs(this.rollRate) * 0.3 + (this.airborne ? 0.5 : 0), 0, 1);
    this.flail += (wobble - this.flail) * (1 - Math.exp(-10 * dt));
  }
}

/** Copies the physics state the model animates from into a drive. */
export function writeDrive(d: BotDrive, b: WheelBody) {
  d.speed = b.speed;
  d.boostFrac = Math.min(1, Math.max(0, (b.speed - WALK) / (BOOST - WALK)));
  d.turnRate = b.yawRate;
  d.vh = b.vh;
  d.grounded = b.grounded;
  d.altitude = b.altitude;
  d.pitch = b.pitch;
  d.roll = b.roll;
  d.accF = b.accF;
  d.accR = b.accR;
  d.wheel = b.wheel;
  d.squash = b.squash - SAG;
  d.brake = b.brake;
  d.flail = b.flail;
}
