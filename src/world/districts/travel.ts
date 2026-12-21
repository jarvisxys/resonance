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

type Trip = { s0: number; dist: number; z0: number; h0: number; dur: number; t: number; peak: number; heading: number };
let trip: Trip | null = null;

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

  if (reducedMotion || Math.abs(dist) < 0.5) {
    finish(land, heading, false);
    return;
  }
  const d = Math.abs(dist);
  trip = {
    s0: probe.s,
    dist,
    z0: probe.z,
    h0: probe.h,
    dur: Math.min(TRIP.max, TRIP.base + (TRIP.perKm * d) / 1000),
    t: 0,
    peak: Math.min(TRIP.peak[1], Math.max(TRIP.peak[0], d * TRIP.peakShare)),
    heading,
  };
  pushEvent(probeDrive, "boost");
}

function finish(s: number, heading: number, drop: boolean) {
  trip = null;
  travelView.k = 0;
  probe.s = s;
  probe.z = 0;
  probe.yaw = heading;
  probe.yawRate = 0;
  probe.v = probe.vLat = probe.vs = probe.vz = 0;
  probe.pitch = probe.pitchRate = probe.roll = probe.rollRate = 0;
  probe.h = drop ? REST + TRIP.dropFrom : REST;
  probe.vh = drop ? -TRIP.dropSpeed : 0;
  useDistrict.setState({ travelling: null });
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
  probe.z = tr.z0 * (1 - ease(Math.min(1, x * 2.5)));
  // up and over, then down to just above the plaza
  const arc = Math.sin(Math.PI * Math.min(1, x * 1.04)) ** 0.75;
  probe.h = tr.h0 + (REST + TRIP.dropFrom - tr.h0) * e + tr.peak * Math.max(0, arc);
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
  if (x >= 1) finish(probe.s, tr.heading, true);
  return true;
}
