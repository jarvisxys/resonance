import * as THREE from "three/webgpu";
import {
  Fn,
  attribute,
  cameraPosition,
  dFdx,
  dFdy,
  exp2,
  float,
  fract,
  fwidth,
  max,
  mix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  pmremTexture,
  positionGeometry,
  reflect,
  select,
  smoothstep,
  texture,
  time,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { airClear } from "../../look/atmosphere";
import { frameAt, toWorld } from "../../ring/geometry";
import { districtCenter } from "../../ring/layout";
import { roadDeck } from "../../road/config";
import { flipAt, hungMaterial, sheen } from "../../road/sheen";
import { HAND } from "./config";
import type { HandState } from "./motion";
import { HandRig, Hoses } from "./rig";
import pack from "./rig.json";

// How the giant hand looks. Its light is baked in Blender with the same lamps as its approved pictures, for
// every vertex and in four states of the ride (up, palm out, closed, on the way down), and blended as it
// moves. On top, worked out here: paint that is worn to the metal where an edge is rubbed and grimy in its
// corners (the same recipe as in Blender, look.py), what metal and varnish mirror of the real city around it
// (web_mirror.mjs took the picture from where the hand stands), and the highlights of its six floodlights.
//
// Everything is worked out in the hatch's own frame (model x, height, -y), where the bones put the vertices.

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;
type V4 = THREE.Node<"vec4">;
export type HandMaps = Record<keyof typeof HAND.textures, THREE.Texture>;

const L = HAND.look;
/** the grain's tile (m) and how much its values were spread (web_grain.py) */
const GRAIN = { tile: 10 / 3, gain: 1.5 };
/** web_geo.py KINDS and LAMPS: what a vertex is made of, by number */
const KINDS = ["paint", "paint_g", "orange", "yellow", "gun", "steel", "chrome", "rubber", "hose", "print", "print_w", "glass"];
const LAMPS = ["lamp", "lamp_w", "lamp_r", "sign", "screen", "beacon"];
/** words that shine (the console's) */
const GLOW_INK = 12;
/** the four beacons on the coaming (hatch.py): x, y, height */
const BEACONS = [[-5.05, 7.38], [4.45, 7.38], [-5.05, -6.98], [4.45, -6.98]] as const;

const lin = (hex: string) => new THREE.Color(hex);
const lum = (c: V3) => c.dot(vec3(0.2126, 0.7152, 0.0722)) as unknown as F;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const sq = (x: F) => x.mul(x) as unknown as F;

/** the textures as the shaders read them */
function prepare(maps: HandMaps) {
  for (const [k, t] of Object.entries(maps) as [keyof HandMaps, THREE.Texture][]) {
    // the words follow the model's own texture coordinates; the street's light stands the usual way up
    t.flipY = k === "street";
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 8;
    if (k === "grain") t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
  }
}

/** the city round the hand, as light (the picture holds fourth roots), ready to be mirrored at any roughness */
function mirrorOf(map: THREE.Texture) {
  const img = map.image as HTMLImageElement | ImageBitmap;
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, c.width, c.height).data;
  const out = new Uint16Array(px.length);
  const half = new Uint16Array(256);
  for (let i = 0; i < 256; i++) half[i] = THREE.DataUtils.toHalfFloat((i / 255) ** 4 * HAND.mirrorMax);
  const one = THREE.DataUtils.toHalfFloat(1);
  const w = c.width * 4;
  // (a texture's first row is its lowest)
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < w; x++) out[(c.height - 1 - y) * w + x] = x % 4 === 3 ? one : half[px[y * w + x]];
  const t = new THREE.DataTexture(out, c.width, c.height, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** what the whole model shares: where its bones stand, and how much of each baked state shows */
class Shared {
  readonly bones: ReturnType<typeof uniformArray>;
  /** up, palm out, closed, on the way down */
  readonly states = uniform(new THREE.Vector4(1, 0, 0, 0));
  /** the hatch at work: its beacons turn */
  readonly working = uniform(0);

  constructor(matrices: THREE.Matrix4[]) {
    this.bones = uniformArray(matrices, "mat4");
  }

  /** a vertex in the hatch's frame: where it is, which way it faces, and its place on its own piece */
  vertex() {
    const info = attribute("_info", "vec4").mul(255).add(0.5).floor().toVar();
    const m = this.bones.element(info.x.toInt()) as unknown as THREE.Node<"mat4">;
    const own = positionGeometry.mul(pack.scale);
    const p = m.mul(vec4(own, 1)).xyz;
    // the forearm and the shaft end inside the ring's hull
    const at = vec3(p.x, max(p.y, HAND.bottom), p.z);
    const nor = attribute("normal", "vec3");
    return { info, own, at, nor, n: m.mul(vec4(nor, 0)).xyz };
  }

  /** the baked light on a vertex: rgb, and how much open sky it sees */
  light() {
    const at = (i: number) => {
      const a = attribute(`_lit${i}`, "vec4");
      return vec4(a.rgb.mul(a.rgb).mul(pack.lightMax), a.a);
    };
    const s = this.states;
    return at(0).mul(s.x).add(at(1).mul(s.y)).add(at(2).mul(s.z)).add(at(3).mul(s.w)) as unknown as V4;
  }
}

/** the floodlights in the hatch's frame, as the light a white surface 1 m off would show */
const FLOODS = HAND.floods.at.map(([x, y, h, w]) => ({ at: new THREE.Vector3(x, h, -y), power: w / (4 * Math.PI ** 2) }));

/** how much of a surface's mirror image comes back at this angle and roughness (Karis' fit): x + y */
function envShare(rough: F, nv: F) {
  const r = rough.mul(vec4(-1, -0.0275, -0.572, 0.022)).add(vec4(1, 0.0425, 1.04, -0.04));
  const a = r.x.mul(r.x).min(exp2(nv.mul(-9.28))).mul(r.x).add(r.y);
  return vec2(-1.04, 1.04).mul(a).add(r.zw);
}

type Made = { color: V3; rough: F; metal: F; coat: F; bump: F };

/** the light of one surface point, seen from the camera */
function lit(at: V3, nor: V3, light: V4, made: Made, mirror: THREE.Texture) {
  const Ng = nor.normalize().toVar();
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  const V = eye.sub(at).normalize().toVar();
  // fine bumps (metres), from how their height changes across the pixel
  const sx = dFdx(at).toVar();
  const sy = dFdy(at).toVar();
  const r1 = sy.cross(Ng);
  const r2 = Ng.cross(sx);
  const det = sx.dot(r1).toVar();
  const grad = det.sign().mul(r1.mul(dFdx(made.bump)).add(r2.mul(dFdy(made.bump))));
  const N = det.abs().mul(Ng).sub(grad).add(Ng.mul(1e-9)).normalize().toVar();
  const nv = N.dot(V).clamp(0.02, 1).toVar();

  const E = light.rgb.mul(L.lit).toVar();
  const open = light.a.toVar();
  const f0 = mix(vec3(0.04), made.color, made.metal).toVar();
  const diffuse = made.color.mul(float(1).sub(made.metal)).mul(E);

  // what it mirrors: the city and the sky where it is open to them, its own lit neighbours where it is not
  const R = modelWorldMatrix.mul(vec4(reflect(V.negate(), N), 0)).xyz.toVar();
  const seen = (rough: F) => {
    const so = nv.add(open).pow(exp2(rough.mul(-16).sub(1))).sub(1).add(open).clamp(0, 1);
    return mix(E.mul(0.32), pmremTexture(mirror, R, rough).mul(L.mirror), so) as unknown as V3;
  };
  const k = envShare(made.rough, nv);
  let spec: V3 = seen(made.rough).mul(f0.mul(k.x).add(k.y)) as unknown as V3;
  const kc = envShare(float(0.14), nv);
  spec = spec.add(seen(float(0.14)).mul(made.coat).mul(kc.x.mul(0.04).add(kc.y))) as unknown as V3;

  // the floodlights' highlights, where the baked light says they reach
  const a2 = sq(sq(made.rough.max(0.16))).toVar();
  const nvS = sqrtOf(nv.mul(nv).mul(float(1).sub(a2)).add(a2)).toVar();
  const full = float(0).toVar();
  const shine = vec3(0).toVar();
  for (const f of FLOODS) {
    const to = vec3(f.at.x, f.at.y, f.at.z).sub(at).toVar();
    const d2 = to.dot(to).max(1);
    const l = to.normalize().toVar();
    const nl = N.dot(l).max(0).toVar();
    const e = float(f.power).div(d2);
    full.addAssign(Ng.dot(l).max(0).mul(e));
    const h = l.add(V).normalize();
    const nh = N.dot(h).max(0);
    const d = nh.mul(nh).mul(a2.sub(1)).add(1);
    const vis = float(0.5).div(nl.mul(nvS).add(nv.mul(sqrtOf(nl.mul(nl).mul(float(1).sub(a2)).add(a2)))).max(0.02));
    const fr = float(1).sub(h.dot(V).clamp(0, 1)).pow(5);
    shine.addAssign(f0.add(vec3(1).sub(f0).mul(fr)).mul(a2.div(d.mul(d)).mul(vis).mul(nl).mul(e)));
  }
  const reach = lum(light.rgb).div(full.add(0.04)).clamp(0, 1);
  const flood = lin(HAND.floods.color);
  const gleam = shine.mul(reach.mul(reach)).mul(L.floods).toVar();
  // (rolls off toward its limit, so the plate's own pattern stays in it)
  const limit = mix(float(L.glint), float(L.glintFlat), smoothstep(0.85, 0.98, Ng.y));
  const rolled = gleam.div(lum(gleam).div(limit).add(1));
  spec = spec.add(rolled.mul(vec3(flood.r, flood.g, flood.b))) as unknown as V3;

  // the matt share bends over before it would glow like a lamp; what shines may
  const top = max(diffuse.r, max(diffuse.g, diffuse.b)).toVar();
  const over = top.sub(L.knee).max(0);
  const span = L.top - L.knee;
  const bent = select(top.greaterThan(L.knee), float(L.top).sub(over.div(span).negate().exp().mul(span)).div(top.max(1e-4)), float(1));
  return diffuse.mul(bent).add(spec) as unknown as V3;
}
const sqrtOf = (x: F | THREE.Node) => (x as F).sqrt() as unknown as F;

/** paint, metal and rubber */
function bodyMaterial(shared: Shared, maps: HandMaps, mirror: THREE.Texture) {
  const m = new THREE.MeshBasicNodeMaterial();
  const v = shared.vertex();
  const list = KINDS.map((k) => HAND.surfaces[k]);
  const table = (f: (s: (typeof list)[number]) => [number, number, number, number]) => uniformArray(list.map((s) => new THREE.Vector4(...f(s))), "vec4").element(v.info.y.toInt()) as unknown as V4;
  const rgb = (hex: string) => lin(hex).toArray() as [number, number, number];
  const A = varying(table((s) => [...rgb(s.color), s.rough]), "hA");
  const B = varying(table((s) => [...rgb(s.bare), s.metal]), "hB");
  const C = varying(table((s) => [s.chip, s.dirt, s.grain, s.coat]), "hC");
  const at = varying(v.at, "hAt");
  const nor = varying(v.n, "hN");
  const light = varying(shared.light(), "hL");
  const own = varying(vec4(v.own.add(v.info.w.mul(vec3(0.137, 0.291, 0.443))), v.info.z.div(255)), "hOwn");
  const ownN = varying(v.nor, "hOwnN");
  m.positionNode = v.at;

  m.colorNode = Fn(() => {
  // the grain on each piece's own three sides
  const wgt = ownN.abs().pow(4).toVar();
  const w3 = wgt.div(wgt.x.add(wgt.y).add(wgt.z).max(1e-5)).toVar();
  const q = own.xyz.div(GRAIN.tile).toVar();
  const g = texture(maps.grain, q.zy).mul(w3.x).add(texture(maps.grain, q.xz).mul(w3.y)).add(texture(maps.grain, q.xy).mul(w3.z));
  const noise = g.rgb.sub(0.5).div(GRAIN.gain).add(0.5).toVar();
  const fine = noise.x;
  const broad = noise.y;
  const chip = C.x;
  // where the pixels are wider than the chips, their edge blurs (so a worn corner stays light from afar)
  const wide = smoothstep(0.004, 0.12, fwidth(own.xyz).length()).mul(0.16);
  const worn = smoothstep(
    float(1.4).sub(chip.mul(0.24)).sub(wide),
    float(1.43).sub(chip.mul(0.22)).add(wide),
    own.w.mul(0.4).add(fine.mul(0.8)).add(broad.mul(0.85)),
  ).mul(chip.greaterThan(0.01).select(float(1), float(0))).toVar();
  const corner = smoothstep(0.42, 0.1, light.a).mul(0.7).mul(smoothstep(0.3, 0.62, fine).mul(0.55).add(0.45));
  const grime = max(smoothstep(0.72, 1.02, broad.add(fine.mul(0.5))).mul(0.55), corner).mul(C.y).toVar();
  const painted = mix(A.rgb, A.rgb.mul(0.16).add(vec3(0.018, 0.014, 0.01)), grime);
  const color = mix(painted, B.rgb, worn).toVar();
  const metal = mix(B.w, float(0.95), worn).toVar();
  const rough = mix(A.w.sub(0.06).add(fine.mul(0.12)).add(grime.mul(0.3)), float(0.44), worn).clamp(0.05, 1).toVar();
  const bump = noise.z.mul(C.z).sub(worn.mul(0.6)).mul(L.bump * 0.001);
  return lit(at, nor, light, { color, rough, metal, coat: C.w.mul(worn.oneMinus()), bump } as Made, mirror);
  })();
  return m;
}

/** the printed words and the hazard stripes: thin sheets on the paint */
function printMaterial(shared: Shared, maps: HandMaps, mirror: THREE.Texture) {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const v = shared.vertex();
  const at = varying(v.at, "pAt");
  const nor = varying(v.n, "pN");
  const light = varying(shared.light(), "pL");
  const own = varying(v.own, "pOwn");
  const ownN = varying(v.nor, "pOwnN");
  // stripes, white ink, ink that shines
  const code = v.info.y;
  const ink = code.mod(128);
  const how = varying(vec3(code.greaterThan(127).select(1, 0), ink.equal(10).select(1, 0), ink.equal(GLOW_INK).select(1, 0)), "pHow");
  m.positionNode = v.at;

  m.colorNode = Fn(() => {
  const t = uv();
  // a word: how far this is from its outline; looked up four times per pixel, so small print stays print
  const tx = dFdx(t).toVar();
  const ty = dFdy(t).toVar();
  const taps = [[0.125, 0.375], [-0.375, 0.125], [0.375, -0.125], [-0.125, -0.375]].map(([a, b]) => texture(maps.words, t.add(tx.mul(a)).add(ty.mul(b))).grad(tx.mul(0.45), ty.mul(0.45)).r.sub(128 / 255).toVar());
  // (how fast that distance grows across half a pixel: the picture's own scale)
  const px = vec2(pack.words.size[0], pack.words.size[1]);
  const soft = max(tx.mul(px).length(), ty.mul(px).length()).mul(127 / 255 / pack.words.spread).mul(0.5).clamp(0.004, 0.5);
  const word = taps.map((d) => d.div(soft).add(0.5).clamp(0, 1)).reduce((a, b) => a.add(b) as unknown as typeof a).div(4);
  // stripes: dark bars over yellow
  const bar = t.x.sub(0.5).mul(pack.stripes);
  const bw = fwidth(bar).clamp(1e-4, 0.5);
  const phase = fract(bar).sub(0.25).abs();
  const dark = float(0.25).sub(phase.min(float(1).sub(phase))).div(bw).add(0.5).clamp(0, 1);

  const S = HAND.surfaces;
  const c = (k: string) => vec3(...(lin(S[k].color).toArray() as [number, number, number]));
  const wgt = ownN.abs().pow(4).toVar();
  const w3 = wgt.div(wgt.x.add(wgt.y).add(wgt.z).max(1e-5)).toVar();
  const q = own.div(GRAIN.tile).toVar();
  const g = texture(maps.grain, q.zy).mul(w3.x).add(texture(maps.grain, q.xz).mul(w3.y)).add(texture(maps.grain, q.xy).mul(w3.z));
  const noise = g.rgb.sub(0.5).div(GRAIN.gain).add(0.5).toVar();
  const color = mix(mix(c("print"), c("print_w"), how.y), mix(c("yellow"), c("print"), dark), how.x);
  // the stripes wear thin where feet and tools rub; words stay whole
  const thin = smoothstep(1.04, 1.14, noise.x.mul(0.8).add(noise.y.mul(0.85)).add(0.12)).mul(0.6).mul(how.x);
  const shade = lit(at, nor, light, { color, rough: float(0.5), metal: float(0), coat: float(0), bump: noise.z.mul(L.bump * 0.0005) } as Made, mirror);
  const glow = lin(HAND.lamps.lamp.color).multiplyScalar(HAND.lamps.lamp.power);
  const a = mix(word, float(1).sub(thin), how.x);
  return vec4(mix(shade, vec3(glow.r, glow.g, glow.b), how.z), a);
  })();
  return m;
}

const lampColors = () =>
  uniformArray(
    LAMPS.map((k) => {
      const c = lin(HAND.lamps[k].color).multiplyScalar(HAND.lamps[k].power);
      return new THREE.Vector4(c.r, c.g, c.b, k === "beacon" ? 1 : 0);
    }),
    "vec4",
  );

/** everything that gives light: lamps, the letters, the console's screen, the beacons */
function lampMaterial(shared: Shared, still: boolean) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const v = shared.vertex();
  const c = varying(lampColors().element(v.info.y.toInt()) as unknown as V4, "lC");
  const own = varying(v.own, "lOwn");
  m.positionNode = v.at;
  // a beacon: dark glass at rest, a turning lamp behind it while the hatch works
  const near = BEACONS.map(([x, y]) => vec2(own.x.sub(x), own.z.add(y))).reduce((a, b) => select(b.length().lessThan(1), b, a) as unknown as typeof a);
  const turn = still ? float(0.6) : near.normalize().dot(vec2(time.mul(6.2).cos(), time.mul(6.2).sin())).mul(0.5).add(0.5).pow(3);
  const beacon = mix(float(0.1), turn.mul(1.5).add(0.12), shared.working);
  m.colorNode = c.rgb.mul(mix(float(1), beacon, c.w));
  return m;
}

