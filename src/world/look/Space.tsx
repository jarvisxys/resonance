"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  Fn,
  cameraPosition,
  dot,
  exp,
  float,
  floor,
  fwidth,
  hash,
  max,
  mix,
  mx_fractal_noise_float,
  normalWorld,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  reflect,
  sin,
  smoothstep,
  texture,
  time,
  uniform,
  vec3,
} from "three/tsl";
import { STRIKES, STRIKE_LOOK } from "../comet/strike";
import { answerLight, globe, spinGlobe } from "./earth";

// Space beyond the ring's open side (phase 3): the reason the city is in orbit.
//   sky    one dome that rides with the camera, drawn on the GPU: three layers of stars
//          (a few bright, many faint, some twinkling), a faint Milky Way with dust lanes,
//          and the sun as a white-hot disc the bloom turns into glare
//   Earth  hangs on the ring's axis beyond the window side, so it looks the same from every
//          district: lit from the side, its night half glows with city lights under
//          drifting clouds, the oceans catch the sun, a thin blue atmosphere rims it.
//          Textures stream in after the city (Solar System Scope, CC BY 4.0, NASA data).

export const SPACE = {
  /** direction toward the sun (world), also used for Earth's lighting */
  sun: new THREE.Vector3(0.95, 0.22, -0.18).normalize(),
  dome: 2450,
  earth: {
    centre: new THREE.Vector3(0, 0, -1900),
    radius: 800,
    /** axial tilt (rad) and spin (rad/s) */
    tilt: 0.41,
    spin: 0.0035,
    lights: "#ff9d4a",
    lightsCore: "#fff0d0",
    /** night-light map range kept (below the first value is dark) and brightness */
    lightsCut: [0.1, 0.8] as const,
    lightsGain: 2.1,
    /** faint reflected light on the night half, so it reads as a body, not a hole */
    earthshine: 0.045,
    rim: "#5aa7ff",
  },
  stars: { brightness: 1.25 },
  milkyWay: { strength: 0.11, normal: new THREE.Vector3(0.35, 0.86, 0.37).normalize() },
};

const v3 = (v: THREE.Vector3) => vec3(v.x, v.y, v.z);

/** The comet's strikes on Earth (comet/strike.ts): on the surface, or in the air above it. */
function strikeLight(cloud: THREE.Node<"float"> | null) {
  const K = STRIKE_LOOK;
  let sum: THREE.Node<"vec3"> = vec3(0, 0, 0);
  for (const S of STRIKES) {
    const a = S.age;
    const on = a.greaterThanEqual(0).select(float(1), float(0));
    const d = positionWorld.sub(S.pos).length();
    const flash = exp(a.mul(-1.1)).mul(float(1).sub(exp(a.mul(-14))));
    if (cloud) {
      // the hot core, a wide glow the clouds catch, a shockwave running round the sphere
      const core = exp(d.div(K.core).pow(2).negate()).mul(flash).mul(3.2);
      const wide = exp(d.div(K.wide).negate()).mul(exp(a.div(-K.glow))).mul(cloud.mul(0.9).add(0.35)).mul(0.5);
      const R = float(K.ring).mul(float(1).sub(exp(a.mul(-K.ringSlow))));
      const ring = exp(d.sub(R).div(K.ringWidth).pow(2).negate())
        .mul(exp(a.mul(-0.45)))
        .mul(smoothstep(0, 0.25, a))
        .mul(cloud.mul(0.8).add(0.4))
        .mul(0.9);
      sum = sum.add(S.color.mul(core.add(wide).add(ring)).mul(on));
    } else {
      const air = exp(d.div(K.air).pow(2).negate()).mul(flash).mul(1.6)
        .add(exp(d.div(K.air * 1.8).negate()).mul(exp(a.mul(-0.3))).mul(0.25));
      sum = sum.add(S.color.mul(air).mul(on));
    }
  }
  return sum;
}
const c3 = (hex: string) => vec3(...new THREE.Color(hex).toArray());

