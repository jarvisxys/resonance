import * as THREE from "three/webgpu";
import { Fn, cross, dot, exp, float, fract, materialReference, max, min, positionView, screenCoordinate, screenUV, smoothstep, sqrt, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { KIT_LOOK } from "../kit/kit";
import { LOOK } from "../look/look";
import { SPACE } from "../look/Space";
import { RADIUS, deltaS, frameAt } from "../ring/geometry";
import type { Tier } from "../store";
import { ROAD } from "./config";

// What the street reflects. A mirror plane cannot do it: the floor is the inside of a cylinder, so
// 50 m along the ring it has already risen 4 m and turned 9 degrees. Instead the city is hung once
// more under the floor, every building mirrored in its own piece of the ring (its foot meets its
// reflection's foot everywhere), and drawn from the real camera into a small picture of its own.
// Nothing of the real scene is drawn twice or changed: the hung city is a scene of its own, made of
// the same geometry and the small far copies of the same textures.
//
// A satin floor spreads that picture. For each point of the floor two passes gather what the
// microfacets there send to the eye (GGX): first up and down in the plane of view, where the spread
// is long (the streaks), then sideways, where it is short at a low angle. Each step knows how far
// behind the floor the thing it sees hangs (kept in the picture's alpha as 1 / distance), so a shop
// front is crisp where it stands on the street and melts the higher it goes.

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

/** the mirror of the floor at s: everything there turned upside down about its own piece of the ring */
export function flipAt(s: number, out = new THREE.Matrix4()) {
  const f = frameAt(s, 0, 0);
  return out.makeScale(1, -1, 1).premultiply(f).multiply(f.clone().invert());
}

/** ring-shaped geometry (already bent round the ring) mirrored point by point: r -> 2R - r */
export function flipRound(src: THREE.BufferGeometry) {
  const g = src.clone();
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const r = Math.hypot(x, y) || 1;
    const k = (2 * RADIUS - r) / r;
    p.setXYZ(i, x * k, y * k, p.getZ(i));
  }
  p.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ---- the hung city's materials: colour faded by the air on the way, alpha = 1 / metres from the eye

const nearness = () => float(1).div(positionView.length().max(0.05));
const air = () => exp(positionView.length().mul(LOOK.haze.density).pow(2).negate());
const ADD = {
  transparent: true,
  depthWrite: false,
  fog: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendEquationAlpha: THREE.MaxEquation,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
} as const;

/** the brightest a hung thing may be */
const BRIGHTEST = 16;

/** what every hung thing writes (kept within bounds: one bad pixel would spread over the floor with the blur) */
const written = (color: V3) => vec4(min(max(color, vec3(0)), vec3(BRIGHTEST)).mul(air()), nearness());

/** any colour, hung: solid, or adding its light like a neon sign */
export function hungMaterial(color: V3, glow = false, side: THREE.Side = THREE.FrontSide) {
  const m = new THREE.MeshBasicNodeMaterial(glow ? { ...ADD, side } : { fog: false, side });
  m.outputNode = written(color);
  return m;
}

/** one building's three small pictures, read by a shader all buildings share (so a hundred of them
 *  take no longer to get ready than one) */
class HungKitMaterial extends THREE.MeshBasicNodeMaterial {
  constructor(
    readonly litMap: THREE.Texture,
    readonly emitMap: THREE.Texture,
    readonly albedoMap: THREE.Texture,
    glow: boolean,
    side: THREE.Side = THREE.FrontSide,
  ) {
    super(glow ? { ...ADD, side } : { fog: false, side });
  }
}
type KitShader = Record<"body" | "sign", ReturnType<typeof written>>;
const kitShaders = new Map<string, KitShader>();

/** a kit building's baked look (kit/KitBuildings.tsx makeMaterials) */
function kitShader(look: typeof KIT_LOOK): KitShader {
  const key = JSON.stringify(look);
  let shader = kitShaders.get(key);
  if (!shader) {
    const map = (name: "litMap" | "emitMap" | "albedoMap") => (materialReference(name, "texture") as unknown as THREE.Node<"vec4">).rgb;
    const r = map("emitMap");
    const glow = r.div(float(1).sub(r).max(1 / look.glowCap)).min(look.glowCap).mul(look.glowGain);
    const fill = new THREE.Color("#B9B4D6").multiplyScalar(look.fill * 0.6);
    shader = {
      body: written(map("litMap").mul(look.litGain).add(map("albedoMap").mul(vec3(fill.r, fill.g, fill.b))).add(glow) as unknown as V3),
      sign: written(glow.mul(look.signGain) as unknown as V3),
    };
    kitShaders.set(key, shader);
  }
  return shader;
}

/** a kit building's two materials under the floor, from its small textures */
export function hungKit([lit, emit, albedo]: THREE.Texture[], look: typeof KIT_LOOK = KIT_LOOK, side?: THREE.Side) {
  const shader = kitShader(look);
  const body = new HungKitMaterial(lit, emit, albedo, false, side);
  const sign = new HungKitMaterial(lit, emit, albedo, true, side);
  body.outputNode = shader.body;
  sign.outputNode = shader.sign;
  return { body, sign };
}

type Hung = { mesh: THREE.Object3D; s: number; move?: () => void };

/** the city under the floor */
export class UnderCity {
  readonly scene = new THREE.Scene();
  private hung: Hung[] = [];

  constructor() {
    // nothing hung moves by itself: only what follows something is placed again each frame
    this.scene.matrixAutoUpdate = false;
  }

  /** hangs a copy of something that stands at s on the ring; returns how to take it down again */
  hang(geo: THREE.BufferGeometry, mat: THREE.Material, world: THREE.Matrix4, s: number, order = 0) {
    const mesh = new THREE.Mesh(geo, mat);
    flipAt(s, mesh.matrix).multiply(world);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    return this.keep(mesh, s);
  }

  /** hangs a crafted landmark that stands at s: a copy of what is solid or glows in it, which turns
   *  and moves as it does (the antenna's dish, the tether's car). Glass is left out */
  follow(root: THREE.Object3D, s: number) {
    const flip = flipAt(s);
    const group = new THREE.Group();
    const mats = new Map<THREE.Material, THREE.Material>();
    const pairs: [THREE.Mesh, THREE.Mesh][] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      const src = m.material as THREE.MeshStandardNodeMaterial;
      if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || Array.isArray(m.material) || (src.transparent && !src.emissiveNode)) return;
      let hung = mats.get(src);
      if (!hung) {
        // a lit surface shows its baked or computed light, a lamp its colour; plain paint stays near black
        const plain = src.color ? vec3(src.color.r, src.color.g, src.color.b).mul(0.1) : vec3(0.01);
        const lamp = (src as unknown as { isMeshBasicNodeMaterial?: boolean }).isMeshBasicNodeMaterial && src.colorNode;
        mats.set(src, (hung = hungMaterial((lamp || src.emissiveNode || plain) as V3, false, src.side)));
      }
      const to = new THREE.Mesh(m.geometry, hung);
      to.matrixAutoUpdate = false;
      pairs.push([m, to]);
      group.add(to);
    });
    const down = this.keep(group, s, () => {
      for (const [from, to] of pairs) {
        to.visible = from.visible;
        to.matrix.multiplyMatrices(flip, from.matrixWorld);
        to.matrixWorldNeedsUpdate = true;
      }
    });
    return () => {
      down();
      for (const m of mats.values()) m.dispose();
    };
  }

  /** hangs something already turned over (flipRound), or that moves by itself; s NaN: always drawn */
  keep(mesh: THREE.Object3D, s = NaN, move?: () => void) {
    const h: Hung = { mesh, s, move };
    mesh.matrixWorldNeedsUpdate = true;
    this.scene.add(mesh);
    this.hung.push(h);
    return () => {
      this.scene.remove(mesh);
      this.hung = this.hung.filter((x) => x !== h);
    };
  }

  /** only what hangs within reach of the camera is drawn */
  near(s: number, reach: number) {
    for (const h of this.hung) {
      if (!Number.isNaN(h.s)) h.mesh.visible = Math.abs(deltaS(s, h.s)) < reach;
      if (h.mesh.visible) h.move?.();
    }
  }

  /** everything in its place at once, near or far (a shader is built for a thing as it hangs:
   *  turned over, its triangles face the other way) */
  settle() {
    for (const h of this.hung) h.move?.();
  }

  get count() {
    return this.hung.length;
  }
}

