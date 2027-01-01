"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  Fn,
  float,
  hash,
  length,
  mix,
  metalness,
  mrt,
  normalView,
  roughness,
  output,
  pass,
  renderOutput,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { useLoad } from "./load";
import { loaderStage } from "./loader/stage";
import { filmGlow, installFilm, onFilm } from "./look/film";
import { FPV } from "./look/fpv";
import { LOOK } from "./look/look";
import { startLevel, testDrive } from "./look/Quality";
import { cityWarm, warmFromViews } from "./look/warm";
import { sceneFlash } from "./look/flash";
import { roadDeck } from "./road/config";
import { sheen } from "./road/sheen";
import { SOCIAL_VIEWS, socialStage } from "./social/stage";
import { useWorld, type Tier } from "./store";

// Takes over R3F's render loop (priority 1). Until the loader hands over, it draws the
// loader's own scene instead of the city (and nothing while the HUD still covers the canvas).
//
// The city pipeline (phase 3):
//   scene pass with extra outputs: view normals, and (metalness, roughness); only the wet
//     floor is metallic (look/floor.ts), so it is the only surface that reflects
//   SSR (high tier): reflections traced only where the floor is wet, blurred by roughness
//   bloom on the bright emissive surfaces only ("bloom only on emissive")
//   grade: tone map, then a lift in the shadows, a little colour split toward the
//     corners, a soft vignette and moving film grain
// One pipeline per tier, built when first needed, so a tier change never recompiles mid-flight.
// Pages without the loader (the studio) pass `loader={false}` to draw their scene straight away.
// Beyond Broadcast Spire's portal lies the social world (social/): its own scene, drawn through the
// same pipeline (no SSR: its wet floor is a planar mirror of its own) instead of the city while
// Lyra is inside, and compiled with the city during loading.

const toVec3 = (hex: string) => vec3(...new THREE.Color(hex).toArray());

/** The low tier keeps the glow, the grade and the smoothing (they are what makes a neon street look lit),
 *  worked out small. Off: it draws straight to the screen, as it first did. */
const LOW = { glow: true };
/** the glow's size relative to the picture */
const GLOW_SCALE: Record<Tier, number> = { high: 0.5, medium: 0.25, low: 0.25 };
/** this tier draws straight to the screen, without the passes that follow the scene */
const plain = (tier: Tier) => tier === "low" && !LOW.glow;

/** the social world's bloom: its neon wants a wider, stronger glow than the city's */
const SOCIAL_BLOOM = { strength: 0.8, radius: 0.5, threshold: 0.72 };

function grade(input: THREE.Node<"vec4">) {
  return Fn(() => {
    const g = LOOK.grade;
    const c = input.rgb.toVar();
    // shadows lifted toward a cool near-black, highlights untouched
    c.assign(mix(toVec3(g.lift), vec3(1), c).max(c));
    // a lightning flash: everything brighter for a moment, the shadows most, a little cold
    c.assign(c.mul(sceneFlash.mul(0.8).add(1)).add(vec3(0.05, 0.06, 0.08).mul(sceneFlash)));
    // vignette (the FPV lens darkens its corners much more, like a small wide-angle sensor)
    const fromCentre = length(screenUV.sub(0.5).mul(vec2(1.25, 1)));
    c.mulAssign(float(1).sub(smoothstep(0.35, 0.95, fromCentre).mul(g.vignette)));
    c.mulAssign(float(1).sub(smoothstep(0.42, 0.85, fromCentre).mul(FPV.on.mul(0.55))));
    // film grain, finer than a pixel pattern and moving every frame
    const px = screenCoordinate.xy.floor();
    const n = hash(px.x.add(px.y.mul(4099)).add(time.mul(60).floor().mul(7919))).sub(0.5);
    c.addAssign(n.mul(g.grain).mul(c.length().mul(0.6).add(0.4)));
    // analog FPV video: softer, less saturated, scanlines, snow that thickens with range and
    // whole lines breaking up when the link is weak
    const an = FPV.analog.mul(FPV.on);
    const lum = c.dot(vec3(0.299, 0.587, 0.114));
    c.assign(mix(c, mix(vec3(lum), c, 0.72), an));
    const row = screenCoordinate.y.floor();
    c.mulAssign(float(1).sub(row.mod(2).mul(0.06).mul(an)));
    const snow = hash(px.x.mul(1.3).add(px.y.mul(7919.7)).add(time.mul(97).floor().mul(131))).sub(0.5);
    c.addAssign(vec3(snow).mul(an.mul(FPV.noise.mul(0.9).add(0.06))));
    const band = hash(row.div(3).floor().add(time.mul(30).floor().mul(17.3)));
    const tear = smoothstep(float(1).sub(FPV.noise.mul(0.12)), 1, band).mul(an);
    c.assign(mix(c, vec3(snow.add(0.5)), tear));
    return vec4(c, 1);
  })();
}

