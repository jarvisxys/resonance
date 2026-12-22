"use client";

import { useFrame } from "@react-three/fiber";
import { probe } from "../probe/physics";
import { HeroHologram } from "../hero/HeroHologram";
import { LandmarkMeshes } from "./LandmarkMeshes";
import { RoadDisplay } from "./RoadDisplay";
import { trackDistrict } from "./tracker";

// Everything district-shaped in the world: the landmarks, the road names, and the
// tracker that tells the HUD where the Probe is.

export function Districts({ reducedMotion }: { reducedMotion: boolean }) {
  useFrame(() => trackDistrict(probe.s));
  return (
    <>
      <LandmarkMeshes reducedMotion={reducedMotion} />
      <RoadDisplay reducedMotion={reducedMotion} />
      <HeroHologram reducedMotion={reducedMotion} />
    </>
  );
}
