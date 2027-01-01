"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import type * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { ASSEMBLY } from "../assembly/config";
import { withMeshopt } from "../gltf";
import { useWorld } from "../store";
import { FlightLoop } from "./flight";

// Mounts the drone flight mode's loop (flight.ts). The quad's model shares the Assembly
// District's rig file, so it costs no extra download.

export function DroneFlight({ reducedMotion }: { reducedMotion: boolean }) {
  const mode = useWorld((s) => s.mode);
  const gltf = useLoader(GLTFLoader, ASSEMBLY.model, withMeshopt);
  const loop = useMemo(() => new FlightLoop(gltf.scene), [gltf]);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __flight: loop });
    return () => loop.dispose();
  }, [loop]);

  useEffect(() => {
    if (mode !== "drone") return;
    const onKey = (e: KeyboardEvent) => loop.key(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, loop]);

  useFrame((state, dt) =>
    loop.frame(state.camera as THREE.PerspectiveCamera, state.size.width / state.size.height, dt, mode === "drone", reducedMotion),
  );
  return <primitive object={loop.group} />;
}