/** the hand, its hatch and the letters once more under the deck, for the road to reflect (road/sheen.ts):
 *  the thinned model in its own light, and its lamps. What stands below the deck is not in it */
class Hung {
  private keep: { dispose(): void }[] = [];
  private down: () => void;

  constructor(model: HandModel, shared: Shared, body: THREE.BufferGeometry, lamps: THREE.BufferGeometry) {
    const v = shared.vertex();
    const colors = uniformArray(KINDS.map((k) => {
      const S = HAND.surfaces[k];
      return new THREE.Vector4(...lin(S.color).toArray(), S.metal);
    }), "vec4").element(v.info.y.toInt()) as unknown as V4;
    const light = shared.light().rgb;
    // (metal shows its surroundings, about as bright as the light on it)
    const shown = varying(colors.rgb.mul(light.min(vec3(1.4)).mul(L.lit)).mul(mix(float(1), float(0.55), colors.w)).mul(L.hung), "uC");
    const matt = hungMaterial(shown as unknown as V3);
    matt.positionNode = v.at;
    matt.maskNode = varying(v.at.y, "uH").greaterThan(0);
    const w = shared.vertex();
    const glow = varying(lampColors().element(w.info.y.toInt()) as unknown as V4, "uL");
    const bright = hungMaterial(glow.rgb.mul(L.hungLamps).mul(mix(float(1), float(0.12), glow.w)) as unknown as V3);
    bright.positionNode = w.at;
    bright.maskNode = varying(w.at.y, "uHl").greaterThan(0);
    const s = model.s;
    const group = new THREE.Group();
    flipAt(s, group.matrix).multiply(model.root.matrixWorld);
    group.matrixAutoUpdate = false;
    for (const [g, m] of [[body, matt], [lamps, bright]] as const) {
      const mesh = new THREE.Mesh(g, m);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      this.keep.push(m);
    }
    this.down = sheen.city.keep(group, s);
  }

