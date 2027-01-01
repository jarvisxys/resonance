import * as THREE from "three/webgpu";
import {
  abs, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, dFdx, dFdy, dot, exp, exp2, float, floor, fract, fwidth, hash, max, min, mix,
  positionWorld, screenUV, step, texture, uniform, uv, vec2, vec3, vec4,
} from "three/tsl";
import { colors } from "@/styles/tokens";
import { CIRCUMFERENCE, RADIUS, STREET } from "../ring/geometry";
import { FLOOR_TILE } from "../ring/textures";
import { ROAD } from "./config";
import { sheen } from "./sheen";

// The street's surface (config.ts says what it is for). In metres straight from the floor's UVs,
// (s, z) / FLOOR_TILE: s along the ring, z across it, so everything here bends with the ring.
//   plates  dark satin plates with a thin gap between them, whole parts of the ring long. Each is its
//           own piece: a shade lighter or darker, its own part of the scanned wear, laid a fraction of
//           a degree off level, so a streak of light steps a little from one plate to the next
//   light   what the city's windows, signs and lamps really throw on the ground there, and the soft
//           dark at the foot of walls, baked from the real buildings (road_light.py)
//   sheen   the city's reflection, already spread the way a satin floor spreads it (sheen.ts)

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

/** the light map's layout (road_light.py, encode.py): ten districts in two columns, each a little over
 *  its own stretch of the ring at both ends */
const MAP = { cols: 2, rows: 5, s: 204.8, z: 122.88 };
const DISTRICT = CIRCUMFERENCE / 10;

/** the strengths, adjustable while the page runs (dev: window.__deck.f0.value = 0.2); `view` shows one
 *  part alone: 1 light, 2 reflection on the floor, 3 the spread picture, 4 wear, 5 plates */
export const deckLive = {
  light: uniform(ROAD.light.gain),
  sheen: uniform(ROAD.sheen.gain),
  f0: uniform(ROAD.sheen.f0),
  color: uniform(1),
  wear: uniform(ROAD.surface.wear.rough),
  patch: uniform(ROAD.surface.patch.amount),
  knee: uniform(ROAD.sheen.knee),
  view: uniform(0),
};

/** how much of a pixel a line of width w covers, its middle d away, the pixel px wide (exact, so it never flickers) */
const line = (d: F, w: number, px: F) => min(d.add(px.mul(0.5)), float(w / 2)).sub(max(d.sub(px.mul(0.5)), float(-w / 2))).max(0).div(px);

/** the mirror share of a rough surface seen at an angle (Karis' fit of the split-sum table) */
const share = (f0: F, rough: F, nov: F) => {
  const r = vec4(-1, -0.0275, -0.572, 0.022).mul(rough).add(vec4(1, 0.0425, 1.04, -0.04));
  const a = min(r.x.mul(r.x), exp2(nov.mul(-9.28))).mul(r.x).add(r.y);
  return f0.mul(a.mul(-1.04).add(r.z)).add(a.mul(1.04).add(r.w)).max(0);
};

/** the floor's own up, and how squarely the eye looks at it (1 from straight above) */
const looking = () => {
  const V = positionWorld.sub(cameraPosition).normalize();
  const N = vec3(positionWorld.x.div(-RADIUS), positionWorld.y.div(-RADIUS), 0);
  return { V, N, nov: dot(V, N).negate().clamp(0, 1) };
};

/** very bright lights stop growing, their colour stays */
const shoulder = (c: V3) => c.div(max(max(c.x, c.y), c.z).mul(deckLive.knee).add(1)) as unknown as V3;

/** the same reflection on something else that lies on the street (the road displays' glass) */
export function streetSheen(rough: number, strength = 1): V3 {
  return shoulder(sheen.picture.sample(screenUV).rgb as unknown as V3).mul(share(deckLive.f0 as unknown as F, float(rough), looking().nov)).mul(deckLive.sheen).mul(sheen.on).mul(strength) as unknown as V3;
}

