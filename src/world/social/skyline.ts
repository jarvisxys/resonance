import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Fn, atan, attribute, cameraPosition, exp, float, floor, fract, hash, max, mix, normalGeometry, positionWorld, select, smoothstep, step, texture, vec2, vec3, vec4 } from "three/tsl";
import { noiseTexture } from "../portal/fx/noise";
import { SOCIAL } from "./config";
import { cloudBase, horizonHaze } from "./skylight";

// The skyline round the social world: towers out in the haze framing the sign, the displays and
// the portal, every one of them set down by hand in SKYLINE below (none of it seeded). Each is a
// few stacked masses from FORMS (setbacks, twin shafts, an overhanging crown, a fin); their faces
// are dark glass in floors of windows, a few runs of them lit (warm offices, cold ones), the sky's
// haze sliding over the glass; some carry a tall sign of glyph blocks or a whole LED facade, and a
// thin neon trim runs under each mass's top. Past them, a painted band of the far city. All of it
// fades into the haze with distance, and its tops into the cloud base.

type V = THREE.Node<"vec3">;
type F = THREE.Node<"float">;

/** a mass of a tower, in fractions of the tower's width (across, seen from the plaza), depth and
 *  height: a box centred at c (across, back), s wide and deep, from y[0] up to y[1] */
type Mass = { c?: [number, number]; s: [number, number]; y: [number, number] };

const FORMS = {
  /** the landmark: three setbacks and a mast, through the clouds */
  needle: [
    { s: [1, 1], y: [0, 0.36] },
    { s: [0.74, 0.74], y: [0.36, 0.7] },
    { s: [0.46, 0.46], y: [0.7, 0.92] },
    { s: [0.05, 0.05], y: [0.92, 1] },
  ],
  /** a slab stepping back twice */
  stepped: [
    { s: [1, 1], y: [0, 0.7] },
    { c: [0.06, 0.04], s: [0.78, 0.8], y: [0.7, 0.88] },
    { c: [0.12, 0.06], s: [0.5, 0.52], y: [0.88, 1] },
  ],
  /** a broad block carrying an LED facade, a plant room on its roof */
  screen: [
    { s: [1, 1], y: [0, 0.94] },
    { c: [0.2, 0.12], s: [0.36, 0.4], y: [0.94, 1] },
  ],
  /** two shafts, one shorter, a sky bridge between */
  twin: [
    { c: [-0.27, 0], s: [0.46, 1], y: [0, 1] },
    { c: [0.27, 0.04], s: [0.46, 0.9], y: [0, 0.78] },
    { c: [0, 0.02], s: [0.1, 0.5], y: [0.56, 0.61] },
  ],
  /** a shaft under an overhanging crown and a cap */
  crown: [
    { s: [1, 1], y: [0, 0.8] },
    { s: [1.12, 1.12], y: [0.8, 0.86] },
    { s: [0.84, 0.84], y: [0.86, 0.97] },
    { s: [0.3, 0.3], y: [0.97, 1] },
  ],
  /** a thin slab side-on, a fin standing proud of it */
  blade: [
    { s: [1, 1], y: [0, 0.9] },
    { c: [0.42, 0], s: [0.16, 1.06], y: [0, 1] },
  ],
  /** two slabs crossed */
  cross: [
    { s: [1, 0.66], y: [0, 0.64] },
    { c: [0, 0.14], s: [0.66, 0.97], y: [0, 0.86] },
    { c: [0, 0.14], s: [0.4, 0.6], y: [0.86, 1] },
  ],
  /** low and wide with an LED face, a tower block rising from one end */
  podium: [
    { s: [1, 1], y: [0, 0.62] },
    { c: [-0.24, 0.1], s: [0.48, 0.7], y: [0.62, 1] },
  ],
  /** five terraces stepping up and back */
  terraced: [
    { s: [1, 1], y: [0, 0.4] },
    { c: [0.04, 0.04], s: [0.86, 0.86], y: [0.4, 0.6] },
    { c: [0.08, 0.08], s: [0.7, 0.7], y: [0.6, 0.78] },
    { c: [0.12, 0.12], s: [0.54, 0.54], y: [0.78, 0.92] },
    { c: [0.15, 0.15], s: [0.36, 0.36], y: [0.92, 1] },
  ],
  /** a wide flat slab square to the plaza */
  slab: [
    { s: [1, 1], y: [0, 0.97] },
    { c: [0, 0.12], s: [0.92, 0.5], y: [0.97, 1] },
  ],
  /** two blocks side by side, offset */
  pair: [
    { c: [-0.28, -0.08], s: [0.44, 0.8], y: [0, 1] },
    { c: [0.24, 0.14], s: [0.52, 0.7], y: [0, 0.7] },
  ],
  /** a shaft with a narrower drum on top */
  drum: [
    { s: [1, 1], y: [0, 0.84] },
    { s: [0.7, 0.7], y: [0.84, 1] },
  ],
  /** a low mass with a stair of blocks up one side */
  mass: [
    { s: [1, 1], y: [0, 0.55] },
    { c: [-0.18, 0.05], s: [0.6, 0.8], y: [0.55, 0.82] },
    { c: [-0.3, 0.1], s: [0.32, 0.5], y: [0.82, 1] },
  ],
  /** a slim shaft and a tall mast, through the clouds */
  mast: [
    { s: [1, 1], y: [0, 0.88] },
    { s: [0.6, 0.6], y: [0.88, 0.92] },
    { s: [0.04, 0.04], y: [0.92, 1] },
  ],
  /** a long low block */
  low: [{ s: [1, 1], y: [0, 1] }],
} satisfies Record<string, Mass[]>;

