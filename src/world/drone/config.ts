// The drone flight mode (idea #39): a 5-inch FPV quad you fly over the whole city from the
// Drone Clinic's pad, seen through on-screen FPV goggles. Every number of the flight model,
// the controls and the goggles look lives here.

export const QUAD = {
  /** all-up weight with a 4S 1500 mAh pack and an action camera (kg) */
  mass: 0.68,
  /** thrust-to-weight at full throttle (a freestyle 5": 5-7) */
  twr: 6,
  /** thrust ~ throttle^curve, so hover sits near 33% like a real 5" */
  curve: 1.6,
  /** motors and props spin up/down with this time constant (s) */
  motorLag: 0.03,
  /** the flight controller holds body rates this tightly (s): crisp, like a tuned quad */
  rateLag: 0.03,
  /** throttle floor while armed (air mode keeps authority at zero throttle) */
  idle: 0.04,
  /** quadratic drag per body axis (N per (m/s)^2): x side, y top/bottom, z front */
  drag: [0.045, 0.085, 0.032] as const,
  /** plus a little linear drag (N per m/s) */
  dragLin: 0.02,
  /** collision radius (m) and the skids' height under the centre */
  radius: 0.22,
  skid: 0.075,
  /** impacts faster than this along the surface normal are a crash (m/s) */
  crashSpeed: 5.5,
  /** ceiling (m above the floor): the ring's air thins out toward the axis */
  ceiling: 260,
  /** out through the window (and round the ring's outside): how far from the ring it may go, across (m)
   *  and below its floor (m) */
  out: 420,
  below: 150,
  /** fixed physics step (s) */
  step: 1 / 240,
};

/** the ring itself, as the drone meets it, from its models (ring/RingWall.tsx; z across, h up): the hull
 *  under the floor, the tall wall, the rail along the window, and the posts standing out from it: one
 *  every `every` metres from z/h `from` to `to`, its half thickness; the tall ones in every tenth */
export const RIM = {
  hull: { z: [-62, 71.6], h: [-10.2, 0] },
  wall: { z: [59, 71.6], h: [-10.2, 120.5] },
  rail: { z: [-61.9, -59], h: [-10.2, 1.9] },
  blade: { from: [-60, 1], to: [-63.4, 11.5], r: 0.16 },
  pylon: { from: [-60.6, 1], to: [-67.6, 43.2], r: 0.75 },
} as const;

/** Betaflight "actual" rates per axis (deg/s): centre sensitivity, max rate, expo */
export const RATES = {
  roll: { center: 70, max: 670, expo: 0.54 },
  pitch: { center: 70, max: 670, expo: 0.54 },
  yaw: { center: 70, max: 500, expo: 0.4 },
};

export const MODES = {
  /** self-levelling: stick deflection is a tilt angle; yaw is a rate */
  angle: { maxTilt: 55, gain: 8 },
  /** cinematic assist for keyboards and beginners: sticks ask for velocities, it holds altitude
   *  and brakes to a hover when you let go */
  cine: { speed: 16, climb: 6, yaw: 110, maxTilt: 38, velGain: 0.18, climbGain: 3.5 },
};

export type FlightMode = "cine" | "angle" | "acro";
export const MODE_ORDER: FlightMode[] = ["cine", "angle", "acro"];

/** a 4S pack: cells, capacity (mAh), sag (V per A, pack), current at idle and the curve to full */
export const BATTERY = { cells: 4, capacity: 1500, sag: 0.014, idleA: 1.6, fullA: 95, curve: 1.3, low: 3.5 };

export const CAMERA = {
  /** FPV camera uptilt (deg) and the steps [ / ] move through */
  tilt: 25,
  tilts: [0, 10, 15, 20, 25, 30, 35, 40, 45],
  /** horizontal field of view of the render before the lens bends it (deg) */
  hfov: 122,
  /** barrel distortion strength of the "lens" (0 = none) */
  barrel: 0.34,
  /** chase view: behind and above the quad (m), and how quickly it follows */
  chase: { back: 2.6, up: 0.9, follow: 7, fov: 70 },
};

/** the analog video link degrades with distance from the pad (m) */
export const LINK = { clean: 450, noisy: 1000, maxNoise: 0.45 };

export const KEYS = {
  throttleRate: 0.7, // per second, holding W / S in angle and acro
  stickRate: 6, // keyboard sticks ease toward their target this fast
};

/** gamepad defaults: a standard pad in Mode 2; RC transmitters (USB joystick) are AETR */
export const PAD = {
  deadband: 0.03,
  standard: { thr: 1, yaw: 0, pitch: 3, roll: 2, inv: { thr: true, yaw: false, pitch: true, roll: false } },
  radio: { thr: 2, yaw: 3, pitch: 1, roll: 0, inv: { thr: false, yaw: false, pitch: false, roll: false } },
  /** names that mean a radio (EdgeTX / OpenTX / ELRS handsets in USB joystick mode) */
  radioIds: /edgetx|opentx|radiomaster|tx16|tx12|zorro|boxer|pocket|jumper|t-lite|taranis|frsky|tbs|tango|mambo|betafpv|literadio|elrs|joystick/i,
  storage: "resonance.drone.axes",
};
