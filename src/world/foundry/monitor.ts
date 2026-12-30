import * as THREE from "three/webgpu";
import {
  abs,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  length,
  max,
  min,
  mix,
  positionLocal,
  select,
  sin,
  smoothstep,
  step,
  texture,
  time,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Project } from "@/content/types";
import { RADIUS, frameAt } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { SKIP_LAYER, mirrorState } from "../look/mirror";
import { FOUNDRY } from "./config";
import { fontOf, screenFonts, type ProjectMedia } from "./media";
import { PassMask } from "./pass";
import { Swap } from "./swap";

// The projects' big screen: one thin screen on two slim posts, set back from the boulevard, the
// picture edge to edge on BOTH faces (the back reads the right way round, not mirrored).
//   picture   a CRT's feel: scanlines (fading out from afar, no moiré), colour fringes, a
//             slight bulge, grain, a soft band rolling down; rows slip as a project changes
//   print     in the bands above and below the clip (the clips are framed 16:9 with dark bands,
//             public/video/projects): the site's mark, a cyan tag with the project's number,
//             viewfinder corners, the title and its line, "up next" and a live progress bar
//             (one segment per project, the current one filling until the next comes up). Each
//             block sits on a dark plate with an outline, so it reads over any picture.
//   casing    thin and dark, both faces edged with a line of the picture's own colour
//   light     a halo of the picture's colour round it, and (where the city's mirror floor is
//             off, look/mirror.ts) its reflection on the floor on each side
//   passing   no collider: Lyra drives through it, and while she is inside it both faces draw
//             her outline where she is (pass.ts renders her silhouette mask)
//
// Local frame (frameAt): x along the ring (+s), y up, z across; the front faces +z (the
// boulevard), the back faces the window.

const col = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

const OW = 1280;
const OH = 720;
/** the print's margin, and the bands (px) the clips leave above and below the picture */
const M = 96;
const BAND = 96;
/** the progress bar (px from the top-left), drawn live by the shader */
const BAR = { x0: OW - M - 300, x1: OW - M, y0: 680, y1: 686 };
const pad = (n: number) => String(n).padStart(2, "0");

/** a dark plate behind a block of print */
/** a dark plate behind a block of print: nearly solid, so the print reads over any footage,
 *  with a faint cyan edge */
function plate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = "rgba(2, 4, 10, 0.86)";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.strokeStyle = "rgba(87, 232, 255, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

/** text with a dark outline under it */
function say(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, fill: string) {
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.7)";
  ctx.lineWidth = 5;
  ctx.strokeText(t, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(t, x, y);
}