/** the hung picture is drawn a little wider than the screen, so a streak does not end at its edge */
const GUARD = 1.22;
/** the share of the spread followed toward the viewer's side (the rest is its faint far tail) */
const TOP = 0.985;

export class Sheen {
  readonly city = new UnderCity();
  private a = target(true, 16);
  private b = target(false, 16);
  private c = target(false, 1);
  /** what the floor shows, by screen position: rgb the spread reflection, a how far off it is (0 touching, 1 far) */
  readonly picture = texture(this.c.texture);
  /** 0 while there is nothing to show (the camera outside the ring, or far above the street) */
  readonly on = uniform(0);

  /** the camera and the surface, as the passes read them (dev: window.__sheen.u) */
  readonly u = {
    eye: uniform(new THREE.Vector3()),
    fwd: uniform(new THREE.Vector3()),
    /** the camera's right and up, scaled to reach the screen's edge, and the same for finding a screen position */
    rx: uniform(new THREE.Vector3()),
    uy: uniform(new THREE.Vector3()),
    px: uniform(new THREE.Vector3()),
    py: uniform(new THREE.Vector3()),
    off: uniform(new THREE.Vector2()),
    texel: uniform(new THREE.Vector2(1, 1)),
    alpha: uniform(ROAD.surface.road.rough ** 2),
    sky: uniform(new THREE.Vector3(...ROAD.sheen.sky)),
    earth: uniform(ROAD.sheen.earth),
    sun: uniform(SPACE.sun.clone()),
  };
  private quads = new Map<Tier, { spread: THREE.QuadMesh; side: THREE.QuadMesh }>();
  private wide = new THREE.PerspectiveCamera();
  private size = new THREE.Vector2();
  private clear = new THREE.Color();
  private v = new THREE.Vector3();

