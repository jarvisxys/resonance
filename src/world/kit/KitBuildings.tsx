"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useLoader, useThree } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { float, mix, normalWorld, positionWorld, texture, vec3 } from "three/tsl";
import type { TextureNode } from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { colors } from "@/styles/tokens";
import { withMeshopt } from "../gltf";
import { airClear } from "../look/atmosphere";
import { frameAt } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { KIT_LOOK, KIT_PLACED, KIT_SPIN, KIT_TYPES, type KitKey } from "./kit";
import { LedScreen } from "./LedScreen";
import { cometLightNode } from "../comet/light";
import { KIT_STREAM, KitStreamer, farUrl, prepTexture, uvDensity } from "./stream";
import { roadDeck } from "../road/config";
import { hungKit, sheen } from "../road/sheen";

// Draws the hand-placed kit buildings (kit.ts). Their light is baked in Blender, so the
// body is an unlit material: baked light + albedo x the city's sky fill + decoded glow.
// Neon sign faces are a second, additive material. One geometry per type, shared by
// every copy, so more copies cost draw calls but no download. A node named `*_spin`
// (the Halo's inner light band) keeps its GLB transform and turns about its local z.
// Textures start as the small far copies; stream.ts loads, per building, the size the GPU
// would actually sample at the camera's distance (full only right beside it).

type Part = { geo: THREE.BufferGeometry; mat: THREE.Material; order: number; local: THREE.Matrix4; spin: boolean };

const KEYS = [...new Set(KIT_PLACED.map((p) => p.key))] as KitKey[];
const lin = (hex: string) => vec3(...new THREE.Color(hex).toArray());

export function makeMaterials(lit: THREE.Texture, emit: THREE.Texture, albedo: THREE.Texture, look: typeof KIT_LOOK = KIT_LOOK) {
  // one node per map, shared by both materials, so swapping its texture swaps it everywhere
  const nodes = [texture(lit), texture(emit), texture(albedo)] as TextureNode[];
  const [tLit, tEmit, tAlbedo] = nodes;
  // glow: stored as e / (1 + e), back to e = r / (1 - r)
  const r = tEmit.rgb;
  const glow = r.div(float(1).sub(r).max(1 / look.glowCap)).min(look.glowCap).mul(look.glowGain);

  // the same sky fill as the scene's hemisphere light: lilac from the ring's axis, deep
  // space from the floor ("up" points from the surface toward the axis)
  const up = vec3(positionWorld.x.negate(), positionWorld.y.negate(), 0).normalize();
  const w = normalWorld.dot(up).mul(0.5).add(0.5);
  const sky = mix(lin(colors.deepSpace), lin(colors.hazeLilac), w).mul(look.fill);

  const body = new THREE.MeshBasicNodeMaterial();
  // + the comet's light as it passes (comet/light.ts)
  body.colorNode = tLit.rgb.mul(look.litGain).add(tAlbedo.rgb.mul(sky.add(cometLightNode()))).add(glow);

  // additive like the city's holo signs: faded by the air, never fogged toward a colour
  const sign = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  sign.colorNode = glow.mul(look.signGain).mul(airClear());
  return { body, sign, nodes };
}

