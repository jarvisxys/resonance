"use client";

import { Suspense, useEffect, useMemo, useRef } from "react";
import { createPortal, useFrame } from "@react-three/fiber";
import type * as THREE from "three/webgpu";
import { BotModel } from "../bot/BotModel";
import { useWorld } from "../store";
import { SOCIAL } from "./config";
import { SocialRuntime } from "./runtime";
import { socialStage } from "./stage";

// Aditya's social world, mounted with the city into its own scene (stage.ts) and drawn instead of
// it while Lyra is there (Effects). What it does each frame lives in runtime.ts.

export function SocialWorld({ reducedMotion }: { reducedMotion: boolean }) {
  // the tier at start sets how fine it is drawn; a later tier change does not rebuild it
  const rt = useMemo(() => new SocialRuntime(useWorld.getState().tier), []);
  useEffect(() => rt.mount(), [rt]);
  useEffect(() => rt.setReduced(reducedMotion), [rt, reducedMotion]);
  const root = useRef<THREE.Group>(null);

  useFrame((state, dt) => rt.frame(state.clock.elapsedTime, dt, root.current), -3);
  useFrame((state, dt) => rt.shoot(dt, state.size.width / Math.max(1, state.size.height)), -1.5);
  // the banks of cloud, marched into their own picture once the camera has moved, before the frame
  useFrame((state) => rt.clouds(state.gl as unknown as THREE.WebGPURenderer), 0.5);

  return createPortal(
    <group>
      <group ref={root}>
        <Suspense fallback={null}>
          <BotModel drive={rt.drive} reducedMotion={reducedMotion} env={rt.env} envIntensity={1.1} ghost={rt.ghost} live={rt.live} prime={rt.prime} awake />
          <Built />
        </Suspense>
        {/* a soft key from the front, neon rims behind her: pink and cyan */}
        <pointLight color="#e8e4ff" intensity={2.6} distance={5} decay={2} position={[1.4, 1.5, 0.9]} />
        <pointLight color="#ff4fb0" intensity={3.2} distance={5} decay={2} position={[-1.3, 1.2, -1.2]} />
        <pointLight color="#46e4ff" intensity={3.2} distance={5} decay={2} position={[-1.2, 1.3, 1.3]} />
      </group>
      {/* the portal's light on her as she nears it */}
      <pointLight color="#6f86ff" intensity={6} distance={12} decay={2} position={[SOCIAL.gate.x, SOCIAL.gate.y, SOCIAL.gate.z + 1.2]} />
      <primitive object={rt.jets.mesh} />
    </group>,
    socialStage.scene,
    { camera: socialStage.camera },
  );
}

/** marks Lyra's model as in, for the shader warm-up (Effects) */
function Built() {
  useEffect(() => {
    socialStage.built = true;
    return () => {
      socialStage.built = false;
    };
  }, []);
  return null;
}