function fit(ctx: CanvasRenderingContext2D, t: string, maxW: number) {
  if (ctx.measureText(t).width <= maxW) return t;
  let s = t;
  while (s.length > 4 && ctx.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** the print over a project's picture (transparent canvas) */
function drawOverlay(ctx: CanvasRenderingContext2D, p: Project, next: Project, index: number, total: number) {
  const display = fontOf("--font-screen", "system-ui, sans-serif");
  const wide = fontOf("--font-screen-wide", "system-ui, sans-serif");
  const accent = FOUNDRY.screen.accent;
  const white = "#ffffff";
  const cyan = "#a6fbff";
  ctx.clearRect(0, 0, OW, OH);
  ctx.textBaseline = "middle";
  const ty = BAND / 2;

  // top left: the site's mark
  ctx.font = `700 22px ${display}`;
  const name = "ADITYA SINGH";
  plate(ctx, M - 14, ty - 20, ctx.measureText(name).width + 76, 40);
  ctx.fillStyle = white;
  ctx.beginPath();
  for (const dx of [0, 14]) {
    ctx.moveTo(M + dx, ty + 10);
    ctx.lineTo(M + dx + 12, ty - 10);
    ctx.lineTo(M + dx + 19, ty - 10);
    ctx.lineTo(M + dx + 7, ty + 10);
  }
  ctx.fill();
  say(ctx, name, M + 44, ty + 1, white);

  // top right: a cyan tag, the project's number
  const tag = `PROJECT ${pad(index + 1)} / ${pad(total)}`;
  ctx.font = `400 15px ${wide}`;
  const tw = ctx.measureText(tag).width + 32;
  plate(ctx, OW - M - tw, ty - 20, tw, 40);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.strokeRect(OW - M - tw + 1, ty - 19, tw - 2, 38);
  ctx.fillStyle = cyan;
  ctx.fillText(tag, OW - M - tw + 16, ty + 1);

  // viewfinder corners
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.beginPath();
  const I = 22;
  const L = 40;
  for (const [x, y, sx, sy] of [
    [I, I, 1, 1],
    [OW - I, I, -1, 1],
    [OW - I, OH - I, -1, -1],
    [I, OH - I, 1, -1],
  ]) {
    ctx.moveTo(x, y + sy * L);
    ctx.lineTo(x, y);
    ctx.lineTo(x + sx * L, y);
  }
  ctx.stroke();

  // bottom left: the title and the line that sells it
  ctx.textBaseline = "alphabetic";
  ctx.font = `800 30px ${display}`;
  const title = fit(ctx, p.title.toUpperCase(), 560);
  const w1 = ctx.measureText(title).width;
  ctx.font = `400 15px ${wide}`;
  const line = fit(ctx, (p.tagline ?? p.result ?? p.role).toUpperCase(), 600);
  const w2 = ctx.measureText(line).width;
  plate(ctx, M - 14, OH - BAND + 12, Math.max(w1, w2) + 30, 78);
  // a cyan bar down the plate's left edge
  ctx.fillStyle = accent;
  ctx.fillRect(M - 14, OH - BAND + 18, 3, 66);
  ctx.font = `800 30px ${display}`;
  say(ctx, title, M, OH - 46, white);
  ctx.font = `400 15px ${wide}`;
  say(ctx, line, M, OH - 22, cyan);

  // bottom right: what comes up next (the progress bar under it is drawn by the shader)
  ctx.textAlign = "right";
  ctx.font = `400 13px ${wide}`;
  const up = fit(ctx, `UP NEXT · ${next.title.toUpperCase()}`, BAR.x1 - BAR.x0);
  plate(ctx, BAR.x0 - 14, OH - BAND + 22, BAR.x1 - BAR.x0 + 28, 58);
  say(ctx, up, OW - M, BAR.y0 - 12, "#ffffff");
  ctx.textAlign = "left";
}

export class MonitorScreen {
  readonly root = new THREE.Group();
  readonly swap = new Swap(FOUNDRY.transition);
  private ovFrom = texture(new THREE.Texture());
  private ovTo = texture(new THREE.Texture());
  private overlays: THREE.CanvasTexture[] = [];
  /** the camera in each face's own frame (front, back), for that side's floor reflection */
  private uCams = [uniform(new THREE.Vector3(0, 5, 30)), uniform(new THREE.Vector3(0, 5, 30))];
  private faceInv: THREE.Matrix4[] = [];
  /** its own floor reflection: on only while the city's mirror floor is off */
  private uOwn = uniform(1);
  private uIndex = uniform(0);
  private uCount = uniform(1);
  private uProg = uniform(0);
  private pass: PassMask;
  private disposers: (() => void)[] = [];

  constructor(
    private media: ProjectMedia[],
    private list: Project[],
    private still: boolean,
  ) {
    const S = FOUNDRY.screen;
    frameAt(districtCenter(FOUNDRY.district) + S.ds, S.z, 0, this.root.matrix);
    this.root.matrixAutoUpdate = false;
    this.root.matrixWorldNeedsUpdate = true;
    const n = list.length;
    this.uCount.value = Math.max(1, n);
    this.overlays = list.map((p, i) => {
      const c = document.createElement("canvas");
      c.width = OW;
      c.height = OH;
      const draw = () => drawOverlay(c.getContext("2d")!, p, list[(i + 1) % n], i, n);
      draw();
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      void screenFonts().then(() => {
        draw();
        t.needsUpdate = true;
      });
      return t;
    });
    if (media[0]) this.swap.fromTex.value = this.swap.toTex.value = media[0].art;
    if (this.overlays[0]) this.ovFrom.value = this.ovTo.value = this.overlays[0];
    this.root.updateMatrixWorld();
    this.pass = new PassMask(this.root.matrix, this.root.matrix.clone().invert());
    this.build();
  }

  private keep<T extends { dispose: () => void }>(x: T) {
    this.disposers.push(() => x.dispose());
    return x;
  }

  private add(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = this.root) {
    const mesh = new THREE.Mesh(this.keep(g), m);
    parent.add(mesh);
    return mesh;
  }

  /** the picture's mean colour (five samples), for the light it throws */
  private mean() {
    const at = (x: number, y: number) => this.swap.picture(vec2(x, y)).pic;
    return at(0.5, 0.5).add(at(0.25, 0.3)).add(at(0.75, 0.3)).add(at(0.25, 0.7)).add(at(0.75, 0.7)).div(5);
  }

  private build() {
    const S = FOUNDRY.screen;
    const { w, h, lift, bezel: b, depth } = S;
    const yc = lift + h / 2;
    const cw = w + 2 * b;
    const chh = h + 2 * b;
    const glow = this.mean();

    // ---- the thin casing, standing on the ground
    const dark = this.keep(new THREE.MeshStandardNodeMaterial({ color: 0x07080b, metalness: 0.7, roughness: 0.38 }));
    const cg = new THREE.BoxGeometry(cw, chh, depth);
    cg.translate(0, yc, -depth / 2);
    this.add(cg, dark);

    // ---- the two faces, each in its own frame (z out of that face), so one build serves both
    for (const back of [false, true]) {
      const face = new THREE.Group();
      if (back) {
        face.rotation.y = Math.PI;
        face.position.z = -depth;
      }
      face.updateMatrix();
      this.root.add(face);
      this.faceInv.push(new THREE.Matrix4().multiplyMatrices(this.root.matrix, face.matrix).invert());
      this.buildFace(face, back ? 1 : 0, glow);
    }
  }

  private buildFace(face: THREE.Group, side: number, glow: THREE.Node<"vec3">) {
    const S = FOUNDRY.screen;
    const { w, h, lift, bezel: b } = S;
    const yc = lift + h / 2;
    const cw = w + 2 * b;
    const chh = h + 2 * b;
    const tt = this.still ? float(0) : time;
    const band = this.swap.bandNode;
    const accent = col(S.accent);

    // the face's edge: a line of the picture's own colour
    const rim = this.keep(new THREE.MeshBasicNodeMaterial());
    rim.colorNode = glow.mul(S.rim).add(0.04);
    const e = 0.025;
    const bar = (x: number, y: number, sx: number, sy: number) => {
      const g = new THREE.BoxGeometry(sx, sy, e);
      g.translate(x, y, 0.004);
      this.add(g, rim, face);
    };
    bar(0, yc + chh / 2 - e / 2, cw, e);
    bar(0, yc - chh / 2 + e / 2, cw, e);
    for (const s of [-1, 1]) bar(s * (cw / 2 - e / 2), yc, e, chh);

    // ---- the picture
    const p0 = uv();
    const c = p0.sub(0.5);
    const r2 = dot(c, c);
    const pb = c.mul(float(1).add(r2.mul(S.curve))).add(0.5);
    const p = pb;
    // rows slip sideways while a project changes
    const slip = fract(sin(floor(p.y.mul(90)).add(floor(tt.mul(24))).mul(12.9898)).mul(43758.5453))
      .sub(0.5)
      .mul(0.014)
      .mul(band);
    const pj = vec2(p.x.add(slip), p.y);
    const f = float(S.fringe);
    const red = this.swap.picture(pj.add(vec2(f, 0))).pic.x;
    const mid = this.swap.picture(pj);
    const blue = this.swap.picture(pj.sub(vec2(f, 0))).pic.z;
    const ov = mix(this.ovFrom.sample(pj), this.ovTo.sample(pj), mid.m);
    const pic = mix(vec3(red, mid.pic.y, blue), ov.rgb, ov.a);
    // the progress bar: one segment per project; those before the current one full, the
    // current filling toward the next, the rest dim
    const x0 = BAR.x0 / OW;
    const x1 = BAR.x1 / OW;
    const y0 = (OH - BAR.y1) / OH;
    const y1 = (OH - BAR.y0) / OH;
    const seg = pj.x.sub(x0).div(x1 - x0).mul(this.uCount);
    const k = floor(seg);
    const fk = fract(seg);
    const inBar = step(x0, pj.x).mul(step(pj.x, x1)).mul(step(y0, pj.y)).mul(step(pj.y, y1)).mul(step(fk, 0.9));
    const filled = select(k.lessThan(this.uIndex), float(1), select(k.equal(this.uIndex), step(fk.div(0.9), this.uProg), float(0)));
    const rgb = mix(pic, mix(vec3(0.2), accent.mul(1.4), filled), inBar);
    // the lines fade out where they get finer than a pixel (they would ripple, moiré, from afar)
    const lineAmp = float(1).sub(smoothstep(0.2, 0.55, fwidth(p.y.mul(S.scanlines))));
    const scan = float(1).sub(lineAmp.mul(0.2).mul(sin(p.y.mul(S.scanlines * Math.PI * 2)).mul(-0.5).add(0.5)));
    const grain = fract(sin(dot(p0.mul(vec2(OW, OH)).add(fract(tt.mul(7.3)).mul(91)), vec2(12.9898, 78.233))).mul(43758.5453))
      .sub(0.5)
      .mul(S.grain);
    const roll = this.still ? float(0) : exp(abs(p.y.sub(float(1).sub(fract(tt.div(S.rollEvery))))).mul(-24)).mul(0.07);
    const vig = float(1).sub(r2.mul(1.1)).clamp(0, 1);
    const inside = smoothstep(0, 0.003, p.x)
      .mul(smoothstep(0, 0.003, float(1).sub(p.x)))
      .mul(smoothstep(0, 0.003, p.y))
      .mul(smoothstep(0, 0.003, float(1).sub(p.y)));
    const flick = this.still ? float(1) : sin(tt.mul(57)).mul(0.012).add(0.988);
    const pm = this.keep(new THREE.MeshBasicNodeMaterial());
    pm.colorNode = rgb
      .mul(S.gain)
      // the print keeps clear of the lines and the darkened corners, so it stays readable
      .mul(mix(scan, float(1), ov.a))
      .mul(mix(vig, float(1), ov.a))
      .mul(flick)
      .add(grain)
      .add(rgb.add(0.05).mul(roll))
      .mul(inside)
      .add(accent.mul(mid.band).mul(0.8))
      .add(this.passLine(side, accent))
      .max(0);
    const picg = new THREE.PlaneGeometry(w, h);
    picg.translate(0, yc, 0.006);
    this.add(picg, pm, face);

    // ---- its light round it: a halo just behind this face's casing, seen past the edges (it
    // faces out of this face, so the other side never sees it)
    const hm = this.keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    const L = positionLocal;
    const q = max(abs(vec2(L.x, L.y.sub(yc))).sub(vec2(cw / 2, chh / 2)), vec2(0, 0));
    hm.colorNode = glow.mul(exp(length(q).mul(-0.7))).mul(S.halo);
    const hg = new THREE.PlaneGeometry(cw + 10, chh + 8);
    hg.translate(0, yc + 1, -S.depth - 0.1);
    this.add(hg, hm, face);

    this.buildFloor(face, side, glow);
  }

  /** Lyra's outline where she drives through the screen: the edge of her silhouette mask
   *  (pass.ts) as a bright line, with a soft glow round it outside her, only while she is in it */
  private passLine(side: number, accent: THREE.Node<"vec3">) {
    const P = FOUNDRY.screen.pass;
    const L = positionLocal;
    const c = this.pass.centres[side];
    const sgn = side === 0 ? 1 : -1;
    // (the mask's rows run top-down)
    const mu = vec2(L.x.sub(c.x).mul(sgn).div(P.size).add(0.5), L.y.sub(c.y).div(-P.size).add(0.5));
    const at = (dx: number, dy: number) => this.pass.tex.sample(mu.add(vec2(dx, dy))).a;
    const r1 = 1.6 / P.res;
    const r2 = 6 / P.res;
    const ring = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [0.7, 0.7],
      [-0.7, 0.7],
      [0.7, -0.7],
      [-0.7, -0.7],
    ];
    const near = ring.map(([x, y]) => at(x * r1, y * r1));
    const lo = near.reduce((a, b) => min(a, b));
    const hi = near.reduce((a, b) => max(a, b));
    const centre = at(0, 0);
    const edge = hi.sub(lo).max(hi.sub(centre)).clamp(0, 1);
    const soft = ring
      .map(([x, y]) => at(x * r2, y * r2))
      .reduce((a, b) => a.add(b))
      .div(ring.length)
      .mul(float(1).sub(centre));
    // only inside the mask's square (outside it the sampler would smear its border)
    const box = step(0, mu.x).mul(step(mu.x, 1)).mul(step(0, mu.y)).mul(step(mu.y, 1));
    return accent
      .mul(edge.mul(P.edge).add(soft.mul(P.glow)))
      .add(vec3(edge.mul(0.35)))
      .mul(box)
      .mul(this.pass.strength);
  }

  /** the floor in front of one face: the picture's mirror image for where the camera is
   *  (blurred, streaked, fading out), and the light the picture throws on it as one big area
   *  light, coloured by the picture across its width, reaching round past both its ends. Both run smoothly to nothing,
   *  so the floor shows no lines; at the screen's foot beyond its ends they meet the other
   *  face's floor at zero. */
  private buildFloor(face: THREE.Group, side: number, glow: THREE.Node<"vec3">) {
    const S = FOUNDRY.screen;
    const F = S.floor;
    const { w, h, lift } = S;
    const L = positionLocal;
    const fm = this.keep(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    const cam = this.uCams[side];
    const zf = L.z.max(0.001);
    const cy = cam.y.sub(F.lift);

    // the mirror image: the ray from the camera off this floor point, up to the screen's plane
    const ahead = cam.z.sub(zf).max(0.05);
    const ry = cy.mul(zf).div(ahead).add(F.lift);
    const rx = cam.x.add(cam.z.div(ahead).mul(L.x.sub(cam.x)));
    const ru = vec2(rx.add(w / 2).div(w), ry.sub(lift).div(h));
    // the earlier look: four blurred taps, widening away from the screen's foot
    const off = float(F.blur).mul(zf.mul(0.35).add(1));
    const tap = (dx: number, dy: number) => this.swap.picture(ru.add(vec2(off.mul(dx), off.mul(dy)))).pic;
    const refl = tap(-1, -2).add(tap(1, -0.7)).add(tap(-1, 0.7)).add(tap(1, 2)).div(4);
    // its ends soften with the distance, so the image never stops in a hard line (past them the
    // screen's light, below, carries on)
    const ex = zf.mul(F.soften).add(0.02);
    const rin = smoothstep(ex.negate(), ex, ru.x)
      .mul(smoothstep(ex.negate(), ex, float(1).sub(ru.x)))
      .mul(smoothstep(0, 0.02, ru.y))
      .mul(smoothstep(0, 0.06, float(1).sub(ru.y)))
      .mul(smoothstep(zf, zf.add(1), cam.z))
      .mul(smoothstep(0, 0.5, cy));
    const streak = mix(float(0.55), float(1), sin(L.x.mul(5.3).add(sin(L.x.mul(1.7)).mul(3))).mul(0.5).add(0.5));
    const fadeZ = exp(zf.mul(-0.07)).mul(smoothstep(F.reach, F.reach * 0.6, zf));
    const mirror = refl.mul(rin).mul(streak).mul(fadeZ).mul(F.gain).mul(this.uOwn);

    // the area light: the picture as a lit rectangle (its foot at `lift`, `h` tall), summed
    // over columns. A floor point gets, from a column dx wide at distance a (in plan),
    // z/2 · (1/(a²+y0²) − 1/(a²+y1²)) · dx / π  of its light.
    const N = 8;
    const dx = w / N;
    const y0 = lift * lift;
    const y1 = (lift + h) * (lift + h);
    let light: THREE.Node<"vec3"> | null = null;
    for (let i = 0; i < N; i++) {
      const xi = -w / 2 + (i + 0.5) * dx;
      const ax = L.x.sub(xi);
      const a2 = ax.mul(ax).add(zf.mul(zf));
      const e = zf.mul(0.5 * dx / Math.PI).mul(float(1).div(a2.add(y0)).sub(float(1).div(a2.add(y1))));
      const colr = mix(glow, this.swap.picture(vec2((i + 0.5) / N, 0.3)).pic, 0.5);
      const term = colr.mul(e);
      light = light ? light.add(term) : term;
    }

    // the patch: past the ends and out to `depth`, its border faded where both terms are tiny
    const fw = w + 2 * F.past;
    const fd = F.depth;
    const border = smoothstep(fw / 2, fw / 2 - 6, abs(L.x)).mul(smoothstep(fd, fd - 6, zf));
    fm.colorNode = mirror.add(light!.mul(F.light)).mul(border);
    // bent to the ring: its floor curves up along the ring (a metre higher 26 m off), so a flat
    // patch would sink under it away from the middle and show only a strip
    const fg = new THREE.PlaneGeometry(fw, fd, 96, 1);
    fg.rotateX(-Math.PI / 2);
    fg.translate(0, F.lift, fd / 2);
    const pos = fg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      pos.setY(i, pos.getY(i) + RADIUS - Math.sqrt(RADIUS * RADIUS - x * x));
    }
    fg.computeBoundingSphere();
    // the mirror's camera skips it: the city's mirror floor would show this glow twice
    this.add(fg, fm, face).layers.set(SKIP_LAYER);
  }

  /** prog: how far the current project is toward the next coming up (0..1); lyra: the Probe's
   *  root while the visitor drives her (for her outline as she drives through it), else null */
  update(dt: number, current: number, awake: boolean, camera: THREE.Camera, prog: number, renderer: THREE.WebGPURenderer | null, lyra: THREE.Object3D | null) {
    this.root.visible = awake;
    if (!awake) return;
    if (renderer) this.pass.update(dt, renderer, this.still ? null : lyra);
    this.swap.step(current, this.media, dt, (m) => m.art);
    this.ovFrom.value = this.overlays[this.swap.shown];
    this.ovTo.value = this.overlays[this.swap.target];
    this.uIndex.value = this.swap.target;
    this.uProg.value = this.swap.busy ? 0 : prog;
    this.uOwn.value = mirrorState.active ? 0 : 1;
    this.uCams.forEach((u, i) => u.value.copy(camera.position).applyMatrix4(this.faceInv[i]));
  }


  dispose() {
    this.disposers.forEach((d) => d());
    this.pass.dispose();
    this.overlays.forEach((t) => t.dispose());
  }
}
