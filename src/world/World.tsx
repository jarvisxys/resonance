"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three/webgpu";
import { Canvas, useThree } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import { colors } from "@/styles/tokens";
import { CameraDirector } from "./CameraDirector";
import { Districts } from "./districts/Districts";
import { Maglev } from "./maglev/Maglev";
import { Effects } from "./Effects";
import { attachInput } from "./input";
import { markLoad, useLoad } from "./load";
import { LoaderStage } from "./loader/LoaderStage";
import { Probe } from "./probe/Probe";
import { HeroChoice } from "./hero/HeroChoice";
import { TourPanel } from "./hero/TourPanel";
import { LinePrompt } from "./hud/LinePrompt";
import { AssemblyPrompt } from "./hud/AssemblyPrompt";
import { FoundryHud } from "./hud/FoundryHud";
import { FoundryScreen } from "./foundry/FoundryScreen";
import { useFoundry } from "./foundry/state";
import { CommsUplink } from "./comms/CommsUplink";
import { useComms } from "./comms/state";
import { CommsHud } from "./hud/CommsHud";
import { TowerModels } from "./towers/TowerModels";
import { TetherRide } from "./elevator/TetherRide";
import { ElevatorHud } from "./hud/ElevatorHud";
import { PortalTower } from "./portal/PortalTower";
import { PortalSummon } from "./portal/PortalSummon";
import { PortalHud } from "./hud/PortalHud";
import { SocialHud } from "./hud/SocialHud";
import { SocialWorld } from "./social/SocialWorld";
import { Veil } from "./hud/Veil";
import { AudioRig } from "./audio/AudioRig";
import { AssemblyLife } from "./assembly/AssemblyLife";
import { DroneFlight } from "./drone/DroneFlight";
import { DroneOsd } from "./drone/DroneOsd";
import { Hud } from "./hud/Hud";
import { createRenderer, useGpuLossFallback, usePrefersReducedMotion } from "./renderer";
import { City } from "./ring/City";
import { KitBuildings } from "./kit/KitBuildings";
import { SakuraLife } from "./kit/SakuraLife";
import { CityAir } from "./look/CityAir";
import { Space } from "./look/Space";
import { cityWarm } from "./look/warm";
import { Motes } from "./look/Motes";
import { Comet } from "./comet/Comet";
import { COMET_INTRO, useCinemaVeil } from "./comet/intro";
import { RingShield } from "./ring/RingShield";
import { RingWall } from "./ring/RingWall";
import { Surface } from "./ring/Surface";
import { TIERS, pinnedTier, useWorld, type Tier } from "./store";
import styles from "./world.module.css";

markLoad("module");

const dprFor = (tier: Tier) => {
  const device = typeof window === "undefined" ? 1 : window.devicePixelRatio;
  // Fill-rate is the limit on integrated GPUs, so even "high" stays below most laptop DPRs.
  return tier === "high" ? Math.min(device, 1.25) : tier === "medium" ? 1 : 0.8;
};

type Compiles = {
  compileAsync?: (scene: unknown, camera: unknown) => Promise<void>;
  setRenderTarget?: (target: null) => void;
  setMRT?: (mrt: null) => void;
};

/**
 * Inside the city's Suspense, so it runs once everything is loaded: compiles the city's
 * shaders while the loader scene is still on screen, then reports "frames" (100%).
 */
function ReadySignal() {
  const gl = useThree((s) => s.gl) as unknown as Compiles;
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    let live = true;
    // compile for the canvas, not for whatever target the post pipeline last left bound
    // (that left the depth format undefined now and then: "Async render pipeline creation failed")
    gl.setRenderTarget?.(null);
    gl.setMRT?.(null);
    Promise.resolve(cityWarm.run ? cityWarm.run() : gl.compileAsync?.(scene, camera))
      .catch(() => {})
      .then(() => {
        if (live) markLoad("frames");
      });
    return () => {
      live = false;
    };
  }, [gl, scene, camera]);
  return null;
}

