"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { useHud } from "../hud/Hud";
import { audio } from "./engine";

// Keeps the audio engine (engine.ts) in step with the page: on and off with the HUD's Sound
// button, and the listener riding the camera every frame.

export function AudioRig() {
  const muted = useHud((s) => s.muted);
  const v = useMemo(() => ({ f: new THREE.Vector3(), u: new THREE.Vector3() }), []);
  useEffect(() => audio.setEnabled(!muted), [muted]);
  useFrame((state) => {
    const c = state.camera;
    c.getWorldDirection(v.f);
    v.u.set(0, 1, 0).applyQuaternion(c.quaternion);
    audio.listen(c.position, v.f, v.u);
  });
  return null;
}
