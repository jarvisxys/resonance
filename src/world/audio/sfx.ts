import { audio } from "./engine";

// Sounds made in code (engine.ts): noise and oscillators through filters and envelopes. Each takes
// a world position and plays from there; all are silent (and cost nothing) while sound is off.
//   thunder   a strike's crack, its branches re-crackling, and the long rolling rumble; arrives
//             late by the distance, as real thunder does
//   crackle   an electric arc: a fizz of sparse clicks with a buzz under it
//   whoosh    a rushing sweep with a deep thump (the portal bursting open, or closing)
//   riser     energy building: a rising saw and a swelling hiss
//   clunk     a heavy relay closing (the ring's lamps coming on)
//   hum       the open portal's drone, a loop with its own level
//   jet       hand repulsors: a whine climbing with the thrust over a roar and a hiss, a loop that
//             follows Lyra
//   shimmer   the window's hex field as something goes through it: glass tones falling away in
//             turn over a breath of air
//   thud      a landing: a soft low thump with a scuff of dust

type P = { x: number; y: number; z: number };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** a gain envelope: points of (time from t0, level), exponential where it can be */
export function env(g: GainNode, t0: number, pts: [number, number][]) {
  g.gain.setValueAtTime(0.0001, t0);
  for (const [dt, v] of pts) g.gain.exponentialRampToValueAtTime(Math.max(0.0001, v), t0 + dt);
}

export function noiseSrc(ctx: AudioContext) {
  const s = ctx.createBufferSource();
  s.buffer = audio.noiseBuffer();
  s.loop = true;
  return s;
}

export function filt(ctx: AudioContext, type: BiquadFilterType, f: number, q = 0.7) {
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  return b;
}

/** a strike's thunder; power ~0.3 (far, soft) .. 1.2 (close) */
export function thunder(pos: P, power = 1) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 70);
  if (!out) return;
  const t0 = ctx.currentTime + audio.delayFor(pos) + 0.02;
  const far = Math.min(1, audio.delayFor(pos) / 1.2); // far thunder loses its crack
  // the crack, and the branches re-crackling after it
  for (let i = 0; i < 4; i++) {
    const at = t0 + (i === 0 ? 0 : rnd(0.04, 0.32));
    const n = noiseSrc(ctx);
    const hp = filt(ctx, "highpass", rnd(700, 1400) * (1 - far * 0.6));
    const g = ctx.createGain();
    const lv = (i === 0 ? 1 : rnd(0.25, 0.55)) * power * (1 - far * 0.7);
    env(g, at, [
      [0.004, lv],
      [i === 0 ? 0.32 : 0.14, 0.0005],
    ]);
    n.connect(hp).connect(g).connect(out);
    n.start(at, rnd(0, 1.5));
    n.stop(at + 0.4);
  }
  // the rumble: low noise, swelling and rolling away over seconds
  const n = noiseSrc(ctx);
  const lp = filt(ctx, "lowpass", rnd(140, 220), 0.9);
  const g = ctx.createGain();
  const len = rnd(3.2, 5.0);
  const curve = new Float32Array(64);
  for (let i = 0; i < curve.length; i++) {
    const u = i / (curve.length - 1);
    const roll = 0.55 + 0.45 * Math.sin(u * rnd(9, 16) + rnd(0, 6)) * Math.sin(u * rnd(3, 5));
    curve[i] = Math.max(0, (u < 0.06 ? u / 0.06 : Math.pow(1 - (u - 0.06) / 0.94, 1.6)) * roll * power * 1.1);
  }
  g.gain.setValueCurveAtTime(curve, t0 + 0.03, len);
  n.connect(lp).connect(g).connect(out);
  n.start(t0, rnd(0, 1.5));
  n.stop(t0 + len + 0.1);
  // a little sub under it
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(48, t0);
  o.frequency.exponentialRampToValueAtTime(28, t0 + 1.4);
  const og = ctx.createGain();
  env(og, t0, [
    [0.05, 0.5 * power],
    [1.6, 0.0005],
  ]);
  o.connect(og).connect(out);
  o.start(t0);
  o.stop(t0 + 1.7);
}

