"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import * as THREE from "three/webgpu";
import { Canvas, extend, type ThreeToJSXElements } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { colors } from "@/styles/tokens";
import { CameraDirector } from "./CameraDirector";
import { Effects } from "./Effects";
import { attachInput } from "./input";
import { Probe } from "./probe/Probe";
import { City } from "./ring/City";
import { Surface } from "./ring/Surface";
import { TIERS, pinnedTier, useWorld, type Tier } from "./store";
import styles from "./world.module.css";

declare module "@react-three/fiber" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ThreeElements extends ThreeToJSXElements<typeof THREE> {}
}

extend(THREE as unknown as Parameters<typeof extend>[0]);

type RendererParams = ConstructorParameters<typeof THREE.WebGPURenderer>[0];

const FOG = new THREE.Color(colors.deepSpace).lerp(new THREE.Color(colors.hazeLilac), 0.11);

const dprFor = (tier: Tier) => {
  const device = typeof window === "undefined" ? 1 : window.devicePixelRatio;
  // Fill-rate is the limit on integrated GPUs, so even "high" stays below most laptop DPRs.
  return tier === "high" ? Math.min(device, 1.25) : tier === "medium" ? 1 : 0.8;
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

export default function World() {
  const reducedMotion = usePrefersReducedMotion();
  const wrap = useRef<HTMLDivElement>(null);
  const { mode, tier, backend, setMode, setTier, setBackend } = useWorld();
  const [pinned] = useState(pinnedTier);

  // WebGL2 is forced by ?gl=webgl2 (to check the fallback on any machine) or after
  // the WebGPU device is lost at runtime (driver reset, buggy adapter).
  const [forceWebGL, setForceWebGL] = useState(
    () => new URLSearchParams(window.location.search).get("gl") === "webgl2",
  );

  // Some adapters (software SwiftShader, flaky drivers) drop the WebGPU instance
  // without firing device-lost; Dawn surfaces it only as an uncaught rejection.
  useEffect(() => {
    if (forceWebGL) return;
    const isGpuLoss = (msg: string) => /Instance dropped|Device (was )?lost|GPUDevice.*lost/i.test(msg);
    const onReject = (e: PromiseRejectionEvent) => {
      const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
      if (isGpuLoss(msg)) {
        e.preventDefault();
        console.warn(`RESONANCE: WebGPU lost (${msg}); switching to WebGL2.`);
        setBackend("starting");
        setForceWebGL(true);
      }
    };
    window.addEventListener("unhandledrejection", onReject);
    return () => window.removeEventListener("unhandledrejection", onReject);
  }, [forceWebGL, setBackend]);

  useEffect(() => {
    if (!wrap.current) return;
    return attachInput(wrap.current, () => {
      if (useWorld.getState().mode === "intro") setMode("pilot");
    });
  }, [setMode]);

  const step = (dir: 1 | -1) => {
    const i = TIERS.indexOf(useWorld.getState().tier);
    setTier(TIERS[Math.max(0, Math.min(TIERS.length - 1, i + dir))]);
  };

  return (
    <div ref={wrap} className={styles.canvas} data-renderer={backend} data-mode={mode} data-tier={tier}>
      <Canvas
        key={forceWebGL ? "webgl2" : "auto"}
        dpr={dprFor(tier)}
        shadows={{ enabled: false, type: THREE.PCFShadowMap }}
        camera={{ fov: 62, near: 0.25, far: 2600 }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.toneMappingExposure = 1.05;
        }}
        gl={async (props) => {
          try {
            const renderer = new THREE.WebGPURenderer({
              ...(props as RendererParams),
              antialias: false, // FXAA in the post pipeline instead (see Effects)
              forceWebGL,
            });
            await renderer.init();
            const isWebGPU = "isWebGPUBackend" in renderer.backend;
            if (isWebGPU) {
              renderer.onDeviceLost = (info) => {
                console.warn(`RESONANCE: WebGPU device lost (${info.message}); switching to WebGL2.`);
                setBackend("starting");
                setForceWebGL(true);
              };
            }
            setBackend(isWebGPU ? "webgpu" : "webgl2");
            return renderer;
          } catch (err) {
            setBackend("failed");
            throw err;
          }
        }}
      >
        {!pinned && <PerformanceMonitor onDecline={() => step(-1)} onIncline={() => step(1)} flipflops={3} />}
        <color attach="background" args={[colors.deepSpace]} />
        <fog attach="fog" args={[FOG, 70, 1150]} />
        <hemisphereLight args={[colors.hazeLilac, colors.deepSpace, 0.55]} />
        <directionalLight position={[120, 260, -400]} intensity={0.9} color={colors.ceramic} />
        <Suspense fallback={null}>
          <Surface />
          <City />
        </Suspense>
        <Probe reducedMotion={reducedMotion} />
        <CameraDirector reducedMotion={reducedMotion} />
        <Effects />
      </Canvas>

      {mode === "intro" ? (
        <p className={styles.prompt}>Press any key or tap to pilot</p>
      ) : (
        <>
          <p className={`${styles.hint} ${styles.keys}`} aria-hidden="true">
            WASD / arrows move · Shift boost · Space hop
          </p>
          <p className={`${styles.hint} ${styles.touch}`} aria-hidden="true">
            Drag left side to move · tap right to hop
          </p>
        </>
      )}
      <p className={styles.backend} aria-hidden="true">
        {backend} / {tier}
      </p>
    </div>
  );
}
