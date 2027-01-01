"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { districtCenter } from "../ring/layout";
import { roadDeck } from "../road/config";
import { sheen } from "../road/sheen";
import { useWorld } from "../store";
import type { AntennaMaps } from "./antenna";
import { COMMS } from "./config";
import { Uplink } from "./uplink";

// Mounts the Comms Array's antenna and message desk (uplink.ts). In its own Suspense: the city never
// waits on it. It runs before the cameras each frame, so its framed shots are where they should be.

const KEYS = Object.keys(COMMS.textures) as (keyof typeof COMMS.textures)[];

export function CommsUplink({ reducedMotion }: { reducedMotion: boolean }) {
  const gltf = useLoader(GLTFLoader, COMMS.model, withMeshopt);
  const maps = useLoader(THREE.TextureLoader, KEYS.map((k) => COMMS.textures[k]));
  // the tier at start sets how many lights fly; a later change does not rebuild it
  const uplink = useMemo(
    () => new Uplink(gltf.scene, Object.fromEntries(KEYS.map((k, i) => [k, maps[i]])) as AntennaMaps, useWorld.getState().tier, reducedMotion),
    [gltf, maps, reducedMotion],
  );
  useEffect(() => {
    uplink.devHandle();
    return () => uplink.dispose();
  }, [uplink]);
  useFrame((state, dt) => uplink.frame(dt, state.camera, useWorld.getState().mode === "pilot"), -2);
  // the antenna and its desk on the street (road/sheen.ts)
  useEffect(() => (roadDeck() ? sheen.city.follow(uplink.root, districtCenter(COMMS.district) + COMMS.ds) : undefined), [uplink]);
  return <primitive object={uplink.root} />;
}
