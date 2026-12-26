"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { useWorld } from "../store";
import { ASSEMBLY } from "./config";
import { AssemblyLife as Life } from "./life";

// Mounts the Assembly District's live machines (life.ts). Their model loads in its own
// Suspense boundary (World.tsx), so the city never waits on it.

export function AssemblyLife({ reducedMotion }: { reducedMotion: boolean }) {
  const gltf = useLoader(GLTFLoader, ASSEMBLY.model, withMeshopt);
  const life = useMemo(() => new Life(gltf.scene, reducedMotion), [gltf, reducedMotion]);
  useEffect(() => () => life.dispose(), [life]);
  useFrame((state, dt) => {
    const mode = useWorld.getState().mode;
    life.update(dt, state.camera, mode === "pilot", mode === "drone");
  });
  return <primitive object={life.root} />;
}
