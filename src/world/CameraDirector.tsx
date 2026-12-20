"use client";

import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { tangentAt, toWorld, upAt } from "./ring/geometry";
import { probe } from "./probe/physics";
import { useWorld } from "./store";

// Intro: a slow establishing shot down the boulevard, looking up the curve so the
// city climbs into the sky and the far side hangs overhead. Pilot: chase camera.

const ACROSS = new THREE.Vector3(0, 0, 1);
const INTRO_SECONDS = 28;
const BASE_FOV = 62;
const HFOV = THREE.MathUtils.degToRad(BASE_FOV);

export function CameraDirector({ reducedMotion }: { reducedMotion: boolean }) {
  const camera = useThree((s) => s.camera);
  const mode = useWorld((s) => s.mode);

  const tmp = useMemo(
    () => ({
      want: new THREE.Vector3(),
      look: new THREE.Vector3(),
      smoothLook: new THREE.Vector3(),
      up: new THREE.Vector3(),
      f: new THREE.Vector3(),
    }),
    [],
  );
  const clock = useRef({ started: false, introT: 0 });

  useFrame((state, dt) => {
    const { want, look, smoothLook, up, f } = tmp;
    const c = clock.current;
    let rate: number;

    // Keep roughly a 60° horizontal view on portrait phones (capped at 80° vertical).
    const cam = state.camera as THREE.PerspectiveCamera;
    const aspect = state.size.width / state.size.height;
    const vfov = aspect >= 1 ? BASE_FOV : Math.min(80, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(HFOV / 2) / aspect)));
    if (Math.abs(cam.fov - vfov) > 0.01) {
      cam.fov = vfov;
      cam.updateProjectionMatrix();
    }

    if (mode === "intro") {
      c.introT = reducedMotion ? 0 : Math.min(c.introT + dt / INTRO_SECONDS, 1);
      const e = 1 - Math.pow(1 - c.introT, 2);
      const s = -30 + e * 16;
      toWorld(s, -2.5 + e * 2, 2.6 + e * 0.8, want);
      toWorld(s + 150, 2, 30, look);
      upAt(s, up);
      rate = 3;
    } else {
      upAt(probe.s, up);
      f.copy(tangentAt(probe.s, f)).multiplyScalar(Math.cos(probe.heading)).addScaledVector(ACROSS, Math.sin(probe.heading));
      toWorld(probe.s, probe.z, probe.h, look);
      want.copy(look).addScaledVector(f, -6.5).addScaledVector(up, 2.3);
      look.addScaledVector(f, 9).addScaledVector(up, 1.6);
      rate = 4.5;
    }

    if (!c.started) {
      camera.position.copy(want);
      smoothLook.copy(look);
      c.started = true;
    }
    const k = 1 - Math.exp(-rate * dt);
    camera.position.lerp(want, k);
    smoothLook.lerp(look, k);
    camera.up.lerp(up, k).normalize();
    camera.lookAt(smoothLook);
  }, -1);

  return null;
}
