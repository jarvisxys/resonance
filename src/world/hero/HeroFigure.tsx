"use client";

import { useEffect, useMemo } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { withMeshopt } from "../gltf";
import { HoloMeters } from "../holo/HoloMeters";
import { PointCloudHologram } from "../holo/PointCloudHologram";
import { view } from "../input";
import { frameAt } from "../ring/geometry";
import { HERO, HERO_CUE } from "./hero";
import { FIGURE_BASE_Y, FIGURES, METERS, type HeroFigureId } from "./heroFigures";

// The hero: a figure of light on the Docking Hub stage, facing the street, that builds
// itself out of her right hand as the arrival shot swings round to it.

export function HeroFigure({ id, reducedMotion }: { id: HeroFigureId; reducedMotion: boolean }) {
  const { url, style, meters: withMeters } = FIGURES[id];
  const gltf = useLoader(GLTFLoader, url, withMeshopt);
  const holo = useMemo(() => {
    const h = new PointCloudHologram(gltf, { ...style, reducedMotion });
    // on the stage, turned to face the street (the model faces +z; the street is -z)
    h.group.matrixAutoUpdate = false;
    h.group.matrix
      .copy(frameAt(HERO.ds, HERO.z, 0))
      .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
      .multiply(new THREE.Matrix4().makeTranslation(0, FIGURE_BASE_Y, 0));
    return h;
  }, [gltf, style, reducedMotion]);
  const meters = useMemo(() => {
    if (!withMeters) return null;
    const m = new HoloMeters(METERS.width, style.color, 1.6);
    m.mesh.position.set(...METERS.pos);
    m.mesh.rotation.y = METERS.turn;
    return m;
  }, [withMeters, style.color]);
  useEffect(() => {
    if (!meters) return;
    holo.group.add(meters.mesh);
    return () => {
      holo.group.remove(meters.mesh);
      meters.dispose();
    };
  }, [holo, meters]);
  useEffect(() => () => holo.dispose(), [holo]);

  useFrame((_, dt) => {
    if (view.arrival >= HERO.revealAt) {
      if (reducedMotion) holo.built();
      else holo.build(HERO_CUE.clipAt);
    }
    holo.update(Math.min(dt, 1 / 20));
    meters?.update(dt, holo.shown);
  });
  return <primitive object={holo.group} />;
}