  dispose() {
    this.down();
    this.keep.forEach((d) => d.dispose());
  }
}

/** the light its lamps, floods and letters throw on the deck: a thin sheet following the ring's floor */
function streetLight(map: THREE.Texture) {
  const G = HAND.street;
  const nx = 52;
  const nz = 6;
  const geo = new THREE.PlaneGeometry(1, 1, nx, nz);
  const p = geo.getAttribute("position") as THREE.BufferAttribute;
  const u = geo.getAttribute("uv") as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const s = districtCenter(HAND.district) + HAND.ds;
  for (let i = 0; i < p.count; i++) {
    const x = G.x[0] + (G.x[1] - G.x[0]) * u.getX(i);
    const y = G.y[0] + (G.y[1] - G.y[0]) * u.getY(i);
    toWorld(s - x, HAND.z + y, 0.02, v);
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
  const t = uv();
  const a = texture(map, t).rgb;
  // (nothing over the opening itself: the sheet would hang there)
  const mx = t.x.mul(G.x[1] - G.x[0]).add(G.x[0]);
  const my = t.y.mul(G.y[1] - G.y[0]).add(G.y[0]);
  const O = HAND.opening;
  const hole = mx.greaterThan(O.x[0] - 0.3).and(mx.lessThan(O.x[1] + 0.3)).and(my.greaterThan(O.y[0] - 0.3)).and(my.lessThan(O.y[1] + 0.3));
  m.colorNode = a.mul(a).mul(pack.groundMax).mul(L.street).mul(select(hole, float(0), float(1))).mul(airClear());
  const mesh = new THREE.Mesh(geo, m);
  mesh.renderOrder = 1;
  return mesh;
}

/** the model's numbers, wherever a scene keeps them (the lab will hold a hand of its own) */
export class HandModel {
  /** stands on the ring; the bones' frame (the hatch's middle on the deck) is its own */
  readonly root = new THREE.Group();
  readonly rig = new HandRig();
  readonly body: THREE.Mesh;
  readonly shared: Shared;
  readonly s = districtCenter(HAND.district) + HAND.ds;
  private hoses = new Hoses();
  private hoseMesh: THREE.Mesh;
  private prints: THREE.Mesh;
  private lamps: THREE.Mesh;
  private street: THREE.Mesh;
  private full: number[];
  private far = false;
  private thin: THREE.BufferGeometry;
  private hung: Hung | null = null;
  private keep: { dispose(): void }[] = [];

  constructor(scene: THREE.Object3D, maps: HandMaps, still: boolean) {
    prepare(maps);
    const k = <X extends { dispose(): void }>(x: X) => {
      this.keep.push(x);
      return x;
    };
    const mirror = k(mirrorOf(maps.mirror));
    this.shared = new Shared(this.rig.matrices);
    const geo = (name: string) => {
      const g = (scene.getObjectByName(name) as THREE.Mesh).geometry;
      // the bones move it: one bound for all it can do
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(1, 5, -2), 24);
      return g;
    };
    const body = k(bodyMaterial(this.shared, maps, mirror));
    this.body = new THREE.Mesh(geo("body"), body);
    this.prints = new THREE.Mesh(geo("prints"), k(printMaterial(this.shared, maps, mirror)));
    const lamps = geo("lamps");
    markBeacons(lamps);
    this.lamps = new THREE.Mesh(lamps, k(lampMaterial(this.shared, still)));
    k(this.hoses.geometry);
    dressHoses(this.hoses.geometry, geo("hoses"));
    this.hoseMesh = new THREE.Mesh(this.hoses.geometry, body);
    this.body.name = "giant_hand";
    this.full = [this.body, this.prints, this.lamps].map((m) => m.geometry.index!.count);

    frameAt(this.s, HAND.z, 0, this.root.matrix).multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    this.root.matrixAutoUpdate = false;
    this.root.add(this.body, this.prints, this.lamps, this.hoseMesh);
    this.street = streetLight(maps.street);
    k(this.street.geometry);
    k(this.street.material as THREE.Material);
    this.street.matrixAutoUpdate = false;
    this.thin = geo("body_far");
    this.root.updateMatrixWorld(true);
  }

  /** hangs it under the road (and takes it down again: call what this returns) */
  hang() {
    if (!roadDeck()) return () => {};
    const hung = (this.hung = new Hung(this, this.shared, this.thin, this.lamps.geometry));
    return () => {
      hung.dispose();
      if (this.hung === hung) this.hung = null;
    };
  }

  /** what lies on the deck in world space, beside the root */
  get deck() {
    return this.street;
  }

  /** moves everything to a state of the hand, and blends the light that goes with it */
  pose(s: HandState) {
    this.rig.set(s);
    this.hoses.bend(s.pitch);
    const down = clamp01((s.pitch - 13) / 77) * clamp01((8 - s.lift) / 9.26);
    const shut = clamp01((s.hand.middle[2] - 18) / 56);
    const deep = clamp01((-1.26 - s.lift) / 4.34);
    this.shared.states.value.set(1 - down, down * (1 - deep) * (1 - shut), down * (1 - deep) * shut, down * deep);
  }

  /** near: every bolt; far: the large pieces */
  detail(distance: number) {
    const far = distance > HAND.near * (this.far ? 0.94 : 1.06);
    if (far === this.far) return;
    this.far = far;
    [this.body, this.prints, this.lamps].forEach((m, i) => m.geometry.setDrawRange(0, far ? ((m.geometry.userData.big as number) ?? this.full[i]) : this.full[i]));
    this.hoseMesh.visible = !far;
  }

  /** a point of the model's frame (x, y toward the boulevard, height) on the ring */
  point(x: number, y: number, h: number, out: THREE.Vector3) {
    return out.set(x, h, -y).applyMatrix4(this.root.matrixWorld);
  }

  dispose() {
    this.keep.forEach((d) => d.dispose());
  }
}

