import * as THREE from "three/webgpu";
import { RADIUS } from "../ring/geometry";
import { SPACE } from "../look/Space";
import { COMET_INTRO } from "./intro";

// The comet (idea #24): right after the arrival, a comet dives in out of deep space, high
// over the habitat wall, rushes through the ring's open middle right over the city, curves
// away toward Earth slowing as it goes, and splits in two above Earth's edge: a blue
// fragment and a red-orange one, with a shower of small pieces, all falling onto Earth's
// upper face (the mood of the comet night in the anime film "Your Name"; our own build).
// The camera stays where the arrival left it: it looks up as the comet comes, whips round
// as it passes overhead, follows it out toward Earth, holds on the split and the strikes,
// then sweeps on round the city back to the hero.
//
// World frame: the ring's axis is z; the arrival stands at the bottom of the ring (s = 0,
// world (0, -320, z)) with +y overhead; Earth hangs on the axis at z = -1900 (look/Space.tsx).
// From the street the wall (z = 60, 120 m tall) hides the +z sky below ~55 degrees, so the
// comet comes in steeply from high overhead, where the ring's open top shows the sky.

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** about where the arrival camera stands (for aiming the fragments at Earth's visible face) */
const VIEW = v(0, -316, -20);

/**
 * A point just above Earth's surface on the face seen from the arrival: `up` degrees from
 * the middle of the face toward its top edge (about 65 is the edge), `side` degrees to the
 * right, `lift` as a share of the radius above the ground.
 */
export function onEarth(up: number, side: number, lift = 0.01) {
  const E = SPACE.earth;
  const face = VIEW.clone().sub(E.centre).normalize();
  const top = v(0, 1, 0).addScaledVector(face, -face.y).normalize();
  const right = new THREE.Vector3().crossVectors(top, face).normalize();
  const a = THREE.MathUtils.degToRad(up), b = THREE.MathUtils.degToRad(side);
  const n = face.multiplyScalar(Math.cos(a))
    .addScaledVector(top, Math.sin(a) * Math.cos(b))
    .addScaledVector(right, Math.sin(a) * Math.sin(b))
    .normalize();
  return E.centre.clone().addScaledVector(n, E.radius * (1 + lift));
}

/** The main flight: one smooth falling arc (steep at first, flattening out), from high over
 *  the far side down through the ring's open middle to the split. y follows an exponential
 *  in z, so the slope only ever eases off: no dip and climb, no zigzag from any angle. */
const ARC = {
  from: v(200, 1300, 950),
  /** its height where it crosses the ring's plane (z = 0; x falls between the ends), the split */
  cross: { y: 120 },
  split: v(-10, 60, -450),
  samples: 12,
};
const arc = (() => {
  const { from, cross, split } = ARC;
  const z0 = split.z;
  // y = split.y + c (e^{k (z - z0)} - 1), through the crossing and the start
  const g = (k: number) => (Math.exp(k * (from.z - z0)) - 1) / (Math.exp(k * (0 - z0)) - 1);
  const want = (from.y - split.y) / (cross.y - split.y);
  let lo = 1e-5, hi = 0.02;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (g(m) < want) lo = m;
    else hi = m;
  }
  const k = (lo + hi) / 2;
  const c = (cross.y - split.y) / (Math.exp(k * (0 - z0)) - 1);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < ARC.samples; i++) {
    // denser near the bend
    const s = Math.pow(i / (ARC.samples - 1), 0.8);
    const z = from.z + (z0 - from.z) * s;
    // x runs straight across; y carries the bend
    const x = from.x + (split.x - from.x) * ((z - from.z) / (z0 - from.z));
    pts.push(v(x, split.y + c * (Math.exp(k * (z - z0)) - 1), z));
  }
  return pts;
})();
/** The cinematic entry's flight: watched from outside, there is no wall to clear, so it
 *  comes dead straight and level along the ring's axis from far behind, through the middle
 *  of the ring, out over the window side to the split in front of Earth; the fragments then
 *  fall onto Earth's near face (directions from its centre). */
