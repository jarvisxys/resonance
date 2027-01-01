import * as THREE from "three/webgpu";
import {
  attribute,
  exp,
  float,
  floor,
  hash,
  mix,
  normalLocal,
  positionView,
  select,
  smoothstep,
  sin,
  step,
  texture,
  time,
  triplanarTexture,
  uv,
  vec3,
} from "three/tsl";
import { cityEnv } from "../bot/BotModel";
import { airClear } from "../look/atmosphere";
import { bump } from "../portal/tower";
import { frameAt, toWorld } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { COMMS } from "./config";
import { aimed, firing, signalAt, signalOn } from "./state";

// The Uplink on the ring: the model, its baked light, and its turning.
//
// Every part's pieces are merged into one painted mesh and one of lamps, so the whole antenna is a
// dozen draws. What a piece is made of comes from the model's material names (config.ts surfaces and
// lamps) and travels on its vertices, with how far along the signal's path it sits: 0 at the desk, up
// the cables (0.3 at the plinth), up the tower (0.62 at the bearings), in over the dish to the feed (1).
//
// Its light is baked in Blender in both of its poses; the two blend as it turns. The city's sky and
// the night's reflections are added here.

export type AntennaMaps = Record<keyof typeof COMMS.textures, THREE.Texture>;

type F = THREE.Node<"float">;
const S = COMMS.size;
const rad = THREE.MathUtils.degToRad;
const c3 = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

type PartName = "base" | "az" | "el" | "desk" | "sign";

/** how far along the signal's path a point of a part sits (the part's own frame, y up) */
function pathAt(part: PartName, x: number, y: number, z: number) {
  switch (part) {
    case "desk":
      // the desk itself at the start, then its cables running back to the plinth (toward +z)
      return 0.3 * clamp01((z - 0.4) / (S.desk - 8 - 0.4));
    case "base":
      return 0.3 + 0.04 * clamp01(y);
    case "az":
      return 0.34 + 0.28 * clamp01(y / S.axis);
    case "el": {
      // y runs along the dish's axis, out toward where it points
      const r = Math.hypot(x, z);
      if (y > S.vertex + 3.4 || (y > S.vertex && r < 1.6)) return 0.86 + 0.14 * clamp01((y - S.vertex) / (S.feed - S.vertex));
      return 0.62 + 0.24 * clamp01(r / S.R);
    }
    default:
      return -1;
  }
}

type Bag = { pos: number[]; nor: number[]; uv: number[]; a: number[]; b: number[]; idx: number[] };

/** one geometry from a part's pieces, with what each is made of on its vertices */
function gather(node: THREE.Object3D, part: PartName, lamps: boolean) {
  const g: Bag = { pos: [], nor: [], uv: [], a: [], b: [], idx: [] };
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const name = (mesh.material as THREE.Material).name.replace(/\.\d+$/, "");
    const P = mesh.geometry.getAttribute("position");
    const N = mesh.geometry.getAttribute("normal");
    const U = mesh.geometry.getAttribute("uv");
    const at = g.pos.length / 3;
    const lamp = COMMS.lamps[name] ?? COMMS.lamps.glow;
    const surf = COMMS.surfaces[name] ?? COMMS.surfaces.white;
    const col = new THREE.Color(lamp[0]).multiplyScalar(lamp[1]);
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i);
      const y = P.getY(i);
      const z = P.getZ(i);
      const d = pathAt(part, x, y, z);
      g.pos.push(x, y, z);
      g.nor.push(N.getX(i), N.getY(i), N.getZ(i));
      if (lamps) {
        g.a.push(col.r, col.g, col.b);
        g.b.push(d, lamp[2]);
      } else {
        g.uv.push(U.getX(i), U.getY(i));
        g.a.push(surf[0], surf[1], surf[2]);
        g.b.push(d, 0);
      }
    }
    const I = mesh.geometry.getIndex();
    const n = I ? I.count : P.count;
    for (let i = 0; i < n; i++) g.idx.push(at + (I ? I.getX(i) : i));
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(g.pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(g.nor, 3));
  if (!lamps) geo.setAttribute("uv", new THREE.Float32BufferAttribute(g.uv, 2));
  geo.setAttribute("aKind", new THREE.Float32BufferAttribute(g.a, 3));
  geo.setAttribute("aPath", new THREE.Float32BufferAttribute(g.b, 2));
  geo.setIndex(g.idx);
  return geo;
}

/** the signal's light at a point of its path: a bright front, and a glow where it has been */
function signal(path: F) {
  const on = path.greaterThanEqual(0).select(float(1), float(0));
  const front = exp(path.sub(signalAt).div(0.035).pow(2).negate());
  const been = smoothstep(signalAt.add(0.01), signalAt.sub(0.06), path);
  return { front: front.mul(signalOn).mul(on), been: been.mul(signalOn).mul(on) };
}

