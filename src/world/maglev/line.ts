import { districts } from "@/content";
import { CIRCUMFERENCE, deltaS, wrapS } from "../ring/geometry";

// The Loop line (concept PDF, section 02: "a maglev loop line circles the ring with a
// station at every district"). This file is the line's shape and its timetable;
// structure.ts builds the track and stations, Train.tsx draws the trains, decks.ts lets
// Lyra stand on platforms and ride inside, lift.ts flies her up to a platform, and
// districts/tour.ts is the guided ride.
//
// Two routes are built so they can be compared (`?line=wall` or `?line=trench`):
//   wall    hung from the tall wall above the rooftops: no columns at all, and the
//           window view from the hero stays clear. Riders look down over the whole
//           city and out through the window at Earth.
//   trench  sunk under a glass lid along the window edge. The window itself is the
//           channel's outer wall, so riders glide beside open space; from the street
//           you see the train pass under your wheels.
//
// Trains run on a shared clock (the time of day), not on demand, so every visitor
// sees the same train in the same place: phase 5's multiplayer only has to sync the
// clock (`setClockOffset`). Every number is tunable here. Coordinates are the ring's
// (s along, z across, h up).

export type LineRoute = "wall" | "trench";
export const DEFAULT_ROUTE: LineRoute = "wall";

/** `?line=wall|trench` picks the route (both are built so they can be compared). */
function chosenRoute(): LineRoute {
  if (typeof window === "undefined") return DEFAULT_ROUTE;
  const q = new URLSearchParams(window.location.search).get("line");
  return q === "wall" || q === "trench" ? q : DEFAULT_ROUTE;
}
export const ROUTE: LineRoute = chosenRoute();

type RouteShape = {
  /** Track centre line across the ring. */
  z: number;
  /** Height of the train floor (and of the platforms, level with it). */
  floorH: number;
  /** The train hangs under its beam (wall) or rides on top of its guideway (trench). */
  hang: boolean;
  /** Platform: its edge by the track and its back, across the ring. */
  edge: number;
  back: number;
  /** The glass lift up (or down) to the platform: across the ring, radius, and along from the station centre. */
  lift: { z: number; r: number; ds: number };
};

const ROUTES: Record<LineRoute, RouteShape> = {
  // the back row of towers tops out at 98 m and the wall at 120 m
  wall: { z: 52.2, floorH: 104, hang: true, edge: 54.05, back: 59.3, lift: { z: 57.9, r: 1.45, ds: 0 } },
  // the street (and the glass lid over the channel) is at h = 0; the window edge at z = -58
  trench: { z: -55.62, floorH: -4.1, hang: false, edge: -53.78, back: -46.2, lift: { z: -48.3, r: 1.3, ds: 0 } },
};

export const LINE = ROUTES[ROUTE];

export const TRAIN = {
  /** Car length, the gap between cars, number of cars. Must match the Blender model. */
  carLen: 12,
  gap: 0.9,
  cars: 3,
  /**
   * Seconds for one leg between neighbouring stations. Up on the wall the ring's radius is
   * only 216 m, so stations are ~136 m apart: 20 s gives a calm ~33 km/h cruise to look out at.
   */
  leg: 20,
  /** Seconds of the leg spent pulling away (and again braking): smooth ramps, a steady cruise between. */
  ramp: 5,
  /** Seconds at each station, doors opening and closing included. */
  dwell: 14,
  /** Seconds for the doors to open or close. */
  doors: 1.4,
  /** Trains on the loop, evenly spaced round the timetable (3: a train every ~2 min, ~45 s wait on average). */
  count: 3,
  /** Train body half-width at the floor (Blender HALF_W) and roof height above the floor. */
  halfW: 1.66,
  roof: 3.38,
};

/** Door centres along each car (from its centre) and the door width. Mirrors DOORS in scripts/blender/maglev_trains.py. */
export const CAR_DOORS: number[][] = [
  [-4.3, -1.0], // head (lead car)
  [-3.0, 3.0], // mid
  [4.3, 1.0], // tail
];
export const DOOR_W = 1.5;

export const STATION = {
  /** Half-length of the platform along the ring. */
  half: 24,
  /** Stations sit this far along from each district's centre (clear of the landmarks and the Docking Hub's column). */
  offset: 34,
};

export const STATIONS = districts.length;
export const LEG_LEN = CIRCUMFERENCE / STATIONS;
export const stationS = (i: number) => wrapS((((i % STATIONS) + STATIONS) % STATIONS) * LEG_LEN + STATION.offset);

/** Where along the train each car's centre is, relative to the train's centre (lead car first). */
export const carOffset = (k: number) => ((TRAIN.cars - 1) / 2 - k) * (TRAIN.carLen + TRAIN.gap);
/** Every door along the train, from its centre. */
export const TRAIN_DOORS = CAR_DOORS.flatMap((xs, k) => xs.map((x) => carOffset(k) + x)).sort((a, b) => a - b);
/** Half the train's length, nose to tail. */
export const TRAIN_HALF = carOffset(0) + TRAIN.carLen / 2;

const PERIOD = TRAIN.leg + TRAIN.dwell;
const CYCLE = STATIONS * PERIOD;

