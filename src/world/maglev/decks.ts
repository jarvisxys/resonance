import { deltaS, wrapS } from "../ring/geometry";
import { REST, probe } from "../probe/physics";
import type { WheelBody } from "../bot/wheel";
import { CAR_DOORS, DOOR_W, LINE, STATION, STATIONS, TRAIN, TRAIN_DOORS, carOffset, stationS, trainAt, trains, type TrainState } from "./line";
import { BENCH, F, SCREEN, benchZ } from "./kit";

// Lyra on the Loop line: she stands on the platforms and inside the trains, which are
// floors above (wall route) or below (trench route) the street. This file says how
// high the ground is wherever she is, keeps her inside the platform and the cars
// (screen doors and train doors let her through only while they are open), carries
// her along with a moving train, and keeps the camera inside a car while she rides.
//
// Everything is in ring coordinates, measured in the station's or the train's own
// frame (ds along from its centre, z across). Tunable numbers are below.

const R = 0.42; // the Probe's radius (probe/physics.ts PROBE_RADIUS)
/** Lyra is "up at the deck" while her origin is within this band around the deck height. */
const BAND = { below: 0.9, above: 3.6 };
/** Doors count as open past this much. */
const OPEN = 0.62;

/** Inside a car: the inner wall, the gangway opening, the ends of the train's cabin. Mirrors maglev_trains.py. */
export const CABIN = {
  wall: TRAIN.halfW - 0.1,
  gangway: 0.68,
  /** From the train's centre to where the cabin ends inside each nose. */
  end: carOffset(0) + TRAIN.carLen / 2 - 4.6 + 1.0,
  ceiling: 3.0,
  seat: { z0: 0.97, z1: 1.7 },
};

type Box = { x0: number; x1: number; z0: number; z1: number };

/** Seats (both sides) and gangway door jambs, in the train's frame (x from its centre, z from the track centre). */
const OBSTACLES: Box[] = (() => {
  const out: Box[] = [];
  const NOSE = 4.6;
  CAR_DOORS.forEach((doors, k) => {
    const c = carOffset(k);
    let x0 = -TRAIN.carLen / 2 + 0.3;
    let x1 = TRAIN.carLen / 2 - 0.3;
    if (k === 0) x1 = TRAIN.carLen / 2 - NOSE + 1.2;
    if (k === TRAIN.cars - 1) x0 = -TRAIN.carLen / 2 + NOSE - 1.2;
    const edges = [x0 + 0.3, ...doors.flatMap((d) => [d - DOOR_W / 2 - 0.2, d + DOOR_W / 2 + 0.2]), x1 - 0.3].sort((a, b) => a - b);
    for (let e = 0; e + 1 < edges.length; e += 2) {
      const [a, b] = [edges[e], edges[e + 1]];
      if (b - a < 0.8) continue;
      for (const side of [-1, 1]) {
        const [z0, z1] = side > 0 ? [CABIN.seat.z0, CABIN.seat.z1] : [-CABIN.seat.z1, -CABIN.seat.z0];
        out.push({ x0: c + a, x1: c + b, z0, z1 });
      }
    }
  });
  // gangways: the car ends either side of each gap, with a walk-through opening
  for (let k = 0; k + 1 < TRAIN.cars; k++) {
    const x = (carOffset(k) + carOffset(k + 1)) / 2;
    const half = TRAIN.gap / 2 + 0.16;
    out.push({ x0: x - half, x1: x + half, z0: CABIN.gangway, z1: 2 });
    out.push({ x0: x - half, x1: x + half, z0: -2, z1: -CABIN.gangway });
  }
  return out;
})();

/** On a platform (x from the station centre, z across): the lift shaft and the benches. */
const PLATFORM_OBSTACLES: Box[] = (() => {
  const L = LINE.lift;
  const { z0, z1 } = benchZ();
  return [
    { x0: L.ds - L.r, x1: L.ds + L.r, z0: L.z - L.r, z1: L.z + L.r },
    ...BENCH.at.map((ds) => ({ x0: ds - BENCH.len / 2, x1: ds + BENCH.len / 2, z0, z1 })),
  ];
})();

/** The station whose platform span is nearest `s` (and the offset from its centre), if within `pad` of it. */
function stationNear(s: number, pad: number) {
  for (let i = 0; i < STATIONS; i++) {
    const ds = deltaS(stationS(i), s);
    if (Math.abs(ds) < STATION.half + pad) return { i, ds };
  }
  return null;
}

