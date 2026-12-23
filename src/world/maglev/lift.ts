import { create } from "zustand";
import { districts } from "@/content";
import { deltaS, wrapS } from "../ring/geometry";
import { REST, probe, probeDrive } from "../probe/physics";
import { pushEvent } from "../bot/drive";
import { input } from "../input";
import { LINE, ROUTE, STATIONS, nextArrival, stationS, trainAt, trains } from "./line";
import { F } from "./kit";
import { where } from "./decks";

// The Loop line's lifts. Drive Lyra up to a lift's doorway (the alley off the
// boulevard leads to it) and press F, or tap the prompt: she rolls in, fires the
// repulsors in her hands and flies up the glass shaft (down, on the trench route),
// then rolls out onto the platform. The same works the other way from the platform.
// This file also keeps the small status line the HUD shows on the line (next train,
// next stop), so the HUD re-renders only when its text changes.

/** Seconds: rolling in, the flight (base + per metre), rolling out. */
const TIME = { in: 0.55, fly: 1.1, perM: 0.026, out: 0.65 };
/** How close to the shaft (from its centre, in metres) the prompt appears. */
const NEAR = LINE.lift.r + 2.6;
/** Where Lyra stops after rolling out, from the shaft's centre (along the doorway's facing). */
const OUT = LINE.lift.r + 1.25;

/** Which way each doorway faces across the ring (+1 toward +z): the street door and the platform door. */
const FACING =
  ROUTE === "wall"
    ? { street: -1, deck: -1 } // both open toward the city
    : { street: 1, deck: -1 }; // kiosk door faces the boulevard; the hall door faces the platform edge

/** At a lift door: which station, which way the lift goes, and whether it goes to the line (from the street) or back. */
type Prompt = { station: number; dir: "up" | "down"; toLine: boolean } | null;

type LineHud = {
  /** The lift prompt, when Lyra is at a lift door. */
  prompt: Prompt;
  /** One line of status while on the line ("Next train 0:42", "Next stop · Origin Quarters"). */
  status: string | null;
  /** The lift is carrying her. */
  lifting: boolean;
};

export const useLine = create<LineHud>()(() => ({ prompt: null, status: null, lifting: false }));

type Ride = {
  station: number;
  /** Ground heights it starts and ends at (the street is 0, the deck F). */
  from: number;
  to: number;
  fromS: number;
  fromZ: number;
  toZ: number;
  heading: number;
  t: number;
  dur: number;
  reduced: boolean;
};
let ride: Ride | null = null;
let queued = false;
let onDone: (() => void) | null = null;

/** Asks for the lift (F key or the prompt's button). */
export function callLift() {
  queued = true;
}

/** Where to stand at station i's street door (the guided ride flies there). */
export function liftDoor(i: number) {
  return { s: wrapS(stationS(i) + LINE.lift.ds), z: LINE.lift.z + FACING.street * OUT };
}

/** Starts the lift at station i from wherever Lyra is (the guided ride), then calls `done`. */
export function startLift(i: number, reduced: boolean, done?: () => void) {
  const onDeck = Math.abs(probe.h - (F + REST)) < 0.8;
  onDone = done ?? null;
  start({ station: i, dir: onDeck === F < 0 ? "up" : "down", toLine: !onDeck }, reduced);
}

/** Is the lift carrying Lyra? */
export const lifting = () => ride !== null;

/** Camera hints while lifting: look at the shaft from the city side, a little further out. */
export const liftView = { active: false, yaw: 0, pitch: 0.14, dist: 7.5 };

