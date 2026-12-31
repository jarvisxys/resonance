import * as THREE from "three/webgpu";
import { Fn, cameraPosition, exp, float, max, mix, normalWorld, positionLocal, positionWorld, select, sin, smoothstep, texture, uniform, uv, vec2, vec3 } from "three/tsl";
import { countOf } from "../../content/posts";
import type { Post, PostItem } from "../../content/types";
import { fontOf, screenFonts } from "../foundry/media";
import { noiseTexture } from "../portal/fx/noise";
import { drawArt } from "./art";
import { LAYER, PLATFORM, PLATFORM_OTHER, SOCIAL } from "./config";
import type { Spill } from "./floor";
import { drawLogo } from "./logos";

// The six glass displays (ref: Pinterest/Glass display): thick slabs of glass standing in slots
// on dark plinths, lit from their edges. Light flows inside them in slow ribbons (seen at two
// depths through the glass, so it has body), the edges glow where the light leaks out, and the
// posts float in the glass, in turn: first the account (the platform's own logo, its name, the
// handle, a line about it), then each of its posts (content/posts.ts items): its title, a few
// lines and facts from it, its tags, a drawing that tells it (art.ts). Each card holds a while,
// then the next is etched in over it by a line of light sweeping down the glass. Asleep they glow
// faintly; as Lyra nears one it wakes, the post brightening in from the bottom, and its light
// pools on the wet floor (floor.ts). Viewing one holds it; the HUD steps its cards (step()).

type F = THREE.Node<"float">;

/** a display's place: centre of its base (x, z), facing yaw (its front's normal is (sin, cos)) */
export type Slot = {
  x: number;
  z: number;
  yaw: number;
  nx: number;
  nz: number;
};

export function slots(): Slot[] {
  const A = SOCIAL.arc;
  return A.angles.map((a) => {
    const x = A.cx + Math.sin(a) * A.r;
    const z = A.cz + Math.cos(a) * A.r;
    const nx = -Math.sin(a);
    const nz = -Math.cos(a);
    return { x, z, yaw: Math.atan2(nx, nz), nx, nz };
  });
}

const CW = 1024;
const CH = Math.round((CW * SOCIAL.display.h) / SOCIAL.display.w);

/** how long a card holds (s): the account, a post; how long the next takes to etch in (s), and
 *  when stepped through by hand; how far apart the displays start (s) */
const SHOW = { account: 6, item: 10, etch: 1.6, etchStep: 0.7, stagger: 1.7 };

class Display {
  readonly group = new THREE.Group();
  readonly wake = uniform(0);
  readonly focus = uniform(0);
  readonly color: THREE.Color;
  readonly spill: Spill;
  /** the cards it shows in turn: the account, then each post */
  readonly cards: number;
  /** the card showing (or being etched in) */
  card = 0;
  /** held where it is (being viewed) */
  paused = false;
  /** two canvases: the card showing, and the next etched in over it */
  private canvases: HTMLCanvasElement[] = [];
  private texs: THREE.CanvasTexture[] = [];
  private front = 0;
  /** which canvas shows (0, 1); how far the next card has etched in (0..1) */
  private flip = uniform(0);
  private etch = uniform(0);
  private etching = false;
  private etchT = 0;
  private etchFor: number = SHOW.etch;
  private hold: number;

