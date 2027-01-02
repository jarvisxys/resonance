"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { HALF_WIDTH, WINDOW_EDGE, deltaS, toWorld, upAt, wrapS } from "./ring/geometry";
import { nearbyBuildings } from "./ring/layout";
import { handBlocks } from "./assembly/hand/ground";
import { travelView } from "./districts/travel";
import { resetRideCam, ridePose, rideCamActive } from "./maglev/rideCam";
import { aboardTrain, cabinCamera, cabinRoom, lineBlocksCamera } from "./maglev/decks";
import { liftView } from "./maglev/lift";
import { HERO } from "./hero/hero";
import { cometClock, cometFovKick, cometLook, cometTime } from "./comet/flight";
import { CINEMA, COMET_INTRO, cinemaRate, cinemaShot, restartShot } from "./comet/cinema";
import { useCinemaVeil } from "./comet/intro";
import { probe } from "./probe/physics";
import { input, view } from "./input";
import { useLoad } from "./load";
import { useWorld } from "./store";
import { tallView, viewFocus } from "./focus";

// Arrival: the shot opens on the Probe's face as it powers on, then swings around
// it and pulls back until it looks across the street at the Docking Hub's hologram
// of Aditya's name (the hero, hero/hero.ts), with Lyra in front turning to say hello.
// Pilot: an orbit camera around the Probe. Drag to look (all the way up at the far
// side of the ring), wheel to zoom; it drifts back behind the Probe while moving and
// pulls in when a building gets between them.

const ARRIVAL_S = 8;
const BASE_FOV = 62;
const HFOV = THREE.MathUtils.degToRad(BASE_FOV);
const HEAD = 0.34; // face height above the Probe's origin

const PITCH = { min: -0.62, max: 1.2, rest: 0.2 };
/** What the pilot camera aims at: this far ahead of the Probe and above its head, and how far a look up
 *  (negative pitch) lifts that (m per rad) */
const AHEAD = 1.6;
const AIM_UP = 0.45;
const LIFT = 30;
const DIST = { min: 1.0, max: 14, rest: 4.4 }; // zoomed right in, Lyra ghosts away (bot/ghost.ts)
/** During a Take-me-to flight the camera pulls back and up, and swings in behind. */
const TRAVEL = { dist: 9, pitch: 0.32, follow: 3 };
/** Near something tall (focus.ts tallView) the gaze lifts until its top is this far inside the picture
 *  (rad), but never higher than `most`, and the camera stands a little further back. */
const TALL = { inside: 0.06, most: 0.3, dist: 1.6, follow: 1.3, idle: 1.2 };
/** Aboard a Loop line train: unless the visitor is steering, the camera swings to look down the car. */
const CABIN_VIEW = { follow: 1.6, idle: 1.5, pitch: 0.16, room: 3.2 };

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function blocked(s: number, z: number, h: number) {
  if (z > HALF_WIDTH - 0.6 || z < WINDOW_EDGE - 0.5) return true;
  if (lineBlocksCamera(s, z, h)) return true; // inside a train car, or a Loop line platform
  if (handBlocks(s, z, h)) return true; // the giant hand, its console and letters
  for (const b of nearbyBuildings(s)) {
    if (h > b.h + 0.3) continue;
    if (Math.abs(deltaS(b.s, s)) < b.ls / 2 + 0.35 && Math.abs(z - b.z) < b.lz / 2 + 0.35) return true;
  }
  return false;
}

