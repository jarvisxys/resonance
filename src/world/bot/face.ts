import * as THREE from "three/webgpu";
import { colors } from "@/styles/tokens";
import type { Expression, ScreenCue } from "./drive";
import { ScreenPrograms } from "./screen";

// The Probe's face is a small LED visor drawn on a canvas every frame: eyes that
// change shape (round, happy arcs, hearts, sparkles, spirals, > <), lids for mood,
// glossy highlights, lashes, blush and a tiny mouth. Shape changes happen through a
// quick blink, so the face never pops from one expression to the next.
//
// The screen can also run other programs instead of the eyes (screen.ts): a voice
// trace, an EQ, icons, a dot-matrix ticker. Switching is a CRT-style channel flip.

export const FACE_W = 512;
export const FACE_H = 256;

type Shape = "round" | "arc" | "line" | "heart" | "star" | "spiral" | "chevron" | "closed";
type Mouth = "none" | "smile" | "grin" | "cat" | "o" | "flat" | "frown" | "wave";
type Tint = "cyan" | "pink" | "amber";

const EYE_SCALE = 1.2;

type EyeSpec = { shape: Shape; w: number; h: number; lidTop: number; tilt: number; lidBot: number; tint: Tint };
type FaceSpec = { l: EyeSpec; r: EyeSpec; mouth: Mouth; blush: number };

const eye = (shape: Shape, w: number, h: number, o: Partial<EyeSpec> = {}): EyeSpec => ({
  shape,
  w: w * EYE_SCALE,
  h: h * EYE_SCALE,
  lidTop: 0,
  tilt: 0,
  lidBot: 0,
  tint: "cyan",
  ...o,
});
const both = (e: EyeSpec, mouth: Mouth, blush: number): FaceSpec => ({ l: e, r: e, mouth, blush });

const FACES: Record<Expression, FaceSpec> = {
  neutral: both(eye("round", 76, 102), "smile", 0.35),
  happy: both(eye("arc", 92, 60), "cat", 0.85),
  love: both(eye("heart", 104, 96, { tint: "pink" }), "cat", 1),
  star: both(eye("star", 116, 116, { tint: "amber" }), "o", 0.6),
  surprised: both(eye("round", 92, 122), "o", 0.25),
  curious: {
    l: eye("round", 80, 106),
    r: eye("round", 80, 84, { lidTop: 0.2, tilt: 0.3 }),
    mouth: "o",
    blush: 0.45,
  },
  wink: { l: eye("round", 80, 102), r: eye("arc", 90, 58), mouth: "grin", blush: 0.75 },
  focus: both(eye("round", 86, 84, { lidTop: 0.32, tilt: 0.4 }), "flat", 0.2),
  sad: both(eye("round", 78, 94, { lidTop: 0.28, tilt: -0.5 }), "frown", 0.2),
  squeeze: both(eye("chevron", 72, 78), "wave", 0.9),
  dizzy: both(eye("spiral", 92, 92), "wave", 0.3),
  sleepy: both(eye("round", 84, 96, { lidTop: 0.56, lidBot: 0.12 }), "flat", 0.35),
  sleep: both(eye("line", 84, 34), "none", 0.5),
  off: both(eye("closed", 76, 0), "none", 0),
};

const hex = (c: THREE.Color) => `#${c.getHexString()}`;
const lighten = (h: string, k: number) => hex(new THREE.Color(h).lerp(new THREE.Color("#ffffff"), k));
const TINTS: Record<Tint, [string, string]> = {
  cyan: [lighten(colors.ionCyan, 0.55), colors.ionCyan],
  pink: [lighten(colors.petalPink, 0.3), colors.pulseMagenta],
  amber: [lighten(colors.sodiumAmber, 0.55), colors.sodiumAmber],
};

const rgba = (h: string, a: number) => {
  const c = new THREE.Color(h);
  return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;
};

// visor outline in canvas pixels
// the face fills the whole screen panel (the bezel is modelled)
const VX = 0;
const VY = 0;
const VW = FACE_W;
const VH = FACE_H;
const VR = 0;
const EYE_Y = 116;
const EYE_DX = 110;
const MOUTH_Y = 206;

class EyeAnim {
  shape: Shape = "closed";
  tint: Tint = "cyan";
  w = 76;
  h = 0;
  lidTop = 0;
  tilt = 0;
  lidBot = 0;
  open = 0;

