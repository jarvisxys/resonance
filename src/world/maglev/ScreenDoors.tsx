"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { frameAt } from "../ring/geometry";
import { cityEnv } from "../bot/BotModel";
import { STATIONS, TRAIN_DOORS, stationS, trainAt } from "./line";
import { C, F, LEAF, SCREEN } from "./kit";

// The platform screen doors' sliding leaves: two per train door at every station,
// opening with the train's own doors. Instanced, so all of them are two draw calls.

const LEAVES = STATIONS * TRAIN_DOORS.length * 2;
/** Leaves run on the platform side of the fixed glass, so they slide behind it. */
const Z = SCREEN.z + 0.07;

function leafGeometries() {
  const w = LEAF - 0.03;
  const glass = new THREE.BoxGeometry(w, SCREEN.h - 0.12, 0.025);
  glass.translate(0, 0.06 + (SCREEN.h - 0.12) / 2, 0);
  // frame: a dark foot rail, and a thin light down both edges
  const paint = (g: THREE.BufferGeometry, hex: string, k: number) => {
    const c = new THREE.Color(hex).multiplyScalar(k);
    const n = g.attributes.position.count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.Float32BufferAttribute(a, 3));
    return g;
  };
  const foot = paint(new THREE.BoxGeometry(w, 0.1, 0.05).translate(0, 0.05, 0), C.panel, 1);
  const top = paint(new THREE.BoxGeometry(w, 0.04, 0.05).translate(0, SCREEN.h - 0.02, 0), C.panel, 1);
  const edges = [-1, 1].map((sx) => paint(new THREE.BoxGeometry(0.018, SCREEN.h - 0.2, 0.03).translate((sx * w) / 2, SCREEN.h / 2, 0), C.white, 1.5));
  const frame = mergeGeometries([foot, top, ...edges], false)!;
  [foot, top, ...edges].forEach((g) => g.dispose());
  return { glass, frame };
}

class DoorLeaves {
  readonly glass: THREE.InstancedMesh;
  readonly frame: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private open = new Float32Array(STATIONS).fill(-1);

  constructor() {
    const g = leafGeometries();
    const glassMat = new THREE.MeshStandardMaterial({
      color: "#9cc6d4",
      roughness: 0.05,
      metalness: 0.5,
      envMap: cityEnv(),
      envMapIntensity: 1.3,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.glass = new THREE.InstancedMesh(g.glass, glassMat, LEAVES);
    this.frame = new THREE.InstancedMesh(g.frame, new THREE.MeshBasicMaterial({ vertexColors: true }), LEAVES);
    this.glass.renderOrder = 2;
    for (const m of [this.glass, this.frame]) {
      m.frustumCulled = false; // spread round the whole ring
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
  }

  update() {
    let changed = false;
    for (let i = 0; i < STATIONS; i++) {
      const o = trainAt(i)?.doors ?? 0;
      if (Math.abs(o - this.open[i]) < 1e-4) continue;
      this.open[i] = o;
      changed = true;
      const s0 = stationS(i);
      TRAIN_DOORS.forEach((d, k) => {
        for (const side of [0, 1]) {
          const x = d + (side ? 1 : -1) * (LEAF / 2 + LEAF * o);
          frameAt(s0 + x, Z, F, this.m);
          const idx = (i * TRAIN_DOORS.length + k) * 2 + side;
          this.glass.setMatrixAt(idx, this.m);
          this.frame.setMatrixAt(idx, this.m);
        }
      });
    }
    if (changed) {
      this.glass.instanceMatrix.needsUpdate = true;
      this.frame.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    for (const m of [this.glass, this.frame]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
  }
}

export function ScreenDoors() {
  const leaves = useMemo(() => new DoorLeaves(), []);
  useEffect(() => () => leaves.dispose(), [leaves]);
  useFrame(() => leaves.update());
  return (
    <>
      <primitive object={leaves.frame} />
      <primitive object={leaves.glass} />
    </>
  );
}