/** an electric arc's fizz, dur seconds */
export function crackle(pos: P, dur = 0.4, power = 0.6) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 10);
  if (!out) return;
  const t0 = ctx.currentTime;
  const sr = ctx.sampleRate;
  const n = Math.ceil(sr * dur);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  // sparse clicks, bunched in bursts, each a few samples ringing down
  let burst = 0;
  for (let i = 0; i < n; i++) {
    if (Math.random() < 0.0009) burst = rnd(0.4, 1);
    burst *= 0.9993;
    if (Math.random() < 0.02 + burst * 0.12) {
      const a = rnd(-1, 1) * (0.3 + burst);
      for (let k = 0; k < 18 && i + k < n; k++) d[i + k] += a * Math.exp(-k / 3) * (k % 2 ? -1 : 1);
    }
    d[i] += rnd(-0.04, 0.04) * burst;
  }
  // fade in and out
  for (let i = 0; i < 200 && i < n; i++) {
    d[i] *= i / 200;
    d[n - 1 - i] *= i / 200;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = filt(ctx, "bandpass", rnd(2600, 4200), 0.6);
  const g = ctx.createGain();
  g.gain.value = power;
  src.connect(bp).connect(g).connect(out);
  src.start(t0);
  // the buzz under the fizz
  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.value = rnd(110, 130);
  const ob = filt(ctx, "bandpass", 900, 1.2);
  const og = ctx.createGain();
  env(og, t0, [
    [0.02, power * 0.12],
    [dur, 0.0005],
  ]);
  o.connect(ob).connect(og).connect(out);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

/** a rush with a deep thump: open (rising) or close (falling) */
export function whoosh(pos: P, close = false, power = 1) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 22);
  if (!out) return;
  const t0 = ctx.currentTime;
  const dur = close ? 1.1 : 1.6;
  const n = noiseSrc(ctx);
  const bp = filt(ctx, "bandpass", 160, 0.9);
  const f = bp.frequency;
  if (close) {
    f.setValueAtTime(1600, t0);
    f.exponentialRampToValueAtTime(140, t0 + dur);
  } else {
    f.setValueAtTime(140, t0);
    f.exponentialRampToValueAtTime(2200, t0 + 0.35);
    f.exponentialRampToValueAtTime(320, t0 + dur);
  }
  const g = ctx.createGain();
  env(g, t0, close ? [[0.5, power * 0.9], [dur, 0.0005]] : [[0.12, power * 1.1], [dur, 0.0005]]);
  n.connect(bp).connect(g).connect(out);
  n.start(t0, rnd(0, 1.5));
  n.stop(t0 + dur + 0.05);
  // the thump
  const o = ctx.createOscillator();
  const at = close ? t0 + dur - 0.15 : t0;
  o.frequency.setValueAtTime(close ? 60 : 78, at);
  o.frequency.exponentialRampToValueAtTime(26, at + 0.8);
  const og = ctx.createGain();
  env(og, at, [
    [0.02, power],
    [0.9, 0.0005],
  ]);
  o.connect(og).connect(out);
  o.start(at);
  o.stop(at + 1);
}

/** the window's hex field struck; ref: the distance (m) at which it is at full level */
export function shimmer(pos: P, power = 0.6, ref = 24) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, ref);
  if (!out) return;
  const t0 = ctx.currentTime + 0.01;
  // struck glass: partials that do not quite agree, each ringing in its own moment
  const root = rnd(560, 640);
  [1, 1.51, 2.03, 2.76, 3.42, 4.37, 5.6].forEach((r, i) => {
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(root * r * 1.02, t0);
    o.frequency.exponentialRampToValueAtTime(root * r * 0.985, t0 + 1.2);
    const g = ctx.createGain();
    const at = t0 + (i === 0 ? 0 : rnd(0.01, 0.34));
    const len = rnd(0.5, 1.3) / (1 + i * 0.16);
    env(g, at, [
      [0.006, (power * 0.13) / (1 + i * 0.35)],
      [len, 0.0005],
    ]);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + len + 0.05);
  });
  // the air let through
  const n = noiseSrc(ctx);
  const bp = filt(ctx, "bandpass", 2600, 0.8);
  bp.frequency.setValueAtTime(3800, t0);
  bp.frequency.exponentialRampToValueAtTime(700, t0 + 0.9);
  const g = ctx.createGain();
  env(g, t0, [
    [0.03, power * 0.22],
    [1.0, 0.0005],
  ]);
  n.connect(bp).connect(g).connect(out);
  n.start(t0, rnd(0, 1.5));
  n.stop(t0 + 1.1);
  // and the field giving way
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(140, t0);
  o.frequency.exponentialRampToValueAtTime(44, t0 + 0.5);
  const og = ctx.createGain();
  env(og, t0, [
    [0.015, power * 0.5],
    [0.6, 0.0005],
  ]);
  o.connect(og).connect(out);
  o.start(t0);
  o.stop(t0 + 0.7);
}

