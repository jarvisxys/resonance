import * as THREE from "three/webgpu";
import {
  Break,
  Fn,
  If,
  Loop,
  atan,
  attribute,
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  cameraPosition,
  clamp,
  cos,
  exp,
  float,
  interleavedGradientNoise,
  length,
  log,
  max,
  mix,
  modelViewMatrix,
  modelWorldMatrixInverse,
  perspectiveDepthToViewZ,
  positionGeometry,
  positionLocal,
  screenCoordinate,
  screenUV,
  select,
  sin,
  smoothstep,
  texture,
  texture3DLevel,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  viewportDepthTexture,
} from "three/tsl";
import { PORTAL } from "../config";
import { noiseTexture } from "./noise";
import { buildCloudNoise, cloudNoise } from "./noise3d";

// Clouds for the summon:
//   Storm  a vortex of dark cloud gathering over the crystal (a ray-marched volume), turning faster
//          toward its eye, lit from below by the city, from inside by its own lightning, and
//          glowing where the energy gathers
//   Mist   cold mist pouring out of the open portal (soft puffs: camera-facing quads shaded with
//          moving noise), sinking, rolling across the landing and down the steps, lit by the
//          portal; and the bright breath it throws out as it bursts open. It fades where it meets
//          the floor or the stone (soft particles), so no puff shows a hard edge.

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

/** a puff's opacity at its quad's uv: a ragged blob of the noise texture (noise.ts), drifting */
export const puff = Fn(([seed, t, spin]: [F, F, F]) => {
  const q = uv().sub(0.5).mul(2);
  const c = cos(spin);
  const s = sin(spin);
  const r = vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c)));
  const off = vec2(seed.mul(0.713), seed.mul(0.377));
  const n1 = texture(noiseTexture(), r.mul(0.3).add(off).add(vec2(t.mul(0.004), 0))).r;
  const n2 = texture(noiseTexture(), r.mul(0.75).add(off.mul(1.9)).sub(vec2(0, t.mul(0.007)))).g;
  const n = n1.mul(0.68).add(n2.mul(0.32));
  const body = float(1).sub(smoothstep(0.12, 1.0, q.length().add(n.sub(0.5).mul(0.8))));
  return clamp(body.mul(n.mul(1.3).add(0.1)), 0, 1);
});

/** fades a puff where the scene behind it is close: no hard line where it cuts the floor */
export function soft(viewZ: F, range: number) {
  const scene = perspectiveDepthToViewZ(viewportDepthTexture().x, cameraNear, cameraFar);
  return clamp(viewZ.sub(scene).div(range), 0, 1);
}

/** a camera-facing quad of `size` (m) round `center` (group frame); returns clip position and
 *  the view-space depth for the fragment */
export function billboard(center: V3, size: F) {
  const pv = modelViewMatrix.mul(vec4(center, 1)).xyz;
  const corner = positionGeometry.xy.mul(size.mul(0.5));
  return { clip: cameraProjectionMatrix.mul(vec4(pv.xy.add(corner), pv.z, 1)), viewZ: varying(pv.z) };
}

export const quadGeometry = () => {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.getAttribute("position"));
  geo.setAttribute("uv", quad.getAttribute("uv"));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geo;
};

// ------------------------------------------------------------------------------------- storm

export const STORM = {
  /** the cloud deck (m, the tower's frame): its base and top, how far it reaches round the axis;
   *  the clear eye over the crystal, and how far the wall cloud round the eye hangs below the base */
  base: 190,
  top: 242,
  reach: 175,
  eye: 13,
  wallDrop: 12,
  /** ray-march steps per tier, and the resolution it is marched at (fraction of the screen's;
   *  clouds are soft, so a smaller picture, softly filtered up, loses nothing); its density
   *  (extinction per metre, full density) */
  steps: { high: 18, medium: 13, low: 8 },
  resolution: { high: 0.42, medium: 0.38, low: 0.32 },
  sigma: 0.09,
  /** its billows, laid round the eye (log-polar, so they stretch along the turning bands and
   *  shrink toward the eye): tiles round it and per unit of log radius, height (m) of a tile; the
   *  tile (m) of the small billows that eat into their edges */
  around: 7,
  outward: 2.2,
  tall: 70,
  /** the same billows unstretched (m a tile), blended in so the pattern never repeats round it; the
   *  tile (m) of its large thick and thin patches */
  plain: 120,
  patches: 520,
  detail: 38,
  /** spiral bands: how many, how tightly they wind */
  arms: 3,
  wind: 0.9,
  /** turning (rad/s) at the eye, falling off outward over `spinFall` m; the shear eases off over
   *  `shearFor` s (so it never winds itself into rings), leaving it turning as one at `drift` */
  spin: 0.34,
  spinFall: 26,
  shearFor: 16,
  drift: 0.05,
  /** how much further out it is drawn in from as it forms */
  pull: 0.6,
  /** light: the dark body, the city's glow on its underside, a strike's light (and how far it
   *  spreads through the cloud, m; how soon it re-flashes with the bolt's return strokes, s), the
   *  energy gathering in the eye */
  body: [0.006, 0.007, 0.013],
  city: [0.075, 0.04, 0.11],
  flash: [0.8, 0.86, 1.0],
  flashReach: 26,
  reflash: [0.07, 0.15],
  eyeA: [0.22, 0.62, 1.0],
  eyeB: [0.55, 0.28, 1.0],
  /** the energy glowing in the eye itself, a column over the crystal */
  column: [0.14, 0.42, 1.0],
};

