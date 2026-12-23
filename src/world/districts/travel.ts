import { CIRCUMFERENCE, deltaS, wrapS } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { pushEvent } from "../bot/drive";
import { REST, probe, probeDrive } from "../probe/physics";
import { useDistrict } from "./tracker";

// Take-me-to: the Probe boosts up over the boulevard, flies along the ring and drops
// into the chosen district's plaza, landing on its own physics. The camera pulls back
// during the flight (CameraDirector reads `travelView`). With reduced motion it simply
// appears there.

const TRIP = {
  /** Flight time: base + per 1000 m, clamped. */
  base: 1.6,
  perKm: 2.6,
  max: 4.2,
  /** Peak height of the arc: a share of the distance, clamped (m). */
  peakShare: 0.05,
  peak: [6, 40] as const,
  /** Land this far before the district centre, facing on, so the landmark is ahead. */
  landBefore: 14,
  /** Released this high above the ground, falling, so the physics plays a real landing. */
  dropFrom: 1.4,
  dropSpeed: 4,
};

type Trip = {
  s0: number;
  dist: number;
  z0: number;
  h0: number;
  /** Where it ends: across, and height (before any drop). */
  z1: number;
  h1: number;
  /** Released falling at the end (plaza landings), or set down exactly (platforms). */
  drop: boolean;
  done?: () => void;
  dur: number;
  t: number;
  peak: number;
  heading: number;
};
let trip: Trip | null = null;

/** Is a flight on? */
export const flying = () => trip !== null;

/** 0..1, how far into the flight's "up and away" the trip is; the camera pulls back with it. */
export const travelView = { k: 0 };

const ease = (x: number) => x * x * x * (x * (x * 6 - 15) + 10); // smootherstep

export function takeMeTo(i: number, reducedMotion: boolean) {
  // arrive heading the same way as the trip, on the near side of the plaza
  const centre = districtCenter(i);
  const raw = deltaS(probe.s, centre);
  const dir = raw >= 0 ? 1 : -1;
  const land = wrapS(centre - dir * TRIP.landBefore);
  const dist = deltaS(probe.s, land);
  const heading = dist >= 0 ? 0 : Math.PI;
  useDistrict.setState({ travelling: i });

  fly(land, 0, REST + TRIP.dropFrom, heading, true, reducedMotion, () => useDistrict.setState({ travelling: null }));
}

/**
 * Flies the Probe to an exact spot (s, z, h) and sets it down there without a drop,
 * then calls `done`. Used by the Loop line to reach a station platform.
 */
export function flyTo(s: number, z: number, h: number, reducedMotion: boolean, done?: () => void) {
  const heading = deltaS(probe.s, s) >= 0 ? 0 : Math.PI;
  fly(wrapS(s), z, h, heading, false, reducedMotion, done);
}

function fly(land: number, z1: number, h1: number, heading: number, drop: boolean, reducedMotion: boolean, done?: () => void) {
  const dist = deltaS(probe.s, land);
  const near = Math.abs(dist) < 0.5 && Math.abs(probe.z - z1) < 0.5 && Math.abs(probe.h - h1) < 0.5;
  if (reducedMotion || near) {
    trip = null;
    finish(land, z1, drop ? REST : h1, heading, false, done); // appears there, already settled
    return;
  }
  const d = Math.max(Math.abs(dist), Math.hypot(probe.z - z1, probe.h - h1));
  trip = {
    s0: probe.s,
    dist,
    z0: probe.z,
    h0: probe.h,
    z1,
    h1,
    drop,
    done,
    dur: Math.min(TRIP.max, TRIP.base + (TRIP.perKm * d) / 1000),
    t: 0,
    peak: Math.min(TRIP.peak[1], Math.max(TRIP.peak[0], d * TRIP.peakShare)),
    heading,
  };
  pushEvent(probeDrive, "boost");
}

function finish(s: number, z: number, h: number, heading: number, drop: boolean, done?: () => void) {
  trip = null;
  travelView.k = 0;
  probe.s = s;
  probe.z = z;
  probe.yaw = heading;
  probe.yawRate = 0;
  probe.v = probe.vLat = probe.vs = probe.vz = 0;
  probe.pitch = probe.pitchRate = probe.roll = probe.rollRate = 0;
  probe.h = h;
  probe.vh = drop ? -TRIP.dropSpeed : 0;
  done?.();
}

/** Moves the Probe while a trip is on; returns false when there's none (physics as usual). */
export function stepTravel(dt: number) {
  if (!trip) return false;
  const tr = trip;
  tr.t = Math.min(tr.dur, tr.t + dt);
  const x = tr.t / tr.dur;
  const e = ease(x);
  const prevS = probe.s;
  probe.s = wrapS(tr.s0 + tr.dist * e);
  probe.z = tr.z0 + (tr.z1 - tr.z0) * ease(Math.min(1, x * 2.5));
  // up and over, then down to just above the landing spot
  const arc = Math.sin(Math.PI * Math.min(1, x * 1.04)) ** 0.75;
  probe.h = tr.h0 + (tr.h1 - tr.h0) * e + tr.peak * Math.max(0, arc);
  probe.yaw += Math.atan2(Math.sin(tr.heading - probe.yaw), Math.cos(tr.heading - probe.yaw)) * Math.min(1, dt * 8);
  // velocity the body and the camera read (boost glow, wheel spin, camera follow)
  let ds = probe.s - prevS;
  if (ds > CIRCUMFERENCE / 2) ds -= CIRCUMFERENCE;
  if (ds < -CIRCUMFERENCE / 2) ds += CIRCUMFERENCE;
  // capped: the body should look like it's boosting, not spinning its wheel off
  probe.vs = Math.max(-12, Math.min(12, ds / Math.max(dt, 1e-4)));
  probe.v = Math.abs(probe.vs);
  probe.vz = 0;
  travelView.k = Math.sin(Math.PI * x) ** 0.6;
  if (x >= 1) finish(probe.s, tr.z1, tr.h1, tr.heading, tr.drop, tr.done);
  return true;
}
