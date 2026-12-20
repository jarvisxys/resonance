"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import { tangentAt, toWorld, upAt } from "../ring/geometry";
import { useWorld } from "../store";
import { HOVER, probe, stepProbe } from "./physics";

// The visitor's avatar: a football-sized hovering robot with a ring-lens eye.
// Local axes: +X forward (eye side), +Y up, +Z right.

const ACROSS = new THREE.Vector3(0, 0, 1);

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.35)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function Probe({ reducedMotion }: { reducedMotion: boolean }) {
  const root = useRef<THREE.Group>(null);
  const lean = useRef<THREE.Group>(null);
  const eye = useRef<THREE.Mesh>(null);
  const mode = useWorld((s) => s.mode);

  const tmp = useMemo(
    () => ({
      pos: new THREE.Vector3(),
      f: new THREE.Vector3(),
      u: new THREE.Vector3(),
      r: new THREE.Vector3(),
      m: new THREE.Matrix4(),
    }),
    [],
  );

  const mats = useMemo(
    () => ({
      shell: new THREE.MeshStandardMaterial({
        color: colors.ceramic,
        roughness: 0.22,
        metalness: 0.15,
        // faint self-glow so the ceramic reads white even on a dark street
        emissive: colors.ceramic,
        emissiveIntensity: 0.16,
      }),
      band: new THREE.MeshStandardMaterial({ color: colors.graphite, roughness: 0.4, metalness: 0.6 }),
      eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.ionCyan).multiplyScalar(3.2) }),
      lens: new THREE.MeshBasicMaterial({ color: colors.deepSpace }),
      seam: new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.ionCyan).multiplyScalar(1.6) }),
      thrust: new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.signalOrange).multiplyScalar(2.2) }),
      glow: new THREE.MeshBasicMaterial({
        map: glowTexture(),
        color: new THREE.Color(colors.ionCyan).multiplyScalar(0.55),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    }),
    [],
  );

  useFrame((state, dt) => {
    if (mode === "pilot") stepProbe(dt);
    const t = state.clock.elapsedTime;
    const bob = reducedMotion ? 0 : Math.sin(t * 2.1) * 0.06;

    const { pos, f, u, r, m } = tmp;
    toWorld(probe.s, probe.z, probe.h + bob, pos);
    upAt(probe.s, u);
    f.copy(tangentAt(probe.s, f)).multiplyScalar(Math.cos(probe.heading)).addScaledVector(ACROSS, Math.sin(probe.heading));
    r.crossVectors(f, u);
    m.makeBasis(f, u, r);

    if (root.current) {
      root.current.position.copy(pos);
      root.current.quaternion.setFromRotationMatrix(m);
    }
    if (lean.current) {
      lean.current.rotation.x = probe.turnRate * 0.22; // bank into turns
      lean.current.rotation.z = -probe.speed * 0.012; // nose down when moving
    }
    if (eye.current) {
      // aperture opens with speed; a slow "breath" when idle
      const open = 1 + Math.min(Math.abs(probe.speed) / 28, 1) * 0.35 + (reducedMotion ? 0 : Math.sin(t * 1.3) * 0.04);
      eye.current.scale.setScalar(open);
    }
  });

  return (
    <group ref={root}>
      <group ref={lean}>
        <mesh material={mats.shell}>
          <sphereGeometry args={[0.36, 48, 32]} />
        </mesh>
        <mesh material={mats.band} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.362, 0.03, 12, 64]} />
        </mesh>
        {/* lit seam on the equator so the shell reads against a dark street */}
        <mesh material={mats.seam} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.37, 0.008, 8, 96]} />
        </mesh>
        {/* rear thruster ring: what you see most of the time from the chase camera */}
        <mesh material={mats.thrust} position={[-0.33, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.1, 0.018, 10, 48]} />
        </mesh>
        <mesh material={mats.lens} position={[-0.325, 0, 0]} rotation={[0, -Math.PI / 2, 0]}>
          <circleGeometry args={[0.1, 32]} />
        </mesh>
        <mesh material={mats.lens} position={[0.3, 0.06, 0]} rotation={[0, Math.PI / 2, 0]}>
          <circleGeometry args={[0.15, 48]} />
        </mesh>
        <mesh ref={eye} material={mats.eye} position={[0.31, 0.06, 0]} rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.13, 0.026, 12, 64]} />
        </mesh>
        <mesh material={mats.eye} position={[0.315, 0.06, 0]}>
          <sphereGeometry args={[0.035, 16, 12]} />
        </mesh>
      </group>
      <mesh material={mats.glow} position={[0, -HOVER + 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.5, 1.5]} />
      </mesh>
      <pointLight color={colors.ionCyan} intensity={5} distance={9} decay={2} position={[0.2, -0.3, 0]} />
    </group>
  );
}
