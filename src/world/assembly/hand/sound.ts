import type * as THREE from "three/webgpu";
import { audio } from "../../audio/engine";
import { clunk, env, filt, noiseSrc, thud } from "../../audio/sfx";
import type { Player } from "./motion";

// What the giant hand sounds like, made in code like the rest (audio/sfx.ts): its servos' whine and the oil
// behind it follow how fast it moves; the lift's racks clatter with its speed; locks, docks and doors are
// cues on the clips' clocks. Nothing runs while the sound is off.

type Loop = { level(v: number): void; stop(): void };
type Voice = (ctx: AudioContext, out: AudioNode, keep: (s: AudioScheduledSourceNode) => void) => (v: number, t: number) => void;

function loop(pos: THREE.Vector3, ref: number, voice: Voice): Loop | null {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return null;
  const out = audio.place(pos, ref);
  if (!out) return null;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(out);
  const all: AudioScheduledSourceNode[] = [];
  const set = voice(ctx, master, (s) => {
    s.start();
    all.push(s);
  });
  return {
    level(v) {
      const t = ctx.currentTime;
      master.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), t, 0.09);
      set(v, t);
    },
    stop() {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      setTimeout(() => all.forEach((s) => s.stop()), 1200);
    },
  };
}

const osc = (ctx: AudioContext, type: OscillatorType, f: number) => {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = f;
  return o;
};
const gain = (ctx: AudioContext, v: number) => {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
};

/** big servos: a gear whine that climbs with the speed, the motors' hum, and oil rushing through valves */
const servo: Voice = (ctx, out, keep) => {
  const bp = filt(ctx, "bandpass", 520, 5);
  bp.connect(gain(ctx, 0.3)).connect(out);
  const whine = [osc(ctx, "sawtooth", 120), osc(ctx, "sawtooth", 181)];
  whine.forEach((o) => (o.connect(bp), keep(o)));
  const hum = osc(ctx, "triangle", 62);
  hum.connect(gain(ctx, 0.34)).connect(out);
  keep(hum);
  const oil = noiseSrc(ctx);
  const ob = filt(ctx, "bandpass", 1500, 0.9);
  oil.connect(ob).connect(gain(ctx, 0.11)).connect(out);
  keep(oil);
  return (v, t) => {
    whine[0].frequency.setTargetAtTime(95 + v * 210, t, 0.12);
    whine[1].frequency.setTargetAtTime(143 + v * 318, t, 0.12);
    bp.frequency.setTargetAtTime(380 + v * 900, t, 0.12);
    ob.frequency.setTargetAtTime(1100 + v * 1500, t, 0.1);
  };
};

/** tons on racks: a rumble, and the pinions' teeth */
const lift: Voice = (ctx, out, keep) => {
  const n = noiseSrc(ctx);
  n.connect(filt(ctx, "lowpass", 150, 0.9)).connect(gain(ctx, 1.1)).connect(out);
  keep(n);
  const teeth = noiseSrc(ctx);
  const gate = gain(ctx, 0);
  teeth.connect(filt(ctx, "bandpass", 620, 2.2)).connect(gate).connect(out);
  const beat = osc(ctx, "sawtooth", 7);
  beat.connect(gain(ctx, 0.16)).connect(gate.gain);
  keep(teeth);
  keep(beat);
  const low = osc(ctx, "sawtooth", 41);
  low.connect(filt(ctx, "lowpass", 130, 1)).connect(gain(ctx, 0.5)).connect(out);
  keep(low);
  return (v, t) => {
    beat.frequency.setTargetAtTime(4 + v * 15, t, 0.1);
    low.frequency.setTargetAtTime(34 + v * 20, t, 0.15);
  };
};

/** air let out of a lock */
function hiss(pos: THREE.Vector3, power: number) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 9);
  if (!out) return;
  const t0 = ctx.currentTime;
  const n = noiseSrc(ctx);
  const bp = filt(ctx, "bandpass", 4200, 0.7);
  bp.frequency.setValueAtTime(4200, t0);
  bp.frequency.exponentialRampToValueAtTime(1300, t0 + 0.8);
  const g = ctx.createGain();
  env(g, t0, [
    [0.03, power * 0.5],
    [0.85, 0.0005],
  ]);
  n.connect(bp).connect(g).connect(out);
  n.start(t0, Math.random());
  n.stop(t0 + 0.95);
}

const PLAY = {
  hiss,
  clunk,
  thud,
  /** something heavy locking home */
  lock: (p: THREE.Vector3, v: number) => {
    thud(p, v);
    clunk(p, v);
  },
};
type Cue = readonly [t: number, what: keyof typeof PLAY, at: readonly [number, number, number], power: number];
/** on the clips' clocks: what, where (model x, y, height), how hard */
export const CUES: Record<"board" | "back", readonly Cue[]> = {
  board: [
    [0.02, "hiss", [0, 7, 0.2], 0.8],
    [0.1, "lock", [0, 0, 0], 0.7],
    [2.95, "clunk", [5, 0, 0], 0.7],
    [6.15, "lock", [0, 2.5, 0], 1],
    [7.35, "clunk", [0, 3, 0], 0.7],
    [10.85, "clunk", [0, 7, 0], 0.6],
    [12.4, "clunk", [-1.6, -2, 1], 0.3],
    [12.75, "clunk", [-0.6, -2, 1], 0.3],
    [13.1, "clunk", [0.4, -2, 1], 0.32],
    [13.45, "clunk", [1.4, -2, 1], 0.34],
    [14.25, "lock", [0, -1, 1.2], 0.8],
    [14.7, "hiss", [0, 2, 0], 0.6],
    [20.55, "lock", [0, 0, 0], 1],
  ],
  back: [
    [0.05, "lock", [0, 0, 0], 0.8],
    [2.15, "clunk", [5, 0, 0], 0.6],
    [6.0, "hiss", [0, -1, 1], 0.7],
    [6.55, "lock", [0, 2.5, 0], 0.9],
    [9.35, "clunk", [0, 3, 0], 0.7],
    [13.2, "clunk", [0, 7, 0], 0.6],
    [19.15, "lock", [0, 0, 0], 0.9],
  ],
};

export class HandSound {
  private servo: Loop | null = null;
  private lift: Loop | null = null;
  private last = 0;
  private quiet = 0;

  constructor(private at: (x: number, y: number, h: number) => THREE.Vector3) {}

  /** the loops follow the hand; `cues` of the clip that is on play as its clock passes them */
  frame(dt: number, p: Player, doors: number, cues: readonly Cue[] | null) {
    const t = p.clock;
    if (cues && t >= this.last) for (const [when, what, at, power] of cues) if (when > this.last && when <= t) PLAY[what](this.at(...at), power);
    this.last = t;
    const v = p.speed;
    const arm = Math.max(v.pitch / 32, v.yaw / 42, v.fingers / 125);
    const mass = Math.max(v.lift / 3.6, doors);
    this.quiet = Math.max(arm, mass) > 0.05 ? 0 : this.quiet + dt;
    if (!audio.on || this.quiet > 2.5) {
      this.stop();
      return;
    }
    if (this.quiet > 0 && !this.servo) return;
    this.servo ??= loop(this.at(0, 3.9, 6), 11, servo);
    this.lift ??= loop(this.at(0, 2, -1), 11, lift);
    this.servo?.level(Math.min(1, arm) * 0.5);
    this.lift?.level(Math.min(1, mass) * 0.6);
  }

  stop() {
    this.servo?.stop();
    this.lift?.stop();
    this.servo = this.lift = null;
  }
}
