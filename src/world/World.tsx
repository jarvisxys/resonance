"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import * as THREE from "three/webgpu";
import { Canvas, extend, useThree, type ThreeToJSXElements } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { colors } from "@/styles/tokens";
import { Ring } from "./Ring";
import styles from "./world.module.css";

declare module "@react-three/fiber" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ThreeElements extends ThreeToJSXElements<typeof THREE> {}
}

extend(THREE as unknown as Parameters<typeof extend>[0]);

type Backend = "starting" | "webgpu" | "webgl2" | "failed";
type RendererParams = ConstructorParameters<typeof THREE.WebGPURenderer>[0];

const FOV = 38;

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

/**
 * Frames the ring so the HUD (top left) stays clear: on landscape screens the ring
 * sits right of centre, on portrait screens it drops below the name block.
 */
function CameraRig() {
  const { camera, size } = useThree();
  const aspect = size.width / size.height;
  const landscape = aspect > 1.1;
  // Visible height (world units at the ring) so the 20-unit ring fits with margin.
  const visibleH = landscape ? 24.5 : Math.max(24.5, 24 / aspect);
  const dist = visibleH / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2));

  useLayoutEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    cam.position.set(0, dist * 0.62, dist * 0.78);
    cam.lookAt(0, 0, 0);

    // Shift the projection centre instead of moving the world.
    const [cx, cy] = landscape ? [0.65, 0.55] : [0.5, 0.64];
    cam.setViewOffset(
      size.width,
      size.height,
      -(cx - 0.5) * size.width,
      -(cy - 0.5) * size.height,
      size.width,
      size.height,
    );
    cam.updateProjectionMatrix();
  }, [camera, size.width, size.height, dist, landscape]);

  // Fog softens the far side of the ring, measured from the camera.
  return <fog attach="fog" args={[colors.graphite, dist - 4, dist + 26]} />;
}

export default function World() {
  const reducedMotion = usePrefersReducedMotion();
  const [backend, setBackend] = useState<Backend>("starting");
  const [dpr, setDpr] = useState(1.5);

  // WebGL2 is forced by ?gl=webgl2 (to check the fallback on any machine) or after
  // the WebGPU device is lost at runtime (driver reset, buggy adapter).
  const [forceWebGL, setForceWebGL] = useState(
    () => new URLSearchParams(window.location.search).get("gl") === "webgl2",
  );

  // Some adapters (software SwiftShader, flaky drivers) drop the WebGPU instance
  // without firing device-lost; Dawn surfaces it only as an uncaught rejection.
  useEffect(() => {
    if (forceWebGL) return;
    const isGpuLoss = (msg: unknown) =>
      typeof msg === "string" && /Instance dropped|Device (was )?lost|GPUDevice.*lost/i.test(msg);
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
  }, [forceWebGL]);

  return (
    <div className={styles.canvas} data-renderer={backend}>
      <Canvas
        key={forceWebGL ? "webgl2" : "auto"}
        flat
        dpr={dpr}
        shadows={{ enabled: false, type: THREE.PCFShadowMap }}
        camera={{ fov: FOV, near: 0.1, far: 400 }}
        frameloop={reducedMotion ? "demand" : "always"}
        gl={async (props) => {
          try {
            const renderer = new THREE.WebGPURenderer({
              ...(props as RendererParams),
              antialias: true,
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
        <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(1.5)} />
        <color attach="background" args={[colors.graphite]} />
        <CameraRig />
        <hemisphereLight args={[colors.ceramic, colors.hazeLilac, 1.6]} />
        <directionalLight position={[-6, 14, 8]} intensity={1.9} color={colors.ceramic} />
        <Ring spin={!reducedMotion} />
      </Canvas>
      <p className={styles.backend} aria-hidden="true">
        RENDERER / {backend}
      </p>
    </div>
  );
}
