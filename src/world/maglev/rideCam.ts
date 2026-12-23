import { WINDOW_EDGE } from "../ring/geometry";
import { ride, useTour } from "../districts/tour";
import { LINE, ROUTE, stationS, trains } from "./line";

// The guided ride's camera (CameraDirector uses it while the tour places Lyra).
// Moving: behind the train and off to one side, looking ahead along the track, so the
// train leads the frame and the city slides past. Stopped (and while waiting on the
// platform): past the platform's end, looking back along the train and the station.
// It eases between the two with the train's speed, so arrivals and departures flow.
//
//   wall    the camera hangs out over the city, a little above the beam line, with
//           the whole ring rising beyond the train
//   trench  the camera is outside the ring, in space beyond the window, looking in
//           at the train gliding along its glass channel under the street
//
// Poses are (s, z, h): s relative to the train (or, while boarding, the station), z
// and h absolute. Tune them here.

type Pose = { from: number[]; look: number[] };
const F = LINE.floorH;
const Z = LINE.z;
const W = WINDOW_EDGE;

const POSES: Record<typeof ROUTE, { run: Pose; stop: Pose; runPortrait: Pose; stopPortrait: Pose }> = {
  wall: {
    run: { from: [-26, Z - 12, F + 6.5], look: [18, Z, F + 1.2] },
    stop: { from: [-33, Z - 9, F + 3.4], look: [10, Z + 3, F + 1.4] },
    runPortrait: { from: [-38, Z - 10, F + 11], look: [12, Z, F - 3] },
    stopPortrait: { from: [-48, Z - 7, F + 8], look: [4, Z + 2, F - 3] },
  },
  trench: {
    run: { from: [-22, W - 4.6, F + 2.6], look: [16, Z, F + 1.3] },
    stop: { from: [-31, W - 3.8, F + 2.2], look: [9, Z + 5, F + 1.0] },
    runPortrait: { from: [-34, W - 6, F + 4.5], look: [12, Z, F - 1.5] },
    stopPortrait: { from: [-44, W - 5, F + 3.6], look: [4, Z + 3, F - 1.2] },
  },
};
const P = POSES[ROUTE];

/** Speed (m/s) by which the camera has fully swung to the moving pose. */
const RUN_AT = 9;
/** How fast it eases between poses (1/s). */
const RATE = 1.3;
/** Slow sideways drift so a long stop doesn't freeze. */
const DRIFT = { amp: 1.6, speed: 0.23 };

const state = { w: 1, t: 0 };

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Is the ride camera in charge? (Not while Lyra is still flying to the lift or riding it.) */
export function rideCamActive() {
  const t = useTour.getState();
  return t.active && ride.hold;
}

/** Writes this frame's camera (from) and aim (look) as ring coordinates. */
export function ridePose(dt: number, reducedMotion: boolean, portrait: boolean, from: number[], look: number[]) {
  const run = portrait ? P.runPortrait : P.run;
  const stop = portrait ? P.stopPortrait : P.stop;
  const tour = useTour.getState();
  const tr = ride.k >= 0 ? trains[ride.k] : null;
  const ref = tr && tour.phase !== "boarding" ? tr.s : stationS(tour.board);
  const want = tr && tour.phase === "riding" ? 1 - smooth(0, RUN_AT, tr.v) : 1;
  state.w = reducedMotion ? want : state.w + (want - state.w) * (1 - Math.exp(-RATE * dt));
  state.t += dt;
  const drift = reducedMotion ? 0 : Math.sin(state.t * DRIFT.speed) * DRIFT.amp;
  const w = state.w;
  for (let i = 0; i < 3; i++) {
    from[i] = run.from[i] + (stop.from[i] - run.from[i]) * w;
    look[i] = run.look[i] + (stop.look[i] - run.look[i]) * w;
  }
  from[0] += ref + drift;
  look[0] += ref;
}

/** Start a new ride already in the stopped framing (the visitor is on the platform). */
export function resetRideCam() {
  state.w = 1;
}