/** a paint or metal surface: the bake (one or two poses), the grain's bump, the night's reflections */
function bodyMaterial(lit: THREE.Texture, litEarth: THREE.Texture, albedo: THREE.Texture, grain: THREE.Texture, dish: boolean) {
  const L = COMMS.look;
  const surf = attribute("aKind", "vec3");
  const path = attribute("aPath", "vec2").x;
  const m = new THREE.MeshStandardNodeMaterial({ envMap: cityEnv(), envMapIntensity: 0.55 });
  const tint = texture(albedo).rgb;
  const light = mix(texture(lit).rgb, texture(litEarth).rgb, smoothstep(0.1, 0.9, aimed)).mul(L.lit);
  const g = triplanarTexture(texture(grain), null, null, float(1 / 2.6));
  const lum = g.rgb.dot(vec3(0.299, 0.587, 0.114));
  m.colorNode = tint.mul(lum.sub(0.5).mul(surf.z).mul(0.35).add(1));
  // the signal passing lights the steel round it (least in the corners, where the bake is dark); while
  // the words leave, the dish's face is alight, and behind it only what comes through its gaps
  const sig = signal(path);
  const open = light.dot(vec3(0.3, 0.5, 0.2)).mul(1.6).add(0.06).min(1);
  let glow: F = sig.front.mul(0.95).add(sig.been.mul(0.07)).mul(open);
  if (dish) {
    const face = smoothstep(0.05, 0.75, normalLocal.y).mul(0.9);
    const gaps = smoothstep(0.55, 0.1, normalLocal.y.abs()).mul(0.5);
    const onDish = smoothstep(0.6, 0.66, path);
    glow = glow.add(firing.mul(onDish).mul(face.add(gaps).add(open.mul(0.12))));
  }
  const extra = c3(COMMS.colors.signal).mul(glow);
  m.emissiveNode = light.mul(lum.sub(0.5).mul(surf.z).mul(0.3).add(1)).add(tint.add(0.05).mul(extra));
  m.metalnessNode = surf.x;
  m.roughnessNode = surf.y.add(g.a.sub(0.5).mul(0.3).mul(surf.z)).clamp(0.08, 1);
  m.normalNode = bump(lum, surf.z.mul(L.bump));
  return m;
}

/** everything that glows */
function lampMaterial(still: boolean) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const t = still ? float(0) : time;
  const kind = attribute("aPath", "vec2").y;
  const path = attribute("aPath", "vec2").x;
  const col = attribute("aKind", "vec3");
  const sig = signal(path);
  // the signal's lights: dim at rest, bright where it has been, white-hot at its front
  const carry = float(0.55)
    .add(sin(t.mul(1.1).sub(path.mul(14))).mul(0.12))
    .add(sig.been.mul(1.5))
    .add(sig.front.mul(7))
    .add(firing.mul(smoothstep(0.6, 0.7, path)).mul(3.5));
  // the red lamps: a slow beacon
  const beacon = still ? float(0.6) : smoothstep(0.25, 1, sin(t.mul(2.1))).mul(0.95).add(0.08);
  // neon: steady, with the odd flicker
  // (up close it is a little dimmer, so its glow does not wash out the picture)
  const neon = float(1).sub(step(0.985, hash(floor(t.mul(13)))).mul(0.4)).mul(smoothstep(9, 19, positionView.length()).mul(0.34).add(0.66));
  const lv = select(kind.lessThan(0.5), float(1), select(kind.lessThan(1.5), carry, select(kind.lessThan(2.5), beacon, neon)));
  m.colorNode = col.mul(lv);
  return m;
}