const v3c = (a: number[]) => vec3(a[0], a[1], a[2]);

/** blended as light already weighted by its own opacity (premultiplied): a glow with nothing to
 *  hide (the eye's column) still adds its light where the cloud is clear */
const PREMULTIPLIED = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
};

/** A storm gathering over the crystal: a real volume of cloud, ray-marched through 3D billow noise
 *  (noise3d.ts) inside a cylinder over the tower: a dark body turning in spiral bands round a clear
 *  eye, the wall cloud round the eye hanging low, faster toward the middle, drawn in as it forms.
 *  Lit by the city from below, from inside along each bolt of its lightning, and by the energy
 *  gathering in the eye. It is marched into a smaller picture of its own before the frame
 *  (`render`), and `mesh`, the same cylinder in the scene, shows that picture: the city's depth
 *  test lets the tower stand in front of it, and the lightning is drawn over it. */
export class Storm {
  /** in the scene: shows the marched picture */
  readonly mesh: THREE.Mesh;
  /** marched on its own, in the tower's frame (`frame`: its matrix set to the tower's) */
  readonly scene = new THREE.Scene();
  readonly frame = new THREE.Group();
  /** 0..1: the storm forming (drawn in and condensing) and clearing */
  readonly amount = uniform(0);
  /** a strike lighting it from inside: brightness, along the bolt from flashAt to flashTo */
  readonly flash = uniform(0);
  readonly flashAt = uniform(new THREE.Vector3(0, 200, 0));
  readonly flashTo = uniform(new THREE.Vector3(0, 200, 0));
  /** the eye's glow, where the energy gathers before it strikes */
  readonly eye = uniform(0);
  readonly time = uniform(0);
  /** how far it has turned: the sheared part and the steady drift (from how long it has turned) */
  private shear = uniform(0);
  private drift = uniform(0);
  private tau = 0;
  private last = -1;
  private reflash: number[] = [];
  private level = 0;
  private geo: THREE.CylinderGeometry;
  private mat: THREE.MeshBasicNodeMaterial;
  private show: THREE.MeshBasicNodeMaterial;
  private volume: THREE.Mesh;
  private target: THREE.RenderTarget;
  private texel = uniform(new THREE.Vector2(1, 1));
  private warmed = false;
  private size = new THREE.Vector2();
  private clear = new THREE.Color();

