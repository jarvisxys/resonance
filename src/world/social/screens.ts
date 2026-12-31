import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Fn, cameraPosition, exp, float, fract, mix, mx_noise_float, normalWorld, positionWorld, smoothstep, texture, uniform, uv, vec2, vec3 } from "three/tsl";
import { fontOf, screenFonts } from "../foundry/media";
import { LAYER, SOCIAL, type ScreenSpec } from "./config";
import { glowPoints } from "./sky";
import { horizonHaze } from "./skylight";

// The two big screens out past the plaza (SOCIAL.screens), rising from the mist to face it: a 16:9
// LED wall in a steel cabinet, held up by two lattice columns behind it on concrete footings, a
// catwalk under the picture, red lights blinking on its top corners. Each plays its clip (muted,
// looping, only while the world is drawn), or until it has one a slow neon placeholder: colour
// flowing like ink in water under a name. Its light reaches the cloud and the mist round it
// (banks.ts) through `lights`; its steel is lit by it from the front, and all of it fades into
// the haze with distance (gently: a screen this bright carries through the fog).

/** the picture's height per its width; how bright it is (past the bloom's threshold in its
 *  highlights); the corner lights' blink (s) */
const ASPECT = 9 / 16;
const BRIGHT = 1.5;
const BLINK = 1.6;
/** the names on the placeholders, one per screen */
const NAMES = ["ADITYA SINGH", "@jarvisxys"];
/** the placeholder's second colour (its first is the screen's glow) */
const SECOND: [number, number, number][] = [
  [0.25, 0.75, 1.0],
  [0.95, 0.3, 0.75],
];

const makeColor = () => uniform(new THREE.Vector3());
/** what a screen throws on the cloud and mist: the middle of its picture, which way it faces, its
 *  light now */
export type ScreenLight = { at: THREE.Vector3; facing: THREE.Vector3; color: ReturnType<typeof makeColor> };

/** a screen's clip: made the first time the screen is wanted, swapped in once its first frame is */
class Clip {
  readonly on = uniform(0);
  readonly node = texture(blank());
  private video: HTMLVideoElement | null = null;
  private vt: THREE.VideoTexture | null = null;
  private wanted = false;
  private disposed = false;

  constructor(private src: ScreenSpec["video"]) {}

  want(on: boolean) {
    if (!this.src || on === this.wanted) return;
    this.wanted = on;
    if (on && !this.video) this.make(this.src);
    if (!this.video) return;
    if (on) void this.video.play().catch(() => {});
    else this.video.pause();
  }

  private make(src: NonNullable<ScreenSpec["video"]>) {
    const v = document.createElement("video");
    v.src = src.webm && v.canPlayType('video/webm; codecs="vp9"') ? src.webm : (src.mp4 ?? src.webm ?? "");
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.crossOrigin = "anonymous";
    v.preload = "auto";
    const t = new THREE.VideoTexture(v);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    v.addEventListener(
      "loadeddata",
      () => {
        if (this.disposed) return;
        this.node.value = t;
        this.on.value = 1;
      },
      { once: true },
    );
    this.video = v;
    this.vt = t;
  }

  dispose() {
    this.disposed = true;
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
    }
    this.vt?.dispose();
  }
}

let blankTex: THREE.DataTexture | null = null;
function blank() {
  blankTex ??= new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
  blankTex.needsUpdate = true;
  return blankTex;
}

export class Screens {
  readonly group = new THREE.Group();
  readonly time = uniform(0);
  readonly lights: ScreenLight[] = [];
  private clips: Clip[] = [];
  private pulses: { value: number }[] = [];
  private keep: { dispose(): void }[] = [];
  private names: { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; text: string }[] = [];