const CINE = {
  from: v(110, 35, 1800),
  split: v(40, 20, -820),
  blue: v(-0.3, 0.05, 0.95),
  red: v(0.1, -0.05, 0.99),
};
const cine = COMET_INTRO.mode === "cinema";
const onEarthDir = (n: THREE.Vector3) =>
  SPACE.earth.centre.clone().addScaledVector(n.clone().normalize(), SPACE.earth.radius * 1.01);
const SPLIT = cine ? CINE.split : ARC.split;
const BLUE_END = cine ? onEarthDir(CINE.blue) : onEarth(36, -17);
const RED_END = cine ? onEarthDir(CINE.red) : onEarth(31, 13);
/** a fragment's way down: a gentle curve from the split onto Earth */
const fall = (end: THREE.Vector3, bend: number) => {
  const mid = SPLIT.clone().lerp(end, 0.5);
  mid.x += bend;
  mid.y += Math.abs(bend) * 0.4;
  return [SPLIT.clone(), mid, end];
};

export const COMET = {
  enabled: true,
  /** seconds after the arrival shot settles before it appears */
  delay: 0.4,
  /** the main flight: high over the far side -> steeply down through the ring's open middle,
   *  a little off the axis, right over the arrival -> curving out to the split, just above
   *  Earth's top edge as seen from the street */
  path: cine ? [CINE.from.clone(), CINE.from.clone().lerp(CINE.split, 0.5), CINE.split.clone()] : arc,
  /** seconds for the main flight */
  flight: 6.6,
  /** its pace: when it crosses the ring (s from the start); speed as it appears, at the
   *  crossing and as it reaches the split, as shares of the average speed before / after
   *  the crossing (a sudden rush past, then slowing on the way out to Earth) */
  pace: { ring: 2.1, enter: 0.6, peak: 1.4, cruise: 0.32 },
  /** the two fragments from the split onto Earth (seconds) */
  blue: { path: fall(BLUE_END, -40), time: 3.5 },
  red: { path: fall(RED_END, 30), time: 4.0 },
  /** the shower at the split: small pieces falling out of the sky above Earth's edge (as
   *  seen from the street) onto its face, like rain: how many, where they start (a box,
   *  m), the way they fall, how much each strays from it, speed (m/s), when they start (s
   *  after the split) */
  shower: {
    count: 30, x: [-520, 520] as const, y: [480, 820] as const, z: [-1350, -1100] as const,
    dir: [0.18, -1, -0.42] as [number, number, number], wobble: 0.04, speed: [260, 420] as const, delay: [0.2, 2.8] as const,
  },
  /** the head's glow: world size at least this many pixels tall, and the base size (m) */
  head: { px: 64, size: 34, fragmentPx: 30, fragmentSize: 10 },
  /** strike flares on the atmosphere: size (m) and how long they last (s) */
  flash: { size: 260, life: 2.6, gain: 3.2 },
  /** the strike: how fast the fragment's lines dissolve back from where it struck (m/s) */
  shock: { melt: 160 },
  /** the split: the nucleus flares for this long first (s); how fast the main tail's lines
   *  dissolve back from the split (m/s) */
  split: { flare: 0.5, melt: 150 },
  /** the camera's beat: seconds from the comet's start (see cometLook) */
  cam: {
    rise: [0.0, 1.2] as const,
    track: [1.2, 4.4] as const,
    toFrame: [4.4, 6.6] as const,
    hold: [6.6, 12.6] as const,
    home: [12.6, 16.8] as const,
    /** where it frames the split and the strikes: a point between them */
    frame: v(-25, 170, -1100),
    /** a rumble as it goes over: look offset (rad) at 200 m, falling off with distance */
    shake: 0.009,
    /** how quickly the view catches the head while tracking (1/s), and how far ahead it aims (s) */
    follow: 9,
    lead: 0.25,
    /** the lens widens as it rushes past (degrees), over this long (s) */
    kick: 9,
    kickTime: 0.55,
  },
};

/** The flight curves (arc-length parameterised through getPointAt). */
export const cometCurves = (() => {
  const c = (pts: THREE.Vector3[]) => new THREE.CatmullRomCurve3(pts, false, "centripetal");
  return { main: c(COMET.path), blue: c(COMET.blue.path), red: c(COMET.red.path) };
})();

