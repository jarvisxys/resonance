"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three/webgpu";
import {
  attribute,
  cameraPosition,
  clamp,
  float,
  length,
  mix,
  mod,
  sin,
  smoothstep,
  time,
  uv,
  vec3,
} from "three/tsl";
import { rng } from "../ring/rng";

// Light motes in the air (phase 3, refs: the drifting embers and dust in the mood videos).
// A few hundred specks live in a box that travels with the camera; each drifts on its own
// slow current and wraps round the box, so the air always has something catching the light
// close by without any CPU work. They fade in from a little in front of the lens and out
// with distance, so none ever pops or fills the screen.

export const MOTES = {
  count: 650,
  /** the box around the camera (m) */
  box: new THREE.Vector3(44, 18, 44),
  size: [0.03, 0.09] as const,
  /** distance band they are visible in (m): fade in, full, fade out */
  near: [0.8, 2.5] as const,
  far: [12, 21] as const,
  brightness: 1.7,
  colors: ["#ffe2b8", "#bfefff", "#ff9ad5"],
  /** share of each colour */
  mix: [0.62, 0.3, 0.08],
};

export function Motes({ reducedMotion }: { reducedMotion: boolean }) {
  const { geo, mat } = useMemo(() => {
    const M = MOTES;
    const n = M.count;
    const base = new Float32Array(n * 3);
    const drift = new Float32Array(n * 3);
    const look = new Float32Array(n * 4); // rgb, seed
    const cols = M.colors.map((c) => new THREE.Color(c));
    const r0 = rng(7);
    const rnd = () => r0.range(0, 1);
    for (let i = 0; i < n; i++) {
      base[i * 3] = rnd() * M.box.x;
      base[i * 3 + 1] = rnd() * M.box.y;
      base[i * 3 + 2] = rnd() * M.box.z;
      // slow currents: mostly sideways, a gentle rise
      drift[i * 3] = (rnd() - 0.5) * 0.5;
      drift[i * 3 + 1] = (rnd() - 0.3) * 0.25;
      drift[i * 3 + 2] = (rnd() - 0.5) * 0.5;
      const r = rnd();
      const c = r < M.mix[0] ? cols[0] : r < M.mix[0] + M.mix[1] ? cols[1] : cols[2];
      look.set([c.r, c.g, c.b, rnd()], i * 4);
    }
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("uv", quad.getAttribute("uv"));
    g.setAttribute("mbase", new THREE.InstancedBufferAttribute(base, 3));
    g.setAttribute("mdrift", new THREE.InstancedBufferAttribute(drift, 3));
    g.setAttribute("mlook", new THREE.InstancedBufferAttribute(look, 4));
    g.instanceCount = n;
    quad.dispose();

    const m = new THREE.SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const box = vec3(M.box.x, M.box.y, M.box.z);
    const lookA = attribute("mlook", "vec4");
    const seed = lookA.w;
    const t = reducedMotion ? float(0) : time;
    // wander: the drift plus a small looping sway, wrapped into the box round the camera
    const sway = vec3(sin(t.mul(0.3).add(seed.mul(40))), sin(t.mul(0.23).add(seed.mul(17))), sin(t.mul(0.27).add(seed.mul(29)))).mul(0.6);
    const p = attribute("mbase", "vec3").add(attribute("mdrift", "vec3").mul(t)).add(sway);
    const rel = mod(p.sub(cameraPosition).add(box.mul(0.5)), box).sub(box.mul(0.5));
    m.positionNode = cameraPosition.add(rel);
    m.scaleNode = mix(float(M.size[0]), float(M.size[1]), seed.mul(seed));

    const d = length(rel);
    const fade = smoothstep(M.near[0], M.near[1], d).mul(smoothstep(M.far[1], M.far[0], d));
    const twinkle = sin(t.mul(seed.mul(3).add(1.2)).add(seed.mul(90))).mul(0.35).add(0.65);
    const dot = clamp(float(1).sub(length(uv().sub(0.5)).mul(2)), 0, 1);
    m.colorNode = lookA.xyz.mul(M.brightness);
    m.opacityNode = dot.mul(dot).mul(fade).mul(twinkle);
    return { geo: g, mat: m };
  }, [reducedMotion]);

  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );

  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={3} />;
}