  constructor(
    readonly post: Post,
    readonly slot: Slot,
    readonly index: number,
    time: F,
    keep: { dispose(): void }[],
    shared: { plinthGeo: THREE.BufferGeometry; glassGeo: THREE.BufferGeometry },
  ) {
    const D = SOCIAL.display;
    const P = PLATFORM[post.platform] ?? PLATFORM_OTHER;
    this.color = new THREE.Color(P.color);
    // uniforms, not constants: all six displays then share the same shaders (compiled once)
    const col = uniform(new THREE.Color(this.color));
    const nrm = uniform(new THREE.Vector2(slot.nx, slot.nz));
    this.spill = {
      x: slot.x + slot.nx * 0.9,
      z: slot.z + slot.nz * 0.9,
      tx: slot.nx,
      tz: slot.nz,
      color: this.color,
      level: this.wake,
    };
    this.group.position.set(slot.x, 0, slot.z);
    this.group.rotation.y = slot.yaw;

    this.cards = 1 + (post.items?.length ?? 0);
    this.hold = SHOW.account + index * SHOW.stagger;
    for (let k = 0; k < 2; k++) {
      const c = document.createElement("canvas");
      c.width = CW;
      c.height = CH;
      // (a canvas never drawn on has nothing to upload: give it its context, blank)
      c.getContext("2d")?.clearRect(0, 0, CW, CH);
      const tx = new THREE.CanvasTexture(c);
      tx.colorSpace = THREE.SRGBColorSpace;
      tx.anisotropy = 8;
      this.canvases.push(c);
      this.texs.push(tx);
      keep.push(tx);
    }
    this.draw(this.front, 0);
    void screenFonts().then(() => this.draw(this.front, this.card));

    const N = texture(noiseTexture());
    const t = time;
    const wake = this.wake;
    const lit = wake.mul(0.8).add(0.2);

    // ------------------------------------------------------------------ the plinth
    const pm = new THREE.MeshBasicNodeMaterial();
    pm.colorNode = Fn(() => {
      const L = positionLocal; // box centred, y up
      const hy = float(D.plinth.h / 2);
      const top = L.y.greaterThan(D.plinth.h / 2 - 0.001);
      const front = normalWorld.dot(vec3(nrm.x, 0, nrm.y)).max(0);
      // dark anodised metal: lighter toward its top edge, the glass's light on its top
      const grad = L.y.add(hy).div(D.plinth.h);
      const base = vec3(0.016, 0.014, 0.024).mul(grad.mul(0.8).add(0.5));
      const glassLight = col.mul(
        exp(L.z.abs().div(-0.18))
          .mul(exp(L.x.abs().div(-0.9)))
          .mul(lit)
          .mul(0.35),
      );
      // a neon strip round its foot and a hairline along its top edge, in the platform's colour
      const foot = exp(L.y.add(hy).sub(0.05).abs().div(0.012).negate()).mul(1.6);
      const lip = exp(hy.sub(L.y).sub(0.012).abs().div(0.006).negate()).mul(0.9);
      const brushed = N.sample(vec2(L.x.mul(0.05), L.y.mul(3))).g.mul(0.008);
      const side = base
        .add(brushed)
        .add(col.mul(foot.add(lip).mul(lit)))
        .add(vec3(0.02, 0.02, 0.03).mul(front.mul(0.4)));
      return select(top, base.mul(1.4).add(glassLight), side);
    })();
    const plinth = new THREE.Mesh(shared.plinthGeo, pm);
    plinth.position.y = D.plinth.h / 2;
    this.group.add(plinth);
    keep.push(pm);

    // ------------------------------------------------------------------ the glass
    // faces of the box: +x, -x, +y, -y (its edges), +z (front), -z (back)
    const blend = {
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    } as const;
    const W = D.w;
    const H = D.h;
    const T = D.d;
    const contentA = texture(this.texs[0]);
    const contentB = texture(this.texs[1]);

    // the light inside: slow ribbons drifting up through the glass, and a smoky haze between them
    const ribbons = (q: THREE.Node<"vec2">, depth: number) => {
      let acc: F = float(0);
      for (let k = 0; k < 3; k++) {
        const y0 = 0.18 + k * 0.27 + depth * 0.05;
        const f = q.y
          .sub(y0)
          .sub(
            sin(
              q.x
                .mul(5.2 + k)
                .add(t.mul(0.55 + k * 0.17))
                .add(k * 1.7),
            ).mul(0.055),
          )
          .sub(
            sin(
              q.x
                .mul(11.3 - k)
                .sub(t.mul(0.9))
                .add(k),
            ).mul(0.022),
          );
        acc = acc.add(
          exp(
            f
              .div(0.018 + k * 0.006)
              .mul(f.div(0.018 + k * 0.006))
              .negate(),
          ).mul(0.9 - k * 0.2),
        );
      }
      const haze = N.sample(q.mul(vec2(0.9, 0.5)).add(vec2(t.mul(0.012), t.mul(-0.03)).add(depth * 0.3))).r;
      return acc.add(smoothstep(0.45, 0.85, haze).mul(0.35));
    };

    // (built straight from nodes, no Fn: colour and opacity share the graph)
    const face = (back: boolean) => {
      const u = uv();
      // the content reads the right way round from both sides (the box's back face runs its u
      // the other way already)
      const cu = u;
      const V = positionWorld.sub(cameraPosition).normalize();
      const n = normalWorld;
      const cosv = V.dot(n).abs().max(0.05);
      // through the glass: the back layer of light, shifted by the view's slant (parallax)
      const slant = vec2(V.dot(vec3(nrm.y, 0, nrm.x.negate())), V.y).mul(cosv.max(0.2).reciprocal().mul(T));
      const q0 = vec2(u.x, u.y);
      const q1 = q0.add(slant.div(vec2(W, H)).mul(back ? -1 : 1));
      const light = ribbons(q0, 0).mul(0.6).add(ribbons(q1, 1).mul(0.45));
      // edge-lit: a hairline of light just inside each edge, a soft glow off it
      const ex = u.x.min(float(1).sub(u.x)).mul(W);
      const ey = u.y.min(float(1).sub(u.y)).mul(H);
      const e = ex.min(ey);
      const hair = exp(e.sub(0.035).abs().div(0.009).negate());
      const inner = exp(e.div(-0.22));
      // waking: the post brightens in from the bottom
      const sweep = smoothstep(wake.mul(1.3).sub(0.2), wake.mul(1.3).sub(0.05), u.y).oneMinus();
      // the card showing, and the next etched in over it from the top by a line of light
      const a = contentA.sample(cu);
      const b = contentB.sample(cu);
      const cur = mix(a, b, this.flip);
      const nxt = mix(b, a, this.flip);
      const line = mix(float(1.06), float(-0.06), this.etch);
      const c = mix(cur, nxt, smoothstep(line.sub(0.01), line.add(0.01), u.y));
      const scan = exp(u.y.sub(line).div(0.008).pow(2).negate()).mul(smoothstep(0, 0.04, this.etch).mul(smoothstep(1, 0.96, this.etch)));
      const sparks = smoothstep(0.62, 0.9, N.sample(vec2(u.x.mul(3.1), t.mul(0.9))).b);
      const post = c.rgb
        .mul(c.a)
        .mul(max(sweep, float(0.12)).mul(wake.mul(1.4).add(0.25)))
        .add(col.mul(0.6).add(0.4).mul(scan.mul(sparks.mul(3).add(1.2)).mul(lit.mul(1.6).add(0.5))));
      // the glass catching the neon: a sheen at grazing angles
      const fres = float(1).sub(cosv).pow(4);
      const R = V.sub(n.mul(V.dot(n).mul(2)));
      const env = mix(vec3(0.9, 0.25, 0.65), vec3(0.2, 0.75, 1.0), R.x.mul(0.5).add(0.5)).mul(smoothstep(-0.2, 0.4, R.y).mul(0.6).add(0.1));
      const focus = this.focus;
      const glow = col.mul(
        light
          .mul(lit.mul(0.55))
          .add(hair.mul(lit.mul(2.2).add(0.4)))
          .add(inner.mul(lit.mul(0.25))),
      );
      const rgb = glow
        .add(post.mul(focus.mul(0.3).add(1)))
        .add(env.mul(fres.mul(0.35)))
        .add(vec3(0.004, 0.005, 0.008));
      const alpha = float(0.1).add(fres.mul(0.25)).add(c.a.mul(0.35).mul(wake)).min(0.6);
      return { rgb, alpha };
    };
    const mkFace = (back: boolean) => {
      const m = new THREE.MeshBasicNodeMaterial({
        ...blend,
        side: THREE.FrontSide,
      });
      const f = face(back);
      m.colorNode = f.rgb;
      m.opacityNode = f.alpha;
      keep.push(m);
      return m;
    };
    // the edges: the light running through the slab comes out here, bright
    const em = new THREE.MeshBasicNodeMaterial({ ...blend });
    em.colorNode = Fn(() => {
      const L = positionLocal;
      const along = L.x.add(L.y).mul(2.0).add(t.mul(0.6));
      const flow = N.sample(vec2(along.mul(0.05), 0.5)).r;
      return col.mul(lit.mul(2.6).add(0.5)).mul(flow.mul(0.6).add(0.7));
    })();
    em.opacityNode = float(0.85);
    keep.push(em);
    const mats = [em, em, em, em, mkFace(false), mkFace(true)];
    const glass = new THREE.Mesh(shared.glassGeo, mats);
    glass.position.y = D.plinth.h + 0.04 + H / 2;
    glass.renderOrder = 2;
    this.group.add(glass);

    // the slot it stands in: a dark rail with a line of its light
    const railGeo = new THREE.BoxGeometry(W + 0.12, 0.07, T + 0.1);
    const rm = new THREE.MeshBasicNodeMaterial();
    rm.colorNode = vec3(0.01, 0.009, 0.016).add(col.mul(exp(positionLocal.y.sub(0.035).abs().div(-0.006)).mul(lit).mul(1.2)));
    const rail = new THREE.Mesh(railGeo, rm);
    rail.position.y = D.plinth.h + 0.035;
    this.group.add(rail);
    keep.push(railGeo, rm);
  }