/** energy building over dur seconds */
export function riser(pos: P, dur = 2.5, power = 0.7) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 30);
  if (!out) return;
  const t0 = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.setValueAtTime(55, t0);
  o.frequency.exponentialRampToValueAtTime(420, t0 + dur);
  const lp = filt(ctx, "lowpass", 200, 4);
  lp.frequency.setValueAtTime(200, t0);
  lp.frequency.exponentialRampToValueAtTime(3200, t0 + dur);
  const g = ctx.createGain();
  env(g, t0, [
    [dur * 0.9, power * 0.35],
    [dur + 0.15, 0.0005],
  ]);
  o.connect(lp).connect(g).connect(out);
  o.start(t0);
  o.stop(t0 + dur + 0.2);
  const n = noiseSrc(ctx);
  const hp = filt(ctx, "highpass", 2000);
  const ng = ctx.createGain();
  env(ng, t0, [
    [dur, power * 0.3],
    [dur + 0.2, 0.0005],
  ]);
  n.connect(hp).connect(ng).connect(out);
  n.start(t0, rnd(0, 1.5));
  n.stop(t0 + dur + 0.25);
}

/** a heavy relay closing */
export function clunk(pos: P, power = 0.5) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 8);
  if (!out) return;
  const t0 = ctx.currentTime;
  const n = noiseSrc(ctx);
  const lp = filt(ctx, "lowpass", 380, 2);
  const g = ctx.createGain();
  env(g, t0, [
    [0.004, power],
    [0.16, 0.0005],
  ]);
  n.connect(lp).connect(g).connect(out);
  n.start(t0, rnd(0, 1.5));
  n.stop(t0 + 0.2);
  const o = ctx.createOscillator();
  o.type = "square";
  o.frequency.value = rnd(1900, 2400);
  const og = ctx.createGain();
  env(og, t0, [
    [0.002, power * 0.08],
    [0.05, 0.0005],
  ]);
  o.connect(og).connect(out);
  o.start(t0);
  o.stop(t0 + 0.06);
}

export type Hum = { level(v: number): void; stop(): void };

/** the open portal's drone: a loop whose level follows `level(0..1)` */
export function hum(pos: P): Hum | null {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return null;
  const out = audio.place(pos, 14, "ambience");
  if (!out) return null;
  const t0 = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(out);
  const stops: (() => void)[] = [];
  // the drone: two detuned saws and a sine an octave up, through a breathing low-pass
  const lp = filt(ctx, "lowpass", 420, 1.4);
  lp.connect(master);
  for (const [type, f, v] of [
    ["sawtooth", 55, 0.22],
    ["sawtooth", 55.6, 0.22],
    ["sine", 110.3, 0.3],
  ] as const) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.value = v;
    o.connect(g).connect(lp);
    o.start(t0);
    stops.push(() => o.stop());
  }
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.23;
  const lfoG = ctx.createGain();
  lfoG.gain.value = 160;
  lfo.connect(lfoG).connect(lp.frequency);
  lfo.start(t0);
  stops.push(() => lfo.stop());
  // the roar of the vortex: band-passed noise, swelling slowly
  const n = noiseSrc(ctx);
  const bp = filt(ctx, "bandpass", 380, 0.6);
  const ng = ctx.createGain();
  ng.gain.value = 0.35;
  const swell = ctx.createOscillator();
  swell.frequency.value = 0.13;
  const sg = ctx.createGain();
  sg.gain.value = 0.18;
  swell.connect(sg).connect(ng.gain);
  n.connect(bp).connect(ng).connect(master);
  n.start(t0, rnd(0, 1.5));
  swell.start(t0);
  stops.push(() => n.stop(), () => swell.stop());
  // a thin shimmer on top
  const n2 = noiseSrc(ctx);
  const bp2 = filt(ctx, "bandpass", 5200, 2);
  const n2g = ctx.createGain();
  n2g.gain.value = 0.05;
  n2.connect(bp2).connect(n2g).connect(master);
  n2.start(t0, rnd(0, 1.5));
  stops.push(() => n2.stop());
  return {
    level(v) {
      master.gain.setTargetAtTime(Math.max(0, v) * 0.8, ctx.currentTime, 0.15);
    },
    stop() {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
      const t = ctx.currentTime + 1.5;
      setTimeout(() => stops.forEach((s) => s()), (t - ctx.currentTime) * 1000);
    },
  };
}

