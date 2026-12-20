import { HALF_WIDTH, WINDOW_EDGE, deltaS, wrapS } from "../ring/geometry";
import { nearbyBuildings } from "../ring/layout";
import { input } from "../input";

// Kinematic Probe controller in unrolled ring coordinates. The ring's inside surface
// is a flat strip once unrolled, so movement and collisions are 2D box checks; the
// renderer maps (s, z, h) back onto the curve.

export const HOVER = 0.9;
export const PROBE_RADIUS = 0.42;

const WALK = 11;
const BOOST = 28;
const TURN_RATE = 2.3; // rad/s
const ACCEL = 7;
const HOP_SPEED = 7.5;
const GRAVITY = 21;

export const probe = {
  s: 0,
  z: 0,
  h: HOVER,
  vh: 0,
  heading: 0, // 0 = along +s, +pi/2 = toward +z
  speed: 0,
  turnRate: 0,
  grounded: true,
};

// Dev-only handle for automated checks (scripts/look.mjs, collision tests).
if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
  (window as unknown as { __probe: typeof probe }).__probe = probe;
}

export function stepProbe(dt: number) {
  dt = Math.min(dt, 1 / 20);

  probe.turnRate += (input.turn * TURN_RATE - probe.turnRate) * (1 - Math.exp(-10 * dt));
  probe.heading += probe.turnRate * dt;

  const target = input.forward * (input.boost ? BOOST : WALK);
  probe.speed += (target - probe.speed) * (1 - Math.exp(-ACCEL * dt));

  probe.s = wrapS(probe.s + Math.cos(probe.heading) * probe.speed * dt);
  probe.z += Math.sin(probe.heading) * probe.speed * dt;

  if (input.hopQueued) {
    if (probe.grounded) {
      probe.vh = HOP_SPEED;
      probe.grounded = false;
    }
    input.hopQueued = false;
  }
  probe.vh -= GRAVITY * dt;
  probe.h += probe.vh * dt;
  if (probe.h <= HOVER) {
    probe.h = HOVER;
    probe.vh = 0;
    probe.grounded = true;
  }

  collide();
}

function collide() {
  const r = PROBE_RADIUS;
  probe.z = Math.min(HALF_WIDTH - 1 - r, Math.max(WINDOW_EDGE + 0.6 + r, probe.z));
  for (const b of nearbyBuildings(probe.s)) {
    if (probe.h - r > b.h) continue;
    const ds = deltaS(b.s, probe.s);
    const dz = probe.z - b.z;
    const hx = b.ls / 2 + r;
    const hz = b.lz / 2 + r;
    if (Math.abs(ds) >= hx || Math.abs(dz) >= hz) continue;
    const px = hx - Math.abs(ds);
    const pz = hz - Math.abs(dz);
    if (px < pz) {
      probe.s = wrapS(probe.s + Math.sign(ds || 1) * px);
    } else {
      probe.z += Math.sign(dz || 1) * pz;
    }
    probe.speed *= 0.6;
  }
}