export function makeDeck(maps: { light: THREE.Texture; wear: THREE.Texture }) {
  const S = ROAD.surface;
  const P = ROAD.plate;
  const sz = uv().mul(FLOOR_TILE).toVar();
  const s = sz.x;
  const z = sz.y;
  const az = abs(z);
  const road = step(az, STREET);

  // ---- the plates
  const wide = mix(float(P.walk.wide), float(P.lanes[1]), road);
  const along = s.div(P.len);
  const cross = mix(az.sub(STREET), z.add(STREET), road).div(wide);
  const fs = fract(along);
  const fz = fract(cross);
  const px = max(fwidth(s), 1e-4);
  const pz = max(fwidth(z), 1e-4);
  const gapS = min(fs, fs.oneMinus()).mul(P.len);
  const gapZ = min(fz, fz.oneMinus()).mul(wide);
  const seam = max(line(gapS, P.seam, px), line(gapZ, P.seam, pz)).toVar();
  const edge = max(line(gapS, P.seam + 2 * P.edge, px), line(gapZ, P.seam + 2 * P.edge, pz)).sub(seam).max(0);
  const id = floor(along).add(floor(cross).mul(401)).add(mix(step(0, z).mul(8000).add(9000), float(0), road));
  const h1 = hash(id);
  const h2 = hash(id.add(0.37));
  const h3 = hash(id.add(0.71));

  // ---- the scanned wear: each plate shows its own part of it
  const at = sz.div(S.wear.tile);
  const wear = texture(maps.wear, at.add(vec2(h1, h2).mul(7.3))).grad(dFdx(at), dFdy(at)).r.sub(0.5).mul(2).toVar();
  const patch = texture(maps.wear, sz.div(S.patch.tile)).level(float(5)).r.sub(0.5).mul(6).clamp(-1, 1);

  const col = mix(vec3(...(S.walk.color as [number, number, number])), vec3(...(S.road.color as [number, number, number])), road)
    .mul(h1.sub(0.5).mul(2 * S.vary.color).add(1))
    .mul(wear.mul(S.wear.color).add(1).max(0.2));
  const albedo = mix(col, vec3(...(S.seam.color as [number, number, number])), seam).mul(deckLive.color).toVar();
  const rough = mix(float(S.walk.rough), float(S.road.rough), road)
    .add(h2.sub(0.5).mul(2 * S.vary.rough))
    .add(wear.mul(0.1))
    .clamp(0.12, 0.9);

  // ---- the city's light
  const near = s.div(DISTRICT).add(0.5).floor();
  const k = near.mod(10);
  const u = s.sub(near.mul(DISTRICT)).div(MAP.s).add(0.5);
  const v = z.div(MAP.z).add(0.5);
  const cell = vec2(k.mod(MAP.cols), k.div(MAP.cols).floor());
  const scale = vec2(1 / (MAP.s * MAP.cols), 1 / (MAP.z * MAP.rows));
  const baked = texture(maps.light, vec2(u, v).add(cell).div(vec2(MAP.cols, MAP.rows))).grad(dFdx(sz).mul(scale), dFdy(sz).mul(scale)).rgb;
  const light = baked.div(baked.oneMinus().max(0.02)).mul(deckLive.light);
  const cyan = new THREE.Color(colors.ionCyan);
  const glow = vec3(cyan.r, cyan.g, cyan.b).mul(exp(abs(az.sub(STREET)).div(-ROAD.light.edge[1])).mul(ROAD.light.edge[0]));

  // ---- the reflection
  const { V, N, nov } = looking();
  // how this plate lies, a hair off level, bends what it shows: nothing where a thing touches the
  // floor, more the farther off it hangs
  const far = sheen.picture.sample(screenUV).a;
  const tilt = vec3(N.y, N.x.negate(), 0).mul(h2.sub(0.5)).add(vec3(0, 0, 1).mul(h3.sub(0.5))).mul(2 * S.vary.tilt);
  const bent = V.add(N.mul(dot(V, tilt)).sub(tilt.mul(dot(V, N))).mul(far.mul(2)));
  const clip = cameraProjectionMatrix.mul(vec4(cameraViewMatrix.mul(vec4(bent, 0)).xyz, 0));
  const here = vec2(clip.x.div(clip.w).mul(0.5).add(0.5), float(0.5).sub(clip.y.div(clip.w).mul(0.5)));
  const dull = clamp(wear.mul(deckLive.wear).add(patch.mul(deckLive.patch)).add(h1.sub(0.5).mul(2 * S.vary.shine)), -0.6, 0.9);
  const seen = shoulder(sheen.picture.sample(clamp(here, vec2(0.001), vec2(0.999))).level(dull.max(0).mul(2)).rgb as unknown as V3);
  const mirror = share(deckLive.f0 as unknown as F, rough, nov).mul(dull.oneMinus()).mul(seam.oneMinus()).mul(edge.mul(0.5).add(1)).mul(deckLive.sheen);
  const sheenLight = seen.mul(mirror).mul(sheen.on);

  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = albedo;
  m.roughnessNode = float(S.liveRough);
  m.metalnessNode = float(0);
  m.emissiveNode = albedo.mul(light).add(glow.mul(seam.oneMinus())).add(sheenLight);

  if (process.env.NODE_ENV !== "production") {
    const only: V3[] = [light.mul(0.05), sheenLight, seen, vec3(wear.mul(0.25).add(0.25)), albedo.mul(6)] as unknown as V3[];
    const v = deckLive.view;
    const shown = only.reduce((sum, x, i) => sum.add(x.mul(step(abs(v.sub(i + 1)), 0.1))) as unknown as V3, vec3(0) as unknown as V3);
    const full = step(v, 0.5);
    m.emissiveNode = mix(shown, m.emissiveNode as V3, full) as unknown as V3;
    m.colorNode = albedo.mul(full);
    Object.assign(window, { __deck: deckLive });
  }
  return m;
}

/** the deck's textures as the material reads them */
export function prepDeck(light: THREE.Texture, wear: THREE.Texture) {
  light.colorSpace = THREE.SRGBColorSpace;
  light.flipY = false;
  light.generateMipmaps = true;
  light.anisotropy = 8;
  light.needsUpdate = true;
  wear.colorSpace = THREE.NoColorSpace;
  wear.wrapS = wear.wrapT = THREE.RepeatWrapping;
  wear.generateMipmaps = true;
  wear.anisotropy = 8;
  wear.needsUpdate = true;
  return { light, wear };
}