function KitModels() {
  const t = KEYS.map((k) => KIT_TYPES[k]);
  const gltfs = useLoader(GLTFLoader, t.map((x) => x.model), withMeshopt);
  const texes = useLoader(THREE.TextureLoader, t.flatMap((x) => [x.lit, x.emit, x.albedo].map(farUrl)));
  const gl = useThree((s) => s.gl) as unknown as { initTexture?: (t: THREE.Texture) => void; domElement: HTMLCanvasElement };

  const placed = useMemo(
    () =>
      KIT_PLACED.map((p) => {
        const m = frameAt(districtCenter(p.district) + p.ds, p.z, 0);
        if (p.flip) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
        return { key: p.key, matrix: m, s: districtCenter(p.district) + p.ds };
      }),
    [],
  );

  const { parts, streamer, fars } = useMemo(() => {
    const byKey = new Map<KitKey, Part[]>();
    const fars = new Map<KitKey, THREE.Texture[]>();
    const streamer = new KitStreamer();
    KEYS.forEach((k, i) => {
      const far = texes.slice(i * 3, i * 3 + 3).map(prepTexture);
      const [lit, emit, albedo] = far;
      const { body, sign, nodes } = makeMaterials(lit, emit, albedo);
      const list: Part[] = [];
      const scene = gltfs[i].scene;
      scene.updateMatrixWorld(true);
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const glowFaces = (mesh.material as THREE.Material).name === "glow";
        // a multi-material node loads as a group of meshes: the name sits on the parent
        const spin = /_spin/.test(mesh.name) || /_spin/.test(mesh.parent?.name ?? "");
        list.push({
          geo: mesh.geometry,
          mat: glowFaces ? sign : body,
          order: glowFaces ? 2 : 0,
          local: mesh.matrixWorld.clone(),
          spin,
        });
      });
      byKey.set(k, list);
      fars.set(k, far);
      // what the streamer needs to pick each map's level: texel density, bounds, copies
      const box = new THREE.Box3();
      for (const part of list) {
        if (!part.geo.boundingBox) part.geo.computeBoundingBox();
        box.union(part.geo.boundingBox!.clone().applyMatrix4(part.local));
      }
      const uvPerM = uvDensity(list, KIT_STREAM.densityQuantile);
      const copies = placed.filter((p) => p.key === k).map((p) => p.matrix);
      streamer.add([t[i].lit, t[i].emit, t[i].albedo], nodes, far, uvPerM, box, copies);
    });
    return { parts: byKey, streamer, fars };
    // t is rebuilt each render from the fixed KEYS, so it is no real dependency
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltfs, texes, placed]);

  useFrame(({ camera }, dt) => streamer.update(dt, camera, gl));
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __kit: streamer });
  }, [streamer]);

  // the same buildings once more, upside down under the floor, for the street to reflect
  // (road/sheen.ts): copies of their own with their own materials, nothing here changes
  useEffect(() => {
    if (!roadDeck()) return;
    const mats = new Map([...fars].map(([k, far]) => [k, hungKit(far)]));
    const down = placed.flatMap((p) =>
      parts.get(p.key)!.map((part) => {
        const m = mats.get(p.key)!;
        return sheen.city.hang(part.geo, part.order ? m.sign : m.body, p.matrix.clone().multiply(part.local), p.s, part.order);
      }),
    );
    return () => {
      down.forEach((f) => f());
      for (const m of mats.values()) {
        m.body.dispose();
        m.sign.dispose();
      }
    };
  }, [placed, parts, fars]);

  useEffect(() => {
    streamer.start();
    return () => {
      streamer.dispose();
      for (const list of parts.values()) for (const p of list) p.mat.dispose();
    };
  }, [parts, streamer]);

  return (
    <group>
      {placed.map((p, i) => (
        <group key={i} matrix={p.matrix} matrixAutoUpdate={false}>
          {parts.get(p.key)!.map((part, j) =>
            part.spin ? (
              <Spinner key={j} part={part} />
            ) : (
              <mesh
                key={j}
                geometry={part.geo}
                material={part.mat}
                renderOrder={part.order}
                matrix={part.local}
                matrixAutoUpdate={false}
              />
            ),
          )}
        </group>
      ))}
    </group>
  );
}

/** A part that turns slowly about its own z axis (set in Blender as the ring's axis). */
function Spinner({ part }: { part: Part }) {
  const ref = useRef<THREE.Mesh>(null);
  const turn = useMemo(() => new THREE.Matrix4(), []);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    m.matrix.multiplyMatrices(part.local, turn.makeRotationZ(clock.elapsedTime * KIT_SPIN.radPerS));
    m.matrixWorldNeedsUpdate = true;
  });
  return (
    <mesh
      ref={ref}
      geometry={part.geo}
      material={part.mat}
      renderOrder={part.order}
      matrix={part.local}
      matrixAutoUpdate={false}
    />
  );
}

/** The kit buildings load with the city (they stand in the arrival shot). */
export function KitBuildings() {
  return (
    <>
      <KitModels />
      <LedScreen />
    </>
  );
}
