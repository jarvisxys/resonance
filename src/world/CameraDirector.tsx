"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { HALF_WIDTH, WINDOW_EDGE, deltaS, toWorld, upAt, wrapS } from "./ring/geometry";
import { nearbyBuildings } from "./ring/layout";
import { travelView } from "./districts/travel";
import { resetRideCam, ridePose, rideCamActive } from "./maglev/rideCam";
import { aboardTrain, cabinCamera, cabinRoom, lineBlocksCamera } from "./maglev/decks";
import { liftView } from "./maglev/lift";
import { HERO } from "./hero/hero";
import { probe } from "./probe/physics";
import { input, view } from "./input";
import { useLoad } from "./load";
import { useWorld } from "./store";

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
const DIST = { min: 1.0, max: 14, rest: 4.4 }; // zoomed right in, Lyra ghosts away (bot/ghost.ts)
/** During a Take-me-to flight the camera pulls back and up, and swings in behind. */
const TRAVEL = { dist: 9, pitch: 0.32, follow: 3 };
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

    // flying the FPV drone (drone/DroneFlight.tsx): it owns the camera. Keep the hand-over
    // state so the pilot camera eases back in from wherever the drone left it.
    if (mode === "drone") {
      camera.getWorldDirection(from).multiplyScalar(6).add(camera.position);
      tmp.fromPos.copy(camera.position);
      tmp.lastLook.copy(from);
      c.handoff = 0;
      return;
    }

    // Keep roughly a 60° horizontal view on portrait phones (capped at 80° vertical).
    const aspect = state.size.width / state.size.height;
    const vfov = aspect >= 1 ? BASE_FOV : Math.min(80, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(HFOV / 2) / aspect)));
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
      if (useLoad.getState().done) c.t = reducedMotion ? ARRIVAL_S : c.t + dt;
      const a = clamp(c.t / ARRIVAL_S, 0, 1);
      const e = ease(a);
      // after arriving, a slow breathing drift keeps the frame alive
      const drift = reducedMotion ? 0 : Math.sin(Math.max(0, c.t - ARRIVAL_S) * 0.25) * 0.05 * smooth(0.95, 1, a);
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

      camera.position.copy(pos);
      camera.up.copy(upAt(s, up));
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
    c.yaw += input.lookDX * 0.0045 + input.camTurn * 2.2 * dt;
    c.pitch = clamp(c.pitch + input.lookDY * 0.0035, PITCH.min, PITCH.max);
    c.dist = clamp(c.dist * Math.exp(input.zoom * 0.0012), DIST.min, DIST.max);
    input.lookDX = input.lookDY = input.zoom = 0;

    // drift back behind the Probe while it moves, unless the visitor is steering the camera
    const idleLook = (performance.now() - input.lastLook) / 1000;
    if (idleLook > 1.5 && probe.speed > 2) {
      const diff = wrapAngle(probe.yaw - c.yaw);
      const k = 1 - Math.exp(-1.2 * dt * Math.min(1, probe.speed / 11));
      if (Math.abs(diff) < 2) c.yaw += diff * k;
      c.pitch += (PITCH.rest - c.pitch) * (1 - Math.exp(-0.5 * dt));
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
    const dist = c.distS + travelView.k * TRAVEL.dist;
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
    const lift = Math.max(0, -c.pitchS) * 30;
    const aheadS = Math.cos(c.yawS) * 1.6;
    const aheadZ = Math.sin(c.yawS) * 1.6;
    toWorld(probe.s + aheadS, probe.z + aheadZ, headH + 0.45 + lift, look);

    if (c.handoff < 1) {
      c.handoff = Math.min(1, c.handoff + dt / 1.3);
      look.lerpVectors(from, look, ease(c.handoff));
      pos.lerpVectors(tmp.fromPos, pos, ease(c.handoff));
    }

    camera.position.copy(pos);
    camera.up.copy(upAt(camS, up));
    camera.lookAt(look);
    tmp.lastLook.copy(look);
  }, -1);

  return null;
}
