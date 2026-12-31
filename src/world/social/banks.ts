import * as THREE from "three/webgpu";
import {
  Break,
  Fn,
  If,
  Loop,
  atan,
  attribute,
  cameraPosition,
  exp,
  float,
  interleavedGradientNoise,
  mix,
  positionWorld,
  screenCoordinate,
  screenUV,
  select,
  smoothstep,
  texture,
  texture3DLevel,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { billboard, puff, quadGeometry, soft } from "../portal/fx/clouds";
import { noiseTexture } from "../portal/fx/noise";
import { buildCloudNoise, cloudNoise } from "../portal/fx/noise3d";
import { LAYER, SOCIAL } from "./config";
import type { ScreenLight } from "./screens";
import { horizonHaze } from "./skylight";

// The cloud round the social world, so it seems to stand in a sea of it:
//   Banks  a real volume of cloud in a ring round the plaza (SOCIAL.banks:
//          r0..r1), low and broken near, mounding higher far off until it meets the ceiling;
//          ray-marched through the storm's 3D billow noise (portal/fx/noise3d.ts) into a smaller
//          picture of its own before the frame (`render`), and shown by a cylinder at r0 that
//          everything nearer stands in front of. Lit from beneath by the neon of a city under it
//          (pink one way round, teal the other, as the sky's haze), by the big screens near it
//          (when they stand: SOCIAL.bigScreens), and fading into the haze with distance.
//   Drift  big soft puffs of mist between the plaza and the banks (SOCIAL.drift), thickest round
//          the screens' feet when they stand, lit by them from in front and the neon from below

type F = THREE.Node<"float">;
type V = THREE.Node<"vec3">;
type Tier = "high" | "medium" | "low";

export const BANKS = {
  /** ray-march steps per tier, and the resolution it is marched at (a fraction of the screen's) */
  steps: { high: 22, medium: 15, low: 9 } as Record<Tier, number>,
  resolution: { high: 0.42, medium: 0.36, low: 0.3 } as Record<Tier, number>,
  /** how high the volume reaches (m), where it ends however far it goes (m) */
  ceiling: 70,
  /** extinction per metre at full density */
  sigma: 0.085,
  /** the big billows' tile (m), the small ones that eat into their edges; the wind (m/s) */
  billow: 150,
  detail: 44,
  wind: [1.1, 0.35] as [number, number],
  /** the banks' tops mound round the ring: tiles of the mounds round it */
  mounds: 4,
  /** light: the dark body, the neon of the city under it (pink, teal), how high it reaches up them
   *  (m), and how bright */
  body: [0.022, 0.016, 0.04] as [number, number, number],
  belowA: [0.5, 0.1, 0.42] as [number, number, number],
  belowB: [0.08, 0.36, 0.5] as [number, number, number],
  rise: 22,
  below: 2.2,
  /** how soon they fade into the haze (per m) */
  haze: 0.0038,
  /** how far a screen's light reaches into them (m) */
  screenReach: 40,
};

const v3 = (a: [number, number, number]) => vec3(a[0], a[1], a[2]);

/** blended as light already weighted by its own opacity (premultiplied) */
const PREMULTIPLIED = {
  transparent: true,
  depthWrite: false,
  fog: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
};

/** the neon of the city under the cloud, looking from (or at) azimuth az: pink one way, teal the
 *  other (as the sky's haze, skylight.ts) */
const belowTint = (az: F) => mix(v3(BANKS.belowA), v3(BANKS.belowB), az.sin().mul(0.5).add(0.5));

/** a screen's light reaching p (its colour, softer behind it) */
function screensAt(p: V, lights: ScreenLight[], reach: number) {
  let acc: V = vec3(0);
  for (const L of lights) {
    const v = p.sub(vec3(L.at.x, L.at.y, L.at.z));
    const d = v.length().max(0.5);
    const lobe = v.div(d).dot(vec3(L.facing.x, L.facing.y, L.facing.z)).max(0).mul(0.7).add(0.3);
    acc = acc.add(L.color.mul(lobe.mul(exp(d.div(-reach)))));
  }
  return acc;
}

export class Banks {
  readonly group = new THREE.Group();
  readonly time = uniform(0);
  /** marched on its own into `target`, then shown in the scene by `mesh` */
  private scene = new THREE.Scene();
  private target: THREE.RenderTarget;
  private texel = uniform(new THREE.Vector2(1, 1));
  private size = new THREE.Vector2();
  private clear = new THREE.Color();
  private warmed = false;
  private keep: { dispose(): void }[] = [];
  readonly mesh: THREE.Mesh;

  constructor(
    lights: ScreenLight[],
    private tier: Tier,
    drift: number,
  ) {
    const B = BANKS;
    const S = SOCIAL;
    const [r0, r1] = [S.banks.r0, S.banks.r1];
    const [top0, top1] = S.banks.top;
    const steps = B.steps[tier];
    const t = this.time;
    const noise = cloudNoise();
    const N2 = texture(noiseTexture());

    // ---------------------------------------------------------------- the banks
    const geo = new THREE.CylinderGeometry(r0, r0, B.ceiling, 96, 1, true);
    geo.translate(0, B.ceiling / 2, 0);
    const march = new THREE.MeshBasicNodeMaterial({ ...PREMULTIPLIED, side: THREE.BackSide });
    const shade = Fn(() => {
      const cam = cameraPosition;
      const toP = positionWorld.sub(cam);
      const tIn = toP.length();
      const dir = toP.div(tIn);
      // where the ray leaves the ring: its outer wall, the top, or the floor
      const a = dir.xz.dot(dir.xz).max(1e-5);
      const hb = cam.xz.dot(dir.xz);
      const c = cam.xz.dot(cam.xz).sub(r1 * r1);
      const tOut = hb.negate().add(hb.mul(hb).sub(a.mul(c)).max(0).sqrt()).div(a);
      const tTop = select(dir.y.greaterThan(0.001), float(B.ceiling).sub(cam.y).div(dir.y.max(0.001)), float(1e5));
      const tFloor = select(dir.y.lessThan(-0.001), cam.y.negate().div(dir.y.min(-0.001)), float(1e5));
      const len = tOut.min(tTop).min(tFloor).sub(tIn).clamp(0, r1 * 1.2);
      const dt = len.div(steps);
      const jit = interleavedGradientNoise(screenCoordinate.xy);
      const acc = vec3(0).toVar();
      const T = float(1).toVar();
      const haze = horizonHaze(dir);
      const wind = vec3(B.wind[0], 0, B.wind[1]).mul(t);
      Loop(steps, ({ i }) => {
        const tt = tIn.add(float(i).add(jit).mul(dt));
        const p = cam.add(dir.mul(tt));
        const r = p.xz.length();
        const az = atan(p.x, p.z);
        const far = smoothstep(r0, r1 * 0.75, r);
        // its tops: higher far off, mounding round the ring (the 2D noise wraps once a tile)
        const mound = N2.sample(vec2(az.mul(B.mounds / (Math.PI * 2)), far.mul(0.7).add(0.21))).level(float(0)).r;
        const top = mix(float(top0), float(top1), far).mul(mound.mul(0.8).add(0.5)).min(B.ceiling);
        // thick low down, thinning toward its top; thin where it begins, just past the screens
        const cov = float(1)
          .sub(smoothstep(top.mul(0.2), top, p.y))
          .mul(smoothstep(r0, r0 + 30, r))
          .mul(far.mul(0.4).add(0.6))
          .clamp(0, 0.97);
        const shape = texture3DLevel(noise, p.add(wind).div(B.billow), float(0)).r;
        const body = shape.sub(float(1).sub(cov)).div(cov.max(0.02)).clamp(0, 1);
        If(body.greaterThan(0.001), () => {
          const det = texture3DLevel(noise, p.add(wind.mul(1.6)).div(B.detail).add(vec3(0.37, 0.11, 0.59)), float(0)).g;
          const d = body.sub(det.mul(0.35)).div(0.65).clamp(0, 1);
          const ext = exp(d.mul(-B.sigma).mul(dt));
          // lit from beneath (brightest at its foot), by the screens near it; its billows' tops
          // a little darker than their flanks
          const under = belowTint(az).mul(exp(p.y.div(-B.rise)).mul(B.below));
          const lit = v3(B.body)
            .add(under)
            .add(screensAt(p, lights, B.screenReach).mul(2.5))
            .mul(det.mul(0.5).add(0.75));
          const col = mix(lit, haze, float(1).sub(exp(tt.mul(-B.haze))));
          acc.addAssign(col.mul(T).mul(float(1).sub(ext)));
          T.mulAssign(ext);
        });
        If(T.lessThan(0.03), () => {
          Break();
        });
      });
      return vec4(acc, float(1).sub(T));
    });
    const out = shade();
    march.colorNode = out.xyz;
    march.opacityNode = out.w;
    const volume = new THREE.Mesh(geo, march);
    volume.frustumCulled = false;
    this.scene.add(volume);
    // its own picture: its light (weighted by its opacity) and opacity
    this.target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.target.texture.generateMipmaps = false;
    // in the scene: the picture, softly filtered up (4 taps between its pixels)
    const pic = texture(this.target.texture);
    const tap = (x: number, y: number) => pic.sample(screenUV.add(this.texel.mul(vec2(x, y))));
    const cc = tap(-0.5, -0.5).add(tap(0.5, -0.5)).add(tap(-0.5, 0.5)).add(tap(0.5, 0.5)).mul(0.25);
    const show = new THREE.MeshBasicNodeMaterial({ ...PREMULTIPLIED, side: THREE.BackSide });
    show.colorNode = cc.rgb;
    show.opacityNode = cc.a;
    this.mesh = new THREE.Mesh(geo, show);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.group.add(this.mesh);
    this.keep.push(geo, march, show, this.target);

    // ---------------------------------------------------------------- the drift
    {
      const D = S.drift;
      const rnd = mulberry(23);
      const at = new Float32Array(drift * 4);
      for (let i = 0; i < drift; i++) {
        let x: number;
        let z: number;
        if (i % 2 === 0 && lights.length) {
          // round a screen's feet (its picture's middle, brought down and out to its columns)
          const L = lights[(i / 2) % lights.length];
          const a = Math.atan2(L.at.x, L.at.z) + (rnd() - 0.5) * 0.42;
          const r = Math.hypot(L.at.x, L.at.z) + (rnd() - 0.4) * 16;
          x = Math.sin(a) * r;
          z = Math.cos(a) * r;
        } else {
          const a = rnd() * Math.PI * 2;
          const r = D.r[0] + rnd() * (D.r[1] - D.r[0]);
          x = Math.sin(a) * r;
          z = Math.cos(a) * r;
        }
        at.set([x, 2 + rnd() * 12, z, rnd()], i * 4);
      }
      const dg = quadGeometry();
      dg.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
      dg.instanceCount = drift;
      const aAt = attribute("aAt", "vec4");
      // drifting slowly round the plaza with the air
      const swing = t.mul(0.004).add(aAt.w.mul(6.3));
      const p = vec3(aAt.x.add(swing.sin().mul(3)), aAt.y.add(t.mul(0.15).add(aAt.w.mul(9)).sin().mul(0.6)), aAt.z.add(swing.cos().mul(3)));
      const size = mix(float(D.size[0]), float(D.size[1]), aAt.w);
      const { clip, viewZ } = billboard(p, size);
      const dm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
      dm.vertexNode = clip;
      const seed = varying(aAt.w);
      const az = atan(p.x, p.z);
      const lit = varying(
        v3(B.body)
          .add(belowTint(az).mul(exp(p.y.div(-B.rise)).mul(B.below * 0.35)))
          .add(screensAt(p, lights, B.screenReach * 1.2).mul(2.2)),
      );
      const fadeTo = varying(horizonHaze(p.sub(cameraPosition).normalize()));
      const dist = varying(p.sub(cameraPosition).length());
      const op = puff(seed, t, seed.mul(6.3).add(t.mul(0.01)));
      dm.colorNode = mix(lit, fadeTo, float(1).sub(exp(dist.mul(-B.haze * 1.6))));
      // never right by the camera (it would fill the view), soft where it meets the floor
      dm.opacityNode = op.mul(0.24).mul(smoothstep(14, 30, viewZ.negate())).mul(soft(viewZ, 8));
      const dmesh = new THREE.Mesh(dg, dm);
      dmesh.frustumCulled = false;
      dmesh.renderOrder = 3;
      this.group.add(dmesh);
      this.keep.push(dg, dm);
    }

    // the air: eye only, never in the floor's mirror
    this.group.traverse((o) => o.layers.set(LAYER.tunnel));
  }

  /** marches it into its picture: once per frame, after the camera has moved, before the world is
   *  drawn (and once while it warms, so its shader is ready) */
  render(gl: THREE.WebGPURenderer, camera: THREE.Camera, drawn: boolean, warming: boolean) {
    // (not drawn: its last picture would hang in the wrong place)
    this.mesh.visible = drawn || warming;
    if (warming ? this.warmed : !drawn) return;
    this.warmed = true;
    gl.getDrawingBufferSize(this.size);
    const res = BANKS.resolution[this.tier];
    const w = Math.max(1, Math.round(this.size.x * res));
    const h = Math.max(1, Math.round(this.size.y * res));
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

  update(now: number) {
    this.time.value = now;
    // its noise is the storm's, built in the background (long done by now, unless this world was
    // entered straight away)
    buildCloudNoise(3);
  }

  dispose() {
    for (const k of this.keep) k.dispose();
  }
}

/** a small seeded random (the drift is laid the same every visit) */
function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
