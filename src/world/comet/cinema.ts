import * as THREE from "three/webgpu";
import { HERO_CUE } from "../hero/hero";
import { COMET, headAt } from "./flight";
import { COMET_INTRO } from "./intro";

export { COMET_INTRO };

// The cinematic entry: the default way into the site, kept beside the street one (flight.ts's
// cometLook) so the two can be compared; COMET_INTRO.mode picks (dev: ?intro=cinema|street).
//
//   1  the Probe     the loader hands over in front of the Probe; the arrival swing (a
//                    quicker one) turns round to the Watcher as he builds out of his star
//                    and raises his arm to point at the sky
//   2  the comet     cut: close beside the ring on its window side, a little below, the ring
//                    upright on the right (no roll). The camera holds still while the comet
//                    comes dead straight from far behind and through the ring's middle in
//                    slow motion, then slowly turns and moves after it toward Earth
//   3  the split     it settles with Earth ahead: the split, the fragments falling and
//                    striking, Earth lighting up
//   4  home          a long dive back in over the window rim, down to the landing framing
//
// Times are seconds since the loader handed over. World frame as in flight.ts.

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const CINEMA = {
  /** the arrival swing from the Probe round to the Watcher takes this long (s) */
  arrival: 6.6,
  /** how far into his sign the Watcher starts (s): his arm is up as the cut comes */
  signAt: 4.2,
  /** when the comet starts (s after the hand-over) */
  cometAt: 6.2,
  /** the cut to the outside */
  cutAt: 6.8,
  /** slow motion as it passes the ring: the comet (and its particles) slow to `rate`
   *  over the first span (s), hold, and come back to real time over the second */
  slow: { rate: 0.3, down: [7.6, 8.0] as const, up: [11.1, 11.9] as const },
  /** the camera's rail outside: time and place. The first two make the still opening
   *  (a slow creep): close beside the ring on its window side, a little below, the ring
   *  upright on the right; the landing framing is added as the last point. Paced so the
   *  speed never jumps (a monotone spline through the keys), starting and ending at rest. */
  rail: [
    { t: 6.8, at: v(-490, -200, -340) },
    { t: 10.6, at: v(-494, -198, -343) },
    { t: 13.6, at: v(-600, -80, -480) },
    { t: 16.0, at: v(-860, 80, -530) },
    { t: 20.4, at: v(-712, 155, -495) },
    { t: 21.9, at: v(-440, -110, -390) },
    { t: 23.3, at: v(-170, -270, -150) },
  ],
  /** where it looks: at the ring as the cut comes (held while the comet comes through),
   *  then after the comet (with a lead, s, followed slowly), then the frame for the split
   *  and the strikes */
  look: {
    open: v(420, 76, -30),
    toHead: [10.2, 12.4] as const,
    toFrame: [13.8, 15.2] as const,
    lead: 0.3,
    follow: 1.8,
    frame: v(-60, 10, -1000),
  },
  /** the dive home to the landing framing (s), and when the look has come round to it */
  home: [20.4, 24.6] as const,
  homeLook: 22.8,
  /** a rumble as it rushes past: look offset (rad) at 200 m */
  shake: 0.006,
};

/** How fast the comet runs at shot time tau (the slow motion past the ring). */
export function cinemaRate(tau: number) {
  const S = CINEMA.slow;
  const k = smooth(S.down[0], S.down[1], tau) * (1 - smooth(S.up[0], S.up[1], tau));
  return 1 + (S.rate - 1) * k;
}

// the Watcher's arm should be up as the comet appears
if (COMET_INTRO.mode === "cinema") HERO_CUE.clipAt = CINEMA.signAt;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

