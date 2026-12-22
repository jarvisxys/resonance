import * as THREE from "three/webgpu";
import {
  abs,
  clamp,
  floor,
  fract,
  fwidth,
  materialColor,
  materialEmissive,
  max,
  normalWorld,
  positionWorld,
  screenCoordinate,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";

// Ghost mode (ref: samsy.ninja): when the camera comes close enough that Lyra would
// block the view, she turns see-through in two stages.
//   amount 0 -> 0.5  her shell dissolves through a fine ordered dot screen until only a
//                    hairline mesh wrapped around her body is left (in her own lit colours)
//   amount 0.5 -> 1  the mesh itself thins out until she is gone
// The mesh is fixed to her body, so it moves and turns with her. The Probe drives
// `amount` from the camera (probe/Probe.tsx).

export const GHOST = {
  /** mesh cell size in metres, in Lyra's own frame (she is ~0.9 m tall) */
  cell: 0.024,
  /** mesh line half-width in screen pixels, so lines stay hairline at any distance */
  linePx: 0.4,
  /** a faint lift on the mesh lines so they read against dark streets (x surface colour) */
  lift: 0.35,
};

type AnyMat = THREE.Material & Record<string, unknown>;

const NODE_CLASS: Record<string, new () => THREE.NodeMaterial> = {
  MeshStandardMaterial: THREE.MeshStandardNodeMaterial,
  MeshPhysicalMaterial: THREE.MeshPhysicalNodeMaterial,
  MeshBasicMaterial: THREE.MeshBasicNodeMaterial,
};

/** Ordered 4x4 Bayer threshold in [0, 1): a regular dot screen, not noise. */
function bayer4(px: THREE.Node<"vec2">) {
  const b2 = (a: THREE.Node<"vec2">) => {
    const f = floor(a);
    return fract(f.x.div(2).add(f.y.mul(f.y).mul(0.75)));
  };
  return b2(px.mul(0.5)).mul(0.25).add(b2(px));
}

export class Ghost {
  readonly amount = uniform(0);
  /** world -> Lyra's frame, updated every frame by the owner */
  readonly toBot = uniform(new THREE.Matrix4());

  private readonly mesh: THREE.Node<"float">;
  private readonly keep: THREE.Node<"bool">;

  constructor() {
    const p = this.toBot.mul(vec4(positionWorld, 1)).xyz.div(GHOST.cell);
    const n = abs(this.toBot.mul(vec4(normalWorld, 0)).xyz.normalize());
    // distance to the nearest cell wall per axis, in screen pixels
    const toWall = vec3(0.5).sub(abs(fract(p).sub(0.5)));
    const px = toWall.div(fwidth(p).max(vec3(1e-5)));
    const line = vec3(1).sub(smoothstep(vec3(GHOST.linePx * 0.5), vec3(GHOST.linePx * 1.5), px));
    // ignore the axis a surface faces along, or flat faces would light up whole
    const w = smoothstep(vec3(0.97), vec3(0.8), n);
    const l = line.mul(w);
    this.mesh = max(max(l.x, l.y), l.z);

    const t = bayer4(screenCoordinate.xy);
    const shell = clamp(this.amount.mul(2), 0, 1);
    const wire = clamp(this.amount.mul(2).sub(1), 0, 1);
    const onMesh = this.mesh.greaterThan(0.5);
    // shell pixels survive above the dissolve threshold; mesh pixels until the second stage
    this.keep = onMesh.and(t.greaterThanEqual(wire.mul(1.0001))).or(t.greaterThanEqual(shell.mul(1.0001)));
  }

  /** A node-material copy of `mat` that can ghost. Same settings, same per-frame controls. */
  wrap<T extends THREE.Material>(mat: T): T {
    const Cls = NODE_CLASS[mat.type];
    if (!Cls) return mat;
    const nm = new Cls() as unknown as AnyMat;
    for (const key in mat) nm[key] = (mat as unknown as AnyMat)[key];
    const node = nm as unknown as THREE.NodeMaterial & { emissiveNode?: unknown };
    node.maskNode = this.keep;
    if (mat.type !== "MeshBasicMaterial") {
      // the mesh keeps her own colours, lifted a touch once the shell is gone
      const lift = this.mesh.mul(clamp(this.amount.mul(2), 0, 1)).mul(GHOST.lift);
      node.emissiveNode = materialEmissive.add(materialColor.rgb.mul(lift));
    }
    return nm as unknown as T;
  }
}