  // ------------------------------------------------------------ the passes

  /** the eye's ray through this pixel */
  private ray(): V3 {
    const u = this.u;
    const p = vec2(screenUV.x.mul(2).sub(1), float(1).sub(screenUV.y.mul(2))).add(u.off);
    return u.fwd.add(u.rx.mul(p.x)).add(u.uy.mul(p.y)).normalize() as unknown as V3;
  }

  /** where a direction from the eye lands on the screen (guard: on the wider hung picture) */
  private onScreen(d: V3, guard: number): V2 {
    const u = this.u;
    const z = dot(d, u.fwd).max(1e-3);
    const x = dot(d, u.px).div(z).sub(u.off.x).mul(0.5 / guard);
    const y = dot(d, u.py).div(z).sub(u.off.y).mul(0.5 / guard);
    return vec2(x.add(0.5), float(0.5).sub(y)) as unknown as V2;
  }

  /** where the eye's ray meets the floor (the inside of the ring), and the floor there */
  private floor() {
    const V = this.ray().toVar();
    const C = this.u.eye;
    const a = V.x.mul(V.x).add(V.y.mul(V.y)).max(1e-6);
    const b = C.x.mul(V.x).add(C.y.mul(V.y));
    const c = C.x.mul(C.x).add(C.y.mul(C.y)).sub(RADIUS * RADIUS);
    const t = b.negate().add(sqrt(b.mul(b).sub(a.mul(c)).max(0))).div(a).toVar();
    const P = C.add(V.mul(t)).toVar();
    const N = vec3(P.x.div(-RADIUS), P.y.div(-RADIUS), 0).toVar();
    const sin = dot(V, N).negate().clamp(0.002, 1).toVar();
    const cos = sqrt(float(1).sub(sin.mul(sin)).max(1e-4)).toVar();
    // the way the ray runs along the floor
    const T = V.add(N.mul(sin)).div(cos).toVar();
    return { V, t, P, N, T, sin, cos };
  }