  /** each frame: hold the card, then etch in the next (not while it is viewed) */
  update(dt: number) {
    if (this.etching) {
      this.etchT += dt / this.etchFor;
      const k = Math.min(1, this.etchT);
      this.etch.value = k * k * (3 - 2 * k);
      if (this.etchT >= 1) {
        this.etching = false;
        this.front = 1 - this.front;
        this.flip.value = this.front;
        this.etch.value = 0;
        this.hold = this.card === 0 ? SHOW.account : SHOW.item;
      }
      return;
    }
    if (this.paused || this.cards < 2) return;
    this.hold -= dt;
    if (this.hold <= 0) this.show((this.card + 1) % this.cards, SHOW.etch);
  }

  /** steps its cards by hand (the HUD, while viewing it) */
  step(d: number) {
    if (this.cards < 2) return;
    if (this.etching) {
      // finish the one etching in at once
      this.etching = false;
      this.front = 1 - this.front;
      this.flip.value = this.front;
      this.etch.value = 0;
    }
    this.show((this.card + d + this.cards) % this.cards, SHOW.etchStep);
  }

  /** what the card shows: the account (null), or one of its posts */
  get item(): PostItem | null {
    return this.card === 0 ? null : (this.post.items?.[this.card - 1] ?? null);
  }

