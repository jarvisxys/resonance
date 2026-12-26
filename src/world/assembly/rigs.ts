import * as THREE from "three/webgpu";
import { abs, cameraPosition, clamp, float, mix, normalWorld, positionWorld, pow, uniform, vec3 } from "three/tsl";
import { colors } from "@/styles/tokens";
import { ASSEMBLY } from "./config";

// The live rigs are drawn instanced: one InstancedMesh per mesh of a rig template, however
// many copies stand in the district. Each copy is a hidden clone of the template (joints
// only matter, its meshes are never drawn); the code poses its joints, then sync() copies
// every clone mesh's world matrix into its instance slot. So 27 robots cost the draw calls
// of one.

const lin = (hex: string) => vec3(...new THREE.Color(hex).toArray());

/** A plain glTF material turned into the city's look: unlit, sky fill + top light + rim. */
export function rigMaterial(src: THREE.Material, cache: Map<string, THREE.Material>) {
  const hit = cache.get(src.uuid);
  if (hit) return hit;
  const s = src as THREE.MeshStandardMaterial;
  const L = ASSEMBLY.look;
  const base = uniform(s.color ? s.color.clone() : new THREE.Color(1, 1, 1));
  const emit = s.emissive ? s.emissive.clone().multiplyScalar((s.emissiveIntensity ?? 1) * L.glow) : new THREE.Color(0, 0, 0);

  // "up" points from the ring's floor toward its axis, like the kit's sky fill
  const up = vec3(positionWorld.x.negate(), positionWorld.y.negate(), 0).normalize();
  const w = normalWorld.dot(up);
  const sky = mix(lin(colors.deepSpace), lin(colors.hazeLilac), w.mul(0.5).add(0.5)).mul(L.fill);
  const key = lin(L.keyColor).mul(clamp(w, 0, 1).mul(L.key));
  const view = cameraPosition.sub(positionWorld).normalize();
  const rim = lin(L.rimColor).mul(pow(float(1).sub(abs(normalWorld.dot(view))), 3).mul(L.rim));
  // metals pick up a little more of the warm light, like a sheen
  const sheen = float(1 + (s.metalness ?? 0) * 0.4);

  const m = new THREE.MeshBasicNodeMaterial();
  m.name = src.name;
  m.colorNode = sky.add(key).mul(sheen).add(rim).mul(base).add(vec3(...emit.toArray()));
  cache.set(src.uuid, m);
  return m;
}

const meshesOf = (o: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) out.push(c as THREE.Mesh);
  });
  return out;
};

/** One posed copy: its root (place it in its building's holder) and joints by name. */
export class Rig {
  readonly j: Record<string, THREE.Object3D> = {};
  readonly meshes: THREE.Mesh[];
  constructor(readonly root: THREE.Object3D) {
    root.traverse((c) => {
      if (c.name) this.j[c.name] = c;
    });
    this.meshes = meshesOf(root);
  }
  /** a joint, or a throw-away dummy if the export lacks it (keeps a renamed node from crashing) */
  get(name: string) {
    return this.j[name] ?? (this.j[name] = new THREE.Object3D());
  }
}

export class RigPool {
  readonly rigs: Rig[] = [];
  readonly meshes: THREE.InstancedMesh[] = [];
  constructor(
    private template: THREE.Object3D,
    max: number,
    group: THREE.Object3D,
    cache: Map<string, THREE.Material>,
  ) {
    for (const m of meshesOf(template)) {
      const im = new THREE.InstancedMesh(m.geometry, rigMaterial(m.material as THREE.Material, cache), max);
      im.count = 0;
      im.frustumCulled = false; // the copies spread across the district; the bounds would be wrong
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(im);
      this.meshes.push(im);
    }
  }

  spawn(parent: THREE.Object3D) {
    const root = this.template.clone(true);
    root.position.set(0, 0, 0);
    parent.add(root);
    const rig = new Rig(root);
    this.rigs.push(rig);
    return rig;
  }

  /** copy every clone's mesh matrices into the instances (call after the holders updated) */
  sync() {
    const n = this.rigs.length;
    this.meshes.forEach((im, k) => {
      for (let i = 0; i < n; i++) im.setMatrixAt(i, this.rigs[i].meshes[k].matrixWorld);
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
    });
  }

  dispose() {
    for (const im of this.meshes) im.dispose();
  }
}
