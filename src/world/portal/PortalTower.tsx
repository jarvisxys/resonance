"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three/webgpu";
import { useLoader } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { PORTAL } from "./config";
import { portalPower } from "./state";
import { PortalBuild } from "./tower";

// Mounts Broadcast Spire's portal tower (tower.ts). In its own Suspense: the city never waits on it.

const MAPS = [PORTAL.textures.rock, PORTAL.textures.plate, PORTAL.textures.paving];

export function PortalTower({ reducedMotion }: { reducedMotion: boolean }) {
  const gltf = useLoader(GLTFLoader, PORTAL.model, withMeshopt);
  const maps = useLoader(THREE.TextureLoader, MAPS);
  const tower = useMemo(() => new PortalBuild(gltf.scene, maps, reducedMotion), [gltf, maps, reducedMotion]);
  useEffect(() => () => tower.dispose(), [tower]);
  // dev handle for review shots: window.__portal.power.value = 0..1
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __portal: { power: portalPower } });
  }, []);
  return <primitive object={tower.group} />;
}