type Tower = {
  /** where: degrees round the plaza from +z (behind the sign) toward +x, metres out from its middle */
  at: [number, number];
  /** width (across, seen from the plaza), depth, height (m) */
  size: [number, number, number];
  form: keyof typeof FORMS;
  /** its trim's colour (NEON) */
  neon: number;
  /** neon up its corners too */
  edges?: boolean;
  /** a tall sign of glyph blocks on its face to the plaza: colour (NEON), its foot (fraction of the height) */
  sign?: [number, number];
  /** an LED facade on its face to the plaza: two colours (NEON), from and to (fractions of the height) */
  screen?: [number, number, number, number];
  /** turned off square to the plaza (degrees) */
  turn?: number;
};

/** the neon colours: pink, cyan, violet, amber, teal */
const NEON: [number, number, number][] = [
  [1.0, 0.22, 0.62],
  [0.2, 0.85, 1.0],
  [0.62, 0.32, 1.0],
  [1.0, 0.6, 0.22],
  [0.15, 0.95, 0.7],
];

/** the skyline's middle (between the portal and the sign) */
const CENTRE_Z = 4;

/** tower by tower: behind the sign, round the right, behind the portal, back round the left */
export const SKYLINE: Tower[] = [
  { at: [-12, 118], size: [20, 20, 140], form: "needle", neon: 1, edges: true },
  { at: [10, 96], size: [28, 18, 52], form: "stepped", neon: 0, sign: [1, 0.16] },
  { at: [32, 112], size: [34, 22, 58], form: "screen", neon: 2, screen: [0, 1, 0.2, 0.7] },
  { at: [55, 88], size: [30, 18, 48], form: "twin", neon: 2, sign: [3, 0.24], turn: 8 },
  { at: [80, 124], size: [24, 24, 60], form: "crown", neon: 3 },
  { at: [104, 92], size: [12, 32, 46], form: "blade", neon: 1, edges: true, turn: -12 },
  { at: [132, 108], size: [26, 24, 56], form: "cross", neon: 4, sign: [0, 0.18] },
  { at: [160, 98], size: [36, 22, 40], form: "podium", neon: 0, screen: [2, 4, 0.12, 0.56] },
  { at: [180, 128], size: [18, 18, 120], form: "mast", neon: 0, edges: true },
  { at: [-156, 96], size: [30, 20, 44], form: "terraced", neon: 2, sign: [1, 0.2] },
  { at: [-128, 112], size: [38, 14, 54], form: "slab", neon: 1, edges: true },
  { at: [-100, 90], size: [26, 20, 50], form: "pair", neon: 0, sign: [4, 0.2], turn: -6 },
  { at: [-74, 120], size: [22, 22, 62], form: "drum", neon: 1 },
  { at: [-44, 100], size: [30, 20, 36], form: "mass", neon: 3, sign: [0, 0.14] },
  { at: [-28, 150], size: [44, 28, 30], form: "low", neon: 4 },
];