const R = CINEMA.rail;
const st = {
  look: new THREE.Vector3(), head: new THREE.Vector3(), aim: new THREE.Vector3(), railPos: new THREE.Vector3(),
  heroLook: new THREE.Vector3(), cut: false,
  // each rail key, then the landing framing
  pts: [...R.map((k) => k.at.clone()), new THREE.Vector3()],
};
const rail = new THREE.CatmullRomCurve3(st.pts, false, "centripetal");
const times = [...R.map((k) => k.t), CINEMA.home[1]];
const DIV = 40 * (st.pts.length - 1);
rail.arcLengthDivisions = DIV;
/** Back to the start of the shot (dev replays): the look starts over from the opening. */
export function restartShot() {
  st.cut = false;
}

/** time -> arc length share: a monotone cubic (Fritsch-Carlson) through the keys' shares,
 *  so the pace changes smoothly, never backs up, and starts and ends at rest */
function share(t: number) {
  rail.updateArcLengths(); // the landing framing (last point) moves a little
  const lengths = rail.getLengths();
  const total = lengths[DIV];
  const n = times.length;
  const L = times.map((_, i) => lengths[(i * DIV) / (n - 1)] / total);
  const m = L.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const a = (L[i] - L[i - 1]) / (times[i] - times[i - 1]);
    const b = (L[i + 1] - L[i]) / (times[i + 1] - times[i]);
    return a * b <= 0 ? 0 : (3 * a * b) / (Math.max(a, b) * 2 + Math.min(a, b));
  });
  if (t <= times[0]) return 0;
  if (t >= times[n - 1]) return 1;
  let i = 0;
  while (t >= times[i + 1]) i++;
  const h = times[i + 1] - times[i];
  const x = (t - times[i]) / h;
  const x2 = x * x, x3 = x2 * x;
  return (2 * x3 - 3 * x2 + 1) * L[i] + (x3 - 2 * x2 + x) * h * m[i] + (-2 * x3 + 3 * x2) * L[i + 1] + (x3 - x2) * h * m[i + 1];
}

/**
 * The cinematic camera. tau: seconds since the loader handed over; pos / look come in as
 * the arrival framing (the Probe swinging round to the Watcher, then held on him) and are
 * changed in place once the cut has come. Returns false while the arrival swing still has
 * the camera, and once it is all over.
 */
export function cinemaShot(tau: number, cometT: number, dt: number, pos: THREE.Vector3, look: THREE.Vector3) {
  const C = CINEMA;
  if (tau < C.cutAt || tau > C.home[1]) {
    st.cut = false;
    return false;
  }
  st.heroLook.copy(look);
  st.pts[st.pts.length - 1].copy(pos);
  rail.getPointAt(Math.min(1, Math.max(0, share(tau))), st.railPos);

  // where it looks
  const L = C.look;
  const t = Number.isNaN(cometT) ? 0 : cometT;
  headAt(Math.min(Math.max(t, 0) + L.lead, COMET.flight), st.head);
  if (!st.cut) {
    st.look.copy(L.open);
    st.cut = true;
  }
  const toHead = ease(smooth(L.toHead[0], L.toHead[1], tau));
  const toFrame = ease(smooth(L.toFrame[0], L.toFrame[1], tau));
  st.aim.copy(L.open).lerp(st.head, toHead).lerp(L.frame, toFrame);
  st.look.lerp(st.aim, 1 - Math.exp(-L.follow * dt));

  // home: the look comes round to the landing framing as the rail brings it in
  const h = ease(smooth(C.home[0], C.homeLook, tau));
  pos.copy(st.railPos);
  look.copy(st.look);

  look.lerp(st.heroLook, h);

  // the rumble as it rushes past
  if (t >= 0 && t < COMET.flight) {
    const dist = st.head.distanceTo(pos);
    const sh = (C.shake * 200) / Math.max(dist, 120);
    const r = look.distanceTo(pos);
    look.x += sh * r * Math.sin(t * 37) * Math.sin(t * 5.3);
    look.y += sh * r * Math.sin(t * 41 + 1.3) * 0.7;
  }
  return true;
}