export function CameraDirector({ reducedMotion }: { reducedMotion: boolean }) {
  const mode = useWorld((s) => s.mode);

  const tmp = useMemo(
    () => ({
      pos: new THREE.Vector3(),
      look: new THREE.Vector3(),
      far: new THREE.Vector3(),
      up: new THREE.Vector3(),
      from: new THREE.Vector3(),
      /** Camera position at the last hand-over (pilot eases in from it). */
      fromPos: new THREE.Vector3(),
      /** Last frame's camera and aim, and where a ride's blend-in starts from. */
      lastLook: new THREE.Vector3(),
      rideFromPos: new THREE.Vector3(),
      rideFromLook: new THREE.Vector3(),
      rf: [0, 0, 0],
      rl: [0, 0, 0],
    }),
    [],
  );
  const cam = useRef({
    t: 0,
    yaw: 0,
    pitch: PITCH.rest,
    dist: DIST.rest,
    yawS: 0,
    pitchS: PITCH.rest,
    distS: DIST.rest,
    distCol: DIST.rest,
    handoff: 1,
    /** Loop line: riding last frame, and 0..1 blend from the pilot camera into the ride camera. */
    riding: false,
    rideIn: 1,
    /** The zoom before a Loop line lift pulled the camera out, to return to after it. */
    preLift: null as number | null,
  });

  // Dev-only handles for the review scripts: aim the camera, widen its limits.
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __cam: cam.current, __camLimits: { DIST, PITCH } });
  }, []);

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 1 / 20);
    const { pos, look, far, up, from } = tmp;
    const c = cam.current;
    const camera = state.camera as THREE.PerspectiveCamera;

    // flying the FPV drone (drone/DroneFlight.tsx), riding the tether (elevator/elevator.ts), watching
    // the portal summoned (portal/summon.ts) or carried by the giant hand (assembly/hand/ride.ts): they
    // own the camera. Keep the hand-over state so the pilot camera eases back in from wherever they left it.
    if (mode === "drone" || mode === "elevator" || mode === "portal" || mode === "hand") {
      camera.getWorldDirection(from).multiplyScalar(6).add(camera.position);
      tmp.fromPos.copy(camera.position);
      tmp.lastLook.copy(from);
      c.handoff = 0;
      if (mode !== "drone") {
        // the ride hands back with the camera behind her, at the usual distance
        c.yaw = c.yawS = probe.yaw;
        c.pitch = c.pitchS = PITCH.rest;
        c.dist = c.distS = c.distCol = DIST.rest;
      }
      return;
    }

    // Keep roughly a 60° horizontal view on portrait phones (capped at 80° vertical).
    const aspect = state.size.width / state.size.height;
    const baseFov = aspect >= 1 ? BASE_FOV : Math.min(80, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(HFOV / 2) / aspect)));
    // the lens widens for a moment as the comet rushes past overhead (comet/flight.ts; not
    // in the cinematic entry, which watches it from far off)
    const street = mode === "intro" && !reducedMotion && COMET_INTRO.mode !== "cinema";
    const vfov = baseFov + (street ? cometFovKick(cometTime()) : 0);
    // the HUD and the hero choice wait while the cinematic entry runs
    const veil = mode === "intro" && COMET_INTRO.mode === "cinema" && !reducedMotion && c.t < CINEMA.home[1] - 0.8;
    if (useCinemaVeil.getState().on !== veil) useCinemaVeil.setState({ on: veil });
    // leaving the intro mid-shot: the comet is back to real time
    if (mode !== "intro") cometClock.rate = 1;
    if (Math.abs(camera.fov - vfov) > 0.01) {
      camera.fov = vfov;
      camera.updateProjectionMatrix();
    }

    const headH = probe.h + HEAD;

    // dev-only review shot: `window.__shot = { from: [s, z, h], to: [s, z, h] }`
    const shot = process.env.NODE_ENV !== "production" ? (window as { __shot?: { from: number[]; to: number[] } }).__shot : undefined;
    if (shot) {
      toWorld(shot.from[0], shot.from[1], shot.from[2], pos);
      toWorld(shot.to[0], shot.to[1], shot.to[2], look);
      camera.position.copy(pos);
      camera.up.copy(upAt(shot.from[0], up));
      camera.lookAt(look);
      return;
    }

    if (mode === "intro") {
      // the cinematic entry (comet/cinema.ts) runs a quicker arrival swing, then cuts away
      // to its own shots of the comet and flies back to this framing
      const cine = COMET_INTRO.mode === "cinema" && !reducedMotion;
      const arrivalS = cine ? CINEMA.arrival : ARRIVAL_S;
      const loaded = useLoad.getState().done;
      if (loaded) c.t = reducedMotion ? ARRIVAL_S : c.t + dt;
      const a = clamp(c.t / arrivalS, 0, 1);
      const e = ease(a);
      // after arriving, a slow breathing drift keeps the frame alive
      const drift = reducedMotion ? 0 : Math.sin(Math.max(0, c.t - arrivalS) * 0.25) * 0.05 * smooth(0.95, 1, a);
      // the camera's path is fixed (from in front of the Probe round to the hero framing),
      // so the Probe is free to turn round and face the visitor at the end
      const yaw = Math.PI + (HERO.endYaw - Math.PI) * e + drift;
      const endDist = state.size.width < state.size.height ? HERO.endDistPortrait : HERO.endDist;
      const dist = 1.75 + (endDist - 1.75) * ease(smooth(0.08, 1, a));
      const pitch = 0.03 + (HERO.endPitch - 0.03) * e;
      const horiz = dist * Math.cos(pitch);
      const s = wrapS(probe.s - Math.cos(yaw) * horiz);
      toWorld(s, probe.z - Math.sin(yaw) * horiz, headH + dist * Math.sin(pitch), pos);
      toWorld(probe.s, probe.z, headH, look);
      toWorld(HERO.ds, HERO.focus.z, HERO.focus.h, far);
      look.lerp(far, smooth(0.25, 0.95, a));
      view.arrival = a;
      if (cine) {
        if (loaded && !cometClock.go) {
          cometClock.delay = CINEMA.cometAt;
          cometClock.go = true;
        }
        cinemaShot(c.t, cometTime(), dt, pos, look);
        // no roll: the ring stands upright on screen
        if (c.t >= CINEMA.cutAt && c.t <= CINEMA.home[0]) up.set(0, 1, 0);
        else upAt(s, up);
        cometClock.rate = cinemaRate(c.t);
        // dev: the shot's clock, for review captures, and a replay of the comet shot from
        // just before the cut: window.__cine()
        if (process.env.NODE_ENV !== "production") {
          const w = window as { __tau?: number; __cine?: () => void };
          w.__tau = c.t;
          w.__cine ??= () => {
            restartShot();
            cam.current.t = CINEMA.cometAt - 0.2;
            cometClock.start = cometClock.now + 0.2;
          };
        }
      } else {
        // the comet's beat (comet/flight.ts): look up after it through the ring, round to
        // the split in front of Earth, and on round the city back to the hero
        if (a >= 1) cometClock.go = true;
        if (!reducedMotion) cometLook(cometTime(), dt, pos, s, look);
      }

      if (!cine) upAt(s, up);
      camera.position.copy(pos);
      camera.up.copy(up);
      camera.lookAt(look);

      // hand-over state for the pilot camera
      c.yaw = c.yawS = yaw;
      c.pitch = PITCH.rest;
      c.pitchS = pitch;
      c.dist = DIST.rest;
      c.distS = c.distCol = dist;
      c.handoff = 0;
      from.copy(look);
      tmp.fromPos.copy(pos);
      tmp.lastLook.copy(look);
      view.yaw = yaw;
      return;
    }

    // ---- Loop line ride (maglev/rideCam.ts) ----
    if (mode === "tour" && rideCamActive()) {
      const { rf, rl } = tmp;
      if (!c.riding) {
        c.riding = true;
        c.rideIn = reducedMotion ? 1 : 0;
        resetRideCam();
        tmp.rideFromPos.copy(camera.position);
        tmp.rideFromLook.copy(tmp.lastLook);
      }
      ridePose(dt, reducedMotion, state.size.width < state.size.height, rf, rl);
      toWorld(rf[0], rf[1], rf[2], pos);
      toWorld(rl[0], rl[1], rl[2], look);
      c.rideIn = Math.min(1, c.rideIn + dt / 1.6);
      if (c.rideIn < 1) {
        const k = ease(c.rideIn);
        pos.lerpVectors(tmp.rideFromPos, pos, k);
        look.lerpVectors(tmp.rideFromLook, look, k);
      }
      camera.position.copy(pos);
      camera.up.copy(upAt(rf[0], up));
      camera.lookAt(look);
      // hand-over state for when she gets off: the pilot camera eases in from here, behind her
      c.handoff = 0;
      from.copy(look);
      tmp.fromPos.copy(pos);
      tmp.lastLook.copy(look);
      c.yaw = c.yawS = probe.yaw;
      c.pitch = c.pitchS = PITCH.rest;
      view.yaw = c.yawS;
      return;
    }
    c.riding = false;

    // ---- pilot: input ----
    // viewing something (the Foundry Press): the framed shot owns the view, drags are dropped
    if (viewFocus.active) input.lookDX = input.lookDY = input.zoom = 0;
    c.yaw += input.lookDX * 0.0045 + input.camTurn * 2.2 * dt;
    c.pitch = clamp(c.pitch + input.lookDY * 0.0035, PITCH.min, PITCH.max);
    c.dist = clamp(c.dist * Math.exp(input.zoom * 0.0012), DIST.min, DIST.max);
    input.lookDX = input.lookDY = input.zoom = 0;

    // near something tall: the pitch that puts its top just inside the picture (looking up lifts the aim, below)
    const idleLook = (performance.now() - input.lastLook) / 1000;
    let rest = PITCH.rest;
    if (tallView.k > 0) {
      const up = clamp(tallView.top + TALL.inside - THREE.MathUtils.degToRad(vfov / 2), 0, TALL.most);
      const reach = c.distS + TALL.dist;
      const pitch = -(Math.tan(up) * (reach + AHEAD) - AIM_UP) / (LIFT + reach);
      rest += (Math.min(rest, pitch) - rest) * tallView.k;
      if (idleLook > TALL.idle) c.pitch += (rest - c.pitch) * (1 - Math.exp(-TALL.follow * tallView.k * dt));
    }

    // drift back behind the Probe while it moves, unless the visitor is steering the camera
    if (idleLook > 1.5 && probe.speed > 2) {
      const diff = wrapAngle(probe.yaw - c.yaw);
      const k = 1 - Math.exp(-1.2 * dt * Math.min(1, probe.speed / 11));
      if (Math.abs(diff) < 2) c.yaw += diff * k;
      c.pitch += (rest - c.pitch) * (1 - Math.exp(-0.5 * dt));
    }

    // aboard a train: settle behind her along the car (the cabin is long, not wide), so she
    // stays in view and both rows of windows slide past. Dragging to look out a window wins.
    if (aboardTrain() >= 0 && idleLook > CABIN_VIEW.idle) {
      // the nearer way along the car, unless there's too little room behind her that way
      let along = Math.abs(wrapAngle(c.yaw)) < Math.PI / 2 ? 0 : Math.PI;
      const room = cabinRoom();
      if (room) {
        const [have, other] = along === 0 ? [room.lookPlus, room.lookMinus] : [room.lookMinus, room.lookPlus];
        if (have < CABIN_VIEW.room && other > have + 1) along = along === 0 ? Math.PI : 0;
      }
      const k = 1 - Math.exp(-CABIN_VIEW.follow * dt);
      c.yaw += wrapAngle(along - c.yaw) * k;
      c.pitch += (CABIN_VIEW.pitch - c.pitch) * k;
    }

    if (travelView.k > 0) c.yaw += wrapAngle(probe.yaw - c.yaw) * (1 - Math.exp(-TRAVEL.follow * dt));
    // riding a Loop line lift: swing round to watch from the doorway's side, a little further out
    if (liftView.active && c.preLift === null) c.preLift = c.dist;
    if (!liftView.active && c.preLift !== null) {
      c.dist = c.preLift; // distS eases back in
      c.preLift = null;
    }
    if (liftView.active) {
      c.yaw += wrapAngle(liftView.yaw - c.yaw) * (1 - Math.exp(-2.5 * dt));
      c.pitch += (liftView.pitch - c.pitch) * (1 - Math.exp(-2 * dt));
      c.dist += (liftView.dist - c.dist) * (1 - Math.exp(-2 * dt));
    }

    const kr = 1 - Math.exp(-14 * dt);
    c.yawS += wrapAngle(c.yaw - c.yawS) * kr;
    c.pitchS += (c.pitch - c.pitchS) * kr;
    c.distS += (c.dist - c.distS) * (1 - Math.exp(-6 * dt));
    view.yaw = c.yawS;

    // ---- pull in when a building is in the way ----
    const dist = c.distS + travelView.k * TRAVEL.dist + tallView.k * TALL.dist;
    const pitch = c.pitchS + travelView.k * TRAVEL.pitch;
    const horizFull = dist * Math.cos(pitch);
    const offS = -Math.cos(c.yawS) * horizFull;
    const offZ = -Math.sin(c.yawS) * horizFull;
    const offH = dist * Math.sin(pitch);
    let free = 1;
    const STEPS = 16;
    // aboard a train the camera slides along the cabin instead (below); in a lift the alley is open
    const aboard = cabinCamera(probe.s, probe.z, probe.h, tmp.rf);
    for (let i = 1; i <= (aboard || liftView.active ? 0 : STEPS); i++) {
      const t = i / STEPS;
      if (blocked(wrapS(probe.s + offS * t), probe.z + offZ * t, Math.max(probe.ground + 0.3, headH + offH * t))) {
        free = (i - 1) / STEPS;
        break;
      }
    }
    const wantCol = dist * Math.max(free, 0.1);
    c.distCol += (wantCol - c.distCol) * (1 - Math.exp(-(wantCol < c.distCol ? 30 : 4) * dt));
    const f = c.distCol / dist;

    let camS = wrapS(probe.s + offS * f);
    let camZ = probe.z + offZ * f;
    let camH = Math.max(probe.ground + 0.3, headH + offH * f);
    if (aboard && cabinCamera(camS, camZ, camH, tmp.rf)) [camS, camZ, camH] = tmp.rf;
    toWorld(camS, camZ, camH, pos);

    // looking up (negative pitch) lifts the aim far up the curve, toward the far side
    const lift = Math.max(0, -c.pitchS) * LIFT;
    const aheadS = Math.cos(c.yawS) * AHEAD;
    const aheadZ = Math.sin(c.yawS) * AHEAD;
    toWorld(probe.s + aheadS, probe.z + aheadZ, headH + AIM_UP + lift, look);

    if (c.handoff < 1) {
      c.handoff = Math.min(1, c.handoff + dt / 1.3);
      look.lerpVectors(from, look, ease(c.handoff));
      pos.lerpVectors(tmp.fromPos, pos, ease(c.handoff));
    }

    // glide to (and back from) a framed shot (focus.ts)
    viewFocus.k = clamp(viewFocus.k + (viewFocus.active ? dt : -dt) / viewFocus.glide, 0, 1);
    if (viewFocus.k > 0) {
      const k = reducedMotion ? (viewFocus.active ? 1 : 0) : ease(viewFocus.k);
      pos.lerp(viewFocus.pos, k);
      look.lerp(viewFocus.look, k);
    }

    camera.position.copy(pos);
    camera.up.copy(upAt(camS, up));
    camera.lookAt(look);
    tmp.lastLook.copy(look);
  }, -1);

  return null;
}
