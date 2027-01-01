import * as THREE from "three/webgpu";
import { Fn, exp, float, fwidth, hash, mix, mx_noise_float, sin, smoothstep, step, texture, time, uniform, uv, vec2, vec3 } from "three/tsl";
import { cityEnv } from "../bot/BotModel";
import { fontOf, screenFonts } from "../foundry/media";
import { COMMS } from "./config";
import type { FormStage } from "@/contact/ContactForm";

// The desk's glass screen. The words are drawn on a canvas only when they change; the rest lives in
// the shader: the carrier wave along the foot (always moving, it jumps outward from the middle with
// every key pressed and runs tall while sending), the cursor, and the words breaking up into light as
// the message goes. While nobody writes, sample openings type themselves out.

const W = 1360;
const H = 460;
/** the glass (m) */
const SIZE = { w: 2.72, h: 0.92 };
const TEXT = { size: 50, x: 62, y: 172, step: 62, lines: 3, width: W - 124 };
/** typing by itself: characters a second, how long a line stays (s), how fast it is wiped */
const TYPE = { rate: 15, stay: 3.4, wipe: 60 };
const WAVE = { bars: 46, y: 0.17, tall: 0.105 };

const c3 = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number) {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (let word of para.split(" ")) {
      // a word longer than the screen is broken where it must
      while (ctx.measureText(word).width > max) {
        let n = word.length - 1;
        while (n > 1 && ctx.measureText(word.slice(0, n)).width > max) n--;
        if (line) out.push(line);
        out.push(word.slice(0, n));
        line = "";
        word = word.slice(n);
      }
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > max) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

export class DeskScreen {
  readonly material: THREE.MeshStandardNodeMaterial;
  /** the words breaking up into light: 0 whole .. 1 gone */
  readonly lift = uniform(0);
  private canvas = document.createElement("canvas");
  private tex: THREE.CanvasTexture;
  private cursor = uniform(new THREE.Vector3(0, 0, 1));
  /** seconds since the last key; the wave's pace and height while sending */
  private key = uniform(9);
  private busy = uniform(0);
  private shown = "";
  private line = 0;
  private typed = 0;
  private clock = 0;
  private last = "";
  private phase = 0;
  /** the wave's own clock: it runs faster while sending, without jumping */
  private run = uniform(0);

  constructor(private still: boolean) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.canvas.getContext("2d")!.clearRect(0, 0, W, H);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.anisotropy = 8;
    void screenFonts().then(() => (this.shown = ""));

    const C = COMMS.colors;
    // (matte enough that the lights Lyra carries do not glare off it, over the words)
    const m = new THREE.MeshStandardNodeMaterial({ color: "#020608", metalness: 0, roughness: 0.95, envMap: cityEnv(), envMapIntensity: 0.7 });
    m.emissiveNode = Fn(() => {
      const p = uv();
      const T = this.run;
      // the glass: deep teal, lighter toward its foot, fine lines across it
      const base = mix(c3(C.screen), c3("#0a3a4a"), p.y.oneMinus().max(0).pow(1.6)).mul(0.9);
      const scan = sin(p.y.mul(H * 1.05)).mul(0.05).add(0.95);

      // the words, rising apart into light as they go
      const grain = mx_noise_float(vec2(p.x.mul(60), p.y.mul(24))).mul(0.5).add(0.5);
      const gone = smoothstep(grain.mul(0.75), grain.mul(0.75).add(0.25), this.lift);
      const up = this.lift.mul(this.lift).mul(grain.mul(0.5).add(0.15)).mul(0.5);
      const ink = texture(this.tex, vec2(p.x, p.y.sub(up)));
      const burn = gone.mul(gone.oneMinus()).mul(4);
      const words = c3(C.text).mul(ink.r.mul(1.25)).add(c3(C.key).mul(ink.g.mul(1.5)));
      const text = words.mul(gone.oneMinus().add(burn.mul(2.2)));

      // the cursor
      const q = p.sub(this.cursor.xy).mul(vec2(W, H));
      const box = step(q.x.abs(), 7).mul(step(q.y.abs(), 21));
      const blink = this.still ? float(1) : step(0.45, time.mul(1.15).fract());
      const cur = c3(C.key).mul(box.mul(blink).mul(this.cursor.z).mul(1.8)).mul(this.lift.oneMinus());

      // the carrier wave: bars whose heights travel, each its own
      const x = p.x.sub(0.045).div(0.91);
      const f = x.mul(WAVE.bars);
      const i = f.floor();
      const mid = i.add(0.5).div(WAVE.bars).sub(0.5);
      const beatA = sin(i.mul(0.55).sub(T.mul(2.6))).mul(sin(i.mul(0.21).add(T.mul(1.5)))).abs();
      const beatB = sin(i.mul(1.27).add(T.mul(4.3)).add(hash(i.add(3)).mul(6.28))).mul(0.5).add(0.5);
      // a key's ripple runs out from the middle and dies away
      const far = mid.abs().sub(this.key.mul(0.95));
      const ripple = exp(far.div(0.07).pow(2).negate()).mul(exp(this.key.mul(-2.4)));
      const tall = beatA.mul(0.55).add(beatB.mul(0.22)).add(0.09).mul(this.busy.mul(0.75).add(0.72)).add(ripple.mul(0.6)).min(1.25);
      const cell = (SIZE.w * 0.91) / WAVE.bars;
      const bx = f.fract().sub(0.5).mul(cell);
      const by = p.y.sub(WAVE.y).mul(SIZE.h);
      const d = vec2(bx, by.abs().sub(tall.mul(WAVE.tall)).max(0)).length().sub(0.0095);
      const aa = fwidth(d).max(1e-5);
      const on = step(0, x).mul(step(x, 1));
      const bar = smoothstep(aa, aa.negate(), d).add(exp(d.max(0).mul(-70)).mul(0.22)).mul(on);
      const wave = mix(c3(C.signal), vec3(1), 0.25).mul(bar).mul(ripple.mul(1.4).add(this.busy.mul(0.9)).add(0.95));
      // its thin axis
      const axis = exp(by.abs().mul(-420)).mul(0.3).mul(on);

      return base.add(text).add(cur).add(wave).add(c3(C.signal).mul(axis)).mul(scan);
    })();
    this.material = m;
  }

  /** write the canvas */
  private draw(text: string, status: string, cursor: boolean) {
    const ctx = this.canvas.getContext("2d")!;
    const face = fontOf("--font-screen", "system-ui, sans-serif");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.font = `700 40px ${face}`;
    ctx.fillStyle = "#0f0";
    ctx.fillText("TO ADITYA", TEXT.x, 72);
    ctx.textAlign = "right";
    ctx.fillStyle = "#f00";
    ctx.font = `700 32px ${face}`;
    ctx.fillText(status, W - TEXT.x, 70);
    ctx.fillStyle = "#900";
    ctx.fillRect(TEXT.x, 96, W - 2 * TEXT.x, 3);
    ctx.textAlign = "left";
    ctx.fillStyle = "#f00";
    ctx.font = `700 ${TEXT.size}px ${face}`;
    const lines = wrap(ctx, text, TEXT.width).slice(-TEXT.lines);
    lines.forEach((l, i) => ctx.fillText(l, TEXT.x, TEXT.y + i * TEXT.step));
    const end = lines.length - 1;
    const x = TEXT.x + ctx.measureText(lines[end]).width + 16;
    this.cursor.value.set(Math.min(x, W - 20) / W, 1 - (TEXT.y + end * TEXT.step - 18) / H, cursor ? 1 : 0);
    this.tex.needsUpdate = true;
  }

  /**
   * near: someone could read it; writing: the form is open (then it shows `text`, else the samples);
   * ready: the antenna is on Earth
   */
  update(dt: number, s: { near: boolean; writing: boolean; text: string; stage: FormStage; ready: boolean; moving: boolean }) {
    const sending = s.stage === "sending";
    this.key.value = Math.min(9, this.key.value + dt);
    this.busy.value += ((sending ? 1 : 0) - this.busy.value) * (1 - Math.exp(-dt * 5));
    if (!this.still) this.run.value += dt * (1 + this.busy.value * 1.3);
    if (!s.near) return;
    let text = s.text;
    if (s.writing) {
      if (text !== this.last) this.key.value = 0;
      this.last = text;
      this.typed = 0;
      this.phase = 0;
    } else {
      // type a sample opening, leave it a while, wipe it, then the next
      const full = COMMS.lines[this.line % COMMS.lines.length];
      if (this.still) this.typed = full.length;
      else if (this.phase === 0) {
        const before = Math.floor(this.typed);
        this.typed = Math.min(full.length, this.typed + dt * TYPE.rate);
        if (Math.floor(this.typed) !== before && full[before] !== " ") this.key.value = 0.06;
        if (this.typed >= full.length) {
          this.phase = 1;
          this.clock = 0;
        }
      } else if (this.phase === 1) {
        this.clock += dt;
        if (this.clock > TYPE.stay) this.phase = 2;
      } else {
        this.typed = Math.max(0, this.typed - dt * TYPE.wipe);
        if (this.typed <= 0) {
          this.phase = 0;
          this.line++;
        }
      }
      text = full.slice(0, Math.floor(this.typed));
      this.last = "";
    }
    const status = sending ? "SENDING" : s.stage === "sent" ? "SENT" : s.ready ? "LINKED TO EARTH" : s.moving ? "TURNING TO EARTH" : "UPLINK READY";
    const key = `${status}|${text}`;
    if (key === this.shown) return;
    this.shown = key;
    this.draw(text, status, !sending && s.stage !== "sent");
  }

  dispose() {
    this.material.dispose();
    this.tex.dispose();
  }
}