  constructor(
    axis: THREE.Vector3,
    steps: number,
    private resolution: number,
  ) {
    const S = STORM;
    const y0 = S.base - S.wallDrop - 4;
    const y1 = S.top + 2;
    // the volume it fills; the march starts where the ray enters it (its near faces)
    this.geo = new THREE.CylinderGeometry(S.reach, S.reach, y1 - y0, 64, 1, false);
    this.geo.translate(axis.x, (y0 + y1) / 2, axis.z);
    const m = new THREE.MeshBasicNodeMaterial(PREMULTIPLIED);
    const noise = cloudNoise();
    const ax = axis.x;
    const az = axis.z;
    const shade = Fn(() => {
      const cam = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const toP = positionLocal.sub(cam);
      const tIn = length(toP);
      const dir = toP.div(tIn);
      const tTop = float(y1).sub(cam.y).div(dir.y.max(0.002));
      const len = tTop.sub(tIn).clamp(0, steps * 14);
      const dt = len.div(steps);
      const jit = interleavedGradientNoise(screenCoordinate.xy);
      const acc = vec3(0).toVar();
      const T = float(1).toVar();
      const amount = this.amount.min(1);
      const pull = float(1).add(float(1).sub(amount).mul(S.pull));
      // its large thick and thin patches barely change along one ray: read once, mid-deck
      const mid = cam.add(dir.mul(tIn.add(len.mul(0.35))));
      const patch = texture(noiseTexture(), vec2(mid.x.sub(ax), mid.z.sub(az)).div(S.patches)).level(float(0)).r;
      const fa = this.flashAt;
      const ba = this.flashTo.sub(fa);
      const bb = ba.dot(ba).max(0.001);
      Loop(steps, ({ i }) => {
        const p = cam.add(dir.mul(tIn.add(float(i).add(jit).mul(dt))));
        const qx = p.x.sub(ax);
        const qz = p.z.sub(az);
        const r = vec2(qx, qz).length().max(0.01);
        // turning: faster toward the eye
        const phi = float(S.spin).div(r.div(S.spinFall).add(1)).mul(this.shear).add(this.drift);
        const c = cos(phi);
        const s = sin(phi);
        const rx = qx.mul(c).add(qz.mul(s));
        const rz = qz.mul(c).sub(qx.mul(s));
        const ang = atan(rz, rx);
        const lr = log(r.mul(pull));
        const swirl = texture3DLevel(noise, vec3(ang.mul(S.around / (Math.PI * 2)), lr.mul(S.outward), p.y.div(S.tall)), float(0)).r;
        const plain = texture3DLevel(noise, vec3(rx, p.y, rz).div(S.plain).add(vec3(0.53, 0.29, 0.71)), float(0)).r;
        const shape = swirl.mul(0.5).add(plain.mul(0.5)).sub(0.5).mul(1.3).add(0.5);
        // the wall cloud round the eye, hanging lower (and thicker) as the energy gathers
        const wall = exp(r.sub(S.eye + 15).div(15).pow(2).negate());
        const yb = float(S.base).sub(wall.mul(this.eye.mul(0.6).add(0.4)).mul(S.wallDrop));
        const hp = smoothstep(yb, yb.add(10), p.y).mul(float(1).sub(smoothstep(S.top - 20, S.top, p.y)));
        const rad = smoothstep(S.eye, S.eye + 8, r).mul(float(1).sub(smoothstep(S.reach * 0.6, S.reach * 0.97, r)));
        // the spiral bands, turning with it
        const band = sin(ang.mul(S.arms).add(lr.mul(S.wind * S.arms)).add(patch.mul(4))).mul(0.5).add(0.5);
        // as it forms: a veil spreading and thickening, not puffs popping in
        const cov = rad
          .mul(hp)
          .mul(band.mul(0.35).add(0.45).add(patch.mul(0.35)).add(wall.mul(0.3)))
          .mul(amount.mul(0.45).add(0.55))
          .clamp(0, 0.98);
        const body = shape.sub(float(1).sub(cov)).div(cov.max(0.02)).clamp(0, 1);
        // the energy in the eye: a glowing column over the crystal (light only, nothing to hide)
        If(r.lessThan(S.eye * 2), () => {
          const col = v3c(S.column)
            .mul(this.eye.mul(exp(r.div(S.eye * 0.85).pow(2).negate())))
            .mul(smoothstep(S.base - S.wallDrop - 2, S.base + 4, p.y).mul(float(1).sub(smoothstep(S.base + 10, S.top, p.y))));
          acc.addAssign(col.mul(T).mul(dt).mul(0.024));
        });
        If(body.greaterThan(0.001), () => {
          const det = texture3DLevel(noise, vec3(rx, p.y, rz).div(S.detail).add(vec3(0.37, 0.11, 0.59)), float(0)).g;
          const d = body.sub(det.mul(0.4)).div(0.6).clamp(0, 1).mul(amount);
          const ext = exp(d.mul(-S.sigma).mul(dt));
          // the city's glow on its underside (seen through what is in front of it, much as the
          // light comes up through what is under it); a strike's light along its bolt; the eye
          const under = float(1).sub(smoothstep(yb, yb.add(30), p.y));
          const city = v3c(S.city)
            .mul(T.mul(0.75).add(0.25))
            .mul(under.mul(0.8).add(0.2))
            .mul(smoothstep(6, 70, r).mul(0.5).add(0.5));
          const pa = p.sub(fa);
          const seg = pa.sub(ba.mul(pa.dot(ba).div(bb).clamp(0, 1))).length();
          const fl = v3c(S.flash).mul(this.flash.mul(exp(seg.div(-S.flashReach))).mul(2.6));
          const eyeL = mix(v3c(S.eyeA), v3c(S.eyeB), det)
            .mul(this.eye)
            .mul(exp(r.sub(S.eye).max(0).div(-14)))
            .mul(exp(p.y.sub(yb).max(0).div(-26)))
            .mul(0.9);
          acc.addAssign(v3c(S.body).add(city).add(fl).add(eyeL).mul(T).mul(float(1).sub(ext)));
          T.mulAssign(ext);
        });
        If(T.lessThan(0.04), () => {
          Break();
        });
      });
      return vec4(acc, float(1).sub(T));
    });
    const out = shade();
    m.colorNode = out.xyz;
    m.opacityNode = out.w;
    this.mat = m;
    this.volume = new THREE.Mesh(this.geo, m);
    this.volume.frustumCulled = false; // always drawn, so it compiles while the city loads
    this.frame.matrixAutoUpdate = false;
    this.frame.add(this.volume);
    this.scene.add(this.frame);
    // its own picture: its light (weighted by its opacity) and opacity
    this.target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.target.texture.generateMipmaps = false;
    // in the scene: the picture, softly filtered up (4 taps between its pixels)
    const pic = texture(this.target.texture);
    const tap = (x: number, y: number) => pic.sample(screenUV.add(this.texel.mul(vec2(x, y))));
    const c = tap(-0.5, -0.5).add(tap(0.5, -0.5)).add(tap(-0.5, 0.5)).add(tap(0.5, 0.5)).mul(0.25);
    this.show = new THREE.MeshBasicNodeMaterial(PREMULTIPLIED);
    this.show.colorNode = c.rgb;
    this.show.opacityNode = c.a;
    this.mesh = new THREE.Mesh(this.geo, this.show);
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  /** marches it into its picture: once per frame, after the camera has moved, before the city is
   *  drawn (and once while the city loads, so its shader is ready) */
  render(gl: THREE.WebGPURenderer, camera: THREE.Camera, warming: boolean) {
    if (warming ? this.warmed : !this.mesh.visible) return;
    this.warmed = true;
    gl.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.round(this.size.x * this.resolution));
    const h = Math.max(1, Math.round(this.size.y * this.resolution));
    if (this.target.width !== w || this.target.height !== h) {
      this.target.setSize(w, h);
      this.texel.value.set(1 / w, 1 / h);
    }
    const target = gl.getRenderTarget();
    const mrt = gl.getMRT();
    const auto = gl.autoClear;
    const alpha = gl.getClearAlpha();
    gl.getClearColor(this.clear);
    gl.setMRT(null);
    gl.setRenderTarget(this.target);
    gl.setClearColor(0x000000, 0);
    gl.autoClear = true;
    gl.render(this.scene, camera);
    gl.setRenderTarget(target);
    gl.setMRT(mrt);
    gl.setClearColor(this.clear, alpha);
    gl.autoClear = auto;
  }