  constructor() {
    const t = this.time;
    const corners: number[] = [];

    SOCIAL.screens.forEach((spec, i) => {
      const a = (spec.angle * Math.PI) / 180;
      const gx = Math.sin(a) * spec.r;
      const gz = Math.cos(a) * spec.r;
      const yaw = Math.atan2(-gx, -gz); // its front toward the plaza's middle
      const w = spec.w;
      const h = w * ASPECT;
      const cy = spec.y + h / 2;
      const facing = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const at = new THREE.Vector3(gx, cy, gz).addScaledVector(facing, 0.62);
      const color = makeColor();
      this.lights.push({ at, facing, color });
      const pulse = uniform(1);
      this.pulses.push(pulse);
      const clip = new Clip(spec.video);
      this.clips.push(clip);
      const g = new THREE.Group();
      g.position.set(gx, 0, gz);
      g.rotation.y = yaw;
      this.group.add(g);

      // ---------------------------------------------------------------- the picture
      const name = this.nameCanvas(NAMES[i] ?? "");
      const faceGeo = new THREE.PlaneGeometry(w, h);
      faceGeo.translate(0, cy, 0.62);
      const fm = new THREE.MeshBasicNodeMaterial({ fog: false });
      const g1 = vec3(spec.glow[0], spec.glow[1], spec.glow[2]);
      const s2 = SECOND[i % SECOND.length];
      const g2 = vec3(s2[0], s2[1], s2[2]);
      const nameTex = texture(name.tex);
      fm.colorNode = Fn(() => {
        const q = uv();
        // the placeholder: light flowing slowly like ink in water (smooth noise, warped by itself)
        const p = vec2(q.x.div(ASPECT), q.y).mul(1.15).add(i * 3.7);
        const w1 = mx_noise_float(vec3(p.mul(0.8), t.mul(0.05)));
        const w2 = mx_noise_float(vec3(p.mul(0.8).add(4.1), t.mul(0.05).add(2)));
        const ink = mx_noise_float(vec3(p.mul(1.3).add(vec2(w1, w2).mul(0.9)), t.mul(0.035))).mul(0.6).add(0.5);
        const veil = mx_noise_float(vec3(p.mul(2.2).add(vec2(w2, w1).mul(0.7)), t.mul(0.05).add(7))).mul(0.6).add(0.5);
        const deep = vec3(0.025, 0.01, 0.06);
        let flow = mix(deep, g1.mul(0.8), smoothstep(0.3, 0.78, ink));
        flow = mix(flow, g2.mul(0.85), smoothstep(0.48, 0.8, veil).mul(smoothstep(0.3, 0.72, ink)).mul(0.75));
        flow = flow.add(vec3(1, 0.95, 1).mul(smoothstep(0.72, 0.92, ink).mul(0.3)));
        // the name across its middle, bright, with a soft glow under it
        const nq = vec2(q.x.sub(0.5).div(0.78).add(0.5), q.y.sub(0.5).div(0.2).add(0.5));
        const inName = smoothstep(0, 0.01, nq.x).mul(smoothstep(1, 0.99, nq.x)).mul(smoothstep(0, 0.01, nq.y)).mul(smoothstep(1, 0.99, nq.y));
        const n = nameTex.sample(nq.clamp(0, 1));
        const shown = mix(flow, n.rgb.mul(1.2), n.a.mul(inName));
        // the clip, once it plays
        const pic = mix(shown, clip.node.sample(q).rgb, clip.on);
        // the panel is brightest face-on; fades into the haze a little with distance
        const V = positionWorld.sub(cameraPosition);
        const dist = V.length();
        const c = pic.mul(BRIGHT).mul(pulse);
        return mix(c, horizonHaze(V.div(dist)), float(1).sub(exp(dist.mul(-0.0032))));
      })();
      const face = new THREE.Mesh(faceGeo, fm);
      g.add(face);
      this.keep.push(faceGeo, fm, clip);

      // ---------------------------------------------------------------- the steel
      const parts: THREE.BufferGeometry[] = [];
      const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, rz = 0, rx = 0) => {
        const b = new THREE.BoxGeometry(sx, sy, sz);
        if (rx) b.rotateX(rx);
        if (rz) b.rotateZ(rz);
        b.translate(x, y, z);
        parts.push(b);
      };
      // the cabinet round the picture, girders across its back
      box(w + 0.9, h + 0.9, 1.1, 0, cy, 0);
      for (const f of [0.15, 0.5, 0.85]) box(w + 0.9, 0.36, 0.5, 0, spec.y + h * f, -0.8);
      // two lattice columns behind it, on footings, braced on every face
      const top = spec.y + h * 0.92;
      const side = 2.6;
      const panel = 3.1;
      for (const cx of [-w * 0.28, w * 0.28]) {
        const cz = -2.1;
        box(3.8, 1.2, 3.8, cx, 0.6, cz);
        for (const [dx, dz] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ])
          box(0.34, top, 0.34, cx + (dx * side) / 2, top / 2, cz + (dz * side) / 2);
        const n = Math.floor((top - 1.2) / panel);
        const diag = Math.hypot(side, panel);
        const ang = Math.atan2(panel, side);
        for (let k = 0; k < n; k++) {
          const y = 1.2 + k * panel;
          const flip = k % 2 ? 1 : -1;
          // struts round the panel's foot
          box(side, 0.16, 0.16, cx, y, cz - side / 2);
          box(side, 0.16, 0.16, cx, y, cz + side / 2);
          box(0.16, 0.16, side, cx - side / 2, y, cz);
          box(0.16, 0.16, side, cx + side / 2, y, cz);
          // a diagonal across each face
          box(diag, 0.13, 0.13, cx, y + panel / 2, cz - side / 2, flip * ang);
          box(diag, 0.13, 0.13, cx, y + panel / 2, cz + side / 2, -flip * ang);
          const d2 = new THREE.BoxGeometry(0.13, 0.13, diag);
          d2.rotateX(flip * ang);
          d2.translate(cx - side / 2, y + panel / 2, cz);
          parts.push(d2);
          const d3 = new THREE.BoxGeometry(0.13, 0.13, diag);
          d3.rotateX(-flip * ang);
          d3.translate(cx + side / 2, y + panel / 2, cz);
          parts.push(d3);
        }
        // arms out to the cabinet's back
        for (const f of [0.15, 0.5, 0.85]) box(0.4, 0.4, 1.6, cx, spec.y + h * f, -1.15);
      }
      // a catwalk under the picture, its rail and posts
      box(w + 1.6, 0.14, 1.5, 0, spec.y - 0.62, 1.15);
      box(w + 1.6, 0.06, 0.06, 0, spec.y + 0.42, 1.86);
      for (let x = -(w + 1.6) / 2; x <= (w + 1.6) / 2 + 0.01; x += 2) box(0.06, 1.04, 0.06, x, spec.y - 0.08, 1.86);
      const steelGeo = mergeGeometries(parts.map((p) => p.toNonIndexed()));
      for (const p of parts) p.dispose();
      const sm = new THREE.MeshBasicNodeMaterial({ fog: false });
      const atU = uniform(at);
      const faceU = uniform(facing);
      sm.colorNode = Fn(() => {
        const P = positionWorld;
        const Nw = normalWorld;
        const V = P.sub(cameraPosition);
        const dist = V.length();
        // the picture's light on what stands in front of it and faces the same way (the bezel, the
        // catwalk, the rail), and on the underside of what is above it; neon from the mist below
        const toP = P.sub(atU);
        const front = smoothstep(-0.9, 0.4, toP.dot(faceU));
        const reach = exp(toP.length().div(-16));
        const facingIt = Nw.dot(faceU).max(0).mul(0.6).add(Nw.y.negate().max(0).mul(0.25)).add(0.08);
        const lit = color.mul(front.mul(facingIt).mul(reach).mul(0.5));
        const under = vec3(0.1, 0.04, 0.14).mul(Nw.y.negate().max(0).mul(0.3).add(0.05));
        const c = vec3(0.014, 0.015, 0.022).add(lit).add(under);
        return mix(c, horizonHaze(V.div(dist)), float(1).sub(exp(dist.mul(-0.0055))));
      })();
      const steel = new THREE.Mesh(steelGeo, sm);
      g.add(steel);
      this.keep.push(steelGeo, sm);

      // the red lights on its top corners (world positions)
      for (const sx of [-1, 1]) {
        const v = new THREE.Vector3(sx * (w / 2 + 0.2), spec.y + h + 0.62, 0.2).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(new THREE.Vector3(gx, 0, gz));
        corners.push(v.x, v.y, v.z, (i * 2 + (sx > 0 ? 1 : 0)) * 0.21);
      }
    });

    const blink = glowPoints(new Float32Array(corners), 0.9, (seed) => vec3(1.6, 0.1, 0.06).mul(smoothstep(0.6, 0.9, fract(t.div(BLINK).add(seed)))), this.keep);
    this.group.add(blink);
    void screenFonts().then(() => this.names.forEach((n) => this.drawName(n)));
    this.group.traverse((o) => o.layers.set(LAYER.plaza));
  }

  /** a name for a placeholder, on its own canvas (drawn again once the screen's font is in) */
  private nameCanvas(text: string) {
    const canvas = document.createElement("canvas");
    canvas.width = 1536;
    canvas.height = 300;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const n = { canvas, tex, text };
    this.names.push(n);
    this.keep.push(tex);
    this.drawName(n);
    return n;
  }

  private drawName({ canvas, tex, text }: { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; text: string }) {
    const g = canvas.getContext("2d");
    if (!g) return;
    const W = canvas.width;
    const H = canvas.height;
    g.clearRect(0, 0, W, H);
    const family = fontOf("--font-screen", "sans-serif");
    let size = 190;
    g.font = `800 ${size}px ${family}`;
    size = Math.min(size, (size * W * 0.9) / Math.max(1, g.measureText(text).width));
    g.font = `800 ${size}px ${family}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.shadowColor = "rgba(255,255,255,0.55)";
    g.shadowBlur = 30;
    g.fillStyle = "rgba(255,250,255,0.96)";
    g.fillText(text, W / 2, H / 2);
    g.shadowBlur = 0;
    g.fillText(text, W / 2, H / 2);
    tex.needsUpdate = true;
  }

  /** play the clips while the world is drawn */
  want(on: boolean) {
    for (const c of this.clips) c.want(on);
  }

  update(now: number) {
    this.time.value = now;
    SOCIAL.screens.forEach((s, i) => {
      // a slow swell in the placeholder's light (a clip holds steady)
      const k = this.clips[i].on.value > 0.5 ? 1 : 0.9 + 0.1 * Math.sin(now * 0.45 + i * 2.1);
      this.pulses[i].value = k;
      this.lights[i].color.value.set(s.glow[0], s.glow[1], s.glow[2]).multiplyScalar(k * 0.55);
    });
  }

  dispose() {
    for (const k of this.keep) k.dispose();
  }
}
