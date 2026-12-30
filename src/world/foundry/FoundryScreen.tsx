"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { useWorld } from "../store";
import { FoundryScreen as Screen } from "./screen";

// Mounts the projects' big screen at Foundry Bays (screen.ts runs it, monitor.ts draws it).

export function FoundryScreen({ reducedMotion }: { reducedMotion: boolean }) {
  const screen = useMemo(() => new Screen(reducedMotion), [reducedMotion]);
  useEffect(() => () => screen.dispose(), [screen]);
  useFrame((state, dt) => {
    const gl = state.gl as unknown as THREE.WebGPURenderer;
    screen.update(dt, state.camera as THREE.PerspectiveCamera, useWorld.getState().mode === "pilot", gl.isWebGPURenderer ? gl : null);
  });
  return <primitive object={screen.root} />;
}