/** the coaming's four beacons are lamps of their own */
function markBeacons(g: THREE.BufferGeometry) {
  const P = g.getAttribute("position");
  const I = g.getAttribute("_info") as THREE.BufferAttribute;
  const deck = pack.bones.indexOf("deck");
  for (let i = 0; i < P.count; i++) {
    if (Math.round(I.getX(i) * 255) !== deck || Math.round(I.getY(i) * 255) !== 0) continue;
    const [x, h, y] = [P.getX(i) * pack.scale, P.getY(i) * pack.scale, -P.getZ(i) * pack.scale];
    if (h < 0.6 && BEACONS.some(([bx, by]) => Math.hypot(x - bx, y - by) < 0.45)) I.setY(i, LAMPS.indexOf("beacon") / 255);
  }
  I.needsUpdate = true;
}

/** the hoses wear the body's material: their light from the bake, and which bone they hang on */
function dressHoses(to: THREE.BufferGeometry, from: THREE.BufferGeometry) {
  const n = to.getAttribute("position").count;
  const info = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) info.set([pack.bones.indexOf("column"), KINDS.indexOf("hose"), 0, 128], i * 4);
  to.setAttribute("_info", new THREE.BufferAttribute(info, 4, true));
  for (let s = 0; s < 4; s++) to.setAttribute(`_lit${s}`, from.getAttribute(`_lit${s}`));
  to.boundingSphere = new THREE.Sphere(new THREE.Vector3(1, 5, -2), 24);
}