  /** first pass: up and down in the plane of view, nearest first (what stands in front hides what is behind) */
  private spread(tier: Tier) {
    const K = ROAD.sheen.tier[tier];
    const u = this.u;
    const src = this.a.texture;
    const m = new THREE.NodeMaterial();
    m.fragmentNode = Fn(() => {
      const { V, t, P, N, T, sin, cos } = this.floor();
      const A = u.alpha;
      const A2 = A.mul(A);
      const tan = sin.div(cos);
      const H = t.mul(sin);
      const X = t.mul(cos);
      /** the lobe's share below a facet tilt */
      const cdf = (k: F) => k.div(sqrt(A2.add(k.mul(k)))).mul(0.5).add(0.5);
      // tilts past this send light in from below the floor: nothing there
      const low = cdf(sin.div(cos.add(1)).negate()).toVar();
      // what the middle of the lobe sees sets how close together the steps lie on the screen
      const mid = texture(src, this.onScreen(V, GUARD)).level(float(1.5)).a;
      const near = float(1).sub(t.mul(mid)).clamp(0.015, 1).toVar();

      // the steps lie a little differently in every pixel, so the sideways pass, which gathers a
      // row of them, sees many times as many (no bands in a streak)
      const shift = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189)).toVar();

      const sum = vec3(0).toVar();
      const sky = float(0).toVar();
      const far = vec2(0).toVar();
      const side = (n: number, sign: 1 | -1) => {
        const edge = float(0.5).toVar();
        const span = sign > 0 ? float(TOP - 0.5) : float(0.5).sub(low);
        const half = span.mul(0.5 / n);
        const at = this.onScreen(V, GUARD).toVar();
        const last = vec3(0).toVar();
        for (let i = 0; i < n; i++) {
          // this step's facet tilt, and the direction it looks in
          const g = span.mul(shift.add(i).mul(2 / n)).mul(sign);
          const k = A.mul(g).div(sqrt(float(1).sub(g.mul(g)).max(1e-4)));
          const k2 = k.mul(k);
          const cd = float(1).sub(k2).div(k2.add(1));
          const sd = k.mul(2).div(k2.add(1));
          const dx = cos.mul(cd).sub(sin.mul(sd));
          const dy = sin.mul(cd).add(cos.mul(sd));
          const q = tan.add(near.mul(dy.div(dx.max(0.06)).sub(tan))).max(0.0005).toVar();
          const uvAt = this.onScreen(T.sub(N.mul(q)) as unknown as V3, GUARD).toVar();
          const step = uvAt.sub(at);
          const c = texture(src, uvAt).grad(step, vec2(u.texel.x, 0)).toVar();
          at.assign(uvAt);
          // where that really is, as this point of the floor sees it
          const s = float(1).div(sqrt(q.mul(q).add(1)));
          const wx = s.sub(X.mul(c.a));
          const wy = q.mul(s).sub(H.mul(c.a));
          const len = sqrt(wx.mul(wx).add(wy.mul(wy))).max(1e-4);
          const cosD = wx.mul(cos).add(wy.mul(sin)).div(len);
          const sinD = wy.mul(cos).sub(wx.mul(sin)).div(len);
          const seen = len.greaterThan(0.004).select(cdf(sinD.div(cosD.add(1.0001)) as unknown as F), float(0.5).add(g.mul(0.5)));
          const next = sign > 0 ? max(seen.add(half).min(TOP), edge) : min(seen.sub(half).max(low), edge);
          const w = next.sub(edge).abs().toVar();
          edge.assign(next);
          sum.addAssign(c.rgb.mul(w));
          const open = float(1).sub(c.a.mul(500)).clamp(0, 1);
          sky.addAssign(w.mul(open));
          const l = w.mul(c.r.add(c.g).add(c.b).add(0.004));
          far.addAssign(vec2(l.mul(float(1).sub(t.mul(c.a)).clamp(0, 1)), l));
          last.assign(c.rgb);
        }
        // the rest of the lobe on this side: the last thing seen toward the horizon, open night above
        const rest = sign > 0 ? float(TOP).sub(edge) : edge.sub(low);
        if (sign > 0) sky.addAssign(rest);
        else sum.addAssign(last.mul(rest));
      };
      side(K.low, -1);
      side(K.high, 1);
      const whole = float(TOP).sub(low).max(1e-3);
      const light = sum.div(whole).add(this.night(P, V, N).mul(sky.div(whole)));
      const reach = float(1).sub(smoothstep(ROAD.sheen.fade[0], ROAD.sheen.fade[1], t));
      return vec4(light.mul(reach), far.x.div(far.y.max(1e-6)).clamp(0, 1));
    })();
    return new THREE.QuadMesh(m);
  }

  /** the open night a clear patch of floor reflects: a faint cold sky, and Earth by the window */
  private night(P: V3, V: V3, N: V3): V3 {
    const E = SPACE.earth;
    const up = V.sub(N.mul(dot(V, N).mul(2)));
    const to = vec3(E.centre.x, E.centre.y, E.centre.z).sub(P);
    const d2 = dot(to, to);
    const b = dot(up, to);
    const off2 = d2.sub(b.mul(b));
    const disc = smoothstep(0.83, 0.96, b.div(sqrt(d2)));
    const hit = b.sub(sqrt(float(E.radius * E.radius).sub(off2).max(0)));
    const n = up.mul(hit).sub(to).normalize();
    const day = smoothstep(-0.2, 0.8, dot(n, this.u.sun));
    return vec3(this.u.sky).add(vec3(0.34, 0.58, 1).mul(disc.mul(day).mul(this.u.earth))) as unknown as V3;
  }

  /** second pass: sideways, narrow at a low angle, by how far the light hangs behind the floor */
  private sideways(tier: Tier) {
    const n = ROAD.sheen.tier[tier].side;
    const count = 2 * n + 1;
    const u = this.u;
    const src = this.b.texture;
    const m = new THREE.NodeMaterial();
    m.fragmentNode = Fn(() => {
      const { V, N, T, sin } = this.floor();
      const B = cross(T, N);
      const mid = texture(src, screenUV).level(float(1));
      // never narrower than it takes to even out the first pass's shifted steps
      const wide = sin.mul(2).mul(mid.a).mul(u.alpha).max(u.texel.x.mul(u.rx.length()).mul(1.6));
      const sum = vec4(0).toVar();
      const at = (i: number) => {
        const g = (2 * (i + 0.5)) / count - 1;
        return this.onScreen(V.add(B.mul(wide.mul(g / Math.sqrt(1 - g * g)))) as unknown as V3, 1);
      };
      const step = at(n + 1).sub(at(n)).toVar();
      for (let i = 0; i < count; i++) {
        const g = (2 * (i + 0.5)) / count - 1;
        // the outer steps stand for a wider stretch of the lobe each
        sum.addAssign(texture(src, at(i)).grad(step.mul(1 / (1 - g * g) ** 1.5), vec2(0, u.texel.y.mul(3))));
      }
      return sum.div(count);
    })();
    return new THREE.QuadMesh(m);
  }

  private quad(tier: Tier) {
    let q = this.quads.get(tier);
    if (!q) this.quads.set(tier, (q = { spread: this.spread(tier), side: this.sideways(tier) }));
    return q;
  }

  /** the pictures' size for this screen and tier */
  private fit(gl: THREE.WebGPURenderer, tier: Tier) {
    const K = ROAD.sheen.tier[tier];
    gl.getDrawingBufferSize(this.size);
    const w = Math.max(8, Math.round(this.size.x * K.scale));
    const h = Math.max(8, Math.round(this.size.y * K.scale));
    if (this.c.width === w && this.c.height === h && this.a.samples === K.samples) return;
    if (this.a.samples !== K.samples) {
      this.a.dispose();
      this.a.samples = K.samples;
    }
    for (const t of [this.a, this.b, this.c]) t.setSize(w, h);
    this.u.texel.value.set(1 / w, 1 / h);
  }

  /** builds the shaders of everything hung, and of the two passes, while the loader is still up
   *  (Effects.tsx), so the arrival does not stall on them */
  async warm(gl: THREE.WebGPURenderer, tier: Tier) {
    this.fit(gl, tier);
    const quad = this.quad(tier);
    const build = async (to: THREE.RenderTarget, what: THREE.Object3D, camera: THREE.Camera) => {
      const old = { target: gl.getRenderTarget(), mrt: gl.getMRT() };
      gl.setRenderTarget(to);
      gl.setMRT(null);
      const done = gl.compileAsync(what, camera);
      gl.setRenderTarget(old.target);
      gl.setMRT(old.mrt);
      await done;
    };
    // a compile only covers what the camera sees, and picks it at once: see everything for that moment
    this.city.settle();
    const culled: THREE.Object3D[] = [];
    this.city.scene.traverse((o) => {
      o.visible = true;
      if (!o.frustumCulled) return;
      o.frustumCulled = false;
      culled.push(o);
    });
    const city = build(this.a, this.city.scene, this.wide);
    for (const o of culled) o.frustumCulled = true;
    await city;
    await build(this.b, quad.spread, quad.spread.camera);
    await build(this.c, quad.side, quad.side.camera);
  }

  // ------------------------------------------------------------ each frame

  /** draws the street's reflection for this frame, before the city itself */
  render(gl: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, tier: Tier) {
    const eye = this.v.setFromMatrixPosition(camera.matrixWorld);
    const r = Math.hypot(eye.x, eye.y);
    const show = ROAD.sheen.enabled && r < RADIUS - 0.05 && RADIUS - r < ROAD.sheen.fade[1];
    this.on.value = show ? 1 : 0;
    if (!show) return;

    this.fit(gl, tier);

    // the camera, as the passes need it
    const u = this.u;
    const e = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    const tx = 1 / p[0];
    const ty = 1 / p[5];
    u.eye.value.copy(eye);
    u.fwd.value.set(-e[8], -e[9], -e[10]).normalize();
    u.rx.value.set(e[0], e[1], e[2]).normalize();
    u.px.value.copy(u.rx.value).multiplyScalar(1 / tx);
    u.rx.value.multiplyScalar(tx);
    u.uy.value.set(e[4], e[5], e[6]).normalize();
    u.py.value.copy(u.uy.value).multiplyScalar(1 / ty);
    u.uy.value.multiplyScalar(ty);
    u.off.value.set(p[8], p[9]);

    // the same camera, a little wider
    const W = this.wide;
    W.matrixAutoUpdate = false;
    W.matrixWorldAutoUpdate = false;
    W.matrixWorld.copy(camera.matrixWorld);
    W.matrixWorldInverse.copy(camera.matrixWorldInverse);
    W.coordinateSystem = camera.coordinateSystem;
    W.near = camera.near;
    W.far = camera.far;
    W.projectionMatrix.copy(camera.projectionMatrix);
    const q = W.projectionMatrix.elements;
    for (const i of [0, 5, 8, 9]) q[i] /= GUARD;
    W.projectionMatrixInverse.copy(W.projectionMatrix).invert();

    this.city.near(Math.atan2(eye.x, -eye.y) * RADIUS, ROAD.sheen.reach[tier]);

    const old = { target: gl.getRenderTarget(), mrt: gl.getMRT(), auto: gl.autoClear, alpha: gl.getClearAlpha() };
    gl.getClearColor(this.clear);
    gl.setMRT(null);
    gl.setClearColor(0x000000, 0);
    gl.autoClear = true;
    const quad = this.quad(tier);
    gl.setRenderTarget(this.a);
    gl.render(this.city.scene, W);
    gl.setRenderTarget(this.b);
    quad.spread.render(gl);
    gl.setRenderTarget(this.c);
    quad.side.render(gl);
    gl.setRenderTarget(old.target);
    gl.setMRT(old.mrt);
    gl.setClearColor(this.clear, old.alpha);
    gl.autoClear = old.auto;
  }

  dispose() {
    for (const t of [this.a, this.b, this.c]) t.dispose();
    for (const q of this.quads.values()) for (const m of [q.spread, q.side]) (m.material as THREE.Material).dispose();
    this.quads.clear();
  }
}

/** a picture with its smaller copies (each pass reads the one before it at the width of its own steps) */
function target(depth: boolean, anisotropy: number) {
  const t = new THREE.RenderTarget(8, 8, { type: THREE.HalfFloatType, depthBuffer: depth });
  t.texture.generateMipmaps = true;
  t.texture.minFilter = THREE.LinearMipmapLinearFilter;
  t.texture.magFilter = THREE.LinearFilter;
  t.texture.anisotropy = anisotropy;
  return t;
}

/** the street's reflection; the city's parts hang their copies in `sheen.city` as they load */
export const sheen = new Sheen();
