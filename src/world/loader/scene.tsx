"use client";

import { useEffect, useRef } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { BotModel, type Held } from "../bot/BotModel";
import type { BotDrive } from "../bot/drive";
import { useLoad, type LoaderStage } from "../load";
import { loaderStage } from "./stage";

// The shell every loader scene shares: it loads the scene's props, hands them to the
// scene's director (a plain class that owns all the choreography), puts the Probe in,
// and ticks the director every frame with the loader's progress and stage.

export type Props = {
  root: THREE.Object3D;
  /** a named node (an empty Object3D if the export lost it, so scenes never crash) */
  get: (name: string) => THREE.Object3D;
  /** the material of a named mesh node (cloned per mesh, safe to animate) */
  mat: (name: string) => THREE.MeshStandardMaterial | null;
};

export function buildProps(src: THREE.Object3D): Props {
  const root = src.clone(true);
  const nodes = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    nodes.set(o.name, o);
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.material = (m.material as THREE.Material).clone();
    const mat = m.material as THREE.MeshStandardMaterial;
    const glows = mat.emissive && mat.emissive.getHex() !== 0 && mat.emissiveIntensity > 0.01;
    m.castShadow = !glows;
    m.receiveShadow = true;
  });
  return {
    root,
    get: (n) => nodes.get(n) ?? new THREE.Object3D(),
    mat: (n) => ((nodes.get(n) as THREE.Mesh | undefined)?.material as THREE.MeshStandardMaterial) ?? null,
  };
}

/**
 * The loaded props, as the source to clone from. Directors call `buildProps` on it
 * themselves: React may build a director twice (StrictMode), and each needs its own
 * copy, or adding the props to one steals them from the other.
 */
export function useProps(url: string) {
  return useLoader(GLTFLoader, url, withMeshopt).scene;
}

export type Tick = {
  dt: number;
  t: number;
  /** the counter's progress 0..1 */
  shown: number;
  stage: LoaderStage;
  still: boolean;
  camera: THREE.PerspectiveCamera;
  /** the group the Probe sits in: +X forward, +Y up, +Z its right; origin = bot origin */
  bot: THREE.Group;
};

export interface Director {
  /** everything the scene adds (props, lights, effects) */
  readonly root: THREE.Object3D;
  readonly drive: { current: BotDrive };
  readonly env: THREE.Texture;
  readonly held?: Held;
  /** the Probe starts powered on */
  readonly awake: boolean;
  update(tick: Tick): void;
  dispose(): void;
}

export function SceneView({ director, reducedMotion }: { director: Director; reducedMotion: boolean }) {
  const bot = useRef<THREE.Group>(null);

  useEffect(() => () => director.dispose(), [director]);

  useFrame((state, rawDt) => {
    if (!bot.current) return;
    const s = useLoad.getState();
    director.update({
      dt: Math.min(rawDt, 1 / 20),
      t: state.clock.elapsedTime,
      shown: s.shown,
      stage: s.stage,
      still: reducedMotion,
      camera: loaderStage.camera,
      bot: bot.current,
    });
  });

  return (
    <>
      <primitive object={director.root} />
      <group ref={bot}>
        <BotModel
          drive={director.drive}
          held={director.held}
          awake={director.awake}
          env={director.env}
          envIntensity={1}
          shadows
          reducedMotion={reducedMotion}
        />
      </group>
    </>
  );
}