  /** etches card k in over the one showing */
  private show(k: number, seconds: number) {
    this.card = k;
    this.draw(1 - this.front, k);
    this.etching = true;
    this.etchT = 0;
    this.etchFor = seconds;
  }

  /** draws card k (0: the account) on canvas i */
  private draw(i: number, k: number) {
    const g = this.canvases[i].getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, CW, CH);
    const P = PLATFORM[this.post.platform] ?? PLATFORM_OTHER;
    const fonts = { screen: fontOf("--font-screen", "sans-serif"), wide: fontOf("--font-screen-wide", "sans-serif") };
    const item = k === 0 ? null : this.post.items?.[k - 1];
    if (item) drawItem(g, this.post, item, P.color, fonts);
    else drawAccount(g, this.post, P.color, fonts);
    dots(g, this.cards, k, P.color);
    this.texs[i].needsUpdate = true;
  }
}

type Fonts = { screen: string; wide: string };

/** the account: the platform's logo, its name, the handle, a line about it, its posts' count */
function drawAccount(g: CanvasRenderingContext2D, post: Post, color: string, f: Fonts) {
  const W = CW;
  const H = CH;
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  drawLogo(g, post.platform, W / 2, H * 0.25, 250);
  g.shadowColor = color;
  g.shadowBlur = 24;
  g.fillStyle = "#ffffff";
  g.font = `800 ${Math.round(W * 0.11)}px ${f.screen}`;
  g.fillText(post.platform.toUpperCase(), W / 2, H * 0.47);
  g.shadowBlur = 12;
  g.fillStyle = color;
  g.fillRect(W * 0.3, H * 0.5, W * 0.4, 4);
  g.shadowBlur = 10;
  g.fillStyle = "#dfe9ff";
  g.font = `400 ${Math.round(W * 0.056)}px ${f.wide}`;
  g.fillText(post.handle ?? "", W / 2, H * 0.565);
  g.shadowBlur = 6;
  g.fillStyle = "rgba(230,236,255,0.92)";
  g.font = `400 ${Math.round(W * 0.044)}px ${f.wide}`;
  wrap(g, post.title, W / 2, H * 0.64, W * 0.8, W * 0.064, 3);
  const n = post.items?.length ?? 0;
  if (n) {
    g.shadowBlur = 8;
    g.fillStyle = color;
    g.font = `700 ${Math.round(W * 0.04)}px ${f.screen}`;
    g.fillText(`${countOf(post).toUpperCase()} ON THIS GLASS`, W / 2, H * 0.79);
  }
  g.shadowBlur = 0;
  g.fillStyle = color;
  g.font = `700 ${Math.round(W * 0.036)}px ${f.screen}`;
  g.fillText("VIEW  ↗", W / 2, H * 0.875);
}

