"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { BotModel } from "../bot/BotModel";
import { pushEvent } from "../bot/drive";
import { Ghost } from "../bot/ghost";
import { writeDrive } from "../bot/wheel";
import { ride } from "../districts/tour";
import { flying, stepTravel } from "../districts/travel";
import { assemblyHold } from "../assembly/state";
import { viewFocus } from "../focus";
import { stepLift } from "../maglev/lift";
import { HERO } from "../hero/hero";
import { probeAway } from "./away";
import { tangentAt, toWorld, upAt } from "../ring/geometry";
import { view } from "../input";
import { useLoad } from "../load";
import { useWorld } from "../store";
import { groundAll, probe, probeDrive, probeView, stepProbe } from "./physics";

// Places the Probe on the ring and feeds its body and face from the wheel physics.

const ACROSS = new THREE.Vector3(0, 0, 1);
const CENTRE = 0.38; // Lyra's middle above her origin, where the camera measures to

/**
 * When Lyra turns see-through (bot/ghost.ts). She ghosts when the camera is right on
 * top of her, and from a little further out when the camera looks up past her (she
 * would fill the frame, as in a low shot looking up at the towers).
 */
const GHOST_AT = {
  // camera distance (m): starts fading, gone (mesh only at ~1.6). Late enough that her
  // callsign on the back can be read first; the camera's closest is 1.0 (CameraDirector)
  near: [2.2, 1.05] as const,
  lookUp: { dist: [3.6, 2.0] as const, pitch: [0.12, 0.42] as const, aim: [0.55, 0.22] as const },
  rate: 7, // how fast it follows (1/s)
};
const driveRef = { current: probeDrive };
const IDLE_INPUT = { moveX: 0, moveY: 0, boost: false, hop: false, camYaw: 0 };

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function Probe({ reducedMotion }: { reducedMotion: boolean }) {
  const root = useRef<THREE.Group>(null);
  const mode = useWorld((s) => s.mode);
  const loaded = useLoad((s) => s.done);

  // power on as the loader hands over; say hello when the visitor takes control
  useEffect(() => {
    if (loaded) pushEvent(probeDrive, "wake");
  }, [loaded]);
  useEffect(() => {
    if (mode === "pilot") pushEvent(probeDrive, "greet");
  }, [mode]);

  const ghost = useMemo(() => new Ghost(), []);
  useEffect(() => {
    probeView.root = root.current;
    return () => {
      probeView.root = null;
    };
  }, []);
  const tmp = useMemo(
    () => ({
      pos: new THREE.Vector3(),
      f: new THREE.Vector3(),
      u: new THREE.Vector3(),
      r: new THREE.Vector3(),
      m: new THREE.Matrix4(),
      fwd: new THREE.Vector3(),
      to: new THREE.Vector3(),
    }),
    [],
  );
  const ghostFx = useRef({ ghost, amount: 0 });

  useFrame((state, dt) => {
    const lifted = stepLift(dt, mode === "pilot" && !flying(), reducedMotion);
    if (probeAway.hold) {
      // something else steps or places her (the tether's elevator: elevator/elevator.ts)
    } else if (lifted) {
      // a Loop line lift is carrying her up (or down) its shaft
    } else if (stepTravel(dt)) {
      // a Take-me-to trip is flying the Probe
    } else if (ride.hold) {
      // on the Loop line: the ride places her (districts/tour.ts)
    } else if (mode === "pilot" && (assemblyHold.active || viewFocus.active)) {
      // driving an Assembly District arm, or viewing the Foundry Press: she waits, balancing
      probe.step(dt, IDLE_INPUT, undefined, groundAll);
    } else if (mode === "pilot") {
      stepProbe(dt);
    } else {
      // waiting: balance in place; once the arrival settles, turn round to face the visitor
      const face = mode === "intro" && view.arrival > 0.82;
      probe.step(dt, IDLE_INPUT, undefined, groundAll);
      if (face) {
        const faceYaw = HERO.endYaw + Math.PI; // toward the camera
        const diff = Math.atan2(Math.sin(faceYaw - probe.yaw), Math.cos(faceYaw - probe.yaw));
        probe.yawRate += (diff * 6 - probe.yawRate * 3.2) * Math.min(dt, 0.05);
      }
    }
    writeDrive(probeDrive, probe);
    probeDrive.canSleep = mode === "pilot";

    const { pos, f, u, r, m } = tmp;
    if (probeAway.frame) {
      // a flat local frame (the sky deck): x along s, y up, z across
      const F = probeAway.frame;
      pos.set(probe.s - probeAway.s0, probe.h, probe.z).applyMatrix4(F);
      u.setFromMatrixColumn(F, 1);
      tmp.to.setFromMatrixColumn(F, 2);
      f.setFromMatrixColumn(F, 0).multiplyScalar(Math.cos(probe.yaw)).addScaledVector(tmp.to, Math.sin(probe.yaw));
    } else {
      toWorld(probe.s, probe.z, probe.h, pos);
      upAt(probe.s, u);
      f.copy(tangentAt(probe.s, f)).multiplyScalar(Math.cos(probe.yaw)).addScaledVector(ACROSS, Math.sin(probe.yaw));
    }
    r.crossVectors(f, u);
    m.makeBasis(f, u, r);
    if (root.current) {
      root.current.position.copy(pos);
      root.current.quaternion.setFromRotationMatrix(m);
      root.current.updateMatrixWorld();
    }

    // ghost when the camera would be blocked by her (only while the visitor drives)
    const gx = ghostFx.current;
    let target = 0;
    if (mode === "pilot" && !reducedMotion) {
      const { fwd, to } = tmp;
      const cam = state.camera;
      to.copy(pos).addScaledVector(u, CENTRE).sub(cam.position);
      const d = to.length();
      cam.getWorldDirection(fwd);
      const lookUp = smooth(GHOST_AT.lookUp.pitch[0], GHOST_AT.lookUp.pitch[1], fwd.dot(u));
      const aim = smooth(GHOST_AT.lookUp.aim[0], GHOST_AT.lookUp.aim[1], Math.acos(Math.min(1, fwd.dot(to) / Math.max(d, 1e-3))));
      target = Math.max(smooth(GHOST_AT.near[0], GHOST_AT.near[1], d), lookUp * aim * smooth(GHOST_AT.lookUp.dist[0], GHOST_AT.lookUp.dist[1], d));
    } else if (mode === "pilot") {
      // reduced motion: no animated dissolve, just a quiet see-through when very close
      const d = tmp.to.copy(pos).addScaledVector(u, CENTRE).distanceTo(state.camera.position);
      target = d < GHOST_AT.near[1] ? 1 : 0;
    }
    if (probeAway.posed) target = 0;
    gx.amount += (target - gx.amount) * Math.min(1, dt * GHOST_AT.rate);
    if (gx.amount < 0.002) gx.amount = 0;
    gx.ghost.amount.value = gx.amount;
    if (root.current) gx.ghost.toBot.value.copy(root.current.matrixWorld).invert();
  });

  return (
    <group ref={root}>
      <BotModel drive={driveRef} reducedMotion={reducedMotion} ghost={ghost} />
      {/* soft key lights front and back, so the shell reads from any camera angle */}
      <pointLight color={colors.ceramic} intensity={3.2} distance={5} decay={2} position={[-1.6, 1.7, 0.4]} />
      <pointLight color={colors.ceramic} intensity={2.6} distance={5} decay={2} position={[1.6, 1.5, -0.5]} />
    </group>
  );
}