  /** a bolt lighting it from inside, from a to b; it re-flashes with the bolt's return strokes */
  light(a: THREE.Vector3, b: THREE.Vector3, level = 1) {
    this.flash.value = Math.max(this.flash.value, level);
    this.flashAt.value.copy(a);
    this.flashTo.value.copy(b);
    this.level = level;
    const [r0, r1] = STORM.reflash;
    const now = this.time.value;
    this.reflash = [now + r0 + Math.random() * (r1 - r0), now + r0 * 2 + Math.random() * (r1 - r0) * 2];
  }

  update(now: number) {
    const dt = this.last < 0 ? 0 : Math.min(0.1, now - this.last);
    this.last = now;
    this.time.value = now;
    // the flash dies away, re-brightening with the return strokes
    this.flash.value *= Math.exp(-dt * 9);
    while (this.reflash.length && now >= this.reflash[0]) {
      this.reflash.shift();
      this.flash.value = Math.max(this.flash.value, this.level * (0.55 + Math.random() * 0.3));
    }
    const on = this.amount.value > 0.002;
    this.tau = on ? this.tau + dt : 0;
    this.shear.value = STORM.shearFor * (1 - Math.exp(-this.tau / STORM.shearFor));
    this.drift.value = STORM.drift * this.tau;
    this.mesh.visible = on;
    // its noise is built in the background, a little each frame, long before anyone summons it
    buildCloudNoise(3);
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
    this.show.dispose();
    this.target.dispose();
  }
}

// -------------------------------------------------------------------------------------- mist

const M = 900;

/** the landing and the steps under the mist (group frame: y up, z = -toward the boulevard) */
const floorAt = (x: F, z: F) => {
  const P = PORTAL;
  const y = z.negate(); // the model's y
  const steps = clamp(float(P.floor).sub(y.sub(P.landing.y1).mul(P.floor / (P.steps.n * P.steps.tread))), 0, P.floor);
  return mix(steps, float(0), smoothstep(P.landingBox / 2 - 0.4, P.landingBox / 2 + 0.8, x.abs()));
};