/** a post: the platform and what it is, its date, its drawing, title, lines, facts and tags */
function drawItem(g: CanvasRenderingContext2D, post: Post, item: PostItem, color: string, f: Fonts) {
  const W = CW;
  const H = CH;
  const L = W * 0.08;
  // the header: small logo, platform · kind, the date at the right
  drawLogo(g, post.platform, L + 30, H * 0.06, 60, 0.6);
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.shadowColor = color;
  g.shadowBlur = 10;
  g.fillStyle = "#ffffff";
  g.font = `700 ${Math.round(W * 0.036)}px ${f.screen}`;
  g.fillText(`${post.platform.toUpperCase()} · ${item.kind.toUpperCase()}`, L + 76, H * 0.06);
  g.textAlign = "right";
  g.shadowBlur = 0;
  g.fillStyle = "rgba(200,210,240,0.7)";
  g.font = `400 ${Math.round(W * 0.03)}px ${f.wide}`;
  g.fillText(item.date.replace(/-/g, " · "), W - L, H * 0.06);
  g.fillStyle = color;
  g.fillRect(L, H * 0.09, W - L * 2, 2);
  // its drawing
  if (item.art) drawArt(g, item.art, L, H * 0.11, W - L * 2, H * 0.32, color, f.wide);
  // title, lines, facts
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.shadowColor = color;
  g.shadowBlur = 18;
  g.fillStyle = "#ffffff";
  g.font = `800 ${Math.round(W * 0.052)}px ${f.screen}`;
  let y = wrapLeft(g, item.title, L, H * 0.5, W - L * 2, W * 0.064, 2);
  g.shadowBlur = 6;
  g.fillStyle = "rgba(230,236,255,0.92)";
  g.font = `400 ${Math.round(W * 0.036)}px ${f.wide}`;
  y = wrapLeft(g, item.text, L, y + W * 0.078, W - L * 2, W * 0.052, 3);
  g.font = `400 ${Math.round(W * 0.031)}px ${f.wide}`;
  y += W * 0.02;
  // (the HUD's card lists them all; the glass keeps to three)
  for (const fact of item.facts?.slice(0, 3) ?? []) {
    y += W * 0.054;
    g.shadowBlur = 10;
    g.fillStyle = color;
    g.fillRect(L, y - W * 0.011, 14, 4);
    g.shadowBlur = 4;
    g.fillStyle = "rgba(215,225,255,0.88)";
    y = wrapLeft(g, fact, L + 30, y, W - L * 2 - 30, W * 0.044, 2);
  }
  // tags along the bottom
  if (item.tags?.length) {
    g.shadowBlur = 8;
    g.fillStyle = color;
    g.font = `400 ${Math.round(W * 0.03)}px ${f.wide}`;
    wrapLeft(g, item.tags.join("  "), L, H * 0.905, W - L * 2, W * 0.042, 1);
  }
  g.shadowBlur = 0;
}