/** One star layer on the direction sphere: cells of 1/n, one candidate star per cell. */
function starLayer(dir: THREE.Node<"vec3">, n: number, keep: THREE.Node<"float">, size: number, seed: number) {
  const p = dir.mul(n);
  const cell = floor(p);
  // hash() takes an unsigned seed: cells run from -n to n, so shift them positive first
  // (a negative seed clamps to 0 and every such cell gets the same star: a visible lattice),
  // then mix the three axes in unsigned arithmetic, which wraps instead of losing precision
  const u = (c: THREE.Node<"float">) => c.add(n + 1).toUint();
  const key = u(cell.x).mul(73856093).bitXor(u(cell.y).mul(19349663)).bitXor(u(cell.z).mul(83492791));
  const h = (k: number) => hash(key.add(seed * 16 + k));
  const star = cell.add(vec3(h(1), h(2), h(3)).mul(0.8).add(0.1));
  const d = p.sub(star).length();
  const aa = fwidth(d).max(1e-4);
  const present = h(4).lessThan(keep).select(1, 0);
  const core = smoothstep(aa.add(size), float(size).sub(aa.mul(0.5)), d);
  const twinkle = sin(time.mul(h(5).mul(2.5).add(0.6)).add(h(6).mul(6.283))).mul(0.25).add(0.8);
  const tint = mix(c3("#ffe2c2"), c3("#d8e6ff"), h(7));
  return tint.mul(core.mul(present).mul(twinkle).mul(h(8).mul(0.7).add(0.3)));
}

function skyMaterial() {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  m.colorNode = Fn(() => {
    const dir = normalize(positionLocal);
    // Milky Way: a soft band round a tilted great circle, broken by dark dust lanes
    const lat = dot(dir, v3(SPACE.milkyWay.normal));
    const band = exp(lat.div(0.2).pow(2).negate());
    const clouds = mx_fractal_noise_float(dir.mul(3.2), 4, 2.0, 0.55).mul(0.5).add(0.5);
    const dust = smoothstep(0.45, 0.75, mx_fractal_noise_float(dir.mul(7.5).add(4.2), 3, 2.0, 0.5).mul(0.5).add(0.5));
    const mw = band
      .mul(clouds)
      .mul(dust.mul(0.75).oneMinus())
      .mul(SPACE.milkyWay.strength);
    const mwColor = mix(c3("#1d2a52"), c3("#a9b4d8"), clouds.mul(band));
    // stars: denser inside the band
    const dense = band.mul(2).add(1);
    const stars = starLayer(dir, 70, float(0.03), 0.045, 1)
      .mul(2.4)
      .add(starLayer(dir, 160, float(0.025).mul(dense), 0.05, 17))
      .add(starLayer(dir, 340, float(0.011).mul(dense), 0.06, 41).mul(0.5))
      .mul(SPACE.stars.brightness);
    // the sun: a hot disc and a tight glow; bloom does the rest
    const s = max(dot(dir, v3(SPACE.sun)), 0);
    const sun = smoothstep(0.99997, 0.99999, s).mul(40).add(pow(s, 2400).mul(2.5)).add(pow(s, 220).mul(0.05));
    const deep = c3("#020308");
    return deep.add(mwColor.mul(mw)).add(stars).add(c3("#fff2dc").mul(sun));
  })();
  return m;
}