export class Mist {
  readonly mesh: THREE.Mesh;
  readonly time = uniform(0);
  /** the portal's light on the mist, 0..1 (state: portalGlow) */
  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.MeshBasicNodeMaterial;
  private p = new Float32Array(M * 4);
  private v = new Float32Array(M * 4);
  private t = new Float32Array(M * 4);
  private next = 0;
  private dirtyFrom = M;
  private dirtyTo = 0;

  constructor(glow: F, gate: THREE.Vector3) {
    for (let i = 0; i < M; i++) this.t[i * 4] = 1e9;
    const geo = quadGeometry();
    geo.setAttribute("aP", new THREE.InstancedBufferAttribute(this.p, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aV", new THREE.InstancedBufferAttribute(this.v, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aT", new THREE.InstancedBufferAttribute(this.t, 4).setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount = M;
    this.geo = geo;
    const aP = attribute("aP", "vec4"); // origin, start size
    const aV = attribute("aV", "vec4"); // velocity, end size
    const aT = attribute("aT", "vec4"); // birth, life, kind (0 mist, 1 burst breath), seed
    const t = this.time;
    const age = max(t.sub(aT.x), 0);
    const a = age.div(aT.y);
    const alive = a.lessThan(1).and(t.greaterThanEqual(aT.x));
    // slowing as it spreads; mist sinks onto the floor and rolls along it
    const k = mix(float(0.45), float(1.6), aT.z);
    const travel = float(1).sub(exp(k.negate().mul(age))).div(k);
    const p0 = aP.xyz.add(aV.xyz.mul(travel));
    const size = mix(aP.w, aV.w, a.sqrt());
    const ground = floorAt(p0.x, p0.z).add(size.mul(0.28));
    const p = vec3(p0.x, mix(max(ground, aP.y.sub(age.mul(0.9))), p0.y, aT.z), p0.z);
    const { clip, viewZ } = billboard(p, size);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.vertexNode = select(alive, clip, vec4(0, 0, -2, 1));
    const seed = varying(aT.w);
    const kind = varying(aT.z);
    const life = varying(a);
    const near = varying(exp(p.sub(vec3(gate.x, gate.y, gate.z)).length().div(-8)));
    const op = puff(seed, t, seed.mul(6.3).add(t.mul(mix(float(0.05), float(0.4), kind))));
    const fade = smoothstep(0, 0.15, life).mul(float(1).sub(smoothstep(0.55, 1, life)));
    // cold blue-violet, lit by the portal near it; the breath is bright energy
    const tint = mix(vec3(0.3, 0.6, 1.0), vec3(0.58, 0.38, 1.0), seed);
    const mistC = vec3(0.012, 0.015, 0.024).add(tint.mul(glow.mul(near.mul(0.75).add(0.04))));
    const breath = mix(vec3(0.55, 0.85, 1.0), tint, life).mul(float(1.1).mul(float(1).sub(life)));
    m.colorNode = mix(mistC, breath, kind);
    m.opacityNode = op.mul(fade).mul(mix(float(0.2), float(0.38), kind)).mul(soft(viewZ, 1.2));
    this.mat = m;
    this.mesh = new THREE.Mesh(geo, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  /** one puff: kind 0 mist (sinks and rolls on the floor), 1 the burst's breath */
  spawn(o: THREE.Vector3, v: THREE.Vector3, size: [number, number], life: number, kind: 0 | 1 = 0) {
    const i = this.next;
    this.next = (this.next + 1) % M;
    this.p.set([o.x, o.y, o.z, size[0]], i * 4);
    this.v.set([v.x, v.y, v.z, size[1]], i * 4);
    this.t.set([this.time.value, life, kind, Math.random()], i * 4);
    this.dirtyFrom = Math.min(this.dirtyFrom, i);
    this.dirtyTo = Math.max(this.dirtyTo, i + 1);
    if (this.next === 0) {
      this.dirtyFrom = 0;
      this.dirtyTo = M;
    }
  }

  update(now: number) {
    this.time.value = now;
    if (this.dirtyTo <= this.dirtyFrom) return;
    for (const name of ["aP", "aV", "aT"]) {
      const a = this.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(this.dirtyFrom * 4, (this.dirtyTo - this.dirtyFrom) * 4);
      a.needsUpdate = true;
    }
    this.dirtyFrom = M;
    this.dirtyTo = 0;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
