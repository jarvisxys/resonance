"use client";

import { use, useEffect, useMemo } from "react";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { CIRCUMFERENCE, HALF_WIDTH, STREET, WINDOW_EDGE, toWorld, upAt } from "./geometry";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { floorCut } from "../maglev/structure";
import { MeshBuilder } from "./meshBuilder";
import { FACADE_TILE_H, FACADE_TILE_W, FLOOR_TILE, loadCityTextures } from "./textures";
import { districtCenter, getLayout } from "./layout";
import { HAND } from "../assembly/hand/config";
import { FLOOR_LOOK, makeFloorMaterial } from "../look/floor";
import { ROAD, roadDeck } from "../road/config";
import { makeDeck, prepDeck } from "../road/deck";
import { RoadSheen } from "../road/RoadSheen";
import { RING_WALL } from "./RingWall";
import { SKIP_LAYER, mirrorOn, mirrorState } from "../look/mirror";
import { useWorld } from "../store";

const SEGMENTS = 900; // ~2.2 m per segment along the ring

/** A band running all the way round the ring, between two (z, h) edges. */
function band(
  a: { z: number; h: number },
  b: { z: number; h: number },
  uvOf: (s: number, edge: 0 | 1) => [number, number],
  normalOf: (s: number) => THREE.Vector3,
  from = 0,
  to = CIRCUMFERENCE,
) {
  const mb = new MeshBuilder();
  const n = Math.max(1, Math.round(((to - from) / CIRCUMFERENCE) * SEGMENTS));
  const step = (to - from) / n;
  for (let i = 0; i < n; i++) {
    const s0 = from + i * step;
    const s1 = s0 + step;
    const n = normalOf(s0 + step / 2);
    const [ua0, va0] = uvOf(s0, 0);
    const [ua1, va1] = uvOf(s1, 0);
    const [ub1, vb1] = uvOf(s1, 1);
    const [ub0, vb0] = uvOf(s0, 1);
    mb.quad(toWorld(s0, a.z, a.h), toWorld(s1, a.z, a.h), toWorld(s1, b.z, b.h), toWorld(s0, b.z, b.h), n, [
      ua0, va0, ua1, va1, ub1, vb1, ub0, vb0,
    ]);
  }
  return mb.build();
}

/** The main floor from z = a to z = b, open where the giant hand stands in its hatch (assembly/hand): an
 *  octagon whose edge lies under the hatch's steel frame. Every strip has the same seams along the ring,
 *  so nothing gapes between them. */
function floorRound(a: number, b: number, uvOf: (s: number, z: number) => [number, number]) {
  const O = HAND.opening;
  const c = districtCenter(HAND.district) + HAND.ds;
  // the opening in ring coordinates (the model's x runs the other way), a little larger than its frame's inside
  const s = [c - O.x[1] - O.under, c - O.x[0] + O.under];
  const z = [HAND.z + O.y[0] - O.under, HAND.z + O.y[1] + O.under];
  const cut = O.corner;
  const at = Array.from({ length: SEGMENTS + 1 }, (_, i) => (i * CIRCUMFERENCE) / SEGMENTS);
  const seams = [...at, s[0], s[0] + cut, s[1] - cut, s[1]].sort((p, q) => p - q);
  const mb = new MeshBuilder();
  const quad = (s0: number, s1: number, z0: number, z1: number) =>
    mb.quad(toWorld(s0, z0, 0), toWorld(s1, z0, 0), toWorld(s1, z1, 0), toWorld(s0, z1, 0), upAt((s0 + s1) / 2), [
      ...uvOf(s0, z0), ...uvOf(s1, z0), ...uvOf(s1, z1), ...uvOf(s0, z1),
    ]);
  for (let i = 1; i < seams.length; i++) {
    const [s0, s1] = [seams[i - 1], seams[i]];
    if (s1 - s0 < 1e-6) continue;
    quad(s0, s1, a, z[1]);
    quad(s0, s1, z[0], b);
    if (s1 <= s[0] + 1e-6 || s0 >= s[1] - 1e-6) quad(s0, s1, z[1], z[0]);
    else {
      // beside the opening's cut corners
      const k0 = cut - Math.min(cut, s0 - s[0], s[1] - s0);
      const k1 = cut - Math.min(cut, s1 - s[0], s[1] - s1);
      if (k0 > 1e-6 || k1 > 1e-6)
        for (const [e, d] of [[z[1], -1], [z[0], 1]]) {
          const [p0, p1] = d < 0 ? [e, e + d * k0] : [e + d * k0, e];
          const [q0, q1] = d < 0 ? [e, e + d * k1] : [e + d * k1, e];
          mb.quad(toWorld(s0, p0, 0), toWorld(s1, q0, 0), toWorld(s1, q1, 0), toWorld(s0, p1, 0), upAt((s0 + s1) / 2), [
            ...uvOf(s0, p0), ...uvOf(s1, q0), ...uvOf(s1, q1), ...uvOf(s0, p1),
          ]);
        }
    }
  }
  return mb.build();
}

const across = new THREE.Vector3(0, 0, 1);

