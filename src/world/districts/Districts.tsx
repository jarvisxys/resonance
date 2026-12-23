"use client";

import { useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import { stepBeat } from "../audio/beat";
import { probe } from "../probe/physics";
import { HeroFigure } from "../hero/HeroFigure";
import { chosenFigure } from "../hero/heroFigures";
import { LandmarkMeshes } from "./LandmarkMeshes";
import { RoadDisplay } from "./RoadDisplay";
import { trackDistrict } from "./tracker";

// Everything district-shaped in the world: the landmarks, the road names, and the
// tracker that tells the HUD where the Probe is.

export function Districts({ reducedMotion }: { reducedMotion: boolean }) {
  const figure = useMemo(() => chosenFigure(), []);
  useFrame((state, dt) => {
    trackDistrict(probe.s);
    stepBeat(dt, state.clock.elapsedTime);
  });
  return (
    <>
      <LandmarkMeshes reducedMotion={reducedMotion} />
      <RoadDisplay reducedMotion={reducedMotion} />
      <HeroFigure id={figure} reducedMotion={reducedMotion} />
    </>
  );
}
