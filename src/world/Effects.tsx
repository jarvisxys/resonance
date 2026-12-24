"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { pass, renderOutput } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { useLoad } from "./load";
import { loaderStage } from "./loader/stage";
import { useWorld } from "./store";

// Takes over R3F's render loop (priority 1). Bloom only picks up the bright
// emissive surfaces (signs, window lights, eye), per the "bloom only on emissive" rule.
// Until the loader hands over, it draws the loader's own scene instead of the city
// (and nothing at all while the HUD still covers the canvas).
// The pipeline is built once; quality tiers only resize the bloom or bypass it,
// so a tier change never recompiles shaders mid-flight.
// Pages without the loader (the studio) pass `loader={false}` to draw their scene straight away.

export function Effects({ loader: withLoader = true }: { loader?: boolean } = {}) {
  const gl = useThree((s) => s.gl) as unknown as THREE.WebGPURenderer;
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const tier = useWorld((s) => s.tier);

  const { pipeline, glow } = useMemo(() => {
    const rp = new THREE.RenderPipeline(gl);
    const scenePass = pass(scene, camera);
    const color = scenePass.getTextureNode("output");
    const g = bloom(color, 0.5, 0.4, 0.85);
    // FXAA instead of MSAA: much cheaper on integrated GPUs. It needs sRGB input,
    // so tone mapping + colour space happen first via renderOutput().
    rp.outputColorTransform = false;
    rp.outputNode = fxaa(renderOutput(color.add(g)));
    return { pipeline: rp, glow: g };
  }, [gl, scene, camera]);

  // the loader scene: darker, so its lamps and LEDs bloom a little wider
  const loader = useMemo(() => {
    const rp = new THREE.RenderPipeline(gl);
    const scenePass = pass(loaderStage.scene, loaderStage.camera);
    const color = scenePass.getTextureNode("output");
    const g = bloom(color, 0.65, 0.45, 0.95);
    rp.outputColorTransform = false;
    rp.outputNode = fxaa(renderOutput(color.add(g)));
    return { pipeline: rp, glow: g };
  }, [gl]);

  useEffect(() => {
    glow.setResolutionScale(tier === "high" ? 0.5 : 0.25);
    loader.glow.setResolutionScale(tier === "high" ? 0.5 : 0.25);
  }, [glow, loader, tier]);

  useEffect(() => () => pipeline.dispose(), [pipeline]);
  useEffect(() => () => loader.pipeline.dispose(), [loader]);

  useFrame(() => {
    const load = useLoad.getState();
    if (!withLoader || load.stage === "world") {
      if (tier === "low") gl.render(scene, camera);
      else pipeline.render();
    } else if (load.sceneReady) {
      if (tier === "low") gl.render(loaderStage.scene, loaderStage.camera);
      else loader.pipeline.render();
    }
  }, 1);

  return null;
}
