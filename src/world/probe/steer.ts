import { deltaS } from "../ring/geometry";
import type { Ground } from "../bot/wheel";
import { probe } from "./physics";
import type { Route } from "./route";

// Lyra driven by something else than the visitor, on her own wheel: this says where she is and how fast,
// her balance and lean stay the wheel's own (bot/wheel.ts). Whoever uses it holds her (probe/away.ts).

/** her walking speed (bot/wheel.ts), for the lean the wheel gives her */
const WALK = 9;
/** how fast she turns on the spot (rad/s, on average) */
const TURN = 3.4;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (u: number) => u * u * (3 - 2 * u);

export class Steer {
  private way: Route | null = null;
  private s0 = 0;
  /** seconds since she set off; the turn before it: from where, how far round, how long it takes */
  private t = 0;
  private from = 0;
  private turn = 0;
  private turning = 0;

  constructor(private ground: Ground) {}

  /** she is where she was sent, and still */
  get done() {
    return !this.way && this.t >= this.turning;
  }

  /** along a way laid from `s0`: turns to it first, then rolls */
  go(s0: number, way: Route) {
    this.way = way;
    this.s0 = s0;
    this.toward(way.heading);
  }

  /** turns on the spot */
  face(yaw: number) {
    this.way = null;
    this.toward(yaw);
  }

  private toward(yaw: number) {
    this.t = 0;
    this.from = probe.yaw;
    this.turn = wrap(yaw - probe.yaw);
    this.turning = Math.abs(this.turn) / TURN;
  }

  /** one frame on her way (or on the spot, turning) */
  step(dt: number) {
    this.t += dt;
    const u = this.turning > 0 ? clamp(this.t / this.turning, 0, 1) : 1;
    const yaw = this.from + this.turn * smooth(u);
    if (!this.way || u < 1) {
      this.put(probe.s, probe.z, yaw, 0, dt);
      return;
    }
    const at = this.way.get(this.t - this.turning);
    const there = this.t - this.turning >= this.way.time;
    this.put(this.s0 + at.x, at.z, at.yaw, there ? 0 : at.v, dt);
    if (!there) return;
    this.way = null;
    this.t = this.turning = 0;
  }

  /** at a place this frame, at a speed: the wheel leans and sways as if she had driven there */
  put(s: number, z: number, yaw: number, v: number, dt: number) {
    const rate = clamp(wrap(yaw - probe.yaw) / Math.max(dt, 1e-3), -6, 6);
    probe.v = v;
    probe.yawRate = rate;
    probe.s += deltaS(probe.s, s);
    probe.z = z;
    probe.step(dt, { moveX: 0, moveY: v / WALK, boost: false, hop: false, camYaw: yaw }, undefined, this.ground);
    probe.s = s;
    probe.z = z;
    probe.yaw = wrap(yaw);
    probe.v = v;
    probe.yawRate = rate;
  }
}
