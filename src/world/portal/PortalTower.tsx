"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three/webgpu";
import { useLoader } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { districtCenter } from "../ring/layout";
import { roadDeck } from "../road/config";
import { sheen } from "../road/sheen";
import { PORTAL } from "./config";
import { PortalBuild } from "./tower";

// Mounts Broadcast Spire's portal tower (tower.ts). In its own Suspense: the city never waits on it.

const MAPS = [PORTAL.textures.rock, PORTAL.textures.plate, PORTAL.textures.paving];

export function PortalTower({ reducedMotion }: { reducedMotion: boolean }) {
  const gltf = useLoader(GLTFLoader, PORTAL.model, withMeshopt);
  const maps = useLoader(THREE.TextureLoader, MAPS);
  const tower = useMemo(() => new PortalBuild(gltf.scene, maps, reducedMotion), [gltf, maps, reducedMotion]);
  useEffect(() => () => tower.dispose(), [tower]);
  // its signs and stone on the street (road/sheen.ts)
  useEffect(() => (roadDeck() ? sheen.city.follow(tower.group, districtCenter(PORTAL.district) + PORTAL.ds) : undefined), [tower]);
  return <primitive object={tower.group} />;
}
