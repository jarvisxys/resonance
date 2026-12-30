"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  abs, dot, exp, float, length, normalView, positionViewDirection, positionWorld, pow, sin, time, uv, vertexColor,
} from "three/tsl";
import { RADIUS } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { LANDMARKS } from "./landmarks";
import { mergeByRole, partFrame, partGeometry, type Part, type Role } from "./parts";

// Draws every district's landmark: one merged mesh per material role for all the static
// parts, plus one small group per spinner (orbiting screens, the core's gyroscope).

const ROLES: Role[] = ["ceramic", "dark", "plant", "glass", "glow", "holo"];

/**
 * Night floodlighting: the city around the landmarks is lit by its own windows, so the
 * landmarks glow a little from below, as if washed by uplights, fading with height.
 * base = everywhere, foot = extra at the ground, reach = metres it takes to fade.
 */
const FLOOD = {
  ceramic: { base: 0.07, foot: 0.32, reach: 9 },
  dark: { base: 0.05, foot: 0.25, reach: 7 },
  plant: { base: 0.05, foot: 0.18, reach: 4 },
};

/** The shared materials for role-merged geometry (landmarks, the Loop line). */
export function makeMaterials(reducedMotion: boolean) {
  const solid = (roughness: number, metalness: number, flood: (typeof FLOOD)["ceramic"]) => {
    const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness, metalness });
    const height = float(RADIUS).sub(length(positionWorld.xy)); // metres above the floor
    m.emissiveNode = vertexColor().mul(exp(height.div(-flood.reach)).mul(flood.foot).add(flood.base));
    return m;
  };

  // holograms: brighter at the rim and the base, fading up, with slow scanlines
  const holo = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const facing = abs(dot(normalView, positionViewDirection));
  const rim = pow(float(1).sub(facing), float(2)).mul(0.75).add(0.25);
  const fade = pow(float(1).sub(uv().y), float(1.4));
  const scan = sin(uv().y.mul(260).sub(time.mul(reducedMotion ? 0 : 2.5))).mul(0.18).add(0.82);
  holo.colorNode = vertexColor().mul(rim.mul(fade).mul(scan));

  const mats: Record<Role, THREE.Material> = {
    ceramic: solid(0.42, 0.05, FLOOD.ceramic),
    dark: solid(0.5, 0.55, FLOOD.dark),
    plant: solid(0.9, 0, FLOOD.plant),
    glass: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.08,
      metalness: 0.3,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    holo,
  };
  return mats;
}

function buildStatic() {
  const groups = new Map<Role, THREE.BufferGeometry[]>(ROLES.map((r) => [r, []]));
  const m = new THREE.Matrix4();
  LANDMARKS.forEach((lm, i) => {
    const c = districtCenter(i);
    for (const p of lm.parts) if (!p.hidden) groups.get(p.role)!.push(partGeometry(p, lm.accent, partFrame(c, p, m)));
  });
  return mergeByRole(groups);
}

function buildLocal(parts: Part[], accent: string) {
  const groups = new Map<Role, THREE.BufferGeometry[]>(ROLES.map((r) => [r, []]));
  for (const p of parts) groups.get(p.role)!.push(partGeometry(p, accent, null));
  return mergeByRole(groups);
}

const ORDER: Partial<Record<Role, number>> = { glass: 2, holo: 3 };

export function RoleMeshes({ geos, mats }: { geos: Map<Role, THREE.BufferGeometry>; mats: Record<Role, THREE.Material> }) {
  return (
    <>
      {[...geos].map(([role, g]) => (
        <mesh key={role} geometry={g} material={mats[role]} renderOrder={ORDER[role] ?? 0} />
      ))}
    </>
  );
}

export function LandmarkMeshes({ reducedMotion }: { reducedMotion: boolean }) {
  const mats = useMemo(() => makeMaterials(reducedMotion), [reducedMotion]);
  const statics = useMemo(() => buildStatic(), []);
  const spinners = useMemo(
    () =>
      LANDMARKS.flatMap((lm, i) =>
        (lm.spinners ?? []).map((sp) => ({
          frame: partFrame(districtCenter(i), sp),
          speed: sp.speed,
          geos: buildLocal(sp.parts, lm.accent),
        })),
      ),
    [],
  );
  const turners = useRef<(THREE.Group | null)[]>([]);

  useEffect(
    () => () => {
      statics.forEach((g) => g.dispose());
      spinners.forEach((s) => s.geos.forEach((g) => g.dispose()));
    },
    [statics, spinners],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  useFrame(({ clock }) => {
    if (reducedMotion) return;
    const t = clock.elapsedTime;
    spinners.forEach((sp, k) => {
      const g = turners.current[k];
      if (g) g.rotation.y = t * sp.speed;
    });
  });

  return (
    <group>
      <RoleMeshes geos={statics} mats={mats} />
      {spinners.map((sp, k) => (
        <group key={k} matrix={sp.frame} matrixAutoUpdate={false}>
          <group
            ref={(g) => {
              turners.current[k] = g;
            }}
          >
            <RoleMeshes geos={sp.geos} mats={mats} />
          </group>
        </group>
      ))}
    </group>
  );
}