export function Surface() {
  const tex = use(loadCityTextures());

  const geos = useMemo(() => {
    // Floor: viewed from above (toward the axis), so the quad runs +s then -z... wound to face up.
    // The Loop line's trench route opens the floor along the window edge (maglev/routeTrench.ts):
    // the main floor stops at its station halls, and the strip beyond is laid only between them.
    const cut = floorCut();
    const floorUv = (zA: number, zB: number) => (s: number, e: 0 | 1): [number, number] => [s / FLOOR_TILE, (e ? zB : zA) / FLOOR_TILE];
    const up = (s: number) => upAt(s);
    const floorEnd = cut ? cut.halls[0].z : WINDOW_EDGE;
    const pieces = [floorRound(HALF_WIDTH, floorEnd, (s, z) => [s / FLOOR_TILE, z / FLOOR_TILE])];
    if (cut) {
      let at = 0;
      const gaps = [...cut.halls.map((x) => x.span), [CIRCUMFERENCE, CIRCUMFERENCE] as const];
      for (const [g0, g1] of gaps) {
        if (g0 > at) pieces.push(band({ z: floorEnd, h: 0 }, { z: cut.inner, h: 0 }, floorUv(floorEnd, cut.inner), up, at, g0));
        at = g1;
      }
    }
    const floor = pieces.length === 1 ? pieces[0] : mergeGeometries(pieces, false)!;
    const strip = (z: number, w: number) =>
      band({ z: z + w / 2, h: 0.03 }, { z: z - w / 2, h: 0.03 }, () => [0, 0], (s) => upAt(s));
    // with the glass road the edges are light channels under the glass (look/roadEnergy.ts)
    const streetEdges = FLOOR_LOOK.glass ? [] : [strip(STREET, 0.22), strip(-STREET, 0.22)];
    // the Blender ring module (RingWall.tsx) brings its own window sill and rail
    const windowRail = RING_WALL.enabled ? [] : cut ? [railLine(WINDOW_EDGE + 0.1, 1.15)] : [strip(WINDOW_EDGE + 0.4, 0.3), railLine(WINDOW_EDGE + 0.1, 1.15)];
    // Habitat wall on the +z side, facing the street (-z).
    // Edge order top -> bottom so the winding faces -z (u = +s, v = down).
    const wall = band(
      { z: HALF_WIDTH, h: 120 },
      { z: HALF_WIDTH, h: 0 },
      (s, e) => [s / FACADE_TILE_W, (e ? 0 : 120) / FACADE_TILE_H],
      () => across.clone().negate(),
    );
    return { floor, streetEdges, windowRail, wall };
  }, []);

  // the first floor (look/floor.ts), kept to compare; the street is the satin deck now (road/)
  const floor = useMemo(() => (roadDeck() ? null : makeFloorMaterial(tex, getLayout())), [tex]);
  useEffect(() => () => floor?.dispose(), [floor]);

  // the mirror floor on the tiers that draw it (look/mirror.ts): its plane follows the camera
  const tier = useWorld((s) => s.tier);
  const mirror = mirrorOn(tier);
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    camera.layers.enable(SKIP_LAYER);
  }, [camera]);
  useEffect(() => {
    mirrorState.active = mirror;
    return () => {
      mirrorState.active = false;
    };
  }, [mirror]);
  useFrame((state) => {
    if (mirror) floor?.mirror.place(state.camera, tier);
  });

  const mats = useMemo(
    () => ({
      cyanLine: new THREE.MeshBasicMaterial({
        color: new THREE.Color(colors.ionCyan).multiplyScalar(2.4),
        side: THREE.DoubleSide,
      }),
      wall: new THREE.MeshLambertMaterial({
        map: tex.facades[1].map,
        emissiveMap: tex.facades[1].emissive,
        emissive: new THREE.Color(1, 1, 1),
        emissiveIntensity: 1.6,
      }),
    }),
    [tex],
  );

  useEffect(
    () => () => {
      geos.floor.dispose();
      geos.wall.dispose();
      [...geos.streetEdges, ...geos.windowRail].forEach((g) => g.dispose());
    },
    [geos],
  );

  return (
    <group>
      {floor ? <mesh geometry={geos.floor} material={mirror ? floor.mirrorMaterial : floor.material} /> : <Deck geometry={geos.floor} />}
      {!RING_WALL.enabled && <mesh geometry={geos.wall} material={mats.wall} />}
      {[...geos.streetEdges, ...geos.windowRail].map((g, i) => (
        <mesh key={i} geometry={g} material={mats.cyanLine} />
      ))}
    </group>
  );
}

/** The satin deck (road/), and the reflection drawn for it each frame. */
function Deck({ geometry }: { geometry: THREE.BufferGeometry }) {
  const [light, wear] = useLoader(THREE.TextureLoader, [ROAD.light.url, ROAD.light.wear]);
  const material = useMemo(() => makeDeck(prepDeck(light, wear)), [light, wear]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <>
      <mesh geometry={geometry} material={material} />
      <RoadSheen />
    </>
  );
}

/** A thin vertical-ish light line at height h along the window edge. */
function railLine(z: number, h: number) {
  return band({ z, h: h - 0.06 }, { z, h: h + 0.06 }, () => [0, 0], () => across.clone());
}
