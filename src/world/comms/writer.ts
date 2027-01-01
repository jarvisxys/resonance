import { districtCenter } from "../ring/layout";
import { deltaS } from "../ring/geometry";
import { groundAll, probe, probeDrive } from "../probe/physics";
import { probeAway } from "../probe/away";
import type { HandPose } from "../bot/drive";
import { COMMS } from "./config";
import { strokes, useComms } from "./state";

// Lyra at the message desk. When the form opens she rolls up to the keys on her own wheel, turns to
// them, and types what the visitor types: every letter sends the hand that would type it to its own
// key. Send presses the orange key. Between letters her hands hover and she reads the glass.

const W = COMMS.writer;
const HALF_PI = Math.PI / 2;
const STEPS = 28;
/** her walking speed (bot/wheel.ts), for the lean the wheel gives her */
const WALK = 9;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const damp = (v: number, to: number, rate: number, dt: number) => v + (to - v) * (1 - Math.exp(-rate * dt));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** a key of the desk: its row (0 nearest her), its place in the row, and the hand for it */
type Key = { row: number; k: number; hand: 0 | 1 | null };
const ROWS = ["", "zxcvbnm,.?", "asdfghjkl'", "qwertyuiop"];
const DIGITS = "1234567890";
const RIGHT = 0;
const LEFT = 1;
const SEND: Key = { row: 2, k: 12, hand: RIGHT };
const SPACE: Key = { row: 0, k: 5.9, hand: null };
const HOME: [Key, Key] = [
  { row: 2, k: 7.5, hand: RIGHT },
  { row: 2, k: 3, hand: LEFT },
];

function keyOf(ch: string): Key {
  if (ch === " ") return SPACE;
  if (ch === "\n") return SEND;
  if (ch === "\b") return { row: 3, k: 12, hand: RIGHT };
  const c = ch.toLowerCase();
  const digit = DIGITS.indexOf(c);
  if (digit >= 0) return { row: 3, k: 1 + digit, hand: digit < 5 ? LEFT : RIGHT };
  for (let row = 1; row < 4; row++) {
    const i = ROWS[row].indexOf(c);
    if (i >= 0) return { row, k: 1 + i, hand: i < 5 ? LEFT : RIGHT };
  }
  return { row: 1, k: 10, hand: RIGHT }; // any other sign
}