/** The train whose cabin `s` is in (and the offset from its centre), if any. */
function trainNear(s: number, pad: number) {
  for (let k = 0; k < trains.length; k++) {
    const x = deltaS(trains[k].s, s);
    if (Math.abs(x) < CABIN.end + pad) return { k, tr: trains[k], x };
  }
  return null;
}

const inBand = (h: number) => h > F + REST - BAND.below && h < F + REST + BAND.above;
/** Between the train's side and the screen doors: on which side of the middle is she? */
const GAP_MID = (LINE.z + TRAIN.halfW + SCREEN.z) / 2;

/** Is the door of train `tr` at offset `x` along it open on the platform side? */
const doorOpenAt = (tr: TrainState, x: number, margin: number) =>
  tr.phase === "dwell" && tr.doors > OPEN && TRAIN_DOORS.some((d) => Math.abs(x - d) < DOOR_W / 2 - margin);

/** Where Lyra is on the line: aboard train `k`, on the platform of station `i`, or neither (-1). */
export function where(s = probe.s, z = probe.z, h = probe.h) {
  if (!inBand(h)) return { train: -1, station: -1 };
  const t = trainNear(s, 0.3);
  if (t && Math.abs(z - LINE.z) < TRAIN.halfW + 0.05 && z < GAP_MID) return { train: t.k, station: -1 };
  const st = stationNear(s, 0.5);
  if (st && z > GAP_MID - 0.4 && z < LINE.back + 0.2) return { train: -1, station: st.i };
  return { train: -1, station: -1 };
}

/** Height of the ground under Lyra: a platform or a train floor when she's up (or down) at the deck, else the street. */
export function groundAt(b: WheelBody) {
  if (!inBand(b.h)) return 0;
  const w = where(b.s, b.z, b.h);
  return w.train >= 0 || w.station >= 0 ? F : 0;
}

/** Pushes a circle out of an axis-aligned box (train or station frame); returns the push normal or null. */
function pushOut(px: number, pz: number, bx: Box): [number, number, number, number] | null {
  const hx0 = bx.x0 - R;
  const hx1 = bx.x1 + R;
  const hz0 = bx.z0 - R;
  const hz1 = bx.z1 + R;
  if (px <= hx0 || px >= hx1 || pz <= hz0 || pz >= hz1) return null;
  const dl = px - hx0;
  const dr = hx1 - px;
  const dd = pz - hz0;
  const du = hz1 - pz;
  const m = Math.min(dl, dr, dd, du);
  if (m === dl) return [-dl, 0, -1, 0];
  if (m === dr) return [dr, 0, 1, 0];
  if (m === dd) return [0, -dd, 0, -1];
  return [0, du, 0, 1];
}

/**
 * Keeps Lyra inside the platform or the car she's in. Called from the Probe's collider
 * after the street collisions; returns the combined push normal (s, z) or null.
 */
export function collideLine(b: WheelBody): { nx: number; nz: number } | null {
  if (!inBand(b.h)) return null;
  let nx = 0;
  let nz = 0;
  const t = trainNear(b.s, 0.6);
  const inTrain = t && b.z < GAP_MID && Math.abs(b.z - LINE.z) < TRAIN.halfW + 0.4;

  if (t && inTrain) {
    const dz = b.z - LINE.z;
    let x = t.x;
    // the cabin's ends
    if (x > CABIN.end - R) {
      b.s = wrapS(b.s - (x - (CABIN.end - R)));
      x = CABIN.end - R;
      nx -= 1;
    } else if (x < -CABIN.end + R) {
      b.s = wrapS(b.s + (-CABIN.end + R - x));
      x = -CABIN.end + R;
      nx += 1;
    }
    // the side walls, open only at a door that's open on the platform side
    const lim = CABIN.wall - R;
    if (dz < -lim) {
      b.z = LINE.z - lim;
      nz += 1;
    } else if (dz > lim && !doorOpenAt(t.tr, x, R - 0.05)) {
      b.z = LINE.z + lim;
      nz -= 1;
    }
    // seats and gangway jambs
    for (const o of OBSTACLES) {
      const p = pushOut(x, b.z - LINE.z, o);
      if (!p) continue;
      b.s = wrapS(b.s + p[0]);
      b.z += p[1];
      x += p[0];
      nx += p[2];
      nz += p[3];
    }
  } else {
    const st = stationNear(b.s, 0.6);
    if (st) {
      let ds = st.ds;
      // platform ends and back wall
      if (ds > STATION.half - R) {
        b.s = wrapS(b.s - (ds - (STATION.half - R)));
        ds = STATION.half - R;
        nx -= 1;
      } else if (ds < -STATION.half + R) {
        b.s = wrapS(b.s + (-STATION.half + R - ds));
        ds = -STATION.half + R;
        nx += 1;
      }
      if (b.z > LINE.back - R) {
        b.z = LINE.back - R;
        nz -= 1;
      }
      // the screen-door line: open only at an opening whose doors are open
      const tr = trainAt(st.i);
      const through = tr && doorOpenAt(tr, ds, R - 0.05);
      if (b.z < SCREEN.z + R && !through) {
        b.z = SCREEN.z + R;
        nz += 1;
      }
      // the lift shaft standing on the platform, and the benches
      for (const o of PLATFORM_OBSTACLES) {
        const p = pushOut(ds, b.z, o);
        if (!p) continue;
        b.s = wrapS(b.s + p[0]);
        b.z += p[1];
        ds += p[0];
        nx += p[2];
        nz += p[3];
      }
    }
  }
  if (!nx && !nz) return null;
  const l = Math.hypot(nx, nz);
  return { nx: nx / l, nz: nz / l };
}

