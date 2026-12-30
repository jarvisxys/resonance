import * as THREE from "three/webgpu";
import type { Project } from "@/content/types";

// What a project shows on the big screen: its clip (looping, muted), else its stills as a slow
// slideshow, else a poster in the project's colour drawn here (the placeholder until the real
// media arrive). `art` is what the screen samples right now: it changes from the poster to the
// clip once the clip's first frame is in, so the screen re-reads it every frame. (`tex` is the
// title card the stills are drawn over, or the clip.)

const W = 1280;
const H = 720;
const SLIDE_S = 4.5;

/** The site's own type (next/font hands out hashed family names through these properties). */
export function fontOf(prop: string, fallback: string) {
  if (typeof document === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(prop).trim();
  return v ? `${v}, ${fallback}` : fallback;
}

/** the big screen's faces (layout.tsx: Orbitron, Michroma), loaded on demand: resolves once they
 *  can be drawn on a canvas (they are not preloaded, and no page text uses them) */
let fontsReady: Promise<unknown> | null = null;
export function screenFonts() {
  if (typeof document === "undefined") return Promise.resolve();
  fontsReady ??= Promise.all([
    document.fonts.load(`800 100px ${fontOf("--font-screen", "sans-serif")}`),
    document.fonts.load(`700 40px ${fontOf("--font-screen", "sans-serif")}`),
    document.fonts.load(`400 40px ${fontOf("--font-screen-wide", "sans-serif")}`),
    document.fonts.ready,
  ]).catch(() => {});
  return fontsReady;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  const lines: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** The title card: what a project shows before its clip exists. */
function drawCard(ctx: CanvasRenderingContext2D, p: Project, index: number, total: number) {
  const display = fontOf("--font-display", "system-ui, sans-serif");
  const ui = fontOf("--font-ui", "system-ui, sans-serif");
  const mono = fontOf("--font-mono", "ui-monospace, monospace");
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#05080f");
  bg.addColorStop(0.6, "#0a1322");
  bg.addColorStop(1, "#140d14");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // blueprint grid and a big faint index number
  ctx.strokeStyle = "rgba(120, 200, 255, 0.07)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 40) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
  }
  for (let y = 0; y <= H; y += 40) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
  }
  ctx.stroke();
  const no = String(index + 1).padStart(2, "0");
  ctx.fillStyle = "rgba(140, 210, 255, 0.06)";
  ctx.font = `700 520px ${display}`;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "right";
  ctx.fillText(no, W - 30, H - 40);
  ctx.textAlign = "left";

  const L = 86;
  // header: index, year
  ctx.fillStyle = "#6fe3f2";
  ctx.font = `500 22px ${mono}`;
  ctx.fillText(`PROJECT ${no} / ${String(total).padStart(2, "0")}`, L, 92);
  ctx.fillStyle = "rgba(220, 235, 255, 0.6)";
  ctx.textAlign = "right";
  ctx.fillText(String(p.year), W - L, 92);
  ctx.textAlign = "left";
  ctx.fillStyle = "#ff7a2e";
  ctx.fillRect(L, 112, 64, 3);

  // title
  ctx.fillStyle = "#f4efe6";
  let size = 92;
  ctx.font = `700 ${size}px ${display}`;
  while (ctx.measureText(p.title).width > W - 2 * L && size > 48) {
    size -= 4;
    ctx.font = `700 ${size}px ${display}`;
  }
  ctx.fillText(p.title, L - 4, 230);
  // role, summary
  ctx.fillStyle = "#6fe3f2";
  ctx.font = `500 26px ${mono}`;
  ctx.fillText(p.role.toUpperCase(), L, 286);
  ctx.fillStyle = "rgba(235, 240, 250, 0.86)";
  ctx.font = `400 34px ${ui}`;
  wrap(ctx, p.summary, W - 2 * L - 120)
    .slice(0, 3)
    .forEach((l, i) => ctx.fillText(l, L, 352 + i * 46));
  // result
  if (p.result) {
    ctx.fillStyle = "#ff9a52";
    ctx.font = `600 30px ${mono}`;
    ctx.fillText(p.result.toUpperCase(), L, 520);
  }
  // stack chips
  ctx.font = `500 22px ${mono}`;
  let x = L;
  for (const s of p.stack) {
    const w = ctx.measureText(s.toUpperCase()).width + 28;
    if (x + w > W - L) break;
    ctx.strokeStyle = "rgba(111, 227, 242, 0.55)";
    ctx.strokeRect(x + 0.5, 580.5, w, 40);
    ctx.fillStyle = "rgba(220, 245, 255, 0.9)";
    ctx.fillText(s.toUpperCase(), x + 14, 608);
    x += w + 12;
  }
  // footer
  ctx.fillStyle = "rgba(200, 220, 240, 0.4)";
  ctx.font = `500 18px ${mono}`;
  ctx.fillText("FOUNDRY BAYS · CLIP COMING SOON", L, H - 48);
}

/** each project's colour on the big screen's posters, in list order */
const POSTER_HUES = ["#e23a2e", "#2b62ff", "#8b3dff", "#ff7417", "#10b894", "#e8336f"];