/** Where the comet's clock is: seconds since it appeared (negative: not yet, NaN: never). */
export const cometClock = {
  start: NaN, now: 0,
  /** set by the camera when the comet may start (after the arrival shot, or at once for
   *  the cinematic entry), and how long after that it waits */
  go: false, delay: COMET.delay,
  /** how fast it all runs (1: real time; the cinematic entry slows it as it passes the
   *  ring), and the clock its particles live by (seconds, at that rate) */
  rate: 1, fx: 0,
};

export const cometTime = () => (Number.isNaN(cometClock.start) ? NaN : cometClock.now - cometClock.start);

// ---- its pace ------------------------------------------------------------------------------
// u (arc length share) against time share x: before the crossing the speed climbs from
// `enter` to `peak` (a power curve), after it falls away from `peak` toward `cruise`
// (an exponential): a rush past the city, then a long slow glide out toward Earth.
const pace = (() => {
  const C = cometCurves.main;
  // the share of the way at the crossing (z = 0)
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (C.getPointAt(m).z > 0) lo = m;
    else hi = m;
  }
  const ur = (lo + hi) / 2;
  const xr = COMET.pace.ring / COMET.flight;
  const a1 = ur / xr;
  const m0 = COMET.pace.enter * a1;
  const mr = COMET.pace.peak * a1;
  const p = Math.max(0.05, (mr - m0) / (a1 - m0) - 1);
  const h = 1 - xr;
  const m1 = COMET.pace.cruise * ((1 - ur) / h);
  // solve m1 h + (mr - m1)(1 - e^-kh) / k = 1 - ur for k
  const area = (k: number) => m1 * h + ((mr - m1) * (1 - Math.exp(-k * h))) / k;
  let k0 = 1e-3, k1 = 200;
  for (let i = 0; i < 60; i++) {
    const k = (k0 + k1) / 2;
    if (area(k) > 1 - ur) k0 = k;
    else k1 = k;
  }
  const k = (k0 + k1) / 2;
  return { ur, xr, m0, mr, p, m1, k };
})();

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Main flight progress 0..1 at comet time t (arc length), and its inverse (when u was passed). */
export const mainU = (t: number) => {
  const x = clamp01(t / COMET.flight);
  const P = pace;
  if (x <= P.xr) return P.m0 * x + ((P.mr - P.m0) * P.xr * Math.pow(x / P.xr, P.p + 1)) / (P.p + 1);
  const y = x - P.xr;
  return Math.min(1, P.ur + P.m1 * y + ((P.mr - P.m1) * (1 - Math.exp(-P.k * y))) / P.k);
};
export const mainTimeAt = (u: number) => {
  let lo = 0, hi = COMET.flight;
  for (let i = 0; i < 26; i++) {
    const m = (lo + hi) / 2;
    if (mainU(m) < u) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
};

const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/** How much wider the lens opens as it rushes past (degrees). */
export function cometFovKick(t: number) {
  if (!COMET.enabled || !(t >= 0)) return 0;
  const C = COMET.cam;
  return C.kick * Math.exp(-Math.pow((t - COMET.pace.ring) / C.kickTime, 2));
}

// ---- the camera's beat -------------------------------------------------------------------
// The look direction is kept as yaw / pitch in the ring frame where the camera stands
// (yaw 0 = +s, pi/2 = +z toward the hero, pitch up), with the yaw unwrapped as it goes, so
// it turns smoothly up past the comet, round to Earth (-z) and on round to the hero again.
// The comet passes a little to the +s side of overhead, so the view swings through yaw 0.

const tmp = { d: new THREE.Vector3(), head: new THREE.Vector3() };
const camState = { yaw: NaN, pitch: 0, fy: 0, fp: 0, hy: 0 };

function yawPitch(dir: THREE.Vector3, s: number, near: number) {
  const t = s / RADIUS;
  const c = Math.cos(t), n = Math.sin(t);
  const along = dir.x * c + dir.y * n; // tangent (c, n, 0)
  const up = -dir.x * n + dir.y * c; // up (-n, c, 0)
  let yaw = Math.atan2(dir.z, along);
  while (yaw - near > Math.PI) yaw -= 2 * Math.PI;
  while (yaw - near < -Math.PI) yaw += 2 * Math.PI;
  return { yaw, pitch: Math.atan2(up, Math.hypot(along, dir.z)) };
}

function fromYawPitch(yaw: number, pitch: number, s: number, out: THREE.Vector3) {
  const t = s / RADIUS;
  const c = Math.cos(t), n = Math.sin(t);
  const h = Math.cos(pitch);
  const a = h * Math.cos(yaw), z = h * Math.sin(yaw), u = Math.sin(pitch);
  return out.set(a * c - u * n, a * n + u * c, z);
}

/** Where the comet's head is at comet time t (the leading fragment after the split). */
export function headAt(t: number, out: THREE.Vector3) {
  if (t <= COMET.flight) return cometCurves.main.getPointAt(mainU(t), out);
  return cometCurves.blue.getPointAt(clamp01((t - COMET.flight) / COMET.blue.time), out);
}

/**
 * The arrival camera's look point during the comet beat. pos: the camera, s: where it
 * stands along the ring, look: the hero framing's look point (changed in place).
 * Returns false when the beat is over (or not running), so the hero framing holds.
 */
export function cometLook(t: number, dt: number, pos: THREE.Vector3, s: number, look: THREE.Vector3) {
  const C = COMET.cam;
  if (!COMET.enabled || !(t >= 0) || t > C.home[1]) {
    camState.yaw = NaN;
    return false;
  }
  const hero = yawPitch(tmp.d.subVectors(look, pos).normalize(), s, Math.PI / 2);
  if (Number.isNaN(camState.yaw)) {
    camState.yaw = camState.hy = hero.yaw;
    camState.pitch = hero.pitch;
  }
  const head = yawPitch(tmp.d.subVectors(headAt(Math.min(t + C.lead, COMET.flight), tmp.head), pos).normalize(), s, camState.yaw);
  const frame = yawPitch(tmp.d.subVectors(C.frame, pos).normalize(), s, camState.yaw);
  const k = 1 - Math.exp(-C.follow * dt);
  let yaw: number, pitch: number;
  if (t < C.track[0]) {
    // look up from the hero to where the comet is coming in
    const w = ease(smooth(C.rise[0], C.rise[1], t));
    yaw = hero.yaw + (head.yaw - hero.yaw) * w;
    pitch = hero.pitch + (head.pitch - hero.pitch) * w;
  } else if (t < C.toFrame[0]) {
    // follow the head: it whips past overhead, the view swinging after it
    yaw = camState.yaw + (head.yaw - camState.yaw) * k;
    pitch = camState.pitch + (head.pitch - camState.pitch) * k;
  } else if (t < C.hold[0]) {
    // settle from the head onto the frame for the split and the strikes
    const w = ease(smooth(C.toFrame[0], C.toFrame[1], t));
    const fy = camState.yaw + (head.yaw - camState.yaw) * k;
    const fp = camState.pitch + (head.pitch - camState.pitch) * k;
    yaw = fy + (frame.yaw - fy) * w;
    pitch = fp + (frame.pitch - fp) * w;
  } else if (t < C.home[0]) {
    yaw = camState.fy = frame.yaw;
    pitch = camState.fp = frame.pitch;
  } else {
    // on round the same way it was turning, back to the hero: a full turn over the city
    const w = ease(smooth(C.home[0], C.home[1], t));
    const turning = Math.sign(camState.fy - camState.hy) || 1;
    let target = hero.yaw;
    while ((target - camState.fy) * turning < 0) target += 2 * Math.PI * turning;
    yaw = camState.fy + (target - camState.fy) * w;
    pitch = camState.fp + (hero.pitch - camState.fp) * w + Math.sin(w * Math.PI) * 0.12;
  }
  camState.yaw = yaw;
  camState.pitch = pitch;
  // the rumble as it passes close
  const dHead = tmp.head.distanceTo(pos);
  const sh = ((C.shake * 200) / Math.max(dHead, 120)) * (t < COMET.flight ? 1 : 0);
  yaw += sh * Math.sin(t * 37.0) * Math.sin(t * 5.3);
  pitch += sh * Math.sin(t * 41.0 + 1.3) * 0.7;
  fromYawPitch(yaw, pitch, s, tmp.d);
  look.copy(pos).addScaledVector(tmp.d, 50);
  return true;
}
