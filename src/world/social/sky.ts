import * as THREE from "three/webgpu";
import { Fn, attribute, cameraPosition, cameraProjectionMatrix, exp, float, fract, hash, max, mix, modelViewMatrix, positionGeometry, positionLocal, positionWorld, select, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { fontOf, screenFonts } from "../foundry/media";
import { noiseTexture } from "../portal/fx/noise";
import { LAYER, SOCIAL, towersOn } from "./config";
import { Skyline } from "./skyline";
import { horizonHaze, underglow } from "./skylight";

// The social world's sky and skyline:
//   Dome     a low cloud ceiling lit from beneath by the neon below it (pools of pink, cyan and
//            violet where the plaza and the far towers glow), faint stars in its gaps, a lit haze
//            on the horizon that the fog of the plaza fades into
//   Skyline  the towers round it, set down by hand (skyline.ts), warning lights blinking on the
//            tallest (switched off for now: SOCIAL.towers; screens.ts and banks.ts stand there)
//   Traffic  lights flying round inside the skyline: craft on long loops at different heights
//   Sign     the world's name in neon tubes on a dark slab behind the displays (both sides)

type V = THREE.Node<"vec3">;
type F = THREE.Node<"float">;
const sq = (x: F) => x.mul(x);

export class Sky {
  readonly group = new THREE.Group();
  readonly time = uniform(0);
  private keep: { dispose(): void }[] = [];
  private signTex: THREE.CanvasTexture;
  private signCanvas: HTMLCanvasElement;

  constructor() {
    const S = SOCIAL;
    const t = this.time;
    const N = texture(noiseTexture());

    // ------------------------------------------------------------------ the dome
    const domeGeo = new THREE.SphereGeometry(420, 64, 32);
    const dm = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
    dm.colorNode = Fn(() => {
      const d = positionWorld.sub(cameraPosition).normalize();
      const up = d.y.max(0.015);
      // the ceiling's underside, where the view ray meets it
      const tc = float(S.clouds.y).sub(cameraPosition.y).div(up);
      const P = cameraPosition.xz.add(d.xz.mul(tc));
      const drift = vec2(t.mul(0.6), t.mul(0.25));
      const q = P.add(drift).mul(0.0042);
      const n1 = N.sample(q).r;
      const n2 = N.sample(q.mul(2.3).add(vec2(0.37, 0.11)).add(drift.mul(0.0011))).g;
      const n3 = N.sample(q.mul(5.7).add(0.61)).b;
      const n = n1.mul(0.56).add(n2.mul(0.3)).add(n3.mul(0.14));
      const dens = smoothstep(0.34, 0.7, n);
      const glow = underglow(P.x, P.y);
      // lit from below: brightest where it is thick but not solid (the underside's billows)
      const billow = smoothstep(0.3, 0.62, n).mul(float(1).sub(smoothstep(0.72, 0.95, n).mul(0.45)));
      const cloud = vec3(0.012, 0.009, 0.022).add(glow.mul(billow.mul(0.55).add(0.08)));
      // gaps: a few faint stars far above
      const sg = d.xz.div(d.y.max(0.05)).mul(160);
      const cell = sg.floor();
      const h = hash(cell.x.add(cell.y.mul(311.7)));
      const inCell = fract(sg).sub(0.5);
      const star = smoothstep(0.985, 1, h).mul(exp(inCell.dot(inCell).mul(-60))).mul(t.mul(h.mul(9)).add(h.mul(40)).sin().mul(0.3).add(0.7));
      const night = vec3(0.004, 0.003, 0.009).add(vec3(0.7, 0.75, 1).mul(star.mul(0.6)));
      const ceil = mix(night, cloud, dens);
      // the haze: far clouds fade into it; the horizon glows with the city below it
      const haze = horizonHaze(d);
      const far = float(1).sub(exp(sq(tc.mul(0.0062)).negate()));
      const sky = mix(ceil, haze, far.max(smoothstep(0.08, 0.0, d.y)));
      return select(d.y.greaterThan(0), sky, haze);
    })();
    const dome = new THREE.Mesh(domeGeo, dm);
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.group.add(dome);
    this.keep.push(domeGeo, dm);

    // ------------------------------------------------------------------ the skyline
    // (switched off for now: SOCIAL.towers; the big screens and the cloud banks stand there)
    const towers = towersOn();
    if (towers) {
      const skyline = new Skyline(t);
      this.group.add(skyline.group);
      this.keep.push(skyline);
      // warning lights on the tallest, blinking (soft quads)
      this.group.add(this.lights(skyline.tops, 2.6, (seed) => vec3(1.6, 0.12, 0.08).mul(smoothstep(0.75, 0.95, fract(t.mul(0.5).add(seed))))));
    }

    // ------------------------------------------------------------------ the traffic
    // inside the ring of towers (they stand 88 m out and more), or of the big screens (84 m and
    // more), under the clouds
    const rnd = mulberry(7);
    const n = 46;
    const [r0, rr] = towers ? [44, 36] : [40, 30];
    const craft = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) craft.set([r0 + rnd() * rr, 22 + rnd() * 34, (rnd() < 0.5 ? -1 : 1) * (0.07 + rnd() * 0.12), rnd() * Math.PI * 2], i * 4);
    this.group.add(
      this.lights(craft, 0.8, (seed) => mix(vec3(1.3, 1.2, 1.05), vec3(1.5, 0.22, 0.18), smoothstep(0.86, 0.88, seed)), (a) => {
        // a loop round the plaza: radius, height, turn rate (rad/s), phase; a gentle sway in height
        const ang = a.w.add(t.mul(a.z));
        return vec3(ang.sin().mul(a.x), a.y.add(t.mul(0.3).add(a.w.mul(5)).sin().mul(2)), ang.cos().mul(a.x).add(4));
      }),
    );

    // ------------------------------------------------------------------ the sign
    const [sw, sh, sd] = S.sign.slab;
    const slabGeo = new THREE.BoxGeometry(sw, sh, sd);
    const slabM = new THREE.MeshBasicNodeMaterial();
    slabM.colorNode = Fn(() => {
      const L = positionLocal;
      // dark brushed metal, a neon line inset round its face's edge
      const ex = float(sw / 2).sub(L.x.abs());
      const ey = float(sh / 2).sub(L.y.abs());
      const rim = exp(ex.min(ey).sub(0.14).abs().div(0.035).negate());
      const brushed = N.sample(vec2(L.x.mul(0.02), L.y.mul(0.9))).g.mul(0.012);
      const c = mix(vec3(1.0, 0.25, 0.62), vec3(0.3, 0.85, 1.0), smoothstep(-sw / 2, sw / 2, L.x));
      return vec3(0.016, 0.013, 0.026).add(brushed).add(c.mul(rim.mul(1.6)));
    })();
    const slab = new THREE.Mesh(slabGeo, slabM);
    slab.position.set(0, S.sign.y, S.sign.z);
    this.group.add(slab);
    // the stand under it
    const legGeo = new THREE.BoxGeometry(0.5, S.sign.y - sh / 2, 0.4);
    legGeo.translate(0, (S.sign.y - sh / 2) / 2, 0);
    const legM = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0.012, 0.01, 0.02) });
    for (const x of [-sw * 0.32, sw * 0.32]) {
      const leg = new THREE.Mesh(legGeo, legM);
      leg.position.set(x, 0, S.sign.z);
      this.group.add(leg);
    }
    this.keep.push(slabGeo, slabM, legGeo, legM);

    // the letters: neon tubes drawn on a canvas, glowing past the bloom's threshold
    this.signCanvas = document.createElement("canvas");
    this.signCanvas.width = 2048;
    this.signCanvas.height = 400;
    this.signTex = new THREE.CanvasTexture(this.signCanvas);
    this.signTex.colorSpace = THREE.SRGBColorSpace;
    this.signTex.anisotropy = 8;
    this.drawSign();
    void screenFonts().then(() => this.drawSign());
    const lw = sw - 1.1;
    const lh = lw * (400 / 2048);
    const letterGeo = new THREE.PlaneGeometry(lw, lh);
    const lm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const tex = texture(this.signTex);
    const flick = t.mul(23).sin().mul(t.mul(3.1).sin()).max(0).mul(0.06);
    lm.colorNode = Fn(() => {
      const c = tex.sample(uv());
      const k = float(1).sub(flick);
      return c.rgb.mul(c.rgb).mul(3.2).mul(k);
    })();
    lm.opacityNode = tex.sample(uv()).a;
    for (const front of [true, false]) {
      const letters = new THREE.Mesh(letterGeo, lm);
      letters.position.set(0, S.sign.y, S.sign.z + (front ? -sd / 2 - 0.02 : sd / 2 + 0.02));
      if (front) letters.rotation.y = Math.PI; // faces the portal (-z)
      letters.renderOrder = 2;
      this.group.add(letters);
    }
    this.keep.push(letterGeo, lm);

    this.group.traverse((o) => o.layers.set(LAYER.plaza));
  }

  private lights(at: Float32Array, size: number, color: (seed: F) => V, place?: (a: THREE.Node<"vec4">) => V) {
    return glowPoints(at, size, color, this.keep, place);
  }

  private drawSign() {
    const c = this.signCanvas;
    const g = c.getContext("2d");
    if (!g) return;
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);
    const text = SOCIAL.sign.text;
    const family = fontOf("--font-screen", "sans-serif");
    let size = 210;
    g.font = `700 ${size}px ${family}`;
    const w = g.measureText(text).width;
    size = Math.min(size, (size * (W * 0.92)) / w);
    g.font = `700 ${size}px ${family}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const grad = g.createLinearGradient(W * 0.05, 0, W * 0.95, 0);
    grad.addColorStop(0, "#ff3fa4");
    grad.addColorStop(0.5, "#b46bff");
    grad.addColorStop(1, "#46e4ff");
    g.lineJoin = "round";
    // the glow round the tubes, the tubes, their hot cores
    g.shadowColor = "rgba(200,120,255,0.9)";
    g.shadowBlur = 40;
    g.strokeStyle = grad;
    g.lineWidth = size * 0.085;
    g.strokeText(text, W / 2, H / 2);
    g.shadowBlur = 14;
    g.lineWidth = size * 0.05;
    g.strokeText(text, W / 2, H / 2);
    g.shadowBlur = 0;
    g.strokeStyle = "rgba(255,240,255,0.85)";
    g.lineWidth = size * 0.016;
    g.strokeText(text, W / 2, H / 2);
    this.signTex.needsUpdate = true;
  }

  update(now: number) {
    this.time.value = now;
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
    this.signTex.dispose();
  }
}

/** a small seeded random (the traffic's loops are the same every visit) */
function mulberry(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** soft glowing points (fogged): at (x, y, z, seed), or placed by `place` from them; coloured by
 *  seed (what it makes goes in `keep`, to dispose) */
export function glowPoints(at: Float32Array, size: number, color: (seed: F) => V, keep: { dispose(): void }[], place?: (a: THREE.Node<"vec4">) => V) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.getAttribute("position"));
  geo.setAttribute("uv", quad.getAttribute("uv"));
  geo.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
  geo.instanceCount = at.length / 4;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const a = attribute("aAt", "vec4");
  const p = place ? place(a) : a.xyz;
  const pv = modelViewMatrix.mul(vec4(p, 1)).xyz;
  // never smaller than a few pixels however far, so it reads as a light, not a dot that flickers
  const s = max(float(size), pv.z.negate().mul(0.004));
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  m.vertexNode = cameraProjectionMatrix.mul(vec4(pv.xy.add(positionGeometry.xy.mul(s)), pv.z, 1));
  const q = uv().sub(0.5).mul(2);
  const dot = exp(q.dot(q).mul(-5)).add(exp(q.dot(q).mul(-40)).mul(1.5));
  m.colorNode = color(a.w).mul(dot);
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  keep.push(quad, geo, m);
  return mesh;
}
