"use client";

import { useEffect, useState } from "react";
import * as THREE from "three/webgpu";
import { extend, type ThreeToJSXElements } from "@react-three/fiber";

// Shared by the world ("/") and the Probe studio ("/studio").

declare module "@react-three/fiber" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ThreeElements extends ThreeToJSXElements<typeof THREE> {}
}

extend(THREE as unknown as Parameters<typeof extend>[0]);

type RendererParams = ConstructorParameters<typeof THREE.WebGPURenderer>[0];

/** WebGPU when available, WebGL2 otherwise (or when forced). */
export async function createRenderer(
  props: unknown,
  opts: { forceWebGL: boolean; onLost: (message: string) => void },
) {
  const renderer = new THREE.WebGPURenderer({
    ...(props as RendererParams),
    antialias: false, // FXAA in the post pipeline instead (see Effects)
    forceWebGL: opts.forceWebGL,
  });
  await renderer.init();
  const isWebGPU = "isWebGPUBackend" in renderer.backend;
  if (isWebGPU) renderer.onDeviceLost = (info) => opts.onLost(info.message);
  return { renderer, backend: (isWebGPU ? "webgpu" : "webgl2") as "webgpu" | "webgl2" };
}

/**
 * Some adapters (software SwiftShader, flaky drivers) drop the WebGPU instance
 * without firing device-lost; Dawn surfaces it only as an uncaught rejection.
 */
export function useGpuLossFallback(active: boolean, onLoss: (message: string) => void) {
  useEffect(() => {
    if (!active) return;
    const isGpuLoss = (msg: string) => /Instance dropped|Device (was )?lost|GPUDevice.*lost/i.test(msg);
    const onReject = (e: PromiseRejectionEvent) => {
      const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
      if (isGpuLoss(msg)) {
        e.preventDefault();
        onLoss(msg);
      }
    };
    window.addEventListener("unhandledrejection", onReject);
    return () => window.removeEventListener("unhandledrejection", onReject);
  }, [active, onLoss]);
}

export function usePrefersReducedMotion() {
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