function earthMaterial(day: THREE.Texture, data: THREE.Texture, ready: THREE.UniformNode<"float", number>) {
  const E = SPACE.earth;
  const m = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true });
  m.colorNode = Fn(() => {
    const n = normalize(normalWorld);
    const V = normalize(cameraPosition.sub(positionWorld));
    const L = v3(SPACE.sun);
    const ndl = dot(n, L);
    const dayC = texture(day).rgb;
    const d = texture(data);
    const lightsMask = d.r;
    const cloud = d.g;
    const ocean = d.b;
    const lit = smoothstep(-0.12, 0.35, ndl);
    // day: surface under clouds, a sun glint on the water
    const ground = mix(dayC.mul(0.9), vec3(1), cloud.mul(0.85));
    const glint = pow(max(dot(reflect(L.negate(), n), V), 0), 60).mul(ocean).mul(cloud.oneMinus()).mul(1.6);
    const dayPart = ground.mul(lit).add(glint.mul(lit));
    // night: city lights, dimmed where clouds cover them
    const night = smoothstep(0.12, -0.2, ndl);
    // the faint low end of the map is suburbs and compression noise: cut it, so only the
    // real clusters burn, warm at the edges and near white in the cores
    const city = smoothstep(E.lightsCut[0], E.lightsCut[1], lightsMask);
    const lights = mix(c3(E.lights), c3(E.lightsCore), city.mul(city))
      .mul(pow(city, 1.5))
      .mul(cloud.mul(0.8).oneMinus())
      .mul(night)
      .mul(E.lightsGain);
    // a thin atmosphere: blue at the limb, stronger toward the sunlit side
    const fres = pow(float(1).sub(max(dot(n, V), 0)), 3.5);
    const rim = c3(E.rim).mul(fres).mul(smoothstep(-0.45, 0.5, ndl).mul(0.9).add(0.1)).mul(1.4);
    const shine = dayC.mul(c3("#7f9ccc")).mul(night).mul(E.earthshine);
    return dayPart.add(lights).add(shine).add(rim).add(strikeLight(cloud)).add(answerLight(cloud, dayC, city));
  })();
  m.opacityNode = ready;
  return m;
}

/** The atmosphere's outer halo, a shell slightly larger than Earth. */
function haloMaterial(ready: THREE.UniformNode<"float", number>) {
  const m = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  m.colorNode = Fn(() => {
    const n = normalize(normalWorld).negate();
    const V = normalize(cameraPosition.sub(positionWorld));
    const edge = pow(max(dot(n, V), 0), 6).mul(0.9);
    const side = smoothstep(-0.5, 0.6, dot(n, v3(SPACE.sun))).mul(0.85).add(0.15);
    return c3(SPACE.earth.rim).mul(edge).mul(side).add(strikeLight(null).mul(edge.mul(0.8).add(0.2))).mul(ready);
  })();
  return m;
}

export function Space() {
  const dome = useRef<THREE.Mesh>(null);
  const earth = useRef<THREE.Mesh>(null);
  const sky = useMemo(() => skyMaterial(), []);
  const geo = useMemo(
    () => ({ dome: new THREE.SphereGeometry(SPACE.dome, 48, 24), earth: new THREE.SphereGeometry(1, 128, 64) }),
    [],
  );

  // Earth's textures stream in after the city is up; it fades in when they arrive
  const textures = useMemo(() => {
    const ready = uniform(0);
    const loader = new THREE.TextureLoader();
    const day = loader.load("/textures/earth-day.webp");
    const data = loader.load("/textures/earth-data.webp", () => (ready.value = 0.0001));
    day.colorSpace = THREE.SRGBColorSpace;
    for (const t of [day, data]) {
      t.anisotropy = 8;
    }
    return { day, data, ready };
  }, []);
  const mats = useMemo(
    () => ({ earth: earthMaterial(textures.day, textures.data, textures.ready), halo: haloMaterial(textures.ready) }),
    [textures],
  );

  useEffect(
    () => () => {
      sky.dispose();
      mats.earth.dispose();
      mats.halo.dispose();
      textures.day.dispose();
      textures.data.dispose();
      geo.dome.dispose();
      geo.earth.dispose();
    },
    [sky, mats, textures, geo],
  );

  const fade = useRef(textures);
  useFrame((state, dt) => {
    if (dome.current) dome.current.position.copy(state.camera.position);
    const r = fade.current.ready;
    if (r.value > 0 && r.value < 1) r.value = Math.min(1, r.value + dt / 2.5);
    globe.mesh = earth.current;
    spinGlobe(SPACE.earth.spin, Math.min(dt, 0.1));
  });

  const E = SPACE.earth;
  return (
    <group>
      {/* drawn after the opaque city with the depth test on, so only the sky that shows is shaded */}
      <mesh ref={dome} geometry={geo.dome} material={sky} renderOrder={10} frustumCulled={false} />
      <group position={E.centre} rotation={[0.25, 0, E.tilt]}>
        <mesh ref={earth} geometry={geo.earth} material={mats.earth} scale={E.radius} rotation={[0, 2.2, 0]} />
        <mesh geometry={geo.earth} material={mats.halo} scale={E.radius * 1.045} />
      </group>
    </group>
  );
}
