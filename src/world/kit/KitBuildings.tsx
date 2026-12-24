"use client";

import { useEffect, useMemo } from "react";
import { useLoader } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { float, mix, normalWorld, positionWorld, texture, vec3 } from "three/tsl";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { colors } from "@/styles/tokens";
import { withMeshopt } from "../gltf";
import { airClear } from "../look/atmosphere";
import { frameAt } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { KIT_LOOK, KIT_PLACED, KIT_TYPES, type KitKey } from "./kit";

// Draws the hand-placed kit buildings (kit.ts). Their light is baked in Blender, so the
// body is an unlit material: baked light + albedo x the city's sky fill + decoded glow.
// Neon sign faces are a second, additive material. One geometry per type, shared by
// every copy, so more copies cost draw calls but no download.

const KEYS = [...new Set(KIT_PLACED.map((p) => p.key))] as KitKey[];
const lin = (hex: string) => vec3(...new THREE.Color(hex).toArray());

function makeMaterials(lit: THREE.Texture, emit: THREE.Texture, albedo: THREE.Texture) {
  // glow: stored as e / (1 + e), back to e = r / (1 - r)
  const r = texture(emit).rgb;
  const glow = r.div(float(1).sub(r).max(1 / KIT_LOOK.glowCap)).min(KIT_LOOK.glowCap).mul(KIT_LOOK.glowGain);

  // the same sky fill as the scene's hemisphere light: lilac from the ring's axis, deep
  // space from the floor ("up" points from the surface toward the axis)
  const up = vec3(positionWorld.x.negate(), positionWorld.y.negate(), 0).normalize();
  const w = normalWorld.dot(up).mul(0.5).add(0.5);
  const sky = mix(lin(colors.deepSpace), lin(colors.hazeLilac), w).mul(KIT_LOOK.fill);

  const body = new THREE.MeshBasicNodeMaterial();
  body.colorNode = texture(lit).rgb.mul(KIT_LOOK.litGain).add(texture(albedo).rgb.mul(sky)).add(glow);

  // additive like the city's holo signs: faded by the air, never fogged toward a colour
  const sign = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  sign.colorNode = glow.mul(KIT_LOOK.signGain).mul(airClear());
  return { body, sign };
}

function KitModels() {
  const t = KEYS.map((k) => KIT_TYPES[k]);
  const gltfs = useLoader(GLTFLoader, t.map((x) => x.model), withMeshopt);
  const texes = useLoader(THREE.TextureLoader, t.flatMap((x) => [x.lit, x.emit, x.albedo]));

  const parts = useMemo(() => {
    const byKey = new Map<KitKey, { geo: THREE.BufferGeometry; mat: THREE.Material; order: number }[]>();
    KEYS.forEach((k, i) => {
      const [lit, emit, albedo] = texes.slice(i * 3, i * 3 + 3);
      for (const tx of [lit, emit, albedo]) {
        tx.colorSpace = THREE.SRGBColorSpace;
        tx.flipY = false; // glTF UV convention
        tx.anisotropy = 8;
        tx.needsUpdate = true;
      }
      const { body, sign } = makeMaterials(lit, emit, albedo);
      const list: { geo: THREE.BufferGeometry; mat: THREE.Material; order: number }[] = [];
      gltfs[i].scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const glowFaces = (mesh.material as THREE.Material).name === "glow";
        list.push({ geo: mesh.geometry, mat: glowFaces ? sign : body, order: glowFaces ? 2 : 0 });
      });
      byKey.set(k, list);
    });
    return byKey;
  }, [gltfs, texes]);

  const placed = useMemo(
    () =>
      KIT_PLACED.map((p) => {
        const m = frameAt(districtCenter(p.district) + p.ds, p.z, 0);
        if (p.flip) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
        return { key: p.key, matrix: m };
      }),
    [],
  );

  useEffect(
    () => () => {
      for (const list of parts.values()) for (const p of list) p.mat.dispose();
    },
    [parts],
  );

  return (
    <group>
      {placed.map((p, i) => (
        <group key={i} matrix={p.matrix} matrixAutoUpdate={false}>
          {parts.get(p.key)!.map((part, j) => (
            <mesh key={j} geometry={part.geo} material={part.mat} renderOrder={part.order} />
          ))}
        </group>
      ))}
    </group>
  );
}

/** The kit buildings load with the city (they stand in the arrival shot). */
export function KitBuildings() {
  return <KitModels />;
}
