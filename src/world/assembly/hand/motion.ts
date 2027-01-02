import data from "./hand.json";

// How the giant hand moves: the same targets and servos as Blender's motion.py (hand.json is written by
// data.py, so both always agree). Every axis is a servo following a target: a clip's timeline, or the
// visitor's own hand in the lab. Fingers arrive without overshoot; only the wrist and the lift settle.

export const FINGERS = ["index", "middle", "ring", "little"] as const;
export type Finger = (typeof FINGERS)[number];
/** degrees: fingers = spread, knuckle, middle, tip; thumb = roll, base, twist, knuckle, tip */
export type Pose = Record<Finger | "thumb", number[]>;
export type HandState = { hand: Pose; pitch: number; yaw: number; lift: number; door: number; bridge: number };

type Move = [start: number, seconds: number, change: number];
type Axis = { key: (string | number)[]; from: number; moves: Move[]; x: number; v: number; hz: number; damp: number; free: boolean; gap: number };
type Keys = [number, number][];
export type Clip = { length: number; axes: [(string | number)[], (number | Move)[]][]; idle: Keys };

const DT = 1 / 120;
/** how long a change of clip takes to come over (s): whatever it was doing runs out into the new one */
const GLIDE = 0.9;
/** least-jerk: how a move runs from 0 to 1 */
export const mj = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 + u * (6 * u - 15)));
const along = (keys: Keys, t: number) => {
  for (let i = 1; i < keys.length; i++) {
    const [t0, a] = keys[i - 1];
    const [t1, b] = keys[i];
    if (t <= t1) return a + (b - a) * (t1 > t0 ? mj((t - t0) / (t1 - t0)) : 1);
  }
  return keys[keys.length - 1][1];
};

const read = (c: unknown) => c as Clip;
/** greet: waves and beckons; board: opens, bows, closes round her and goes down; back: brings her up, lets
 *  her off and rises again; signs: what it can show in the lab */
export const clips = { greet: read(data.greet), board: read(data.board), back: read(data.back), signs: read(data.signs) };
export const poses = data.poses as unknown as Record<string, Pose>;

const SERVO = data.servo as unknown as Record<string, [number, number]>;
const isFinger = (a: { key: (string | number)[] }) => a.key.length > 1;

export class Player {
  readonly state: HandState = { hand: { index: [0, 0, 0, 0], middle: [0, 0, 0, 0], ring: [0, 0, 0, 0], little: [0, 0, 0, 0], thumb: [0, 0, 0, 0, 0] }, pitch: 0, yaw: 0, lift: 0, door: 0, bridge: 0 };
  /** the clip's own clock (s): what has happened up to it has been asked of the servos */
  clock = 0;
  /** the clock of its idle play, which runs on while the clip waits */
  sway = 0;
  /** degrees on top of the clip: it turns and leans toward whoever it watches (ride.ts) */
  readonly aim = { yaw: 0, pitch: 0 };
  private axes: Axis[];
  /** the knuckle (or the thumb's roll) that tells how closed each finger is: closed fingers hold still */
  private lead = new Map<string, Axis>();
  private rest = 0;
  /** seconds since the clip changed */
  private since = GLIDE;

  constructor(private clip: Clip) {
    this.axes = clip.axes.map(([key, tr]) => {
      const name = key[0] as string;
      const [hz, damp] = key.length > 1 ? SERVO[name === "thumb" ? "thumb" : "finger"] : (SERVO[name] ?? [0, 1]);
      const from = tr[0] as number;
      return { key, from, moves: tr.slice(1) as Move[], x: from, v: 0, hz, damp, free: !(name in SERVO) && key.length === 1, gap: 0 };
    });
    for (const a of this.axes) if (isFinger(a) && a.key[1] === (a.key[0] === "thumb" ? 0 : 1)) this.lead.set(a.key[0] as string, a);
    this.write();
  }