/** the light its lamps and the sign throw on the street: a thin sheet following the ring's floor */
function streetLight(map: THREE.Texture) {
  const G = COMMS.ground;
  const nx = 28;
  const nz = 10;
  const geo = new THREE.PlaneGeometry(1, 1, nx, nz);
  const p = geo.getAttribute("position") as THREE.BufferAttribute;
  const u = geo.getAttribute("uv") as THREE.BufferAttribute;
  const c = districtCenter(COMMS.district) + COMMS.ds;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = G.x[0] + (G.x[1] - G.x[0]) * u.getX(i);
    const y = G.y[0] + (G.y[1] - G.y[0]) * u.getY(i);
    toWorld(c - x, COMMS.z + y, 0.02, v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeBoundingSphere();
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  const light = texture(map, uv()).rgb;
  // brighter, and bluer, while the signal passes
  m.colorNode = light.mul(COMMS.look.ground).mul(signalOn.mul(0.8).add(firing.mul(1.2)).add(1)).mul(airClear());
  const mesh = new THREE.Mesh(geo, m);
  mesh.renderOrder = 1;
  return mesh;
}

export class Antenna {
  /** everything; its parts are placed on the ring in world space */
  readonly root = new THREE.Group();
  /** the message desk's own frame, and its glass (deskScreen.ts dresses it) */
  readonly desk = new THREE.Group();
  readonly glass: THREE.Mesh;
  private az = new THREE.Group();
  private el = new THREE.Group();
  private keep: { dispose(): void }[] = [];

  constructor(scene: THREE.Object3D, maps: AntennaMaps, still: boolean) {
    for (const [k, t] of Object.entries(maps)) {
      // the bake's maps follow the GLB's UVs; the street's and the grain's stand the usual way up
      t.flipY = k === "ground" || k === "grain";
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      if (k === "grain") t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.needsUpdate = true;
    }
    const k = <X extends { dispose(): void }>(x: X) => {
      this.keep.push(x);
      return x;
    };
    const dish = k(bodyMaterial(maps.parked, maps.earth, maps.dish, maps.grain, true));
    const near = k(bodyMaterial(maps.deskLit, maps.deskLit, maps.desk, maps.grain, false));
    const lamps = k(lampMaterial(still));

    // the tower's frame on the ring, turned so the model's +Y (glTF -Z) faces the boulevard
    const c = districtCenter(COMMS.district) + COMMS.ds;
    const turn = new THREE.Matrix4().makeRotationY(Math.PI);
    const tower = new THREE.Group();
    frameAt(c, COMMS.z, 0, tower.matrix).multiply(turn);
    tower.matrixAutoUpdate = false;
    const sign = new THREE.Group();
    frameAt(c - S.sign.x, COMMS.z + S.sign.y, 0, sign.matrix).multiply(turn).multiply(new THREE.Matrix4().makeRotationY(-S.sign.turn));
    sign.matrixAutoUpdate = false;
    frameAt(c, COMMS.z + S.desk, 0, this.desk.matrix).multiply(turn);
    this.desk.matrixAutoUpdate = false;
    this.el.position.y = S.axis;
    this.az.add(this.el);
    tower.add(this.az);
    this.root.add(tower, sign, this.desk);

    const home: Record<PartName, THREE.Object3D> = { base: tower, az: this.az, el: this.el, desk: this.desk, sign };
    for (const part of Object.keys(home) as PartName[])
      for (const lit of [false, true]) {
        const node = scene.getObjectByName(`${part}_${lit ? "lamps" : "body"}`);
        if (!node) continue;
        const mesh = new THREE.Mesh(k(gather(node, part, lit)), lit ? lamps : part === "desk" || part === "sign" ? near : dish);
        mesh.name = `uplink_${part}_${lit ? "lamps" : "body"}`;
        home[part].add(mesh);
      }
    const glass = scene.getObjectByName("desk_glass") as THREE.Mesh;
    const pane = k(glass.geometry.clone());
    // glTF counts v down from the top; the screen's shader counts it up
    const u = pane.getAttribute("uv");
    for (let i = 0; i < u.count; i++) u.setY(i, 1 - u.getY(i));
    this.glass = new THREE.Mesh(pane);
    this.desk.add(this.glass);
    const street = streetLight(maps.ground);
    k(street.geometry);
    k(street.material as THREE.Material);
    this.root.add(street);
    this.pose(0);
    this.root.updateMatrixWorld(true);
  }

  /** turn it: 0 parked facing the boulevard .. 1 on Earth */
  pose(a: number) {
    const { parked, earth } = COMMS.aim;
    this.az.rotation.y = rad(THREE.MathUtils.lerp(parked[0], earth[0], a));
    this.el.rotation.x = rad(90 - THREE.MathUtils.lerp(parked[1], earth[1], a));
    aimed.value = a;
  }

  /** a point of the dish in world space: r from its axis, at angle a, y along the axis */
  dishPoint(r: number, a: number, y: number, out: THREE.Vector3) {
    this.el.updateWorldMatrix(true, false);
    return out.set(r * Math.cos(a), y, r * Math.sin(a)).applyMatrix4(this.el.matrixWorld);
  }

  /** a point of the tower's fixed frame (the model's x, y toward the boulevard, height) in world */
  towerPoint(x: number, y: number, h: number, out: THREE.Vector3) {
    return toWorld(districtCenter(COMMS.district) + COMMS.ds - x, COMMS.z + y, h, out);
  }

  dispose() {
    this.keep.forEach((d) => d.dispose());
  }
}

