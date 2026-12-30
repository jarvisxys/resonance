"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { TOWERS } from "./config";
import { Towers as Build } from "./towers";

// Mounts the Docking Hub's tether (towers.ts). In its own Suspense: the city never waits on it.

export function TowerModels({ reducedMotion }: { reducedMotion: boolean }) {
  const tether = useLoader(GLTFLoader, TOWERS.tether.model, withMeshopt);
  const towers = useMemo(() => new Build(tether.scene, reducedMotion), [tether, reducedMotion]);
  useEffect(() => () => towers.dispose(), [towers]);
  useFrame(() => towers.update());
  return <primitive object={towers.tether} />;
}
