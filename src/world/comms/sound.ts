import { audio } from "../audio/engine";
import { env, filt, noiseSrc } from "../audio/sfx";

// What the Uplink sounds like, made in code like the rest (audio/sfx.ts): the drives that turn the
// dish, a key on the desk, and Earth's answer. The charge and the send use the shared riser and whoosh.

type P = { x: number; y: number; z: number };

export type Drive = { level(v: number): void; stop(): void };

/** the dish's motors: a low hum under a gear whine that climbs with its speed, `level(0..1)` */
export function drive(pos: P): Drive | null {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return null;
  const out = audio.place(pos, 16);
  if (!out) return null;
  const t0 = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(out);
  const stops: AudioScheduledSourceNode[] = [];
  const voice = (type: OscillatorType, f: number, v: number, to: AudioNode) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.value = v;
    o.connect(g).connect(to);
    o.start(t0);
    stops.push(o);
    return o;
  };
  const lp = filt(ctx, "lowpass", 260, 1.2);
  lp.connect(master);
  voice("sawtooth", 49, 0.4, lp);
  voice("sawtooth", 49.4, 0.4, lp);
  const bp = filt(ctx, "bandpass", 700, 6);
  bp.connect(master);
  const whine = voice("sawtooth", 180, 0.22, bp);
  // the rail's rumble
  const n = noiseSrc(ctx);
  const nl = filt(ctx, "lowpass", 180, 0.8);
  const ng = ctx.createGain();
  ng.gain.value = 0.7;
  n.connect(nl).connect(ng).connect(master);
  n.start(t0, Math.random());
  stops.push(n);
  return {
    level(v) {
      const t = ctx.currentTime;
      master.gain.setTargetAtTime(Math.max(0, v) * 0.5, t, 0.12);
      whine.frequency.setTargetAtTime(130 + v * 190, t, 0.15);
      bp.frequency.setTargetAtTime(420 + v * 700, t, 0.15);
    },
    stop() {
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      setTimeout(() => stops.forEach((s) => s.stop()), 1200);
    },
  };
}

/** a key pressed on the desk */
export function key(pos: P) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 3);
  if (!out) return;
  const t0 = ctx.currentTime;
  const n = noiseSrc(ctx);
  const bp = filt(ctx, "bandpass", 1900 + Math.random() * 900, 1.6);
  const g = ctx.createGain();
  env(g, t0, [
    [0.002, 0.22],
    [0.035, 0.0005],
  ]);
  n.connect(bp).connect(g).connect(out);
  n.start(t0, Math.random() * 1.5);
  n.stop(t0 + 0.05);
}

/** Earth's answer: three soft bells, far away, the last left ringing */
export function reply(pos: P) {
  const ctx = audio.ctx;
  if (!audio.on || !ctx) return;
  const out = audio.place(pos, 30);
  if (!out) return;
  [523.25, 783.99, 1046.5].forEach((f, i) => {
    const t0 = ctx.currentTime + i * 0.17;
    for (const [mul, v] of [
      [1, 0.3],
      [2.01, 0.09],
      [3.02, 0.03],
    ]) {
      const o = ctx.createOscillator();
      o.frequency.value = f * mul;
      const g = ctx.createGain();
      env(g, t0, [
        [0.012, v],
        [(i === 2 ? 2.6 : 1.3) / mul, 0.0005],
      ]);
      o.connect(g).connect(out);
      o.start(t0);
      o.stop(t0 + 2.8);
    }
  });
}
