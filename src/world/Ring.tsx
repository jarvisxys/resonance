"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { districts } from "@/content";
import { colors } from "@/styles/tokens";

// Placeholder ring: repeated segment modules (one InstancedMesh), an orange light
// strip, four diagonal spokes to the axis, and one marker per district.
// Phase 1 replaces this with the walkable inside surface and curved-horizon camera.

const RADIUS = 10;
const SEGMENTS = 72;
const MODULE_DEPTH = 1.5; // radial
const CORE_INDEX = districts.findIndex((d) => d.id === "resonance-core");

/** Deterministic 0..1 noise so module heights never change between renders. */
const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** District i sits at 36° steps, clockwise from the top of the map (PDF layout). */
const districtAngle = (i: number) => Math.PI / 2 - (i / districts.length) * Math.PI * 2;

function Segments() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const width = ((Math.PI * 2 * RADIUS) / SEGMENTS) * 0.9;

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Object3D();
    for (let i = 0; i < SEGMENTS; i++) {
      const a = (i / SEGMENTS) * Math.PI * 2;
      const h = 0.5 + hash(i) * 0.7;
      m.position.set(Math.cos(a) * RADIUS, h / 2, -Math.sin(a) * RADIUS);
      m.rotation.set(0, a, 0);
      m.scale.set(MODULE_DEPTH, h, width);
      m.updateMatrix();
      mesh.setMatrixAt(i, m.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [width]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, SEGMENTS]}>
      <boxGeometry />
      <meshStandardMaterial color={colors.ceramic} roughness={0.55} metalness={0.05} />
    </instancedMesh>
  );
}

function Markers() {
  return (
    <group>
      {districts.map((d, i) => {
        const a = districtAngle(i);
        const core = i === CORE_INDEX;
        const color = core ? colors.signalOrange : colors.ionCyan;
        const r = RADIUS - MODULE_DEPTH / 2 - 0.55;
        return (
          <mesh key={d.id} position={[Math.cos(a) * r, 0.18, -Math.sin(a) * r]}>
            <sphereGeometry args={[core ? 0.26 : 0.16, 24, 16]} />
            <meshBasicMaterial color={color} />
          </mesh>
        );
      })}
    </group>
  );
}

function Spokes() {
  const len = RADIUS - MODULE_DEPTH / 2 - 1.3;
  return (
    <group>
      {[0, 1, 2, 3].map((k) => {
        const a = Math.PI / 4 + (k * Math.PI) / 2;
        const mid = 1.3 + len / 2;
        return (
          <mesh
            key={k}
            position={[Math.cos(a) * mid, 0.12, -Math.sin(a) * mid]}
            rotation={[0, a, 0]}
          >
            <boxGeometry args={[len, 0.08, 0.08]} />
            <meshStandardMaterial color={colors.ceramic} roughness={0.7} />
          </mesh>
        );
      })}
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[1.2, 1.2, 0.4, 48]} />
        <meshStandardMaterial color={colors.ceramic} roughness={0.5} />
      </mesh>
    </group>
  );
}

export function Ring({ spin }: { spin: boolean }) {
  const group = useRef<THREE.Group>(null);
  const tilt = useMemo(() => new THREE.Euler(0.18, 0, -0.08), []);

  useFrame((_, dt) => {
    if (spin && group.current) group.current.rotation.y += dt * 0.035;
  });

  return (
    <group rotation={tilt}>
      <group ref={group}>
        <Segments />
        {/* Orange light strip along the inner face of the modules */}
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.06, 0]}>
          <torusGeometry args={[RADIUS - MODULE_DEPTH / 2 - 0.12, 0.05, 8, 256]} />
          <meshBasicMaterial color={colors.signalOrange} />
        </mesh>
        <Markers />
        <Spokes />
      </group>
    </group>
  );
}