export type Jet = { level(v: number): void; at(pos: P): void; stop(): void };

/** hand repulsors: a loop whose level follows `level(0..1.4)` (the thrust) and position `at(pos)` */
export function jet(pos: P): Jet | null {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return null;
  const pan = audio.place(pos, 5);
  if (!pan) return null;
  const t0 = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(pan);
  const stops: (() => void)[] = [];
  // the whine: two detuned saws through a resonant band-pass, both climbing with the thrust
  const bp = filt(ctx, "bandpass", 900, 5);
  const wg = ctx.createGain();
  wg.gain.value = 0.32;
  bp.connect(wg).connect(master);
  const whine: OscillatorNode[] = [];
  for (const d of [0, 9]) {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = 160;
    o.detune.value = d;
    o.connect(bp);
    o.start(t0);
    stops.push(() => o.stop());
    whine.push(o);
  }
  // the roar: low-passed noise, opening up with the thrust
  const n = noiseSrc(ctx);
  const lp = filt(ctx, "lowpass", 500, 0.8);
  const ng = ctx.createGain();
  ng.gain.value = 0.85;
  n.connect(lp).connect(ng).connect(master);
  n.start(t0, rnd(0, 1.5));
  stops.push(() => n.stop());
  // the hiss of the jets
  const n2 = noiseSrc(ctx);
  const hb = filt(ctx, "bandpass", 3600, 1.1);
  const hg = ctx.createGain();
  hg.gain.value = 0.16;
  n2.connect(hb).connect(hg).connect(master);
  n2.start(t0, rnd(0, 1.5));
  stops.push(() => n2.stop());
  return {
    level(v) {
      const t = ctx.currentTime;
      const k = Math.max(0, Math.min(1.4, v));
      master.gain.setTargetAtTime(k * 0.5, t, 0.05);
      for (const o of whine) o.frequency.setTargetAtTime(140 + k * 240, t, 0.1);
      bp.frequency.setTargetAtTime(650 + k * 1400, t, 0.1);
      lp.frequency.setTargetAtTime(320 + k * 1100, t, 0.08);
    },
    at(p) {
      const t = ctx.currentTime;
      pan.positionX.setTargetAtTime(p.x, t, 0.03);
      pan.positionY.setTargetAtTime(p.y, t, 0.03);
      pan.positionZ.setTargetAtTime(p.z, t, 0.03);
    },
    stop() {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
      setTimeout(() => stops.forEach((s) => s()), 900);
    },
  };
}

/** a landing: a soft low thump and a scuff of dust; power ~0.3 .. 1 */
export function thud(pos: P, power = 0.6) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 6);
  if (!out) return;
  const t0 = ctx.currentTime;
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(95, t0);
  o.frequency.exponentialRampToValueAtTime(36, t0 + 0.28);
  const og = ctx.createGain();
  env(og, t0, [
    [0.012, power],
    [0.4, 0.0005],
  ]);
  o.connect(og).connect(out);
  o.start(t0);
  o.stop(t0 + 0.45);
  const n = noiseSrc(ctx);
  const lp = filt(ctx, "lowpass", 1100, 0.7);
  const ng = ctx.createGain();
  env(ng, t0, [
    [0.015, power * 0.45],
    [0.32, 0.0005],
  ]);
  n.connect(lp).connect(ng).connect(out);
  n.start(t0, rnd(0, 1.5));
  n.stop(t0 + 0.36);
}
