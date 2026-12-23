"use client";

import { use, useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { abs, exp, float, length, max, positionWorld, uniform, vertexColor } from "three/tsl";
import { colors } from "@/styles/tokens";
import { beat } from "../audio/beat";
import { cityEnv } from "../bot/BotModel";
import { RoleMeshes, makeMaterials } from "../districts/LandmarkMeshes";
import { stepTour } from "../districts/tour";
import { RADIUS, frameAt } from "../ring/geometry";
import { MeshBuilder } from "../ring/meshBuilder";
import { atlasUV, loadCityTextures } from "../ring/textures";
import { ClockBoards } from "./clockBoard";
import { LineMaps } from "./lineMap";
import { carryRiders } from "./decks";
import { F } from "./kit";
import { ROUTE, stationS, stepTrains } from "./line";
import { ScreenDoors } from "./ScreenDoors";
import { boards, buildStructure, type Board } from "./structure";
import { trenchBass } from "./routeTrench";
import { wallBass } from "./routeWall";
import { Train } from "./Train";

// The Loop line in the world: the route's track and stations, their boards, the
// platform screen doors, and the trains. The strip that carries the train glows with
// the bass (PDF section 09: "bass glows the maglev rail"); until the music engine
// exists it follows the placeholder groove.

/** Bass glow: resting level and how much the low band adds. */
const BASS = { rest: 0.55, swing: 1.9 };
/**
 * The city floodlights the landmarks from the ground up (LandmarkMeshes.tsx). The line
 * is also lit around its own deck, high on the wall or down in the trench, so its
 * stations read as lit galleries rather than dark shapes.
 */
const FLOOD = {
  ceramic: { base: 0.07, foot: 0.32, reach: 9, deck: 0.24, deckReach: 4.5 },
  dark: { base: 0.05, foot: 0.25, reach: 7, deck: 0.2, deckReach: 4 },
};

function makeLineMaterials(reducedMotion: boolean) {
  const mats = makeMaterials(reducedMotion);
  const solid = (roughness: number, metalness: number, f: (typeof FLOOD)["ceramic"]) => {
    const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness, metalness });
    const height = float(RADIUS).sub(length(positionWorld.xy));
    const ground = exp(height.div(-f.reach)).mul(f.foot);
    const deck = exp(abs(height.sub(F)).div(-f.deckReach)).mul(f.deck);
    m.emissiveNode = vertexColor().mul(max(ground, deck).add(f.base));
    return m;
  };
  mats.ceramic.dispose();
  mats.dark.dispose();
  mats.glass.dispose();
  mats.ceramic = solid(0.36, 0.05, FLOOD.ceramic);
  mats.dark = solid(0.45, 0.6, FLOOD.dark);
  mats.glass = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.05,
    metalness: 0.55,
    envMap: cityEnv(),
    envMapIntensity: 1.2,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  return mats;
}

type UV = { u0: number; u1: number; v0: number; v1: number };

/** Board faces: one quad each, facing `face` across the ring, text reading the right way. */
function buildBoards(list: Board[], uvOf: (b: Board) => UV) {
  const mb = new MeshBuilder();
  const v = () => new THREE.Vector3();
  for (const b of list) {
    const m = frameAt(stationS(b.i) + b.ds, b.z, b.h);
    const X = v().setFromMatrixColumn(m, 0);
    const Y = v().setFromMatrixColumn(m, 1);
    const Z = v().setFromMatrixColumn(m, 2);
    const O = v().setFromMatrixColumn(m, 3);
    const { u0, u1, v0, v1 } = uvOf(b);
    const u = X.clone().multiplyScalar(b.face);
    const n = Z.clone().multiplyScalar(b.face);
    const c = (cu: number, cv: number) =>
      O.clone()
        .addScaledVector(n, 0.02)
        .addScaledVector(u, (cu * b.w) / 2)
        .addScaledVector(Y, (cv * b.hgt) / 2);
    mb.quad(c(-1, -1), c(1, -1), c(1, 1), c(-1, 1), n, [u0, v0, u1, v0, u1, v1, u0, v1]);
  }
  return mb.build();
}

/** The bass glow: a uniform the frame loop sets, wrapped so the loop never writes to memoised objects. */
class BassGlow {
  readonly material = new THREE.MeshBasicNodeMaterial();
  readonly geos = ROUTE === "wall" ? [wallBass()] : trenchBass();
  private level = uniform(BASS.rest);
  constructor() {
    this.material.colorNode = uniform(new THREE.Color(colors.ionCyan)).mul(this.level);
  }
  set(x: number) {
    this.level.value = x;
  }
  dispose() {
    this.material.dispose();
    this.geos.forEach((g) => g.dispose());
  }
}

export function Maglev({ reducedMotion }: { reducedMotion: boolean }) {
  const tex = use(loadCityTextures());
  const statics = useMemo(() => buildStructure(), []);
  const mats = useMemo(() => makeLineMaterials(reducedMotion), [reducedMotion]);
  const bass = useMemo(() => new BassGlow(), []);
  const clocks = useMemo(() => new ClockBoards(), []);
  const maps = useMemo(() => new LineMaps(boards().filter((b) => b.kind === "map")), []);
  const faces = useMemo(() => {
    const all = boards();
    return {
      map: buildBoards(
        all.filter((b) => b.kind === "map"),
        (b) => maps.uv(b.i),
      ),
      mapMat: new THREE.MeshBasicMaterial({ map: maps.texture, color: new THREE.Color().setScalar(1.3) }),
      district: buildBoards(
        all.filter((b) => b.kind === "district"),
        (b) => atlasUV(b.i),
      ),
      clock: buildBoards(
        all.filter((b) => b.kind === "clock"),
        (b) => clocks.uv(b.i),
      ),
      districtMat: new THREE.MeshBasicMaterial({ map: tex.signs, color: new THREE.Color().setScalar(1.35) }),
      clockMat: new THREE.MeshBasicMaterial({ map: clocks.texture, color: new THREE.Color().setScalar(1.25) }),
    };
  }, [tex, clocks, maps]);

  useEffect(() => () => statics.forEach((g) => g.dispose()), [statics]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  useEffect(() => () => bass.dispose(), [bass]);
  useEffect(() => () => clocks.dispose(), [clocks]);
  useEffect(() => () => maps.dispose(), [maps]);
  useEffect(
    () => () => {
      faces.district.dispose();
      faces.clock.dispose();
      faces.districtMat.dispose();
      faces.clockMat.dispose();
      faces.map.dispose();
      faces.mapMat.dispose();
    },
    [faces],
  );

  // before the camera (priority -1): trains move, riders are carried with them, then the
  // guided ride places Lyra, so a camera riding along sees this frame's train
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 1 / 20);
    stepTrains(reducedMotion);
    carryRiders();
    stepTour(dt);
  }, -2);
  useFrame(() => {
    bass.set(BASS.rest + BASS.swing * (reducedMotion ? 0.3 : beat.low * beat.low));
    clocks.update();
    maps.update();
  });

  return (
    <group>
      <RoleMeshes geos={statics} mats={mats} />
      {bass.geos.map((g, k) => (
        <mesh key={k} geometry={g} material={bass.material} />
      ))}
      <mesh geometry={faces.district} material={faces.districtMat} />
      <mesh geometry={faces.clock} material={faces.clockMat} />
      <mesh geometry={faces.map} material={faces.mapMat} />
      <primitive object={maps.dots} />
      <ScreenDoors />
      <Train reducedMotion={reducedMotion} />
    </group>
  );
}