/** Riders move with their train: run each frame right after the trains, before anything reads Lyra's position. */
let carried = -1;
export function carryRiders() {
  const w = where();
  carried = w.train;
  if (w.train >= 0 && !carryPaused) probe.s = wrapS(probe.s + trains[w.train].ds);
}
/** Train Lyra was carried by this frame (-1: none). */
export const aboardTrain = () => carried;

/** The guided ride and the lift place Lyra themselves: no carrying meanwhile. */
let carryPaused = false;
export function pauseCarry(on: boolean) {
  carryPaused = on;
}

/** The inside of the car at `x` along the train (from its centre), clear of its end walls. */
function carSpan(x: number) {
  const pad = 0.4;
  let k = 0;
  for (let j = 1; j < TRAIN.cars; j++) if (Math.abs(x - carOffset(j)) < Math.abs(x - carOffset(k))) k = j;
  const c = carOffset(k);
  return {
    x0: Math.max(-CABIN.end, c - TRAIN.carLen / 2) + pad,
    x1: Math.min(CABIN.end, c + TRAIN.carLen / 2) - pad,
    x,
  };
}

/**
 * Aboard: room for the camera behind Lyra within her car, looking along +s (it sits on
 * her -s side) and looking along -s. Null when she isn't aboard.
 */
export function cabinRoom() {
  const k = aboardTrain();
  if (k < 0) return null;
  const c = carSpan(deltaS(trains[k].s, probe.s));
  return { lookPlus: c.x - c.x0, lookMinus: c.x1 - c.x };
}

/**
 * Camera aboard: the orbit camera's wanted spot, slid along the cabin's walls and kept
 * under its ceiling (instead of pulled in toward Lyra), so the view runs down the car.
 * Writes into `out` as [s, z, h]; returns false when she isn't aboard.
 */
export function cabinCamera(s: number, z: number, h: number, out: number[]) {
  const k = aboardTrain();
  if (k < 0) return false;
  const tr = trains[k];
  // stay in her car: through a gangway the camera would sit right behind its light frame
  const car = carSpan(deltaS(tr.s, probe.s));
  const x = Math.max(car.x0, Math.min(car.x1, deltaS(tr.s, s)));
  out[0] = wrapS(tr.s + x);
  out[1] = Math.max(LINE.z - CABIN.wall + 0.3, Math.min(LINE.z + CABIN.wall - 0.3, z));
  out[2] = Math.max(F + 0.5, Math.min(F + CABIN.ceiling - 0.35, h));
  return true;
}

/** Camera: while Lyra is aboard, keep it inside the cabin; on a platform, out of its walls. */
export function lineBlocksCamera(s: number, z: number, h: number) {
  const w = where();
  if (w.train >= 0) {
    const x = deltaS(trains[w.train].s, s);
    const dz = z - LINE.z;
    return Math.abs(x) > CABIN.end - 0.2 || Math.abs(dz) > CABIN.wall - 0.18 || h < F + 0.2 || h > F + CABIN.ceiling - 0.15;
  }
  if (w.station >= 0) {
    const ds = deltaS(stationS(w.station), s);
    if (Math.abs(ds) > STATION.half - 0.2 || z > LINE.back - 0.2) return true;
    if (LINE.hang) return h > F + 4.0 && z > LINE.z + 1.2; // under the canopy
    return h > -0.12 || z < LINE.z - 2.2; // trench hall: under the lid, inside the window
  }
  return false;
}