// ---------------------------------------------------------------- the shared clock

let clockOffset = 0;
/** Phase 5: the server's time minus this browser's, so every visitor's trains agree. */
export function setClockOffset(ms: number) {
  clockOffset = ms;
}
/** Dev: pin the clock (review scripts), or null to follow real time. */
let pinned: number | null = null;
export const clock = () => (pinned ?? Date.now() + clockOffset) / 1000;

// ---------------------------------------------------------------- the trains

export type TrainState = {
  /** Centre of the train along the ring. */
  s: number;
  /** How far it moved this frame (to carry riders). */
  ds: number;
  /** Speed, m/s (the camera, the glow, sound later). */
  v: number;
  /** The station it is at, or heading to. */
  station: number;
  /** "dwell" = stopped at `station`; "run" = on the leg into `station`. */
  phase: "dwell" | "run";
  /** Doors 0 closed .. 1 open. */
  doors: number;
  /** Seconds left in this phase (until it departs, or until it arrives). */
  left: number;
};

export const trains: TrainState[] = Array.from({ length: TRAIN.count }, () => ({
  s: 0,
  ds: 0,
  v: 0,
  station: 0,
  phase: "dwell" as const,
  doors: 0,
  left: 0,
}));

// The leg's speed profile: speed ramps up smoothly (smoothstep) over the first `ramp`
// seconds, cruises, and ramps down over the last. `legAt` is the distance covered (0..1)
// and `legV` the speed (in legs per leg-time), both of x = time through the leg (0..1).
const RAMP = Math.min(0.5, TRAIN.ramp / TRAIN.leg);
const rampPos = (u: number) => u * u * u - (u * u * u * u) / 2; // integral of smoothstep, 0..0.5
const legAt = (x: number) => {
  const a = RAMP;
  const d = x < a ? a * rampPos(x / a) : x > 1 - a ? 1 - a - a * rampPos((1 - x) / a) : a / 2 + (x - a);
  return d / (1 - a);
};
const legV = (x: number) => {
  const u = Math.min(1, Math.min(x, 1 - x) / RAMP);
  return (u * u * (3 - 2 * u)) / (1 - RAMP);
};
const mod = (a: number, n: number) => ((a % n) + n) % n;
const smooth01 = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Where a train is, `u` seconds into the cycle. */
function placeTrain(tr: TrainState, u: number, instant: boolean, first: boolean) {
  const idx = Math.floor(u / PERIOD) % STATIONS;
  const w = u - idx * PERIOD;
  const prev = tr.s;
  if (w < TRAIN.dwell) {
    tr.phase = "dwell";
    tr.station = idx;
    tr.s = stationS(idx);
    tr.v = 0;
    tr.left = TRAIN.dwell - w;
    const open = Math.min(w, TRAIN.dwell - w) / TRAIN.doors;
    tr.doors = instant ? (open > 0.5 ? 1 : 0) : smooth01(open);
  } else {
    const x = (w - TRAIN.dwell) / TRAIN.leg;
    tr.phase = "run";
    tr.station = (idx + 1) % STATIONS;
    tr.left = TRAIN.leg * (1 - x);
    tr.doors = 0;
    // reduced motion: no glide, the train is simply at one station or the next
    tr.s = wrapS(stationS(idx) + LEG_LEN * (instant ? (x < 0.5 ? 0 : 1) : legAt(x)));
    tr.v = instant ? 0 : (LEG_LEN / TRAIN.leg) * legV(x);
  }
  tr.ds = first ? 0 : deltaS(prev, tr.s);
}

let started = false;
/** Moves every train to where the clock says it is. */
export function stepTrains(instant: boolean) {
  const t = clock();
  trains.forEach((tr, k) => placeTrain(tr, mod(t + (k * CYCLE) / TRAIN.count, CYCLE), instant, !started));
  started = true;
}

/** The train stopped at station `i` (doors may be opening or closing), if any. */
export function trainAt(i: number): TrainState | null {
  for (const tr of trains) if (tr.phase === "dwell" && tr.station === i) return tr;
  return null;
}

/** Seconds until the next train stops at station `i` (0 if one is there now). */
export function nextArrival(i: number) {
  if (trainAt(i)) return 0;
  const t = clock();
  let best = Infinity;
  for (let k = 0; k < TRAIN.count; k++) {
    const u = mod(t + (k * CYCLE) / TRAIN.count, CYCLE);
    best = Math.min(best, mod(i * PERIOD - u, CYCLE));
  }
  return best;
}

/** Distance along the ring from a train's centre to station `i` (positive = still ahead). */
export const toStation = (tr: TrainState, i: number) => deltaS(tr.s, stationS(i));

// dev-only: `window.__trains` / `window.__pinClock(t)` for review scripts
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  Object.assign(window, {
    __trains: trains,
    __pinClock: (t: number | null) => {
      pinned = t;
    },
    /** Sets the clock to `t` seconds now and lets it run on from there. */
    __clockFrom: (t: number) => {
      pinned = null;
      clockOffset = t * 1000 - Date.now();
    },
    __line: { ROUTE, LINE, STATION, TRAIN, CYCLE, PERIOD },
  });
}
