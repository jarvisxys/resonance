import { create } from "zustand";
import { input } from "../input";
import { useWorld } from "../store";
import { REST, probe } from "../probe/physics";
import { LINE, STATIONS, TRAIN_DOORS, stationS, trainAt, trains } from "../maglev/line";
import { F, SCREEN } from "../maglev/kit";
import { pauseCarry } from "../maglev/decks";
import { liftDoor, startLift } from "../maglev/lift";
import { flyTo } from "./travel";
import { useDistrict } from "./tracker";

// The guided Loop line ride (concept PDF: a guided maglev ride stopping at every
// district). It rides the same shared timetable as everyone else: Lyra flies to the
// nearest station's lift, rides it to the platform, waits by a door for the next
// train, steps aboard and sits by the window. At each stop the panel shows the
// district while the doors are open; the train moves on by itself. "Get off" at a
// stop walks her out onto the platform and hands her back to the visitor; Escape
// while moving leaves her aboard as a free passenger.
//
//   toLift     flying to the lift's street door, then up (or down) the lift
//   boarding   on the platform, waiting for the train's doors
//   aboard     stepping in through the door (and sitting until it leaves)
//   riding     on a leg between stations
//   stopped    at a station, doors open, panel up
//   alighting  stepping out onto the platform (then the tour ends)

export type RidePhase = "toLift" | "boarding" | "aboard" | "riding" | "stopped" | "alighting";

type TourState = {
  active: boolean;
  /** Index into `order`. */
  stop: number;
  /** Stations still to come, in ride order (station i serves district i). */
  order: number[];
  phase: RidePhase;
  /** Station she boards at. */
  board: number;
};

export const useTour = create<TourState>()(() => ({ active: false, stop: 0, order: [], phase: "toLift", board: 0 }));

/** Where Lyra waits and rides, from the train's (or station's) centre. */
const RIDE = {
  /** Along: the middle car's front door. */
  ds: TRAIN_DOORS.find((d) => d > 0 && d < 5) ?? 3,
  /** Across: her spot on the platform in front of the door, and her place inside by the far window. */
  wait: SCREEN.z + 0.95,
  seat: LINE.z - 0.35,
  /** Seconds to step aboard or off, and to roll to the waiting spot. */
  step: 1.3,
};
const FLOOR = F + REST;

/** Per-frame ride state (kept out of React). `hold`: the tour, not physics, places Lyra. `k`: the train she's on. */
export const ride = { hold: false, t: 0, reducedMotion: false, k: -1, fromS: 0, fromZ: 0 };

const ease = (x: number) => x * x * (3 - 2 * x);

function setHold(on: boolean) {
  ride.hold = on;
  pauseCarry(on);
}

/** Boards at the station by the district she is in, then rides all the way round back to it. */
export function startTour(from: number, reducedMotion: boolean) {
  const order = Array.from({ length: STATIONS }, (_, k) => (from + 1 + k) % STATIONS);
  useTour.setState({ active: true, stop: 0, order, phase: "toLift", board: from });
  useWorld.getState().setMode("tour");
  useDistrict.setState({ travelling: order[0] });
  ride.reducedMotion = reducedMotion;
  ride.k = -1;
  setHold(false);
  const door = liftDoor(from);
  flyTo(door.s, door.z, REST, reducedMotion, () => {
    if (!useTour.getState().active) return;
    startLift(from, reducedMotion, () => {
      if (!useTour.getState().active) return;
      // roll from the lift's door to the waiting spot by the train door
      ride.t = 0;
      ride.fromS = probe.s;
      ride.fromZ = probe.z;
      useTour.setState({ phase: "boarding" });
      setHold(true);
    });
  });
}

/**
 * Gets off. At a stop she steps out onto the platform; anywhere else the guided ride
 * simply ends and she stays where she is (aboard, she rides on as a free passenger).
 * `fly: false` when the caller is about to fly her somewhere itself (Take-me-to).
 */
export function leaveTour({ fly = true }: { fly?: boolean } = {}) {
  input.hopQueued = false; // Space advanced the tour; it shouldn't also hop on the way out
  const { active, phase } = useTour.getState();
  if (active && fly && phase === "stopped") {
    useTour.setState({ phase: "alighting" });
    ride.t = 0;
    ride.fromS = probe.s; // the train may pull away while she steps out; she stays by the door
    return;
  }
  if (active) {
    useTour.setState({ active: false });
    setHold(false);
    useDistrict.setState({ travelling: null });
  }
  if (useWorld.getState().mode !== "pilot") useWorld.getState().setMode("pilot");
}

/** Runs the ride each frame, after the trains have moved. */
export function stepTour(dt: number) {
  const tour = useTour.getState();
  if (!tour.active || !ride.hold) return;
  const instant = ride.reducedMotion;
  const tr = ride.k >= 0 ? trains[ride.k] : null;
  const place = (s: number, z: number, yaw: number) => {
    probe.s = s;
    probe.z = z;
    probe.h = FLOOR;
    probe.vh = probe.v = probe.vs = probe.vz = probe.vLat = 0;
    probe.yaw = yaw;
  };
  const face = -Math.PI / 2; // toward the track (and the window beyond)

  switch (tour.phase) {
    case "boarding": {
      // roll to the spot in front of the door, then wait for a train with its doors open
      ride.t += dt;
      const k = instant ? 1 : ease(Math.min(1, ride.t / RIDE.step));
      const s1 = stationS(tour.board) + RIDE.ds;
      place(ride.fromS + (s1 - ride.fromS) * k, ride.fromZ + (RIDE.wait - ride.fromZ) * k, face);
      const here = trainAt(tour.board);
      if (k >= 1 && here && here.doors > 0.95 && here.left > RIDE.step + 1.5) {
        ride.k = trains.indexOf(here);
        ride.t = 0;
        useTour.setState({ phase: "aboard" });
      }
      return;
    }
    case "aboard": {
      ride.t += dt;
      const k = instant ? 1 : ease(Math.min(1, ride.t / RIDE.step));
      place(tr!.s + RIDE.ds, RIDE.wait + (RIDE.seat - RIDE.wait) * k, face);
      if (k >= 1 && tr!.phase === "run") {
        useTour.setState({ phase: "riding" });
        useDistrict.setState({ travelling: tour.order[tour.stop] });
      }
      return;
    }
    case "riding": {
      place(tr!.s + RIDE.ds, RIDE.seat, face);
      if (tr!.phase === "dwell" && tr!.station === tour.order[tour.stop]) {
        useTour.setState({ phase: "stopped" });
        useDistrict.setState({ travelling: null });
      }
      return;
    }
    case "stopped": {
      place(tr!.s + RIDE.ds, RIDE.seat, face);
      const last = tour.stop + 1 >= tour.order.length;
      if (last && tr!.left < RIDE.step + 1.2) {
        leaveTour(); // home again: step off before the doors close
      } else if (tr!.phase === "run") {
        // the train has left: on to the next stop
        useTour.setState({ stop: tour.stop + 1, phase: "riding" });
        useDistrict.setState({ travelling: tour.order[tour.stop + 1] });
      }
      return;
    }
    case "alighting": {
      ride.t += dt;
      const k = instant ? 1 : ease(Math.min(1, ride.t / RIDE.step));
      place(ride.fromS, RIDE.seat + (RIDE.wait - RIDE.seat) * k, Math.PI / 2);
      if (k >= 1) leaveTour({ fly: false }); // on the platform: hers to drive
      return;
    }
  }
}

// dev-only: `window.__tour.getState()` for review scripts
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") Object.assign(window, { __tour: useTour, __ride: ride });
