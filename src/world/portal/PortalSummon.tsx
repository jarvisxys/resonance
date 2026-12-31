"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import type * as THREE from "three/webgpu";
import { warmViews } from "../look/warm";
import { useWorld } from "../store";
import { Summon } from "./summon";

// Runs the portal tower's summon (summon.ts) before anything else each frame (priority -1), so
// Lyra, the effects and the cinematic camera move together; then, once every camera has moved
// (priority 0.5, before Effects draws the frame at 1), marches the storm into its own picture.
// Mounted with the city (no assets to wait for), so its effects' shaders compile in the loader's
// warm-up.

export function PortalSummon({ reducedMotion }: { reducedMotion: boolean }) {
  // the tier at start sets how finely the portal is traced; a later tier change does not rebuild it
  // (that would drop a summon in progress)
  const summon = useMemo(() => new Summon(useWorld.getState().tier, reducedMotion), [reducedMotion]);
  useEffect(() => {
    summon.devHandle();
    // the cinematic's views join the city's shader warm-up
    const views = () => summon.warmViews();
    warmViews.add(views);
    return () => {
      warmViews.delete(views);
      summon.dispose();
    };
  }, [summon]);
  useFrame((state, dt) => summon.frame(dt, state.camera as THREE.PerspectiveCamera), -1);
  useFrame((state) => summon.fx.storm.render(state.gl as unknown as THREE.WebGPURenderer, state.camera, summon.fx.warming), 0.5);
  return <primitive object={summon.fx.group} />;
}