function cityPipeline(gl: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, withSSR: boolean, film: THREE.ToneMapping) {
  const rp = new THREE.RenderPipeline(gl);
  const scenePass = pass(scene, camera);
  if (withSSR) {
    scenePass.setMRT(
      mrt({
        output,
        normal: vec4(normalView, 1),
        // (metalness, roughness): only the wet floor is metallic (look/floor.ts), so SSR
        // traces nothing else; non-PBR materials leave both at zero
        wet: vec2(metalness, roughness),
      }),
    );
  }
  const color = scenePass.getTextureNode("output");
  // the FPV lens (look/fpv.ts): barrel distortion, the corners pulled in, scaled so the
  // corners still reach the frame's corners; analog video also jitters line by line
  const aspect = screenSize.x.div(screenSize.y);
  const p = screenUV.sub(0.5).mul(vec2(aspect, 1));
  const corner = aspect.mul(aspect).add(1).mul(0.25);
  const bent = p.mul(float(1).add(FPV.barrel.mul(p.dot(p)))).div(float(1).add(FPV.barrel.mul(corner))).div(vec2(aspect, 1)).add(0.5);
  const jitter = hash(screenCoordinate.y.floor().add(time.mul(60).floor().mul(31.7))).sub(0.5).mul(FPV.analog.mul(FPV.noise.mul(0.012).add(0.0015)));
  const uv = mix(screenUV, bent.add(vec2(jitter, 0)), FPV.on);
  // colour split toward the corners: the scene is re-sampled red-out, blue-in
  const ab = uniform(LOOK.grade.aberration);
  const dir = uv.sub(0.5);
  const reach = dir.length().mul(2).pow(2).mul(ab.add(FPV.on.mul(0.004)));
  const split = (o: number) => color.sample(uv.add(dir.normalize().mul(reach.mul(o))));
  let lit: THREE.Node<"vec4"> = vec4(split(1).r, color.sample(uv).g, split(-1).b, 1);
  let reflections: ReturnType<typeof ssr> | null = null;
  if (withSSR) {
    const wet = scenePass.getTextureNode("wet");
    const s = LOOK.ssr;
    reflections = ssr(color, scenePass.getTextureNode("depth"), scenePass.getTextureNode("normal") as unknown as THREE.Node<"vec3">, {
      metalnessNode: wet.x,
      roughnessNode: wet.y,
      camera,
    });
    reflections.resolutionScale = s.scale;
    reflections.maxDistance.value = s.maxDistance;
    reflections.thickness.value = s.thickness;
    reflections.quality.value = s.quality;
    reflections.screenEdgeFade.value = s.edgeFade;
    reflections.intensity.value = s.strength;
    // weighted by the surface's own reflectivity: puddles mirror, damp stone only sheens
    lit = vec4(lit.rgb.add(reflections.rgb.mul(wet.x)), 1);
  }
  const halo = filmGlow();
  const glow = bloom(lit, halo.strength, halo.radius, LOOK.bloom.threshold);
  rp.outputColorTransform = false;
  rp.outputNode = fxaa(grade(renderOutput(lit.add(glow), film)));
  return { pipeline: rp, glow, reflections, scenePass };
}

