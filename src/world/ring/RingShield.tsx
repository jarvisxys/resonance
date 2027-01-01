"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  abs, dot, exp, float, positionView, fwidth, max, mix, mod, normalView, positionViewDirection, pow, select, smoothstep, time,
  uv, vec2, vec3,
} from "three/tsl";
import { CIRCUMFERENCE, toWorld } from "./geometry";
import { MeshBuilder } from "./meshBuilder";
import { RING_WALL } from "./RingWall";
import { CELL, WINDOW_FIELD, WindowField } from "./shieldPass";

// The ring's shield on the open window side (the emitter blades in RingWall's "open" window
// hold it): a field from the rim up to the top of the habitat, invisible looking straight out
// at Earth, a faint hex lattice only at grazing angles, with a slow scan rising through it. Where
// something passes it (the drone, the comet, a message to Earth) its cells light: shieldPass.ts.

export const RING_SHIELD = {
  enabled: true,
  /** the plane it sits in (z) and its height (m) */
  z: WINDOW_FIELD.z,
  top: WINDOW_FIELD.top,
  /** line width (in cells; the cell's size: shieldPass.ts) */
  line: 0.03,
  color: "#7fd8ff",
  /** strength straight on (0: invisible) and at grazing angles, and how fast it rises to it */
  face: 0,
  graze: 0.035,
  power: 3,
  /** fades out with distance (m), where the lattice would turn to moire */
  far: [100, 320] as const,
  /** fades out toward the top so it has no hard upper edge */
  fadeTop: 0.55,
  /** a brighter band rising slowly through it (m/s, band height m, strength) */
  scan: { speed: 9, height: 14, gain: 0.5 },
};

const SEGMENTS = 900;

function shieldGeometry() {
  const S = RING_SHIELD;
  const mb = new MeshBuilder();
  const n = new THREE.Vector3(0, 0, -1);
  const step = CIRCUMFERENCE / SEGMENTS;
  for (let i = 0; i < SEGMENTS; i++) {
    const s0 = i * step, s1 = s0 + step;
    // uv in metres: u along the ring, v up
    mb.quad(toWorld(s0, S.z, 0), toWorld(s1, S.z, 0), toWorld(s1, S.z, S.top), toWorld(s0, S.z, S.top), n, [
      s0, 0, s1, 0, s1, S.top, s0, S.top,
    ]);
  }
  return mb.build();
}

function shieldMaterial() {
  const S = RING_SHIELD;
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const p = uv(); // metres
  // hex lattice: nearest of two offset rectangular grids, then the distance to the hex edge
  const q = p.div(CELL);
  const r = vec2(1, 1.7320508);
  const hlf = r.mul(0.5);
  const a = mod(q, r).sub(hlf);
  const b = mod(q.sub(hlf), r).sub(hlf);
  const g = select(dot(a, a).lessThan(dot(b, b)), a, b);
  const ag = abs(g);
  const d = max(dot(ag, vec2(0.5, 0.8660254)), ag.x); // 0 at the centre, 0.5 at the edge
  const edge = float(0.5).sub(d);
  const aa = fwidth(edge);
  const lineMask = float(1).sub(smoothstep(float(S.line), aa.add(S.line), edge));
  // only at grazing angles
  const facing = abs(dot(normalView, positionViewDirection));
  const graze = mix(float(S.face), float(S.graze), pow(float(1).sub(facing), S.power));
  // fade toward the top; a scan band rising through it
  const hN = p.y.div(S.top);
  const fade = float(1).sub(smoothstep(float(S.fadeTop), float(1), hN));
  const scanY = mod(time.mul(S.scan.speed), float(S.top * 1.6));
  const scan = exp(abs(p.y.sub(scanY)).div(S.scan.height).negate()).mul(S.scan.gain);
  const near = smoothstep(float(S.far[1]), float(S.far[0]), positionView.z.negate());
  m.colorNode = vec3(...new THREE.Color(S.color).toArray()).mul(lineMask.mul(graze).mul(fade.add(scan))).mul(near);
  return m;
}

function Shield() {
  const geo = useMemo(() => shieldGeometry(), []);
  const mat = useMemo(() => shieldMaterial(), []);
  const field = useMemo(() => new WindowField(), []);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
      field.dispose();
    },
    [geo, mat, field],
  );
  useFrame((_, dt) => field.frame(Math.min(dt, 0.05)));
  return (
    <>
      <mesh geometry={geo} material={mat} renderOrder={3} frustumCulled={false} />
      <primitive object={field.mesh} />
    </>
  );
}

/** The shield (only with the open window side). */
export function RingShield() {
  return RING_SHIELD.enabled && RING_WALL.enabled && RING_WALL.window === "open" ? <Shield /> : null;
}