  /** on with another clip (from its moment t): what it was doing runs out into it */
  play(clip: Clip, t = 0) {
    const was = this.axes.map((a) => this.goal(a));
    this.clip = clip;
    this.clock = t;
    this.since = GLIDE;
    for (const [key, tr] of clip.axes) {
      const a = this.axes.find((x) => x.key[0] === key[0] && x.key[1] === key[1]);
      if (!a) continue;
      a.from = tr[0] as number;
      a.moves = tr.slice(1) as Move[];
    }
    this.axes.forEach((a, i) => (a.gap = was[i] - this.goal(a)));
    this.since = 0;
  }

  /** at a clip's moment at once, as if it had played up to there */
  jump(clip: Clip, t = 0) {
    this.play(clip, t);
    this.since = GLIDE;
    for (const a of this.axes) {
      a.gap = a.v = 0;
      a.x = this.goal(a);
    }
    this.write();
  }

  /** whether this clip is playing, or the last one to have played */
  on(clip: Clip) {
    return this.clip === clip;
  }

  /** its clip has run out */
  get over() {
    return this.clock >= this.clip.length;
  }

  private goal(a: Axis) {
    let v = a.from + a.gap * (1 - mj(this.since / GLIDE));
    for (const [t0, d, c] of a.moves) v += c * mj((this.clock - t0) / d);
    if (a.free) return v;
    const t = this.sway;
    const I = data.idle;
    let w = along(this.clip.idle, this.clock);
    const name = a.key[0] as string;
    if (isFinger(a)) {
      const j = a.key[1] as number;
      const b = this.lead.get(name)!.x;
      w *= 1 - mj(name === "thumb" ? (b - 62) / 18 : (b - 50) / 25);
      if (name === "thumb") return v + (j === 1 || j > 2 ? w * I.flex * 0.7 * Math.sin(0.83 * t + j) : 0);
      const i = FINGERS.indexOf(name as Finger);
      return v + w * (j === 0 ? I.spread * Math.sin(0.6 * t + i) : I.flex * (Math.sin(0.92 * t - 0.55 * i + 0.3 * j) + 0.45 * Math.sin(2.1 * t + 1.7 * i)));
    }
    const rate = name === "pitch" ? 0.71 : name === "yaw" ? 0.47 : 0.9;
    if (name !== "lift") v += this.aim[name as "yaw" | "pitch"];
    return v + w * I[name as "pitch" | "yaw" | "lift"] * Math.sin(rate * t + 0.4);
  }

  private write() {
    const s = this.state;
    for (const a of this.axes) {
      if (isFinger(a)) s.hand[a.key[0] as Finger][a.key[1] as number] = a.x;
      else s[a.key[0] as "pitch" | "yaw" | "lift" | "door" | "bridge"] = a.x;
    }
  }

  /** runs every servo on by dt; the clip's clock by dt x rate (0: it waits where it is, still swaying) */
  step(dt: number, rate = 1) {
    this.rest += Math.min(dt, 0.25);
    while (this.rest >= DT - 1e-9) {
      this.rest -= DT;
      this.clock += DT * rate;
      this.sway += DT;
      this.since += DT;
      for (const a of this.axes) {
        const g = this.goal(a);
        if (a.free) {
          a.x = g;
          continue;
        }
        const w = 2 * Math.PI * a.hz;
        a.v += (w * w * (g - a.x) - 2 * a.damp * w * a.v) * DT;
        a.x += a.v * DT;
      }
    }
    this.write();
    return this.state;
  }

  /** at rest in a pose at once (reduced motion, the review's stills) */
  set(s: Partial<HandState>) {
    for (const a of this.axes) {
      const k = a.key[0] as string;
      const v = isFinger(a) ? s.hand?.[k as Finger]?.[a.key[1] as number] : (s[k as "pitch" | "yaw" | "lift" | "door" | "bridge"] as number | undefined);
      if (v === undefined) continue;
      a.x = v;
      a.v = 0;
    }
    this.write();
    return this.state;
  }

  /** how fast its heaviest axes run now (deg/s, m/s), for the sounds */
  get speed() {
    const v = (k: string) => Math.abs(this.axes.find((a) => a.key[0] === k && !isFinger(a))?.v ?? 0);
    let f = 0;
    for (const a of this.axes) if (isFinger(a)) f = Math.max(f, Math.abs(a.v));
    return { pitch: v("pitch"), yaw: v("yaw"), lift: v("lift"), fingers: f };
  }
}
