// The city's pulse: what anything that dances or glows to the music reads each frame.
// Until the music engine exists (phase 4) it is a steady made-up groove at BPM; then
// the engine writes real levels from an analyser into the same object, and nothing
// that reads it has to change.

export const BPM = 112;

export const beat = {
  /** seconds since start */
  t: 0,
  /** beats since start (fractional) */
  pos: 0,
  /** 1 on the kick, decaying to 0 before the next */
  kick: 0,
  /** band levels 0..1: lows, mids, highs */
  low: 0,
  mid: 0,
  high: 0,
  /** 0..1 waveform and spectrum snapshots for meters (length fixed) */
  wave: new Float32Array(96),
  spectrum: new Float32Array(48),
};

let lastStep = -1;

/** Advance the placeholder groove. Call once per frame from one place (World). */
export function stepBeat(dt: number, now?: number) {
  const t = now ?? beat.t + dt;
  if (t === lastStep) return;
  lastStep = t;
  beat.t = t;
  beat.pos = (t * BPM) / 60;
  const ph = beat.pos % 1;
  const bar = beat.pos % 4;
  beat.kick = Math.exp(-ph * 7);
  // offbeat hats and a slow swell, so the bands move independently
  const hat = Math.exp(-((ph + 0.5) % 1) * 14);
  const swell = 0.5 + 0.5 * Math.sin((t / 60) * Math.PI * 2 * 3.5);
  beat.low = 0.25 + 0.75 * beat.kick;
  beat.mid = 0.3 + 0.35 * swell + 0.25 * Math.exp(-((bar + 2) % 4) * 2.5);
  beat.high = 0.15 + 0.6 * hat + 0.1 * Math.random();
  for (let i = 0; i < beat.wave.length; i++) {
    const x = i / beat.wave.length;
    beat.wave[i] =
      0.5 +
      0.32 * beat.low * Math.sin(x * 9 + t * 5.1) * Math.sin(x * 3.1 - t * 1.3) +
      0.12 * beat.high * Math.sin(x * 61 + t * 23);
  }
  for (let i = 0; i < beat.spectrum.length; i++) {
    const f = i / beat.spectrum.length;
    const shape = Math.exp(-Math.pow((f - 0.14) / 0.08, 2)) * beat.low + Math.exp(-Math.pow((f - 0.45) / 0.2, 2)) * beat.mid * 0.6;
    const v = shape + beat.high * 0.25 * Math.exp(-f * 2) * Math.random() + 0.04 * Math.random();
    beat.spectrum[i] += (Math.min(1, v) - beat.spectrum[i]) * 0.35;
  }
}
