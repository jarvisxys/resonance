"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { districtCenter } from "../ring/layout";
import { roadDeck } from "../road/config";
import { sheen } from "../road/sheen";
import { TOWERS } from "./config";
import { Towers as Build } from "./towers";

// Mounts the Docking Hub's tether (towers.ts). In its own Suspense: the city never waits on it.

export function TowerModels({ reducedMotion }: { reducedMotion: boolean }) {
  const tether = useLoader(GLTFLoader, TOWERS.tether.model, withMeshopt);
  const towers = useMemo(() => new Build(tether.scene, reducedMotion), [tether, reducedMotion]);
  useEffect(() => () => towers.dispose(), [towers]);
  useFrame(() => towers.update());
  // the tether on the street (road/sheen.ts)
  useEffect(() => {
    const T = TOWERS.tether;
    return roadDeck() ? sheen.city.follow(towers.tether, districtCenter(T.district) + T.ds) : undefined;
  }, [towers]);
  return <primitive object={towers.tether} />;
}
