import { colors } from "@/styles/tokens";
import type { ScreenCue, ScreenProgram } from "./drive";

// Everything the Probe's face screen can show besides its eyes: a voice trace, an EQ,
// little animated icons and a dot-matrix ticker. Drawn in the same glow, palette and
// scanlines as the eyes, so it reads as one screen with different programs on it.

const W = 512;
const H = 256;
const CX = W / 2;
const CY = H / 2;

const CYAN = colors.ionCyan;
const PINK = colors.pulseMagenta;
const PETAL = colors.petalPink;
const AMBER = colors.sodiumAmber;
const SOFT = "#d9fbff";

/** Default running time per program, s. */
const DUR: Record<ScreenProgram, number> = {
  wave: 3.2,
  eq: 4.5,
  heart: 2.2,
  note: 2.6,
  alert: 1.1,
  question: 1.8,
  arrow: 1.8,
  battery: 2.8,
  loading: 2.6,
  ticker: 0, // as long as the text takes to scroll through
};

const easeOutBack = (x: number) => {
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
};

/** Text rasterised once into LED dots. */
type DotText = { cols: number; rows: number; on: Uint8Array };
const DOT = 9; // px between dots on the face
const ROWS = 15;
const dotCache = new Map<string, DotText>();
function dotText(text: string): DotText {
  const hit = dotCache.get(text);
  if (hit) return hit;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.font = "bold 13px ui-monospace, Menlo, Consolas, monospace";
  const cols = Math.ceil(ctx.measureText(text).width) + 2;
  c.width = cols;
  c.height = ROWS;
  ctx.font = "bold 13px ui-monospace, Menlo, Consolas, monospace";
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 1, ROWS / 2 + 1);
  const px = ctx.getImageData(0, 0, cols, ROWS).data;
  const on = new Uint8Array(cols * ROWS);
  for (let i = 0; i < on.length; i++) on[i] = px[i * 4 + 3] > 110 ? 1 : 0;
  const d = { cols, rows: ROWS, on };
  dotCache.set(text, d);
  return d;
}

export class ScreenPrograms {
  private bars = new Float32Array(20);
  private peaks = new Float32Array(20);

  /** How long a cue runs, s. */
  duration(cue: ScreenCue) {
    if (cue.dur) return cue.dur;
    if (cue.program === "ticker") {
      const d = dotText(cue.text ?? "HI!");
      return (W + d.cols * DOT) / TICKER_SPEED + 0.2;
    }
    return cue.program === "off" ? 0 : DUR[cue.program];
  }

  draw(ctx: CanvasRenderingContext2D, cue: ScreenCue, p: number, t: number, kick: number, still: boolean) {
    const m = still ? 0 : 1;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    switch (cue.program) {
      case "wave":
        this.wave(ctx, p, t, kick, m);
        break;
      case "eq":
        this.eq(ctx, t, kick, m);
        break;
      case "ticker":
        this.ticker(ctx, cue.text ?? "HI!", p, still);
        break;
      default:
        this.icon(ctx, cue, p, t, m);
    }
    ctx.restore();
  }

