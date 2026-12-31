import type * as THREE from "three/webgpu";

// The site's sound. One AudioContext, made on the visitor's first "Sound on" (a click, so the
// browser lets it start), with three buses into the master: effects, ambience and (phase 4) music.
// The master follows the HUD's Sound button; while it is off nothing is scheduled at all.
//
// Effects can sit in the world: `place(pos)` gives a panner that follows the camera as the
// listener (AudioRig.tsx moves the listener every frame). Distant sounds can arrive late, as
// thunder does after its flash (`delayFor`).
//
// The sounds themselves (audio/sfx.ts) are made in code for now: noise and oscillators shaped by
// filters and envelopes. Any of them can later be swapped for a recorded sample through the same
// calls (`sample()`), with no change to whatever plays them.

const SPEED_OF_SOUND = 343;
/** bus levels (0..1) under the master */
export const MIX = { master: 0.9, sfx: 0.85, ambience: 0.6, music: 0.7 };

type Bus = "sfx" | "ambience" | "music";

class AudioEngine {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses: Partial<Record<Bus, GainNode>> = {};
  private noise: AudioBuffer | null = null;
  private samples = new Map<string, Promise<AudioBuffer | null>>();
  /** true while sound is on and the context runs: callers skip work when false */
  on = false;
  /** the listener's position (world), kept by AudioRig for distance delays */
  readonly ear = { x: 0, y: 0, z: 0 };

  /** turn sound on or off (from the HUD's button: a user gesture, so the context may start) */
  setEnabled(enabled: boolean) {
    if (enabled && !this.ctx) this.start();
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(enabled ? MIX.master : 0, now, 0.08);
    if (enabled) void this.ctx.resume();
    this.on = enabled;
  }

  private start() {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx({ latencyHint: "interactive" });
    this.ctx = ctx;
    // a gentle limiter on the master, so stacked thunder never clips
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(limiter).connect(ctx.destination);
    for (const b of ["sfx", "ambience", "music"] as Bus[]) {
      const g = ctx.createGain();
      g.gain.value = MIX[b];
      g.connect(this.master);
      this.buses[b] = g;
    }
  }

  /** a bus to connect into (null while there is no context) */
  bus(b: Bus = "sfx") {
    return this.buses[b] ?? null;
  }

  /** two seconds of white noise, shared by every noisy sound */
  noiseBuffer() {
    if (!this.ctx) return null;
    if (!this.noise) {
      const n = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
    }
    return this.noise;
  }

  /** a panner at a world position, into a bus; ref = the distance (m) at which it is at full level */
  place(pos: THREE.Vector3 | { x: number; y: number; z: number }, ref = 12, bus: Bus = "sfx") {
    const ctx = this.ctx;
    const out = this.bus(bus);
    if (!ctx || !out) return null;
    const p = ctx.createPanner();
    p.panningModel = "equalpower";
    p.distanceModel = "inverse";
    p.refDistance = ref;
    p.rolloffFactor = 1;
    p.maxDistance = 4000;
    p.positionX.value = pos.x;
    p.positionY.value = pos.y;
    p.positionZ.value = pos.z;
    p.connect(out);
    return p;
  }

  /** seconds the sound from a world position takes to reach the listener */
  delayFor(pos: { x: number; y: number; z: number }) {
    const d = Math.hypot(pos.x - this.ear.x, pos.y - this.ear.y, pos.z - this.ear.z);
    return d / SPEED_OF_SOUND;
  }

  /** move the listener (AudioRig, every frame) */
  listen(pos: THREE.Vector3, forward: THREE.Vector3, up: THREE.Vector3) {
    this.ear.x = pos.x;
    this.ear.y = pos.y;
    this.ear.z = pos.z;
    const l = this.ctx?.listener;
    if (!l || !this.on) return;
    if (l.positionX) {
      const t = this.ctx!.currentTime;
      l.positionX.setTargetAtTime(pos.x, t, 0.02);
      l.positionY.setTargetAtTime(pos.y, t, 0.02);
      l.positionZ.setTargetAtTime(pos.z, t, 0.02);
      l.forwardX.setTargetAtTime(forward.x, t, 0.02);
      l.forwardY.setTargetAtTime(forward.y, t, 0.02);
      l.forwardZ.setTargetAtTime(forward.z, t, 0.02);
      l.upX.setTargetAtTime(up.x, t, 0.02);
      l.upY.setTargetAtTime(up.y, t, 0.02);
      l.upZ.setTargetAtTime(up.z, t, 0.02);
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  /** a recorded sound (decoded once, cached); null if it fails to load */
  sample(url: string) {
    let p = this.samples.get(url);
    if (!p && this.ctx) {
      const ctx = this.ctx;
      p = fetch(url)
        .then((r) => r.arrayBuffer())
        .then((b) => ctx.decodeAudioData(b))
        .catch(() => null);
      this.samples.set(url, p);
    }
    return p ?? Promise.resolve(null);
  }
}

export const audio = new AudioEngine();