/** a small seeded random, so a project's poster is the same on every visit */
function rng(seed: number) {
  let a = seed * 2654435761;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The big screen's placeholder: a full-bleed poster in the project's colour (sweeping dark
 *  strokes, its title huge and cropped, film grain). The screen draws the small print over it. */
function drawPoster(ctx: CanvasRenderingContext2D, p: Project, index: number) {
  const display = fontOf("--font-screen", "system-ui, sans-serif");
  const hue = POSTER_HUES[index % POSTER_HUES.length];
  const r = rng(index + 7);
  const bg = ctx.createRadialGradient(W * 0.55, H * 0.45, 40, W * 0.55, H * 0.5, W * 0.75);
  bg.addColorStop(0, hue);
  bg.addColorStop(1, "#0a0406");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = hue;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = "source-over";

  // the title, huge, dark, running off the edges
  const words = p.title.toUpperCase().split(/\s+/);
  ctx.fillStyle = "rgba(8, 2, 4, 0.78)";
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const size = words.length > 2 ? 170 : 210;
  ctx.font = `800 ${size}px ${display}`;
  const lines = words.length > 2 ? [words.slice(0, -1).join(" "), words[words.length - 1]] : words;
  lines.forEach((l, i) => ctx.fillText(l, -18 + i * 120, H * 0.62 + (i - (lines.length - 1) / 2) * size * 0.86));

  // sweeping strokes, thick and dark, a thin bright one through them
  ctx.lineCap = "round";
  for (let k = 0; k < 3; k++) {
    ctx.strokeStyle = k === 2 ? "rgba(255, 220, 220, 0.55)" : "rgba(6, 0, 2, 0.88)";
    ctx.lineWidth = k === 2 ? 4 : 22 + r() * 14;
    ctx.beginPath();
    const x0 = W * (0.2 + r() * 0.6);
    ctx.moveTo(x0, -40);
    ctx.bezierCurveTo(x0 - 300 + r() * 600, H * 0.3, x0 - 400 + r() * 800, H * 0.7, W * (0.1 + r() * 0.8), H + 40);
    ctx.stroke();
  }
  // a big outlined index number
  ctx.strokeStyle = "rgba(255, 235, 230, 0.22)";
  ctx.lineWidth = 3;
  ctx.font = `800 420px ${display}`;
  ctx.textAlign = "right";
  ctx.strokeText(String(index + 1).padStart(2, "0"), W - 40, H - 60);
  ctx.textAlign = "left";

  // film grain
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * 26;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function drawSlide(ctx: CanvasRenderingContext2D, img: HTMLImageElement) {
  ctx.fillStyle = "#05080f";
  ctx.fillRect(0, 0, W, H);
  const s = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const w = img.naturalWidth * s;
  const h = img.naturalHeight * s;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

export class ProjectMedia {
  /** what to sample now */
  tex: THREE.Texture;
  private canvas = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  private card: THREE.CanvasTexture;
  private video: HTMLVideoElement | null = null;
  private videoTex: THREE.VideoTexture | null = null;
  private images: HTMLImageElement[] = [];
  private slide = -1;
  private slideT = 0;
  private wanted = false;
  private disposed = false;
  /** the clip or a still is showing (not a placeholder) */
  private real = false;
  private poster: THREE.CanvasTexture | null = null;

  constructor(
    private p: Project,
    private index: number,
    private total: number,
    private still: boolean,
  ) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext("2d")!;
    this.card = new THREE.CanvasTexture(this.canvas);
    this.card.colorSpace = THREE.SRGBColorSpace;
    this.card.anisotropy = 8;
    this.tex = this.card;
    this.redraw();
    // the site's fonts may still be loading: draw again once they are in
    document.fonts?.ready.then(() => this.slide < 0 && !this.disposed && this.redraw());
    for (const src of p.media?.images ?? []) {
      const im = new Image();
      im.decoding = "async";
      im.src = src;
      this.images.push(im);
    }
  }

  private redraw() {
    drawCard(this.ctx, this.p, this.index, this.total);
    this.card.needsUpdate = true;
  }

  /** what the big screen shows: the clip or stills when there are any, else the poster (drawn
   *  the first time it is asked for) */
  get art(): THREE.Texture {
    if (this.real) return this.tex;
    if (!this.poster) {
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const draw = () => {
        drawPoster(c.getContext("2d")!, this.p, this.index);
        if (this.poster) this.poster.needsUpdate = true;
      };
      draw();
      this.poster = new THREE.CanvasTexture(c);
      this.poster.colorSpace = THREE.SRGBColorSpace;
      this.poster.anisotropy = 8;
      void screenFonts().then(() => !this.disposed && draw());
    }
    return this.poster;
  }

  /** play (or pause) the clip; the screens call this as they come and go */
  want(on: boolean) {
    if (on === this.wanted) return;
    this.wanted = on;
    const m = this.p.media;
    if (on && !this.video && (m?.webm || m?.mp4)) this.makeVideo();
    if (!this.video) return;
    if (on) void this.video.play().catch(() => {});
    else this.video.pause();
  }

  private makeVideo() {
    const m = this.p.media!;
    const v = document.createElement("video");
    v.src = m.webm && v.canPlayType('video/webm; codecs="vp9"') ? m.webm : (m.mp4 ?? m.webm!);
    if (m.poster) v.poster = m.poster;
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
        this.tex = t;
        this.real = true;
        if (this.still) v.currentTime = Math.min(2, v.duration / 2 || 0);
      },
      { once: true },
    );
    this.video = v;
    this.videoTex = t;
  }

  /** the slideshow (stills only) */
  update(dt: number) {
    if (this.video || this.images.length === 0 || !this.wanted) return;
    this.slideT -= dt;
    if (this.slideT > 0) return;
    const n = this.images.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.slide + k) % n;
      const im = this.images[i];
      if (im.complete && im.naturalWidth > 0) {
        this.slide = i;
        this.real = true;
        drawSlide(this.ctx, im);
        this.card.needsUpdate = true;
        break;
      }
    }
    this.slideT = this.still ? 1e9 : SLIDE_S;
  }

  dispose() {
    this.disposed = true;
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute("src");
      this.video.load();
    }
    this.videoTex?.dispose();
    this.card.dispose();
    this.poster?.dispose();
  }
}
