"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import type * as THREE from "three/webgpu";
import { Elevator as Ride } from "./elevator";

// Runs the Docking Hub's elevator (elevator.ts) before anything else each frame (priority -1), so
// Lyra, the car and the camera move together.

export function TetherRide({ reducedMotion }: { reducedMotion: boolean }) {
  const ride = useMemo(() => new Ride(reducedMotion), [reducedMotion]);
  useEffect(() => {
    ride.devHandle();
    return () => ride.dispose();
  }, [ride]);
  useFrame((state, dt) => ride.frame(dt, state.camera as THREE.PerspectiveCamera), -1);
  return null;
}
