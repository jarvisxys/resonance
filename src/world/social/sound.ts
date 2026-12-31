import { audio } from "../audio/engine";
import { env, filt, noiseSrc } from "../audio/sfx";

// The social world's own sounds (made in code, like audio/sfx.ts; silent while sound is off):
//   rush      the tunnel: a deep wind roaring past, its pitch rising with her speed (a loop)
//   ambience  the plaza: soft drizzle on wet stone, drips, a slow warm pad under it (a loop)
//   chime     a display waking: a glassy bell, a note of its own per display
//   tick      stepping between displays while viewing them

type P = { x: number; y: number; z: number };
export type Loop = { level(v: number, speed?: number): void; stop(): void };

const stopLater = (ctx: AudioContext, stops: (() => void)[], after = 1.5) => setTimeout(() => stops.forEach((s) => s()), after * 1000);

/** the tunnel's roar: level 0..1, speed 0..1 (pitch) */
export function rush(): Loop | null {
  const ctx = audio.ctx;
  const out = audio.bus("sfx");
  if (!audio.on || !ctx || !out) return null;
  const t0 = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(out);
  const stops: (() => void)[] = [];
  // two bands of wind, panned apart, each breathing on its own
  const bands: BiquadFilterNode[] = [];
  for (const [f, pan, v] of [
    [260, -0.5, 0.5],
    [620, 0.5, 0.32],
    [1900, 0, 0.1],
  ] as const) {
    const n = noiseSrc(ctx);
    const bp = filt(ctx, "bandpass", f, 0.9);
    const g = ctx.createGain();
    g.gain.value = v;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.3 + Math.random() * 0.4;
    const lg = ctx.createGain();
    lg.gain.value = v * 0.35;
    lfo.connect(lg).connect(g.gain);
    n.connect(bp).connect(g).connect(p).connect(master);
    n.start(t0, Math.random() * 1.5);
    lfo.start(t0);
    bands.push(bp);
    stops.push(() => n.stop(), () => lfo.stop());
  }
  // a low drone of the energy round her
  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.value = 48;
  const lp = filt(ctx, "lowpass", 220, 2);
  const og = ctx.createGain();
  og.gain.value = 0.18;
  o.connect(lp).connect(og).connect(master);
  o.start(t0);
  stops.push(() => o.stop());
  return {
    level(v, speed = 1) {
      const t = ctx.currentTime;
      master.gain.setTargetAtTime(Math.max(0, v) * 0.7, t, 0.12);
      bands.forEach((b, i) => b.frequency.setTargetAtTime([260, 620, 1900][i] * (0.6 + speed * 0.7), t, 0.2));
      o.frequency.setTargetAtTime(40 + speed * 22, t, 0.2);
    },
    stop() {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
      stopLater(ctx, stops);
    },
  };
}

/** the plaza's air: drizzle, drips and a pad; level 0..1 */
export function ambience(): Loop | null {
  const ctx = audio.ctx;
  const out = audio.bus("ambience");
  if (!audio.on || !ctx || !out) return null;
  const t0 = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(out);
  const stops: (() => void)[] = [];
  // drizzle: soft high noise, a little wider band under it
  for (const [type, f, q, v] of [
    ["highpass", 3800, 0.5, 0.16],
    ["bandpass", 1400, 0.4, 0.08],
  ] as const) {
    const n = noiseSrc(ctx);
    const fl = filt(ctx, type, f, q);
    const g = ctx.createGain();
    g.gain.value = v;
    n.connect(fl).connect(g).connect(master);
    n.start(t0, Math.random() * 1.5);
    stops.push(() => n.stop());
  }
  // the pad: a slow minor chord of soft sines and a breathing filtered saw
  const lp = filt(ctx, "lowpass", 700, 0.8);
  const pg = ctx.createGain();
  pg.gain.value = 0.05;
  lp.connect(pg).connect(master);
  for (const f of [110, 130.8, 164.8, 220.4]) {
    const o = ctx.createOscillator();
    o.type = f > 200 ? "sawtooth" : "sine";
    o.frequency.value = f;
    o.detune.value = (Math.random() - 0.5) * 10;
    const g = ctx.createGain();
    g.gain.value = f > 200 ? 0.25 : 0.6;
    o.connect(g).connect(lp);
    o.start(t0);
    stops.push(() => o.stop());
  }
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lg = ctx.createGain();
  lg.gain.value = 300;
  lfo.connect(lg).connect(lp.frequency);
  lfo.start(t0);
  stops.push(() => lfo.stop());
  // drips: now and then a soft high plink
  let alive = true;
  const drip = () => {
    if (!alive) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sine";
    const f = 1800 + Math.random() * 2200;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.07);
    const g = ctx.createGain();
    env(g, t, [
      [0.004, 0.05 + Math.random() * 0.05],
      [0.12, 0.0001],
    ]);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.random() * 2 - 1;
    o.connect(g).connect(p).connect(master);
    o.start(t);
    o.stop(t + 0.15);
    setTimeout(drip, 120 + Math.random() * 700);
  };
  drip();
  stops.push(() => (alive = false));
  return {
    level(v) {
      master.gain.setTargetAtTime(Math.max(0, v), ctx.currentTime, 0.6);
    },
    stop() {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
      stopLater(ctx, stops, 2);
    },
  };
}

/** notes of a pentatonic scale, one per display */
const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];

/** a display waking: a glassy bell from where it stands */
export function chime(pos: P, i: number, power = 0.5) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 6);
  if (!out) return;
  const t = ctx.currentTime;
  const f = NOTES[i % NOTES.length];
  for (const [m, v, d] of [
    [1, 1, 1.8],
    [2.76, 0.35, 0.9],
    [5.4, 0.12, 0.5],
  ] as const) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = f * m;
    const g = ctx.createGain();
    env(g, t, [
      [0.006, power * v * 0.3],
      [d, 0.0001],
    ]);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + d + 0.05);
  }
}

/** a soft UI tick (stepping between displays) */
export function tick() {
  const ctx = audio.ctx;
  const out = audio.bus("sfx");
  if (!audio.on || !ctx || !out) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = "triangle";
  o.frequency.setValueAtTime(1400, t);
  o.frequency.exponentialRampToValueAtTime(900, t + 0.05);
  const g = ctx.createGain();
  env(g, t, [
    [0.003, 0.08],
    [0.08, 0.0001],
  ]);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.1);
}