/** the card's place among them: a dot each, the one showing lit */
function dots(g: CanvasRenderingContext2D, n: number, k: number, color: string) {
  if (n < 2) return;
  const gap = 34;
  const x0 = CW / 2 - ((n - 1) * gap) / 2;
  for (let i = 0; i < n; i++) {
    g.beginPath();
    g.arc(x0 + i * gap, CH * 0.955, i === k ? 8 : 5, 0, Math.PI * 2);
    g.shadowColor = color;
    g.shadowBlur = i === k ? 14 : 0;
    g.fillStyle = i === k ? color : "rgba(200,210,240,0.35)";
    g.fill();
  }
  g.shadowBlur = 0;
}

/** wraps text into at most `lines` centred lines */
function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, lines: number) {
  const words = text.split(/\s+/);
  let line = "";
  let n = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (g.measureText(test).width > maxW && line) {
      g.fillText(n === lines - 1 ? `${line}…` : line, x, y + n * lh);
      n++;
      line = words[i];
      if (n >= lines) return;
    } else line = test;
  }
  if (line && n < lines) g.fillText(line, x, y + n * lh);
}

/** wraps text left-aligned into at most `lines` lines from (x, y); returns the last line's y */
function wrapLeft(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, lines: number) {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxW && line) {
      out.push(line);
      line = w;
    } else line = test;
  }
  if (line) out.push(line);
  const shown = out.slice(0, lines);
  if (out.length > lines) shown[lines - 1] = `${shown[lines - 1]}…`;
  shown.forEach((l, i) => g.fillText(l, x, y + i * lh));
  return y + (shown.length - 1) * lh;
}

export class Displays {
  readonly group = new THREE.Group();
  readonly items: Display[] = [];
  readonly time = uniform(0);
  private keep: { dispose(): void }[] = [];
  private last = -1;

  constructor(posts: Post[]) {
    const D = SOCIAL.display;
    const plinthGeo = new THREE.BoxGeometry(D.plinth.w, D.plinth.h, D.plinth.d);
    const glassGeo = new THREE.BoxGeometry(D.w, D.h, D.d);
    this.keep.push(plinthGeo, glassGeo);
    const at = slots();
    posts.slice(0, at.length).forEach((p, i) => {
      const d = new Display(p, at[i], i, this.time, this.keep, {
        plinthGeo,
        glassGeo,
      });
      this.items.push(d);
      this.group.add(d.group);
    });
    this.group.traverse((o) => o.layers.set(LAYER.plaza));
  }

  get spills() {
    return this.items.map((d) => d.spill);
  }

  update(now: number) {
    const dt = this.last < 0 ? 0 : Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    this.time.value = now;
    for (const d of this.items) d.update(dt);
  }

  dispose() {
    this.keep.forEach((k) => k.dispose());
  }
}