  update(t: EyeSpec, dt: number) {
    if (t.shape !== this.shape || t.tint !== this.tint) {
      this.open = Math.max(0, this.open - dt * 14);
      if (this.open === 0) {
        this.shape = t.shape;
        this.tint = t.tint;
        this.w = t.w;
        this.h = t.h;
      }
    } else {
      this.open = Math.min(1, this.open + dt * 8);
    }
    const k = 1 - Math.exp(-16 * dt);
    this.w += (t.w - this.w) * k;
    this.h += (t.h - this.h) * k;
    this.lidTop += (t.lidTop - this.lidTop) * k;
    this.tilt += (t.tilt - this.tilt) * k;
    this.lidBot += (t.lidBot - this.lidBot) * k;
  }
}

export class FaceScreen {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private l = new EyeAnim();
  private r = new EyeAnim();
  private mouth: Mouth = "none";
  private mouthOpen = 0;
  private blush = 0;
  private gx = 0;
  private gy = 0;
  private blinkIn = 2.4;
  private blinkT = -1;
  private doubleBlink = false;
  private bootT = 99;
  private expr: Expression = "off";
  private programs = new ScreenPrograms();
  private queue: ScreenCue[] = [];
  private cur: ScreenCue | null = null;
  private curT = 0;
  private curDur = 0;
  /** what the screen is switching to: a cue, null for the eyes, undefined when not switching */
  private next: ScreenCue | null | undefined = undefined;
  private chan = 1;
  private kick = 0;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = FACE_W;
    this.canvas.height = FACE_H;
    this.ctx = this.canvas.getContext("2d")!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.anisotropy = 4;
    this.texture.flipY = false; // glTF UVs have v pointing down
  }

  /** Queue a program on the screen; the eyes come back when the queue runs out. */
  show(cue: ScreenCue) {
    if (cue.now) {
      this.queue.length = 0;
      this.next = cue;
    } else this.queue.push(cue);
  }

  /** Drop queued programs and go back to the eyes. */
  clearPrograms() {
    this.queue.length = 0;
    if (this.cur) this.next = null;
  }

  /** The program on screen now (null = the eyes). */
  get program() {
    return this.cur?.program ?? null;
  }

  /** Beat pulse 0..1 from the music, for the EQ and voice programs. */
  setBeat(kick: number) {
    this.kick = kick;
  }

  /** CRT-style power on: a line opens into the face, with a little flicker. */
  boot() {
    this.bootT = 0;
  }

  update(dt: number, t: number, expr: Expression, gaze: { x: number; y: number }, still: boolean) {
    this.expr = expr;
    const spec = FACES[expr];
    this.l.update(spec.l, dt);
    this.r.update(spec.r, dt);

    if (spec.mouth !== this.mouth) {
      this.mouthOpen = Math.max(0, this.mouthOpen - dt * 12);
      if (this.mouthOpen === 0) this.mouth = spec.mouth;
    } else {
      this.mouthOpen = Math.min(1, this.mouthOpen + dt * 8);
    }
    this.blush += (spec.blush - this.blush) * (1 - Math.exp(-5 * dt));

    const k = 1 - Math.exp(-11 * dt);
    this.gx += (gaze.x - this.gx) * k;
    this.gy += (gaze.y - this.gy) * k;

    // natural blinking, sometimes twice
    if (!still) {
      if (this.blinkT >= 0) {
        this.blinkT += dt;
        if (this.blinkT > 0.15) {
          this.blinkT = this.doubleBlink ? -0.0001 : -1;
          if (this.doubleBlink) {
            this.doubleBlink = false;
            this.blinkIn = 0.08;
          }
        }
      }
      if (this.blinkT < 0) {
        this.blinkIn -= dt;
        if (this.blinkIn <= 0) {
          this.blinkT = 0;
          this.doubleBlink = Math.random() < 0.18;
          this.blinkIn = 1.8 + Math.random() * 3.6;
        }
      }
    }
    this.bootT += dt;

    // programs: run the current one out, then flip to the next (or back to the eyes)
    if (this.next === undefined) {
      if (this.cur) {
        this.curT += dt;
        if (this.curT >= this.curDur) this.next = this.queue.shift() ?? null;
      } else if (this.queue.length && this.bootT > 0.7) {
        this.next = this.queue.shift()!;
      }
    }
    if (this.next !== undefined) {
      this.chan = Math.max(0, this.chan - dt * (still ? 30 : 11));
      if (this.chan === 0) {
        this.cur = this.next;
        this.next = undefined;
        this.curT = 0;
        this.curDur = this.cur ? this.programs.duration(this.cur) : 0;
      }
    } else {
      this.chan = Math.min(1, this.chan + dt * (still ? 30 : 7));
    }

    this.draw(t, still);
    this.texture.needsUpdate = true;
  }

  private get blinkAmount() {
    return this.blinkT >= 0 ? Math.sin((Math.min(this.blinkT, 0.15) / 0.15) * Math.PI) : 0;
  }

  private visorPath() {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(VX, VY, VW, VH, VR);
  }

  private draw(t: number, still: boolean) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, FACE_W, FACE_H);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;

    // glass
    this.visorPath();
    const bg = ctx.createLinearGradient(0, VY, 0, VY + VH);
    bg.addColorStop(0, "#0d0e18");
    bg.addColorStop(1, colors.deepSpace);
    ctx.fillStyle = bg;
    ctx.fill();

    ctx.save();
    this.visorPath();
    ctx.clip();

    const boot = this.bootT;
    if (boot < 0.28) {
      // power-on line
      const p = boot / 0.28;
      const w = VW * 0.85 * Math.pow(p, 0.6);
      ctx.shadowColor = colors.ionCyan;
      ctx.shadowBlur = 18;
      ctx.fillStyle = TINTS.cyan[0];
      ctx.fillRect(FACE_W / 2 - w / 2, EYE_Y + 10 - 2, w, 4);
      ctx.shadowBlur = 0;
    } else {
      if (boot < 0.7 && !still) ctx.globalAlpha = 0.35 + Math.random() * 0.65;
      // channel flip: the picture squashes into a bright line and opens again
      const open = 1 - Math.pow(1 - this.chan, 2);
      ctx.save();
      ctx.translate(0, FACE_H / 2);
      ctx.scale(1 + (1 - open) * 0.08, Math.max(0.015, open));
      ctx.translate(0, -FACE_H / 2);
      if (this.cur) {
        this.programs.draw(ctx, this.cur, Math.min(1, this.curT / this.curDur), t, this.kick, still);
      } else {
        this.drawBlush();
        this.drawEye(this.l, FACE_W / 2 - EYE_DX, -1, t, still);
        this.drawEye(this.r, FACE_W / 2 + EYE_DX, 1, t, still);
        this.drawMouth();
        if (this.expr === "sleep") this.drawZzz(t, still);
      }
      ctx.restore();
      if (open < 0.97) {
        ctx.globalAlpha = 1 - open;
        ctx.shadowColor = colors.ionCyan;
        ctx.shadowBlur = 18;
        ctx.fillStyle = TINTS.cyan[0];
        const lw = VW * (0.4 + open * 0.6);
        ctx.fillRect(FACE_W / 2 - lw / 2, FACE_H / 2 - 2, lw, 4);
        ctx.shadowBlur = 0;
      }
      ctx.globalAlpha = 1;
    }

    // scanlines + a soft reflection across the glass
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    for (let y = VY; y < VY + VH; y += 3) ctx.fillRect(VX, y, VW, 1);
    const glint = ctx.createLinearGradient(0, VY, 0, VY + 70);
    glint.addColorStop(0, "rgba(255,255,255,0.10)");
    glint.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = glint;
    ctx.beginPath();
    ctx.ellipse(FACE_W * 0.36, VY + 18, 190, 34, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawBlush() {
    if (this.blush < 0.02) return;
    const ctx = this.ctx;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(FACE_W / 2 + side * 176, 176);
      ctx.scale(1, 0.45);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 40);
      g.addColorStop(0, rgba(colors.petalPink, 0.75 * this.blush));
      g.addColorStop(1, rgba(colors.petalPink, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 40, 0, Math.PI * 2);
      ctx.fill();
      // three little blush strokes
      ctx.strokeStyle = rgba(colors.petalPink, 0.55 * this.blush);
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 12 - 4, 8);
        ctx.lineTo(i * 12 + 4, -8);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawEye(e: EyeAnim, cx: number, side: -1 | 1, t: number, still: boolean) {
    if (e.shape === "closed") return;
    const ctx = this.ctx;
    const o = 1 - Math.pow(1 - e.open, 3);
    const w = e.w * (1 - 0.1 * Math.abs(this.gx));
    const h = e.h;
    const [c1, c2] = TINTS[e.tint];
    const motion = still ? 0 : 1;

    ctx.save();
    ctx.translate(cx + this.gx * 24, EYE_Y - this.gy * 14);
    const grad = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.strokeStyle = grad;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = c2;
    ctx.shadowBlur = 22;

    switch (e.shape) {
      case "round": {
        const hh = h * o * (1 - this.blinkAmount);
        if (hh < 12) {
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.moveTo(-w * 0.42, 0);
          ctx.quadraticCurveTo(0, 7, w * 0.42, 0);
          ctx.stroke();
          break;
        }
        ctx.save();
        if (e.lidTop > 0.01) {
          // lid line; tilt > 0 drops the inner corner (determined), < 0 the outer (sad)
          const y0 = -hh / 2 + e.lidTop * hh;
          const ly = (x: number) => y0 + e.tilt * hh * 0.35 * (x / (w / 2)) * -side;
          ctx.beginPath();
          ctx.moveTo(-w, ly(-w));
          ctx.lineTo(w, ly(w));
          ctx.lineTo(w, hh);
          ctx.lineTo(-w, hh);
          ctx.closePath();
          ctx.clip();
        }
        if (e.lidBot > 0.01) {
          const p = new Path2D();
          p.rect(-w, -hh, w * 2, hh * 2);
          p.ellipse(0, hh * (1 - e.lidBot * 0.55), w * 0.75, hh * 0.55, 0, 0, Math.PI * 2);
          ctx.clip(p, "evenodd");
        }
        ctx.beginPath();
        ctx.roundRect(-w / 2, -hh / 2, w, hh, (Math.min(w, hh) / 2) * 0.94);
        ctx.fill();
        // glossy highlights that drift a little with the gaze
        ctx.shadowBlur = 0;
        ctx.fillStyle = "rgba(255,255,255,0.93)";
        const big = w * 0.15;
        ctx.beginPath();
        ctx.ellipse(-w * 0.17 + this.gx * 5, -hh * 0.2 - this.gy * 3, big, Math.max(1, Math.min(big * 1.15, hh * 0.2)), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(w * 0.15 + this.gx * 3, hh * 0.17, Math.max(1, w * 0.065 * Math.min(1, hh / 50)), 0, Math.PI * 2);
        ctx.fill();
        const tw = 0.5 + 0.5 * Math.sin(t * 3.1 + side) * motion;
        ctx.fillStyle = `rgba(255,255,255,${0.35 + 0.4 * tw})`;
        ctx.beginPath();
        ctx.arc(w * 0.2, -hh * 0.3, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // lashes on the outer upper corner, hidden when lids are heavy
        const lash = Math.max(0, 1 - e.lidTop * 4) * Math.min(1, (hh - 12) / 50);
        if (lash > 0.05) {
          ctx.globalAlpha *= lash;
          ctx.lineWidth = 5;
          const lx = (k: number) => side * w * k;
          ctx.beginPath();
          ctx.moveTo(lx(0.36), -hh * 0.36);
          ctx.quadraticCurveTo(lx(0.52), -hh * 0.44, lx(0.62), -hh * 0.58);
          ctx.moveTo(lx(0.2), -hh * 0.45);
          ctx.quadraticCurveTo(lx(0.32), -hh * 0.58, lx(0.38), -hh * 0.72);
          ctx.stroke();
          ctx.globalAlpha /= lash;
        }
        break;
      }
      case "arc": {
        const hh = h * o;
        ctx.lineWidth = 15;
        ctx.beginPath();
        ctx.moveTo(-w / 2, hh * 0.3);
        ctx.quadraticCurveTo(0, -hh * 0.85, w / 2, hh * 0.3);
        ctx.stroke();
        break;
      }
      case "line": {
        const hh = h * o;
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.moveTo(-w / 2, -hh * 0.15);
        ctx.quadraticCurveTo(0, hh * 0.6, w / 2, -hh * 0.15);
        ctx.stroke();
        break;
      }
      case "heart": {
        const beat = 1 + Math.pow(Math.abs(Math.sin(t * 3.4)), 10) * 0.14 * motion;
        ctx.scale(beat, beat * o);
        ctx.beginPath();
        ctx.moveTo(0, h * 0.4);
        ctx.bezierCurveTo(-w * 0.95, -h * 0.12, -w * 0.4, -h * 0.78, 0, -h * 0.24);
        ctx.bezierCurveTo(w * 0.4, -h * 0.78, w * 0.95, -h * 0.12, 0, h * 0.4);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.beginPath();
        ctx.ellipse(-w * 0.24, -h * 0.22, w * 0.09, h * 0.06, -0.6, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case "star": {
        ctx.rotate(Math.sin(t * 1.6) * 0.18 * motion);
        const s = o * (1 + Math.sin(t * 8) * 0.05 * motion);
        ctx.scale(s, s);
        const sparkle = (R: number) => {
          const r = R * 0.22;
          ctx.beginPath();
          ctx.moveTo(0, -R);
          ctx.quadraticCurveTo(r, -r, R, 0);
          ctx.quadraticCurveTo(r, r, 0, R);
          ctx.quadraticCurveTo(-r, r, -R, 0);
          ctx.quadraticCurveTo(-r, -r, 0, -R);
          ctx.fill();
        };
        sparkle(w / 2);
        ctx.translate(side * w * 0.46, -h * 0.4);
        ctx.scale(0.24 + 0.08 * Math.sin(t * 6 + side) * motion, 0.24 + 0.08 * Math.sin(t * 6 + side) * motion);
        sparkle(w / 2);
        break;
      }
      case "spiral": {
        ctx.rotate(t * 5 * -side * motion);
        ctx.scale(o, o);
        ctx.lineWidth = 7;
        ctx.beginPath();
        for (let a = 0; a <= Math.PI * 5; a += 0.12) {
          const r = (a / (Math.PI * 5)) * (w / 2);
          const x = Math.cos(a) * r;
          const y = Math.sin(a) * r;
          if (a === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        break;
      }
      case "chevron": {
        // > on the left eye, < on the right
        const d = -side;
        ctx.scale(1, o);
        ctx.lineWidth = 15;
        ctx.beginPath();
        ctx.moveTo(-w * 0.34 * d, -h * 0.36);
        ctx.lineTo(w * 0.32 * d, 0);
        ctx.lineTo(-w * 0.34 * d, h * 0.36);
        ctx.stroke();
        break;
      }
    }
    ctx.restore();
  }

  private drawMouth() {
    if (this.mouth === "none" || this.mouthOpen < 0.02) return;
    const ctx = this.ctx;
    const [c1, c2] = TINTS[this.l.tint];
    ctx.save();
    ctx.translate(FACE_W / 2 + this.gx * 12, MOUTH_Y - this.gy * 6);
    ctx.scale(1, this.mouthOpen);
    ctx.strokeStyle = c1;
    ctx.fillStyle = c1;
    ctx.shadowColor = c2;
    ctx.shadowBlur = 10;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    switch (this.mouth) {
      case "smile":
        ctx.moveTo(-13, -2);
        ctx.quadraticCurveTo(0, 10, 13, -2);
        break;
      case "grin":
        ctx.moveTo(-19, -4);
        ctx.quadraticCurveTo(0, 16, 19, -4);
        break;
      case "cat":
        ctx.moveTo(-17, -3);
        ctx.quadraticCurveTo(-8.5, 10, 0, -1);
        ctx.quadraticCurveTo(8.5, 10, 17, -3);
        break;
      case "o":
        ctx.lineWidth = 4.5;
        ctx.ellipse(0, 1, 7, 9, 0, 0, Math.PI * 2);
        break;
      case "flat":
        ctx.moveTo(-10, 2);
        ctx.lineTo(10, 2);
        break;
      case "frown":
        ctx.moveTo(-12, 6);
        ctx.quadraticCurveTo(0, -5, 12, 6);
        break;
      case "wave":
        ctx.moveTo(-18, 2);
        for (let i = 1; i <= 4; i++) ctx.lineTo(-18 + i * 9, i % 2 ? -4 : 2);
        break;
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawZzz(t: number, still: boolean) {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = colors.hazeLilac;
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i < 3; i++) {
      const p = still ? i / 3 + 0.15 : (t * 0.45 + i / 3) % 1;
      const x = 372 + p * 70;
      const y = 96 - p * 62;
      const s = 9 + p * 9;
      ctx.globalAlpha = Math.sin(p * Math.PI);
      ctx.beginPath();
      ctx.moveTo(x - s / 2, y - s / 2);
      ctx.lineTo(x + s / 2, y - s / 2);
      ctx.lineTo(x - s / 2, y + s / 2);
      ctx.lineTo(x + s / 2, y + s / 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  dispose() {
    this.texture.dispose();
  }
}
