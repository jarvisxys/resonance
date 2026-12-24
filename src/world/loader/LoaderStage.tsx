"use client";

import { Component, Suspense, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import { markLoad, pickScene, useLoad, type LoaderScene } from "../load";
import { Assemble } from "./scenes/Assemble";
import { Pod } from "./scenes/Pod";
import { Synth } from "./scenes/Synth";
import { Torch } from "./scenes/Torch";
import { loaderStage } from "./stage";

// Mounts this visit's loader scene into its own THREE.Scene (a portal), tells the HUD
// once it is built and its shaders are compiled, and drops it after the handover.

const SCENES: Record<LoaderScene, ComponentType<{ reducedMotion: boolean }>> = {
  assemble: Assemble,
  synth: Synth,
  pod: Pod,
  torch: Torch,
};

/** A scene that fails to load never takes the city down: the HUD just counts on. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.warn("RESONANCE: loader scene failed", err);
    useLoad.setState({ scene: null });
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Compiles = {
  compileAsync?: (scene: unknown, camera: unknown) => Promise<void>;
  setRenderTarget?: (target: null) => void;
  setMRT?: (mrt: null) => void;
};

/** Inside the scene's Suspense: everything is loaded; compile, then let the HUD reveal it. */
function Ready() {
  const gl = useThree((s) => s.gl) as unknown as Compiles;
  useEffect(() => {
    let live = true;
    gl.setRenderTarget?.(null);
    gl.setMRT?.(null); // compile for the canvas (see World.tsx ReadySignal)
    Promise.resolve(gl.compileAsync?.(loaderStage.scene, loaderStage.camera))
      .catch(() => {})
      .then(() => {
        if (!live) return;
        markLoad("probe");
        useLoad.setState({ sceneReady: true });
      });
    return () => {
      live = false;
    };
  }, [gl]);
  return null;
}

function Aspect() {
  useFrame(({ size }) => {
    const c = loaderStage.camera;
    const a = size.width / Math.max(1, size.height);
    if (Math.abs(c.aspect - a) > 1e-4) {
      c.aspect = a;
      // portrait screens: widen the lens so the scene still fits across
      c.fov = a < 1 ? 34 + (1 - a) * 30 : 34;
      c.updateProjectionMatrix();
    }
  });
  return null;
}

export function LoaderStage() {
  const [reducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [scene] = useState(() => pickScene(reducedMotion));
  const stage = useLoad((s) => s.stage);

  useEffect(() => {
    useLoad.setState({ scene });
  }, [scene]);

  if (stage === "world") return null;
  const View = SCENES[scene];
  return createPortal(
    <Boundary>
      <Aspect />
      <Suspense fallback={null}>
        <View reducedMotion={reducedMotion} />
        <Ready />
      </Suspense>
    </Boundary>,
    loaderStage.scene,
    { camera: loaderStage.camera },
  );
}
