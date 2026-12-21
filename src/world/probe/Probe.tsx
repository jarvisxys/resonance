"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { BotModel } from "../bot/BotModel";
import { pushEvent } from "../bot/drive";
import { writeDrive } from "../bot/wheel";
import { stepTravel } from "../districts/travel";
import { tangentAt, toWorld, upAt } from "../ring/geometry";
import { view } from "../input";
import { useLoad } from "../load";
import { useWorld } from "../store";
import { probe, probeDrive, stepProbe } from "./physics";

// Places the Probe on the ring and feeds its body and face from the wheel physics.

const ACROSS = new THREE.Vector3(0, 0, 1);
const driveRef = { current: probeDrive };
const IDLE_INPUT = { moveX: 0, moveY: 0, boost: false, hop: false, camYaw: 0 };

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

  const tmp = useMemo(
    () => ({ pos: new THREE.Vector3(), f: new THREE.Vector3(), u: new THREE.Vector3(), r: new THREE.Vector3(), m: new THREE.Matrix4() }),
    [],
  );

  useFrame((_, dt) => {
    if (stepTravel(dt)) {
      // a Take-me-to trip is flying the Probe
    } else if (mode === "pilot") {
      stepProbe(dt);
    } else {
      // waiting: balance in place; once the arrival settles, turn round to face the visitor
      const face = view.arrival > 0.82;
      probe.step(dt, IDLE_INPUT);
      if (face) {
        const diff = Math.atan2(Math.sin(Math.PI - probe.yaw), Math.cos(Math.PI - probe.yaw));
        probe.yawRate += (diff * 6 - probe.yawRate * 3.2) * Math.min(dt, 0.05);
      }
    }
    writeDrive(probeDrive, probe);
    probeDrive.canSleep = mode === "pilot";

    const { pos, f, u, r, m } = tmp;
    toWorld(probe.s, probe.z, probe.h, pos);
    upAt(probe.s, u);
    f.copy(tangentAt(probe.s, f)).multiplyScalar(Math.cos(probe.yaw)).addScaledVector(ACROSS, Math.sin(probe.yaw));
    r.crossVectors(f, u);
    m.makeBasis(f, u, r);
    if (root.current) {
      root.current.position.copy(pos);
      root.current.quaternion.setFromRotationMatrix(m);
    }
  });

  return (
    <group ref={root}>
      <BotModel drive={driveRef} reducedMotion={reducedMotion} />
      {/* soft key lights front and back, so the shell reads from any camera angle */}
      <pointLight color={colors.ceramic} intensity={3.2} distance={5} decay={2} position={[-1.6, 1.7, 0.4]} />
      <pointLight color={colors.ceramic} intensity={2.6} distance={5} decay={2} position={[1.6, 1.5, -0.5]} />
    </group>
  );
}