export class Writer {
  private own = false;
  private seen = 0;
  private stage = "";
  /** seconds since she set off; since each hand's last key; since any key */
  private t = 0;
  private tap = [9, 9];
  private idle = 9;
  private last: 0 | 1 = LEFT;
  private at: [Key, Key] = [HOME[0], HOME[1]];
  private hands: [HandPose, HandPose] = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];
  private look = 0;
  private there = false;
  /** her way there: points along it (from the keys' spot) with the distance run to each; its length, and
   *  how long it takes; the turn before it, from where, and how long */
  private way: { x: number; z: number; run: number }[] = [];
  private length = 0;
  private time = 1;
  private from = 0;
  private turn = 0;
  private turning = 0;

  constructor(private still: boolean) {}

  /** before the Probe's own frame (the Uplink runs at -2): `on` while the form is open */
  update(dt: number, on: boolean) {
    if (!on) {
      this.release();
      return;
    }
    const s = districtCenter(COMMS.district) + W.ds;
    if (!this.own) this.take(s);
    this.t += dt;
    if (this.still) this.put(s);
    else if (!this.there) this.roll(s, dt);
    else this.stand(s, dt);
    this.type(dt);
  }

  private take(s: number) {
    this.own = probeAway.hold = probeAway.posed = true;
    this.seen = strokes.n;
    this.t = 0;
    this.idle = 9;
    this.there = this.still;
    if (!this.still) this.plan(s);
    this.at = [HOME[0], HOME[1]];
    this.tap = [9, 9];
  }

  /** straight there (reduced motion) */
  private put(s: number) {
    probe.s = s;
    probe.z = W.z;
    probe.yaw = -HALF_PI;
    probe.v = probe.vLat = probe.yawRate = 0;
    probe.step(0.001, { moveX: 0, moveY: 0, boost: false, hop: false, camYaw: 0 }, undefined, groundAll);
  }

  /** lays her way to the keys: a curve that leaves the desk's side, swings out round its corner if she
   *  starts beside it, and comes in square to the keys */
  private plan(s: number) {
    const x0 = deltaS(s, probe.s);
    const z0 = probe.z;
    const d = Math.hypot(x0, W.z - z0);
    const out = z0 - W.z; // how far she is out in front of the keys
    const beside = out < 1 && Math.abs(x0) > 0.5;
    const x1 = beside ? Math.sign(x0) * Math.max(Math.abs(x0), z0 < W.z - 0.2 ? W.round : 0) : x0 * 0.62;
    const z1 = beside ? W.z + W.swing : z0 - out * 0.3;
    const z2 = W.z + (beside ? W.swing + 0.4 : clamp(d * 0.45, 0.2, 1.8));
    this.way = [];
    let run = 0;
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS;
      const v = 1 - u;
      const [b0, b1, b3] = [v * v * v, 3 * v * v * u, u * u * u];
      const x = b0 * x0 + b1 * x1;
      const z = b0 * z0 + b1 * z1 + 3 * v * u * u * z2 + b3 * W.z;
      const was = this.way[i - 1];
      if (was) run += Math.hypot(x - was.x, z - was.z);
      this.way.push({ x, z, run });
    }
    this.length = run;
    this.time = clamp(run / W.speed, 0.5, 3);
    this.from = probe.yaw;
    this.turn = run < 0.35 ? 0 : wrap(this.heading(0) - probe.yaw);
    this.turning = Math.abs(this.turn) / W.turn;
    if (run < 0.35) this.there = true; // she is there already
  }

  private heading(i: number) {
    const a = this.way[Math.min(i, STEPS - 1)];
    const b = this.way[Math.min(i, STEPS - 1) + 1];
    return Math.atan2(b.z - a.z, b.x - a.x);
  }

  /** turns to the curve, then rolls along it. The curve says where she is; her balance and lean are
   *  the wheel's own, from the speed and the turning it gives her */
  private roll(s: number, dt: number) {
    const was = probe.yaw;
    let [x, z, yaw, v] = [this.way[0].x, this.way[0].z, 0, 0];
    if (this.t < this.turning) {
      const u = this.t / this.turning;
      yaw = this.from + this.turn * u * u * (3 - 2 * u);
    } else {
      const u = clamp((this.t - this.turning) / this.time, 0, 1);
      const run = this.length * u * u * (3 - 2 * u);
      let i = 0;
      while (i < STEPS - 1 && this.way[i + 1].run < run) i++;
      const [a, b] = [this.way[i], this.way[i + 1]];
      const k = clamp((run - a.run) / Math.max(b.run - a.run, 1e-5), 0, 1);
      x = a.x + (b.x - a.x) * k;
      z = a.z + (b.z - a.z) * k;
      const h = this.heading(i);
      yaw = h + wrap(this.heading(i + 1) - h) * k;
      v = (this.length * 6 * u * (1 - u)) / this.time;
      if (u >= 1) this.there = true;
    }
    const rate = clamp(wrap(yaw - was) / Math.max(dt, 1e-3), -6, 6);
    probe.v = v;
    probe.yawRate = rate;
    probe.step(dt, { moveX: 0, moveY: v / WALK, boost: false, hop: false, camYaw: yaw }, undefined, groundAll);
    probe.s = s + x;
    probe.z = z;
    probe.yaw = wrap(yaw);
    probe.v = v;
    probe.yawRate = this.there ? 0 : rate;
  }

  /** holds the spot, square to the desk */
  private stand(s: number, dt: number) {
    probe.step(dt, { moveX: 0, moveY: 0, boost: false, hop: false, camYaw: 0 }, undefined, groundAll);
    const step = Math.min(dt, 0.05);
    const diff = wrap(-HALF_PI - probe.yaw);
    probe.yawRate += (diff * 46 - probe.yawRate * 10) * step;
    probe.v = damp(probe.v, 0, 6, dt);
    probe.s += deltaS(probe.s, s) * (1 - Math.exp(-3.2 * dt));
    probe.z = damp(probe.z, W.z, 3.2, dt);
  }

  private press(key: Key) {
    const hand = key.hand ?? (this.last === LEFT ? RIGHT : LEFT); // the space bar: the free thumb
    this.at[hand] = key;
    this.tap[hand] = 0;
    this.last = hand;
    this.idle = 0;
  }

  private type(dt: number) {
    const stage = useComms.getState().stage;
    if (stage === "sending" && this.stage !== stage) this.press(SEND);
    this.stage = stage;
    if (strokes.n !== this.seen) {
      this.seen = strokes.n;
      if (stage === "write") this.press(keyOf(strokes.key));
    }
    this.idle += dt;
    this.tap[0] += dt;
    this.tap[1] += dt;

    // her hands come up once she is nearly there, and rest again when the message is on its way
    const d = probeDrive;
    const near = Math.abs(deltaS(probe.s, districtCenter(COMMS.district) + W.ds)) < 0.5 && Math.abs(probe.z - W.z) < 0.5 && Math.abs(wrap(-HALF_PI - probe.yaw)) < 0.5;
    const up = near && (stage === "write" || this.idle < 0.7);
    for (const i of [RIGHT, LEFT] as const) {
      if (!up) {
        d.pose.hands[i] = null;
        continue;
      }
      if (this.tap[i] > W.back && this.at[i] !== HOME[i]) this.at[i] = HOME[i];
      const key = this.at[i];
      const t = this.tap[i];
      const down = !this.still && t < W.tap ? 1 : 0;
      const drift = this.still || t < W.back ? 0 : Math.sin(this.t * 1.5 + i * 1.9) * 0.007;
      this.reach(this.hands[i], i, key, down ? W.palm - 0.012 : W.palm + W.hover + drift);
      d.pose.hands[i] = this.hands[i];
    }

    // her eyes: down on the keys while she types, up at the glass to read it; up at the dish as it goes
    const glance = this.idle > 0.9 || this.t % 4.2 > 3.1;
    const want = !near ? 0 : stage !== "write" ? -0.5 : glance ? -0.3 : 0.06;
    this.look = this.still ? want : damp(this.look, want, 7, dt);
    d.pose.head.pitch = this.look;
    const side = (this.at[this.last].k - 5.5) * (up && this.idle < 1 ? 0.03 : 0);
    d.pose.head.yaw = damp(d.pose.head.yaw, -side, 8, dt);
    d.pose.head.roll = this.still || !near ? 0 : Math.sin(this.t * 0.7) * 0.035 + (this.idle > 3 ? 0.07 : 0);
    d.gaze = near ? { x: 0, y: glance ? 0.5 : -0.5 } : null;
    d.force = stage === "sent" ? "happy" : near && this.idle < 1.2 ? "focus" : "curious";
  }

  /** the hand over a key, in her own frame (forward, up, right; from the hand's rest) */
  private reach(h: HandPose, i: 0 | 1, key: Key, lift: number) {
    const K = W.keys;
    const x = K.x + key.k * K.step + K.offset[key.row];
    const up = K.first + key.row * K.rise;
    // up the sloping top, and out from it
    const z = K.z - up * K.along + lift * K.rising;
    const y = K.h + up * K.rising + lift * K.along;
    const ds = deltaS(districtCenter(COMMS.district), probe.s);
    h.x = probe.z - z - W.rest.x;
    h.y = y - probe.h - W.rest.y;
    h.z = x - ds - (i === RIGHT ? W.rest.z : -W.rest.z);
    h.rx = W.tip;
    h.rz = (i === RIGHT ? -1 : 1) * 0.1;
  }

  release() {
    if (!this.own) return;
    this.own = probeAway.hold = probeAway.posed = false;
    const d = probeDrive;
    d.pose.hands = [null, null];
    d.pose.head = { yaw: 0, pitch: 0, roll: 0 };
    d.gaze = null;
    d.force = null;
    this.look = 0;
  }
}
