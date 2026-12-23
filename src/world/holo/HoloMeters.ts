import * as THREE from "three/webgpu";
import { float, max, texture, uniform, uv, vec3 } from "three/tsl";
import { beat } from "../audio/beat";

// The sound readout that sits under a light figure (ref: the "LIKE" hologram video):
// L / M / H level lines, a spectrum of thin bars, the waveform under it and a ticking
// readout, in hairline white on black, drawn to a canvas and shown additively so only
// the lines glow. Reads audio/beat.ts, so it moves with the real music in phase 4.

const PX = { w: 1024, h: 400 };
/** redraws per second (the canvas upload is the cost) */
const FPS = 30;
/** how dark the glass behind the lines is (0 = lines only, glow straight on the city) */
const BACKING = 0.6;

export class HoloMeters {
  readonly mesh: THREE.Mesh;
  private readonly level = uniform(1);
  private readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private acc = 1;

  constructor(width: number, color: THREE.ColorRepresentation, intensity = 1.4) {
    this.canvas.width = PX.w;
    this.canvas.height = PX.h;
    this.ctx = this.canvas.getContext("2d")!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const c = new THREE.Color(color);
    const t = texture(this.tex, uv());
    m.colorNode = t.rgb.mul(vec3(c.r, c.g, c.b)).mul(float(intensity));
    m.opacityNode = max(t.r, float(BACKING)).mul(this.level);
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, (width * PX.h) / PX.w), m);
    this.mesh.renderOrder = 5;
    this.draw();
  }

  /** level: 0..1 brightness (follows the figure's build) */
  update(dt: number, level = 1) {
    this.level.value = level;
    this.acc += dt;
    if (this.acc < 1 / FPS) return;
    this.acc = 0;
    this.draw();
  }

  private draw() {
    const g = this.ctx;
    const { w, h } = PX;
    g.fillStyle = "#000";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = g.fillStyle = "#fff";
    g.lineWidth = 3;

    // L / M / H level lines, top left
    g.font = '500 20px "JetBrains Mono", monospace';
    const bands: [string, number][] = [
      ["L", beat.low],
      ["M", beat.mid],
      ["H", beat.high],
    ];
    bands.forEach(([name, v], i) => {
      const y = 34 + i * 30;
      g.globalAlpha = 0.9;
      g.fillText(name, 24, y + 7);
      g.globalAlpha = 0.35;
      g.beginPath();
      g.moveTo(52, y);
      g.lineTo(420, y);
      g.stroke();
      g.globalAlpha = 0.95;
      g.beginPath();
      g.moveTo(52, y);
      g.lineTo(52 + 368 * Math.min(1, v), y);
      g.stroke();
    });
    g.globalAlpha = 0.6;
    g.font = '500 16px "JetBrains Mono", monospace';
    g.fillText((beat.low * 0.6 + beat.mid * 0.4).toFixed(8), 52, 132);

    // the box: spectrum bars over the waveform, readout under a divider
    const bx = 24;
    const by = 156;
    const bw = w - 48;
    const bh = h - by - 20;
    g.globalAlpha = 0.55;
    g.strokeRect(bx, by, bw, bh);
    const div = by + bh - 46;
    g.beginPath();
    g.moveTo(bx, div);
    g.lineTo(bx + bw, div);
    g.stroke();

    const spec = beat.spectrum;
    const n = spec.length;
    const base = by + 120;
    g.globalAlpha = 0.95;
    g.lineWidth = 3;
    for (let i = 0; i < n; i++) {
      const x = bx + 40 + ((bw - 80) * i) / (n - 1);
      const v = spec[i];
      g.beginPath();
      g.moveTo(x, base);
      g.lineTo(x, base - 4 - v * 96);
      g.stroke();
    }
    g.lineWidth = 2;
    g.beginPath();
    const wave = beat.wave;
    for (let i = 0; i < wave.length; i++) {
      const x = bx + 40 + ((bw - 80) * i) / (wave.length - 1);
      const y = base + 34 + (wave[i] - 0.5) * 56;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();

    g.globalAlpha = 0.8;
    g.font = '500 18px "JetBrains Mono", monospace';
    g.fillText("+", bx + 18, div + 30);
    g.fillText(`LYRA-01   ${beat.pos.toFixed(4)}`, bx + 48, div + 30);
    g.globalAlpha = 0.5;
    g.lineWidth = 2;
    const tw = 140;
    g.beginPath();
    g.moveTo(bx + bw - 30 - tw, div + 24);
    g.lineTo(bx + bw - 30 - tw + tw * (beat.pos % 1), div + 24);
    g.stroke();
    g.globalAlpha = 1;

    this.tex.needsUpdate = true;
  }

  dispose() {
    this.tex.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