export function Effects({ loader: withLoader = true }: { loader?: boolean } = {}) {
  const gl = useThree((s) => s.gl) as unknown as THREE.WebGPURenderer;
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const tier = useWorld((s) => s.tier);

  // how the city's light is developed for the screen (look/film.ts)
  const film = useMemo(() => installFilm(gl), [gl]);

  // built lazily per tier: high = with SSR, medium = without
  const city = useMemo(() => {
    const built: Partial<Record<Tier, ReturnType<typeof cityPipeline>>> = {};
    return {
      get(t: Tier) {
        const key = t === "high" ? "high" : "medium";
        return (built[key] ??= cityPipeline(gl, scene, camera, key === "high" && LOOK.ssr.enabled, film));
      },
      draw(t: Tier) {
        if (plain(t)) onFilm(gl, film, () => gl.render(scene, camera));
        else this.get(t).pipeline.render();
      },
      dispose() {
        Object.values(built).forEach((b) => b?.pipeline.dispose());
      },
    };
  }, [gl, scene, camera, film]);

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

  // the social world (social/stage.ts): one pipeline, its bloom wider and stronger (a neon night)
  const social = useMemo(() => {
    const built: { p: ReturnType<typeof cityPipeline> | null } = { p: null };
    return {
      get() {
        if (!built.p) {
          const p = cityPipeline(gl, socialStage.scene, socialStage.camera, false, THREE.NeutralToneMapping);
          p.glow.strength.value = SOCIAL_BLOOM.strength;
          p.glow.radius.value = SOCIAL_BLOOM.radius;
          p.glow.threshold.value = SOCIAL_BLOOM.threshold;
          built.p = p;
        }
        return built.p;
      },
      dispose() {
        built.p?.pipeline.dispose();
      },
    };
  }, [gl]);

  useEffect(() => {
    for (const g of plain(tier) ? [loader.glow] : [city.get(tier).glow, social.get().glow, loader.glow]) g.setResolutionScale(GLOW_SCALE[tier]);
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __low: LOW, __bloom: plain(tier) ? null : city.get(tier).glow });
  }, [city, social, loader, tier]);

  // compile the city for the pass that will draw it (a plain low tier draws to the canvas itself)
  useEffect(() => {
    const compile = () => {
      if (plain(tier)) return gl.compileAsync(scene, camera);
      const { scenePass } = city.get(tier);
      // set as in the pass's own setup(), so the warmed pipelines match the drawn ones
      scenePass.renderTarget.texture.type = gl.getOutputBufferType();
      return scenePass.compileAsync(gl);
    };
    // the social world: compiled in the background once the city is (the loader does not wait
    // for it), from inside its tunnel and round its plaza; until then the portal's old white hold
    // stands in (portal/flight.ts). What its floor's mirror draws (a target of its own) compiles
    // on its first frame, under the white of the way in.
    const warmSocial = async () => {
      const S = socialStage;
      for (let i = 0; i < 200 && !S.built; i++) await new Promise((r) => setTimeout(r, 50));
      const cam = S.camera;
      cam.aspect = gl.domElement.width / Math.max(1, gl.domElement.height);
      cam.updateProjectionMatrix();
      S.scene.updateMatrixWorld();
      const dev = process.env.NODE_ENV !== "production";
      const t0 = performance.now();
      for (const v of SOCIAL_VIEWS) {
        cam.position.set(...v.from);
        cam.up.set(0, 1, 0);
        cam.lookAt(...v.to);
        cam.updateMatrixWorld();
        const done =
          plain(tier)
            ? gl.compileAsync(S.scene, cam)
            : (() => {
                const { scenePass } = social.get();
                scenePass.renderTarget.texture.type = gl.getOutputBufferType();
                return scenePass.compileAsync(gl);
              })();
        await done.catch((e: unknown) => dev && console.warn("social warm: compile", e));
      }
      S.warming = false;
      S.ready = true;
      if (dev) console.info(`social warm: ready in ${Math.round(performance.now() - t0)} ms`);
    };
    // from where the camera is, then from every view a feature will swing it to, one after the
    // other: three.js keeps the state of one compile at a time, and two that overlap trip each other
    const warmCity = async () => {
      await compile();
      await warmFromViews(camera as THREE.PerspectiveCamera, compile);
      // what the street reflects (road/sheen.ts)
      if (roadDeck()) await sheen.warm(gl, tier).catch((e: unknown) => process.env.NODE_ENV !== "production" && console.warn("street warm-up", e));
      // and a few pictures of it out of sight, to start on the level this machine can carry
      await startLevel(gl, (t) => {
        if (roadDeck()) sheen.render(gl, camera as THREE.PerspectiveCamera, t);
        city.draw(t);
      }).catch((e: unknown) => process.env.NODE_ENV !== "production" && console.warn("test drive", e));
      if (!socialStage.ready && !socialStage.warmStarted) {
        socialStage.warmStarted = true;
        void warmSocial().catch((e) => process.env.NODE_ENV !== "production" && console.warn("social warm failed", e));
      }
    };
    // asked again while it runs (React mounts twice in development): the same run answers both
    let running: Promise<void> | null = null;
    cityWarm.run = () =>
      (running ??= warmCity().finally(() => {
        running = null;
      }));
    return () => {
      cityWarm.run = null;
    };
  }, [city, social, gl, scene, camera, tier]);

  useEffect(() => () => city.dispose(), [city]);
  useEffect(() => () => social.dispose(), [social]);
  useEffect(() => () => loader.pipeline.dispose(), [loader]);

  useFrame(() => {
    if (testDrive.on) return;
    // a shader warm-up still in flight (look/warm.ts) leaves its pass's target and extra
    // outputs bound between its steps; every frame starts from the canvas
    gl.setRenderTarget(null);
    gl.setMRT(null);
    const load = useLoad.getState();
    if (socialStage.active && (!withLoader || load.stage === "world")) {
      if (plain(tier)) gl.render(socialStage.scene, socialStage.camera);
      else social.get().pipeline.render();
    } else if (!withLoader || load.stage === "world") {
      city.draw(tier);
    } else if (load.sceneReady) {
      if (plain(tier)) gl.render(loaderStage.scene, loaderStage.camera);
      else loader.pipeline.render();
    }
  }, 1);

  return null;
}
