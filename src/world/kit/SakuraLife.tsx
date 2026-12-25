"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { attribute, clamp, float, fract, length, mix, sin, smoothstep, time, uv, vec2, vec3 } from "three/tsl";
import { Butterfly, type Orbit } from "../loader/butterfly";
import { frameAt } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { rng } from "../ring/rng";
import { KIT_PLACED, SAKURA_CROWNS } from "./kit";

// The sakura shop's living parts (idea #29): petals drifting down from the two crowns on a
// slow breeze, and the loader's white butterfly circling the shop. Both live in the shop's
// own frame (kit.ts), so they follow wherever the shop is placed. All petal motion runs on
// the GPU; the butterfly is the loader's class, scaled up for the street.

export const PETALS = {
  count: 520,
  /** petal size (m) */
  size: [0.07, 0.13] as const,
  /** seconds from leaving the crown to landing */
  fall: [9, 16] as const,
  /** the breeze in the shop's frame (m/s): along the street, across */
  wind: [0.45, 0.2] as const,
  /** side-to-side flutter (m) */
  sway: 0.5,
  color: "#ffb8d0",
  /** >0.8 catches a little bloom at night */
  glow: 1.05,
};

export const SAKURA_FLY = {
  /** the butterfly is drawn at loader scale (a 15 cm wingspan), so it is scaled for the street */
  scale: 4,
  /** its loop in the shop's frame (m): in front of the door, between the trees */
  center: [0.5, -5.5] as const,
  rx: 3.6,
  rz: 2.4,
  y: [1.6, 3.4] as const,
  speed: 0.32,
  /** stop updating beyond this distance (m) */
  awake: 140,
};

function shopFrame() {
  const p = KIT_PLACED.find((k) => k.key === "S");
  if (!p) return null;
  const m = frameAt(districtCenter(p.district) + p.ds, p.z, 0);
  if (p.flip) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
  return m;
}

export function SakuraLife({ reducedMotion }: { reducedMotion: boolean }) {
  const frame = useMemo(() => shopFrame(), []);
  if (!frame) return null;
  return (
    <group matrix={frame} matrixAutoUpdate={false}>
      <Petals reducedMotion={reducedMotion} />
      <Flyer still={reducedMotion} />
    </group>
  );
}

function Petals({ reducedMotion }: { reducedMotion: boolean }) {
  const { geo, mat } = useMemo(() => {
    const P = PETALS;
    const n = P.count;
    const spawn = new Float32Array(n * 3);
    const look = new Float32Array(n * 4); // fall time, seed, size, spin rate
    const r = rng(29);
    for (let i = 0; i < n; i++) {
      const cr = SAKURA_CROWNS[i % SAKURA_CROWNS.length];
      // a point inside the crown, biased to its outer, lower half where petals come loose
      let x = 0, y = 0, z = 0;
      do {
        x = r.range(-1, 1); y = r.range(-1, 0.6); z = r.range(-1, 1);
      } while (x * x + y * y + z * z > 1);
      spawn.set([cr.c[0] + x * cr.r[0], cr.c[1] + y * cr.r[1], cr.c[2] + z * cr.r[2]], i * 3);
      look.set([r.range(...P.fall), r.range(0, 1), r.range(...P.size), r.range(1.5, 4.5)], i * 4);
    }
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("uv", quad.getAttribute("uv"));
    g.setAttribute("pspawn", new THREE.InstancedBufferAttribute(spawn, 3));
    g.setAttribute("plook", new THREE.InstancedBufferAttribute(look, 4));
    g.instanceCount = n;
    quad.dispose();

    const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const L = attribute("plook", "vec4");
    const T = L.x, seed = L.y;
    const t = reducedMotion ? float(0) : time;
    const life = fract(t.div(T).add(seed));
    const age = life.mul(T);
    const s0 = attribute("pspawn", "vec3");
    // fall to the ground at a steady pace, carried by the breeze, fluttering side to side
    const flutter = sin(t.mul(1.3).add(seed.mul(31))).mul(PETALS.sway);
    const pos = vec3(
      s0.x.add(age.mul(PETALS.wind[0])).add(flutter),
      s0.y.mul(float(1).sub(life)).add(0.04),
      s0.z.add(age.mul(PETALS.wind[1])).add(sin(t.mul(0.9).add(seed.mul(13))).mul(PETALS.sway * 0.6)),
    );
    m.positionNode = pos;
    // turning over: the petal narrows and brightens as it spins
    const spin = sin(t.mul(L.w).add(seed.mul(50)));
    m.scaleNode = vec2(L.z.mul(spin.abs().mul(0.7).add(0.3)), L.z);
    const d = length(uv().sub(0.5).mul(vec2(1.0, 1.55)));
    const petal = clamp(smoothstep(0.5, 0.36, d), 0, 1);
    const fade = smoothstep(0.0, 0.05, life).mul(smoothstep(1.0, 0.93, life));
    const [cr, cg, cb] = new THREE.Color(PETALS.color).toArray();
    m.colorNode = vec3(cr, cg, cb).mul(mix(float(0.75), float(PETALS.glow), spin.abs()));
    m.opacityNode = petal.mul(fade);
    return { geo: g, mat: m };
  }, [reducedMotion]);

  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );

  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={4} />;
}

function Flyer({ still }: { still: boolean }) {
  const group = useRef<THREE.Group>(null);
  const { fly, proxy, orbit } = useMemo(() => {
    const F = SAKURA_FLY;
    const fly = new Butterfly();
    fly.light.removeFromParent(); // one more real light would cost every lit material in the city
    const k = 1 / F.scale;
    const orbit: Orbit = {
      center: new THREE.Vector3(F.center[0] * k, 0, F.center[1] * k),
      rx: F.rx * k,
      rz: F.rz * k,
      y: [F.y[0] * k, F.y[1] * k],
      speed: F.speed,
    };
    return { fly, proxy: new THREE.PerspectiveCamera(), orbit };
  }, []);

  useEffect(() => () => fly.dispose(), [fly]);

  const inv = useMemo(() => new THREE.Matrix4(), []);
  const camPos = useMemo(() => new THREE.Vector3(), []);
  const here = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, clock }, dt) => {
    const g = group.current;
    if (!g) return;
    g.getWorldPosition(here);
    camera.getWorldPosition(camPos);
    const awake = camPos.distanceTo(here) < SAKURA_FLY.awake;
    g.visible = awake;
    if (!awake) return;
    // the butterfly works in its parent's frame: hand it the camera as seen from there
    inv.copy(g.matrixWorld).invert().multiply(camera.matrixWorld);
    inv.decompose(proxy.position, proxy.quaternion, proxy.scale);
    proxy.updateMatrixWorld();
    fly.update(Math.min(dt, 0.05), clock.elapsedTime, orbit, proxy, still);
  });

  return (
    <group ref={group} scale={SAKURA_FLY.scale}>
      <primitive object={fly.root} />
    </group>
  );
}