  // ---------------- voice: an oscilloscope trace with a faint graticule ----------------
  private wave(ctx: CanvasRenderingContext2D, p: number, t: number, kick: number, m: number) {
    grid(ctx);
    // syllables: the amplitude comes and goes like speech or a hum
    const syl = Math.max(0, Math.sin(t * 7.3) * 0.6 + Math.sin(t * 3.1 + 1) * 0.5);
    const amp = (0.25 + syl * 0.75 + kick * 0.25) * Math.min(1, p * 8, (1 - p) * 8) * (m ? 1 : 0.6);
    const trace = (phase: number, a: number, col: string, width: number, blur: number) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = width;
      ctx.shadowColor = col;
      ctx.shadowBlur = blur;
      ctx.beginPath();
      for (let x = 16; x <= W - 16; x += 4) {
        const u = (x - 16) / (W - 32);
        const env = Math.pow(Math.sin(Math.PI * u), 1.4);
        const k = t * 9 * m + phase;
        const y =
          Math.sin(u * 23 + k) * 0.55 + Math.sin(u * 51 - k * 1.7) * 0.28 + Math.sin(u * 97 + k * 2.3) * 0.17;
        const yy = CY + 4 + y * env * a * 86;
        if (x === 16) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    };
    trace(1.7, amp * 0.8, PINK, 3, 10);
    trace(0, amp, SOFT, 4, 22);
    ctx.shadowBlur = 0;
    // a little gear chrome: channel tag and a blinking dot
    label(ctx, "VOX", 22, 26, CYAN);
    if (Math.floor(t * 2) % 2 === 0 || !m) {
      ctx.fillStyle = PINK;
      ctx.beginPath();
      ctx.arc(W - 30, 22, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------------- EQ: LED-segment bars with peak hold ----------------
  private eq(ctx: CanvasRenderingContext2D, t: number, kick: number, m: number) {
    const n = this.bars.length;
    const gap = 6;
    const bw = (W - 40 - gap * (n - 1)) / n;
    const base = H - 30;
    const seg = 11;
    const maxSegs = 17;
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      // lows ride the kick, highs shimmer
      const target = m
        ? Math.min(
            1,
            kick * (1 - f) * 0.9 +
              0.18 +
              0.35 * Math.abs(Math.sin(t * (2.1 + f * 6.3) + i * 1.7)) * (0.5 + f * 0.5) +
              Math.random() * 0.08,
          )
        : 0.25 + 0.5 * Math.abs(Math.sin(i * 1.3));
      const b = this.bars[i];
      this.bars[i] = target > b ? target : b * 0.9 + target * 0.1;
      this.peaks[i] = Math.max(this.bars[i], this.peaks[i] - 0.012);
      const lit = Math.round(this.bars[i] * maxSegs);
      const x = 20 + i * (bw + gap);
      for (let s = 0; s < maxSegs; s++) {
        const on = s < lit;
        const fh = s / maxSegs;
        const col = fh > 0.78 ? PINK : fh > 0.55 ? AMBER : CYAN;
        ctx.globalAlpha = on ? 1 : 0.07;
        ctx.fillStyle = col;
        ctx.shadowColor = col;
        ctx.shadowBlur = on ? 12 : 0;
        ctx.fillRect(x, base - (s + 1) * seg + 2, bw, seg - 3);
      }
      const pk = Math.round(this.peaks[i] * maxSegs);
      ctx.globalAlpha = 1;
      ctx.fillStyle = SOFT;
      ctx.shadowBlur = 8;
      ctx.shadowColor = SOFT;
      ctx.fillRect(x, base - pk * seg - 2, bw, 3);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(111,227,242,0.35)";
    ctx.fillRect(20, base + 4, W - 40, 2);
  }

  // ---------------- dot-matrix ticker ----------------
  private ticker(ctx: CanvasRenderingContext2D, text: string, p: number, still: boolean) {
    const d = dotText(text);
    const total = W + d.cols * DOT;
    const x0 = still ? (W - d.cols * DOT) / 2 : W - p * total;
    const y0 = CY - (d.rows * DOT) / 2 + 6;
    // the unlit matrix, very faint, like a real LED panel
    ctx.fillStyle = "rgba(111,227,242,0.06)";
    for (let y = 0; y < d.rows; y++) {
      for (let x = 4; x < W; x += DOT) {
        ctx.beginPath();
        ctx.arc(x, y0 + y * DOT, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = SOFT;
    ctx.shadowColor = CYAN;
    ctx.shadowBlur = 10;
    for (let x = 0; x < d.cols; x++) {
      const px = x0 + x * DOT;
      if (px < -DOT || px > W + DOT) continue;
      for (let y = 0; y < d.rows; y++) {
        if (!d.on[y * d.cols + x]) continue;
        ctx.beginPath();
        ctx.arc(px, y0 + y * DOT, 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.shadowBlur = 0;
  }

  // ---------------- icons ----------------
  private icon(ctx: CanvasRenderingContext2D, cue: ScreenCue, p: number, t: number, m: number) {
    const dur = this.duration(cue);
    const tIn = p * dur;
    const pop = Math.min(1, easeOutBack(Math.min(1, tIn / 0.35)));
    const bob = Math.sin(t * 3) * 5 * m;
    ctx.translate(CX, CY + bob);
    ctx.scale(pop, pop);
    switch (cue.program) {
      case "heart": {
        const beat = 1 + Math.pow(Math.abs(Math.sin(t * 3.6)), 12) * 0.16 * m;
        ctx.save();
        ctx.scale(beat, beat);
        glowFill(ctx, PETAL, PINK, () => heartPath(ctx, 0, 0, 160));
        ctx.restore();
        // little hearts drifting up
        for (let i = 0; i < 4; i++) {
          const q = m ? (t * 0.5 + i / 4) % 1 : i / 4;
          ctx.globalAlpha = Math.sin(q * Math.PI) * 0.8;
          glowFill(ctx, PETAL, PINK, () => heartPath(ctx, (i % 2 ? 1 : -1) * (150 + i * 14), 60 - q * 150, 34));
        }
        ctx.globalAlpha = 1;
        break;
      }
      case "note": {
        ctx.rotate(Math.sin(t * 2.4) * 0.12 * m);
        glowFill(ctx, SOFT, CYAN, () => beamedNotes(ctx, 0, 0, 1));
        for (let i = 0; i < 3; i++) {
          const q = m ? (t * 0.45 + i / 3) % 1 : i / 3;
          ctx.globalAlpha = Math.sin(q * Math.PI) * 0.75;
          glowFill(ctx, PETAL, PINK, () => singleNote(ctx, (i - 1) * 150 + 20, 50 - q * 130, 0.42));
        }
        ctx.globalAlpha = 1;
        break;
      }
      case "alert": {
        const on = !m || Math.floor(t * 7) % 2 === 0;
        ctx.globalAlpha = on ? 1 : 0.4;
        ctx.lineWidth = 12;
        glowStroke(ctx, AMBER, () => {
          ctx.beginPath();
          ctx.moveTo(0, -96);
          ctx.lineTo(104, 84);
          ctx.lineTo(-104, 84);
          ctx.closePath();
        });
        glowFill(ctx, "#fff1d6", AMBER, () => {
          ctx.beginPath();
          ctx.roundRect(-9, -44, 18, 82, 9);
          ctx.arc(0, 62, 10, 0, Math.PI * 2);
        });
        ctx.globalAlpha = 1;
        break;
      }
      case "question": {
        ctx.rotate(Math.sin(t * 2) * 0.16 * m);
        ctx.font = "bold 230px ui-monospace, Menlo, Consolas, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = SOFT;
        ctx.shadowColor = CYAN;
        ctx.shadowBlur = 24;
        ctx.fillText("?", 0, 6);
        ctx.shadowBlur = 0;
        // thinking dots
        for (let i = 0; i < 3; i++) {
          const a = m ? (Math.sin(t * 6 - i * 0.9) + 1) / 2 : 0.6;
          ctx.globalAlpha = 0.3 + a * 0.7;
          ctx.fillStyle = PETAL;
          ctx.beginPath();
          ctx.arc(110 + i * 26, 70, 8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        break;
      }
      case "arrow": {
        const dir = cue.text === "left" ? -1 : 1;
        ctx.scale(dir, 1);
        ctx.lineWidth = 18;
        for (let i = 0; i < 3; i++) {
          const a = m ? (Math.sin(t * 9 - i * 1.1) + 1) / 2 : 0.7;
          ctx.globalAlpha = 0.25 + a * 0.75;
          glowStroke(ctx, i === 2 ? SOFT : CYAN, () => {
            ctx.beginPath();
            ctx.moveTo(-110 + i * 80, -60);
            ctx.lineTo(-50 + i * 80, 0);
            ctx.lineTo(-110 + i * 80, 60);
          });
        }
        ctx.globalAlpha = 1;
        break;
      }
      case "battery": {
        // text = a real charge level 0..1 (the top lit cell blinks); else it animates
        const level = cue.text ? Number(cue.text) : NaN;
        const fill = Number.isFinite(level) ? level : m ? (tIn * 0.55) % 1 : 0.75;
        ctx.lineWidth = 9;
        glowStroke(ctx, SOFT, () => {
          ctx.beginPath();
          ctx.roundRect(-130, -62, 240, 124, 18);
          ctx.roundRect(118, -26, 20, 52, 6);
        });
        const cells = 4;
        const lit = Math.ceil(fill * cells);
        for (let i = 0; i < cells; i++) {
          const blink = Number.isFinite(level) && i === lit - 1 && level < 1 && m && t % 1 > 0.6;
          ctx.globalAlpha = i < lit && !blink ? 1 : 0.1;
          const col = i === cells - 1 ? CYAN : i === 0 ? AMBER : CYAN;
          glowFill(ctx, col, col, () => {
            ctx.beginPath();
            ctx.roundRect(-114 + i * 56, -46, 46, 92, 8);
          });
        }
        ctx.globalAlpha = 1;
        // lightning bolt
        glowFill(ctx, "#fff7e0", AMBER, () => {
          ctx.beginPath();
          ctx.moveTo(-6, -80);
          ctx.lineTo(-40, 8);
          ctx.lineTo(-4, 8);
          ctx.lineTo(-18, 84);
          ctx.lineTo(34, -12);
          ctx.lineTo(0, -12);
          ctx.closePath();
        });
        break;
      }
      case "loading": {
        const n = 12;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          const head = m ? (t * 10) % n : 0;
          const age = (head - i + n) % n;
          ctx.globalAlpha = Math.max(0.12, 1 - age / n);
          glowFill(ctx, i % 3 === 0 ? PETAL : SOFT, CYAN, () => {
            ctx.beginPath();
            ctx.arc(Math.cos(a) * 78, Math.sin(a) * 78, 11, 0, Math.PI * 2);
          });
        }
        ctx.globalAlpha = 1;
        if (cue.text) {
          ctx.font = "bold 40px ui-monospace, Menlo, Consolas, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = SOFT;
          ctx.shadowColor = CYAN;
          ctx.shadowBlur = 12;
          ctx.fillText(cue.text, 0, 2);
        }
        break;
      }
    }
    ctx.shadowBlur = 0;
  }
}

const TICKER_SPEED = 230; // px/s

function grid(ctx: CanvasRenderingContext2D) {
  ctx.strokeStyle = "rgba(111,227,242,0.07)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 32) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
  }
  for (let y = 0; y <= H; y += 32) {
    ctx.moveTo(0, y + 4.5);
    ctx.lineTo(W, y + 4.5);
  }
  ctx.stroke();
  ctx.strokeStyle = "rgba(111,227,242,0.16)";
  ctx.beginPath();
  ctx.moveTo(0, CY + 4.5);
  ctx.lineTo(W, CY + 4.5);
  ctx.stroke();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, col: string) {
  ctx.font = "bold 18px ui-monospace, Menlo, Consolas, monospace";
  ctx.textBaseline = "middle";
  ctx.fillStyle = col;
  ctx.globalAlpha = 0.75;
  ctx.fillText(text, x, y);
  ctx.globalAlpha = 1;
}

function glowFill(ctx: CanvasRenderingContext2D, fill: string, glow: string, path: () => void) {
  ctx.fillStyle = fill;
  ctx.shadowColor = glow;
  ctx.shadowBlur = 22;
  path();
  ctx.fill();
  ctx.shadowBlur = 0;
}

function glowStroke(ctx: CanvasRenderingContext2D, col: string, path: () => void) {
  ctx.strokeStyle = col;
  ctx.shadowColor = col;
  ctx.shadowBlur = 18;
  path();
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function heartPath(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const w = size;
  const h = size * 0.92;
  ctx.beginPath();
  ctx.moveTo(x, y + h * 0.42);
  ctx.bezierCurveTo(x - w * 0.95, y - h * 0.1, x - w * 0.42, y - h * 0.8, x, y - h * 0.24);
  ctx.bezierCurveTo(x + w * 0.42, y - h * 0.8, x + w * 0.95, y - h * 0.1, x, y + h * 0.42);
}

/** Two beamed eighth notes, about 200 px wide at s = 1. */
function beamedNotes(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.ellipse(-62, 58, 34, 25, -0.4, 0, Math.PI * 2);
  ctx.ellipse(64, 40, 34, 25, -0.4, 0, Math.PI * 2);
  ctx.rect(-36, -78, 13, 140);
  ctx.rect(90, -96, 13, 140);
  ctx.moveTo(-36, -78);
  ctx.lineTo(103, -96);
  ctx.lineTo(103, -62);
  ctx.lineTo(-36, -44);
  ctx.closePath();
  ctx.restore();
}

function singleNote(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.ellipse(0, 50, 32, 24, -0.4, 0, Math.PI * 2);
  ctx.rect(24, -70, 12, 122);
  ctx.moveTo(36, -70);
  ctx.quadraticCurveTo(80, -40, 70, 0);
  ctx.quadraticCurveTo(60, -30, 36, -36);
  ctx.closePath();
  ctx.restore();
}