const ease = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
const smooth = (x: number) => x * x * (3 - 2 * x);
const mmss = (sec: number) => {
  const t = Math.max(0, Math.ceil(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/** Is Lyra at a lift door? Returns the station and which way it would take her. */
function atDoor(): Prompt {
  const L = LINE.lift;
  const onDeck = Math.abs(probe.h - (F + REST)) < 0.8;
  const onStreet = Math.abs(probe.h - REST) < 0.8;
  if (!onDeck && !onStreet) return null;
  for (let i = 0; i < STATIONS; i++) {
    const ds = deltaS(stationS(i) + L.ds, probe.s);
    if (Math.abs(ds) > NEAR) continue;
    const dz = probe.z - L.z;
    const face = onDeck ? FACING.deck : FACING.street;
    // on the doorway's side of the shaft, within reach
    if (dz * face < 0 || Math.hypot(ds, dz) > NEAR) continue;
    const up = onDeck ? F < 0 : F > 0; // from the deck you go back toward the street
    return { station: i, dir: up ? "up" : "down", toLine: onStreet };
  }
  return null;
}

function start(p: NonNullable<Prompt>, reduced: boolean) {
  const L = LINE.lift;
  const onDeck = Math.abs(probe.h - (F + REST)) < 0.8;
  const from = onDeck ? F : 0;
  const to = onDeck ? 0 : F;
  const toFace = onDeck ? FACING.street : FACING.deck;
  ride = {
    station: p.station,
    from,
    to,
    fromS: probe.s,
    fromZ: probe.z,
    toZ: L.z + toFace * OUT,
    heading: toFace > 0 ? Math.PI / 2 : -Math.PI / 2,
    t: 0,
    dur: TIME.in + TIME.fly + Math.abs(to - from) * TIME.perM + TIME.out,
    reduced,
  };
  liftView.active = !reduced;
  // look at the shaft from its doorway's side
  liftView.yaw = (onDeck ? FACING.deck : FACING.street) > 0 ? -Math.PI / 2 : Math.PI / 2;
  useLine.setState({ lifting: true, prompt: null });
  pushEvent(probeDrive, "boost");
}

function finish() {
  probeDrive.thrust = 0;
  probeDrive.pose.hands = [null, null];
  liftView.active = false;
  ride = null;
  useLine.setState({ lifting: false });
  const cb = onDone;
  onDone = null;
  cb?.();
}

/**
 * Runs the lift each frame (from the Probe, before its physics). Returns true while it
 * is carrying Lyra, so the physics leaves her alone. `pilot` = the visitor is driving.
 */
export function stepLift(dt: number, pilot: boolean, reduced: boolean) {
  if (input.actionQueued) {
    input.actionQueued = false;
    queued = true;
  }
  if (!ride) {
    const p = pilot ? atDoor() : null;
    const cur = useLine.getState().prompt;
    if (p?.station !== cur?.station || p?.dir !== cur?.dir) useLine.setState({ prompt: p });
    if (queued && p) start(p, reduced);
    queued = false;
    updateStatus();
    if (!ride) return false;
  }
  const r = ride!;
  const L = LINE.lift;
  const cs = stationS(r.station) + L.ds;
  r.t = r.reduced ? r.dur : Math.min(r.dur, r.t + dt);
  const flyT = r.dur - TIME.in - TIME.out;
  const a = Math.min(1, r.t / TIME.in);
  const b = Math.min(1, Math.max(0, (r.t - TIME.in) / flyT));
  const c = Math.min(1, Math.max(0, (r.t - TIME.in - flyT) / TIME.out));

  // in to the shaft's centre, up (or down) it, out through the other door
  probe.s = wrapS(r.fromS + deltaS(r.fromS, cs) * smooth(a));
  probe.z = c > 0 ? L.z + (r.toZ - L.z) * smooth(c) : r.fromZ + (L.z - r.fromZ) * smooth(a);
  const hop = Math.sin(Math.PI * b) * 0.35; // a little lift-off before the climb takes over
  probe.h = REST + r.from + (r.to - r.from) * ease(b) + hop;
  probe.vh = probe.v = probe.vs = probe.vz = probe.vLat = 0;
  // turn to face the way out during the flight
  probe.yaw += Math.atan2(Math.sin(r.heading - probe.yaw), Math.cos(r.heading - probe.yaw)) * Math.min(1, dt * (b > 0 ? 3 : 0.5));

  // repulsors: hands down and out, firing through the climb
  const thrust = b > 0 && b < 1 ? Math.min(1, b * 8, (1 - b) * 6) : 0;
  probeDrive.thrust = r.reduced ? 0 : thrust;
  probeDrive.pose.hands =
    thrust > 0.01
      ? [
          { x: -0.02, y: -0.12 * thrust, z: 0.06 * thrust, rx: 0, rz: -1.35 * thrust },
          { x: -0.02, y: -0.12 * thrust, z: -0.06 * thrust, rx: 0, rz: 1.35 * thrust },
        ]
      : [null, null];

  if (r.t >= r.dur) {
    probe.s = wrapS(cs);
    probe.z = r.toZ;
    probe.h = REST + r.to;
    probe.yaw = r.heading;
    finish();
  }
  return true;
}

/** The HUD's status line: on a platform, the next train; aboard, the next stop. */
let statusT = 0;
function updateStatus() {
  const now = performance.now();
  if (now - statusT < 250) return;
  statusT = now;
  const w = where();
  let text: string | null = null;
  if (w.train >= 0) {
    const tr = trains[w.train];
    const name = districts[tr.station].name;
    text = tr.phase === "dwell" ? `${name} · doors close in ${mmss(tr.left - 1)}` : `Next stop · ${name} · ${mmss(tr.left)}`;
  } else if (w.station >= 0) {
    const tr = trainAt(w.station);
    text = tr ? `Train boarding · departs in ${mmss(tr.left - 1)}` : `Next train · ${mmss(nextArrival(w.station))}`;
  }
  if (text !== useLine.getState().status) useLine.setState({ status: text });
}
