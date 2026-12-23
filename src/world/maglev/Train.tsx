"use client";

import { Suspense, useEffect, useMemo } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { beat } from "../audio/beat";
import { cityEnv } from "../bot/BotModel";
import { withMeshopt } from "../gltf";
import { TRAIN } from "./line";
import { TRAIN_URL, TrainRig, chosenTrain } from "./trainRig";

// The Loop line's trains: one model, loaded once, drawn TRAIN.count times (more trains
// add no download). They stream in on their own (Suspense), so the city never waits.
// `?train=glass` shows the glass variant; the default is ceramic.

function TrainModels({ reducedMotion }: { reducedMotion: boolean }) {
  const url = useMemo(() => TRAIN_URL[chosenTrain()], []);
  const gltf = useLoader(GLTFLoader, url, withMeshopt);
  const rigs = useMemo(() => Array.from({ length: TRAIN.count }, (_, k) => new TrainRig(gltf, cityEnv(), k)), [gltf]);
  useEffect(() => () => rigs.forEach((r) => r.dispose()), [rigs]);
  // after the timetable steps (Maglev.tsx, priority -2), before the camera (-1)
  useFrame(() => rigs.forEach((r) => r.update(reducedMotion, beat.low)), -1.5);
  return (
    <>
      {rigs.map((r, k) => (
        <primitive key={k} object={r.root} />
      ))}
    </>
  );
}

export function Train({ reducedMotion }: { reducedMotion: boolean }) {
  return (
    <Suspense fallback={null}>
      <TrainModels reducedMotion={reducedMotion} />
    </Suspense>
  );
}