/** the far city, painted on a band round everything: radius, how high it reaches (m), blocks a
 *  turn in its near row and its far row */
const FAR = { r: 250, h: 90, near: 150, far: 64 };

/** windows: floor height, window module (m) */
const WIN = { floor: 3.4, module: 1.4 };

const v3 = (c: [number, number, number]) => vec3(c[0], c[1], c[2]);
/** a NEON colour by index (a float attribute) */
const pal = (i: F): V =>
  select(i.lessThan(0.5), v3(NEON[0]), select(i.lessThan(1.5), v3(NEON[1]), select(i.lessThan(2.5), v3(NEON[2]), select(i.lessThan(3.5), v3(NEON[3]), v3(NEON[4])))));

export class Skyline {
  readonly group = new THREE.Group();
  /** a warning light on each tall tower: x, y, z, seed */
  readonly tops: Float32Array;
  private keep: { dispose(): void }[] = [];

  constructor(time: THREE.UniformNode<"float">) {
    const t = time;
    const N = texture(noiseTexture());
    const { geo, tops } = build();
    this.tops = new Float32Array(tops);

    const m = new THREE.MeshBasicNodeMaterial({ fog: false });
    m.colorNode = Fn(() => {
      const P = positionWorld;
      const n = normalGeometry;
      const Fr = attribute("aFrame", "vec4");
      const Bx = attribute("aBox", "vec4");
      const Sp = attribute("aSpan", "vec4");
      const Lk = attribute("aLook", "vec4");
      const Sc = attribute("aScreen", "vec4");
      // into the tower's own frame (+z away from the plaza), then the mass's
      const dx = P.x.sub(Fr.x);
      const dz = P.z.sub(Fr.y);
      const lx = dx.mul(Fr.z).sub(dz.mul(Fr.w)).sub(Bx.x);
      const lz = dx.mul(Fr.w).add(dz.mul(Fr.z)).sub(Bx.y);
      const nlx = n.x.mul(Fr.z).sub(n.z.mul(Fr.w));
      const nlz = n.x.mul(Fr.w).add(n.z.mul(Fr.z));
      const onX = nlx.abs().greaterThan(0.5);
      const roof = n.y.greaterThan(0.5);
      const front = nlz.lessThan(-0.5);
      // across the face, left to right as you face it (0 at its middle); to its nearer side edge
      const across = lx.mul(nlz).sub(lz.mul(nlx));
      const half = select(onX, Bx.w, Bx.z);
      const edgeD = half.sub(across.abs());
      const y = P.y;
      const below = Sp.y.sub(y);
      const H = Sp.z;
      const seed = Sp.w;
      const face = select(onX, select(nlx.greaterThan(0), float(1), float(2)), select(nlz.greaterThan(0), float(3), float(4)));

      // windows: glazing floor by floor between slim mullions and spandrels; offices lit together
      // (runs along a floor), a few lone windows; warm or cold
      const fy = y.div(WIN.floor);
      const row = floor(fy);
      const fx = across.add(half).div(WIN.module);
      const col = floor(fx);
      const inWin = smoothstep(0.46, 0.41, fract(fx).sub(0.5).abs()).mul(smoothstep(0.33, 0.28, fract(fy).sub(0.55).abs()));
      const margin = smoothstep(0.7, 1.3, edgeD).mul(step(5.4, y));
      const grp = floor(col.div(6));
      const office = hash(grp.mul(17.31).add(row.mul(3.71)).add(seed.mul(911.3)).add(face.mul(57.1)));
      const one = hash(col.mul(13.7).add(row.mul(71.3)).add(seed.mul(301.7)).add(face.mul(13.1)));
      const lit = max(step(0.76, office).mul(step(0.15, one)), step(0.97, one));
      const tint = hash(grp.add(row.mul(9.13)).add(seed.mul(77.7)).add(face));
      const winC = mix(vec3(1.0, 0.78, 0.55), vec3(0.62, 0.8, 1.0), step(0.6, tint));
      const win = winC.mul(lit.mul(inWin).mul(margin).mul(one.mul(0.35).add(0.65)).mul(0.36));
      // a lobby along the foot of the face to the plaza (on some): dim, divided by its mullions
      const lobbyGlass = smoothstep(0.47, 0.43, fract(across.div(2.2)).sub(0.5).abs());
      const lobbyOn = select(front.and(seed.greaterThan(0.4)), float(0.04), float(0));
      const lobby = vec3(1.0, 0.76, 0.52).mul(smoothstep(4.8, 4.4, y).mul(step(Sp.x, 0.5)).mul(lobbyOn).mul(lobbyGlass).mul(smoothstep(0.7, 1.3, edgeD)));

      // the glass: near black, the haze sliding over it (stronger at grazing), spandrels between floors
      const V = P.sub(cameraPosition).normalize();
      const r = V.sub(n.mul(V.dot(n).mul(2)));
      const fres = float(1).sub(V.dot(n).abs()).pow(3);
      const spandrel = smoothstep(0.34, 0.4, fract(fy).sub(0.55).abs()).mul(0.004);
      const glass = vec3(0.007, 0.006, 0.012).add(spandrel).add(horizonHaze(r).mul(fres.mul(0.6).add(0.08)));

      // neon: a trim under each mass's top (brightest on the highest), up the corners on some
      const neonC = pal(Lk.x);
      const highest = Sp.y.greaterThan(H.sub(0.01));
      const trim = exp(below.sub(0.7).abs().div(-0.08)).mul(select(highest, float(1), float(0.4)));
      const corner = exp(edgeD.div(-0.1)).mul(Lk.w).mul(0.8);
      const pulse = t.mul(seed.mul(0.5).add(0.3)).add(seed.mul(20)).sin().mul(0.12).add(0.88);
      const neon = neonC.mul(trim.add(corner).mul(pulse));

      // a tall sign: a column of glyphs (3 x 3 cells each, our own, never letters) in neon
      const sOn = Lk.y.greaterThan(0.5).and(front);
      const sx = half.sub(2.9); // its middle, toward the face's right-hand edge
      const sy0 = H.mul(Lk.z);
      const sH = H.mul(0.34).min(22);
      const gx = across.sub(sx).add(0.9).div(0.6);
      const gy = y.sub(sy0).sub(0.5).div(0.6);
      const charI = floor(gy.div(4));
      const cy = gy.sub(charI.mul(4));
      const inCol = step(0, gx).mul(step(gx, 3)).mul(step(0, gy)).mul(step(y, sy0.add(sH).sub(0.5)));
      const bit = step(0.45, hash(floor(gx).add(floor(cy).mul(3.1)).add(charI.mul(17.17)).add(seed.mul(131.1))));
      const cellIn = smoothstep(0.5, 0.36, max(fract(gx).sub(0.5).abs(), fract(cy).sub(0.5).abs()));
      const blink = step(0.06, fract(t.mul(0.37).add(charI.mul(0.29)).add(seed.mul(3.3)))); // now and then one goes dark
      const glyph = bit.mul(cellIn).mul(step(cy, 3)).mul(inCol).mul(blink);
      const pu = across.sub(sx).abs();
      const pv = y.sub(sy0.add(sH.mul(0.5))).abs();
      const inPanel = step(pu, 1.3).mul(step(pv, sH.mul(0.5)));
      const rim = exp(max(pu.sub(1.3), pv.sub(sH.mul(0.5))).abs().div(-0.05)).mul(step(pu, 1.36)).mul(step(pv, sH.mul(0.5).add(0.06)));
      const sign = pal(Lk.y.sub(1))
        .mul(glyph.mul(1.1).add(inPanel.mul(0.05)).add(rim.mul(0.55)))
        .mul(select(sOn, float(1), float(0)));

      // an LED facade over the glass: colour drifting across it like slow smoke, a bright form
      // turning in it, a light bar sweeping down, the seams of its panels
      const sw = half.mul(0.82);
      const su = across.div(sw).mul(0.5).add(0.5);
      const sv = y.sub(Sc.z).div(Sc.w.sub(Sc.z).max(1));
      const inScr = step(0, su).mul(step(su, 1)).mul(step(0, sv)).mul(step(sv, 1)).mul(select(Sc.w.greaterThan(Sc.z).and(front), float(1), float(0)));
      const aspect = Sc.w.sub(Sc.z).div(sw.mul(2));
      const q = vec2(su, sv.mul(aspect));
      const drift = N.sample(q.mul(0.55).add(vec2(t.mul(0.018), t.mul(-0.03)))).level(float(0));
      const drift2 = N.sample(q.mul(1.3).add(vec2(t.mul(-0.025), t.mul(0.012))).add(0.4)).level(float(0));
      const grad = mix(pal(Sc.x), pal(Sc.y), smoothstep(0.2, 0.8, su.add(drift.r.sub(0.5).mul(0.9))));
      const fc = vec2(t.mul(0.11).sin().mul(0.18).add(0.5), aspect.mul(t.mul(0.07).cos().mul(0.12).add(0.5)));
      const fd = q.sub(fc);
      const form = exp(fd.dot(fd).div(-0.035)).mul(drift2.b.mul(0.6).add(0.6));
      const bar = smoothstep(0.94, 1, fract(sv.mul(1.2).add(t.mul(0.08))));
      // metres to the nearest seam between its 4 m panels
      const seamX = smoothstep(0.02, 0.07, float(0.5).sub(fract(across.div(4)).sub(0.5).abs()).mul(4));
      const seamY = smoothstep(0.02, 0.07, float(0.5).sub(fract(y.div(4)).sub(0.5).abs()).mul(4));
      const seams = seamX.min(seamY);
      const screen = grad
        .mul(drift.g.mul(0.55).add(drift2.r.mul(0.25)).add(0.2))
        .add(mix(grad, vec3(1.0, 0.95, 1.0), 0.45).mul(form.mul(0.7)))
        .add(vec3(0.9, 0.9, 1.0).mul(bar.mul(0.12)))
        .mul(seams.mul(0.25).add(0.75))
        .mul(0.62);

      const facade = mix(glass.add(win).add(lobby), screen, inScr).add(neon).add(sign);
      const top = vec3(0.006, 0.005, 0.01).add(neonC.mul(exp(edgeD.div(-0.15)).mul(0.15)));
      const out = select(roof, top, facade).toVar();
      // the haze with distance (thicker low down), and the tops into the cloud base
      const dist = P.sub(cameraPosition).length();
      const hz = float(1).sub(exp(dist.div(-190))).mul(exp(y.div(-70)).mul(0.4).add(0.6));
      out.assign(mix(out, horizonHaze(V), hz));
      const cloud = smoothstep(SOCIAL.clouds.y - 12, SOCIAL.clouds.y + 2, y);
      out.assign(mix(out, cloudBase(P.x, P.z), cloud.mul(0.94)));
      return out;
    })();
    const mesh = new THREE.Mesh(geo, m);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.keep.push(geo, m);

    // the far city: two rows of blocks against the haze, painted on a band (only the blocks drawn)
    const bandGeo = new THREE.CylinderGeometry(FAR.r, FAR.r, FAR.h, 256, 1, true);
    bandGeo.translate(0, FAR.h / 2, CENTRE_Z);
    const bm = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, transparent: true, depthWrite: false });
    const band = Fn(() => {
      const P = positionWorld;
      const phi = atan(P.x, P.z.sub(CENTRE_Z)).div(Math.PI * 2); // in turns: every multiple below is whole
      const y = P.y;
      const c1 = floor(phi.mul(FAR.near));
      const h1 = hash(c1.mul(1.31)).mul(20).add(8).add(step(0.86, hash(c1.mul(7.7))).mul(18));
      const c2 = floor(phi.mul(FAR.far).add(0.37));
      const h2 = hash(c2.mul(3.17)).mul(34).add(18).add(step(0.8, hash(c2.mul(5.3))).mul(30));
      const in1 = step(y, h1);
      const in2 = step(y, h2);
      const wx = phi.mul(FAR.near * 9);
      const wy = y.div(3.2);
      const lit = step(0.93, hash(floor(wx).add(floor(wy).mul(97.3))));
      const inW = smoothstep(0.42, 0.3, fract(wx).sub(0.5).abs()).mul(smoothstep(0.36, 0.24, fract(wy).sub(0.5).abs()));
      const V = P.sub(cameraPosition).normalize();
      const haze = horizonHaze(V);
      const winC = mix(vec3(1.0, 0.66, 0.4), vec3(0.55, 0.78, 1.0), step(0.55, hash(floor(wx).mul(3.3).add(floor(wy)))));
      const nearRow = haze.mul(0.5).add(winC.mul(lit.mul(inW).mul(0.12)));
      const farRow = haze.mul(0.72).add(winC.mul(lit.mul(inW).mul(0.05)));
      const c = mix(farRow, nearRow, in1);
      const cloud = smoothstep(SOCIAL.clouds.y - 12, SOCIAL.clouds.y + 2, y);
      return vec4(mix(c, cloudBase(P.x, P.z), cloud.mul(0.94)), max(in1, in2));
    })();
    bm.colorNode = band.xyz;
    bm.opacityNode = band.w;
    const far = new THREE.Mesh(bandGeo, bm);
    far.renderOrder = -9;
    far.frustumCulled = false;
    this.group.add(far);
    this.keep.push(bandGeo, bm);
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
  }
}

