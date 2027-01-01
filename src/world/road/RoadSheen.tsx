"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { attribute } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { useLoad } from "../load";
import { probeView } from "../probe/physics";
import { RADIUS } from "../ring/geometry";
import { socialStage } from "../social/stage";
import { useWorld } from "../store";
import { ROAD, roadDeck } from "./config";
import { flipAt, hungMaterial, sheen } from "./sheen";

// Draws the street's reflection every frame, after the cameras have moved and before the city is
// drawn (Effects.tsx, priority 1).

/** Lyra's wheel, body and head as plain blocks: size and middle from her own origin (m; x ahead, y up,
 *  z to her side), and the colour each shows under the city's light */
const LYRA = [
  { size: [0.4, 0.4, 0.1], at: [0, -0.415, 0], color: [0.05, 0.16, 0.19], round: true },
  { size: [0.33, 0.42, 0.41], at: [0, -0.03, 0], color: [0.42, 0.38, 0.44], round: false },
  { size: [0.4, 0.31, 0.56], at: [0, 0.39, 0], color: [0.46, 0.42, 0.46], round: false },
] as const;

function lyraBlocks() {
  const parts = LYRA.map((b) => {
    const g = b.round ? new THREE.CylinderGeometry(0.5, 0.5, 1, 20).rotateX(Math.PI / 2) : new THREE.BoxGeometry(1, 1, 1);
    g.scale(b.size[0], b.size[1], b.size[2]).translate(b.at[0], b.at[1], b.at[2]);
    const n = g.getAttribute("position").count;
    g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => b.color).flat(), 3));
    return g;
  });
  const all = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return all;
}

/** Lyra under the floor, as those blocks: on a satin floor that is all one sees of her, and she hides
 *  the streaks of light behind her */
class LyraHung {
  private geo = lyraBlocks();
  private mat = hungMaterial(attribute("color", "vec3") as unknown as THREE.Node<"vec3">);
  private mesh = new THREE.Mesh(this.geo, this.mat);
  private down: () => void;

  constructor() {
    this.mesh.matrixAutoUpdate = false;
    flipAt(0, this.mesh.matrix); // turned over from the start (her shader is built before she is placed)
    this.down = sheen.city.keep(this.mesh);
  }

  /** follows her, turned over in the piece of the ring she stands on */
  follow(root: THREE.Object3D | null) {
    this.mesh.visible = !!root?.visible;
    if (!root) return;
    const e = root.matrixWorld.elements;
    flipAt(Math.atan2(e[12], -e[13]) * RADIUS, this.mesh.matrix).multiply(root.matrixWorld);
    this.mesh.matrixWorldNeedsUpdate = true;
  }

  dispose() {
    this.down();
    this.geo.dispose();
    this.mat.dispose();
  }
}

export function RoadSheen() {
  const lyra = useRef<LyraHung | null>(null);
  useEffect(() => {
    if (!roadDeck()) return;
    const l = (lyra.current = new LyraHung());
    return () => {
      l.dispose();
      lyra.current = null;
    };
  }, []);

  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __sheen: sheen, __road: ROAD, __lyra: probeView, __gl: gl });
  }, [gl]);

  useFrame((state) => {
    if (!roadDeck() || socialStage.active || useLoad.getState().stage !== "world") return;
    lyra.current?.follow(probeView.root);
    sheen.render(state.gl as unknown as THREE.WebGPURenderer, state.camera as THREE.PerspectiveCamera, useWorld.getState().tier);
  }, 0.5);
  return null;
}