export default function World() {
  const reducedMotion = usePrefersReducedMotion();
  const wrap = useRef<HTMLDivElement>(null);
  const { mode, tier, backend, setMode, setTier, setBackend } = useWorld();
  const loaded = useLoad((s) => s.done);
  const veil = useCinemaVeil((s) => s.on);
  const viewingProjects = useFoundry((s) => s.focus);
  const writing = useComms((s) => s.focus);
  const viewing = viewingProjects || writing;
  const [pinned] = useState(pinnedTier);

  // WebGL2 is forced by ?gl=webgl2 (to check the fallback on any machine) or after
  // the WebGPU device is lost at runtime (driver reset, buggy adapter).
  const [forceWebGL, setForceWebGL] = useState(
    () => new URLSearchParams(window.location.search).get("gl") === "webgl2",
  );
  const onLoss = useCallback(
    (msg: string) => {
      console.warn(`RESONANCE: WebGPU lost (${msg}); switching to WebGL2.`);
      setBackend("starting");
      setForceWebGL(true);
    },
    [setBackend],
  );
  useGpuLossFallback(!forceWebGL, onLoss);

  useEffect(() => {
    if (!wrap.current) return;
    return attachInput(wrap.current, () => {
      // control starts once the arrival has begun, not while the ring is still tuning
      if (useLoad.getState().done && useWorld.getState().mode === "intro") setMode("pilot");
    });
  }, [setMode]);

  const step = (dir: 1 | -1) => {
    const i = TIERS.indexOf(useWorld.getState().tier);
    setTier(TIERS[Math.max(0, Math.min(TIERS.length - 1, i + dir))]);
  };

  return (
    <div
      ref={wrap}
      className={styles.canvas}
      data-renderer={backend}
      data-mode={mode}
      data-tier={tier}
      data-loaded={loaded ? "true" : "false"}
    >
      <Canvas
        key={forceWebGL ? "webgl2" : "auto"}
        dpr={dprFor(tier)}
        shadows={{ enabled: true, type: THREE.PCFShadowMap }}
        camera={{ fov: 62, near: 0.1, far: 2600 }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.toneMappingExposure = 1.05;
        }}
        gl={async (props) => {
          try {
            const { renderer, backend: b } = await createRenderer(props, { forceWebGL, onLost: onLoss });
            setBackend(b);
            markLoad("renderer");
            return renderer;
          } catch (err) {
            setBackend("failed");
            useLoad.getState().fail();
            throw err;
          }
        }}
      >
        {!pinned && <PerformanceMonitor onDecline={() => step(-1)} onIncline={() => step(1)} flipflops={3} />}
        <color attach="background" args={[colors.deepSpace]} />
        <CityAir />
        <Space />
        <Motes reducedMotion={reducedMotion} />
        <hemisphereLight args={[colors.hazeLilac, colors.deepSpace, 0.55]} />
        {/* no sun light at night: the city is lit by its own signs and windows (the sun lights
            Earth in its shader, look/Space.tsx); the day cycle brings sunlight back later */}
        {/* one boundary: the loader only hands over once the city and the Probe are both in */}
        <Suspense fallback={null}>
          <Surface />
          <RingWall />
          <RingShield />
          <City />
          <KitBuildings />
          <SakuraLife reducedMotion={reducedMotion} />
          <Districts reducedMotion={reducedMotion} />
          <Maglev reducedMotion={reducedMotion} />
          <Probe reducedMotion={reducedMotion} />
          <ReadySignal />
        </Suspense>
        {/* the Assembly District's live machines load on their own: the city never waits on them */}
        <Suspense fallback={null}>
          <AssemblyLife reducedMotion={reducedMotion} />
          <DroneFlight reducedMotion={reducedMotion} />
        </Suspense>
        <Suspense fallback={null}>
          <PortalTower reducedMotion={reducedMotion} />
        </Suspense>
        <Suspense fallback={null}>
          <CommsUplink reducedMotion={reducedMotion} />
        </Suspense>
        <Suspense fallback={null}>
          <TowerModels reducedMotion={reducedMotion} />
          <TetherRide reducedMotion={reducedMotion} />
        </Suspense>
        <PortalSummon reducedMotion={reducedMotion} />
        <SocialWorld reducedMotion={reducedMotion} />
        <AudioRig />
        <FoundryScreen reducedMotion={reducedMotion} />
        <Comet reducedMotion={reducedMotion} />
        <LoaderStage />
        <CameraDirector reducedMotion={reducedMotion} />
        <Effects />
      </Canvas>
      <Veil />

      {loaded &&
        (mode === "intro" ? (
          !veil && <HeroChoice reducedMotion={reducedMotion} quick={COMET_INTRO.mode === "cinema"} />
        ) : mode === "tour" ? (
          <TourPanel />
        ) : mode === "drone" ? (
          <DroneOsd />
        ) : mode === "elevator" ? (
          <ElevatorHud aboard />
        ) : mode === "portal" ? (
          <>
            <PortalHud />
            <SocialHud />
          </>
        ) : (
          <>
            {!viewing && (
              <>
                <p className={`${styles.hint} ${styles.keys}`} aria-hidden="true">
                  WASD move · drag to look · scroll zoom · Shift boost · Space hop
                </p>
                <p className={`${styles.hint} ${styles.touch}`} aria-hidden="true">
                  Left: move · right: drag to look, tap to hop
                </p>
                <LinePrompt />
                <AssemblyPrompt />
              </>
            )}
            <FoundryHud />
            <CommsHud />
            <ElevatorHud aboard={false} />
            <PortalHud />
          </>
        ))}
      {loaded && mode !== "drone" && mode !== "elevator" && mode !== "portal" && !veil && !viewing && <Hud reducedMotion={reducedMotion} />}
      <p className={styles.backend} aria-hidden="true">
        {backend} / {tier}
      </p>
    </div>
  );
}