/** every tower's masses as boxes in place, merged, each vertex carrying its tower's frame (centre,
 *  turn), its mass (centre in the tower's frame, half sizes, from-to heights, the tower's height,
 *  a seed) and its looks (neon, sign, corners; facade) */
function build() {
  const parts: THREE.BufferGeometry[] = [];
  const tops: number[] = [];
  SKYLINE.forEach((tw, i) => {
    const [deg, r] = tw.at;
    const a = (deg * Math.PI) / 180;
    const th = a + ((tw.turn ?? 0) * Math.PI) / 180;
    const cx = Math.sin(a) * r;
    const cz = CENTRE_Z + Math.cos(a) * r;
    const [W, D, H] = tw.size;
    const seed = (i * 0.618 + 0.13) % 1;
    let peak = 0;
    (FORMS[tw.form] as Mass[]).forEach((ms, k) => {
      const [fx, fz] = ms.c ?? [0, 0];
      const hx = (ms.s[0] * W) / 2;
      const hz = (ms.s[1] * D) / 2;
      const y0 = ms.y[0] * H;
      const y1 = ms.y[1] * H;
      const bx = fx * W;
      const bz = fz * D;
      const g = new THREE.BoxGeometry(hx * 2, y1 - y0, hz * 2);
      g.deleteAttribute("uv");
      g.translate(bx, (y0 + y1) / 2, bz);
      g.rotateY(th);
      g.translate(cx, 0, cz);
      const count = g.getAttribute("position").count;
      const each = (v: number[]) => {
        const arr = new Float32Array(count * 4);
        for (let j = 0; j < count; j++) arr.set(v, j * 4);
        return new THREE.BufferAttribute(arr, 4);
      };
      const main = k === 0;
      g.setAttribute("aFrame", each([cx, cz, Math.cos(th), Math.sin(th)]));
      g.setAttribute("aBox", each([bx, bz, hx, hz]));
      g.setAttribute("aSpan", each([y0, y1, H, seed]));
      g.setAttribute("aLook", each([tw.neon, main && tw.sign ? tw.sign[0] + 1 : 0, tw.sign ? tw.sign[1] : 0, tw.edges ? 1 : 0]));
      g.setAttribute("aScreen", each(main && tw.screen ? [tw.screen[0], tw.screen[1], tw.screen[2] * H, tw.screen[3] * H] : [0, 0, 0, 0]));
      parts.push(g);
      peak = Math.max(peak, y1);
    });
    if (H > 56) tops.push(cx, peak + 1.2, cz, seed);
  });
  const geo = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!geo) throw new Error("skyline: could not merge the towers");
  return { geo, tops };
}
