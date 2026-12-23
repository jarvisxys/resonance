import * as THREE from "three/webgpu";
import { districts } from "@/content";
import { colors } from "@/styles/tokens";
import { LANDMARKS } from "../districts/landmarks";
import { STATIONS, nextArrival, trainAt } from "./line";

// The next-train boards: one canvas cell per station, redrawn only when its text
// changes (about once a second). While a train waits they say NOW BOARDING with the
// seconds until it leaves; otherwise the countdown to the next one.

const CELL = { w: 512, h: 256 };
const COLS = 2;
const ROWS = Math.ceil(STATIONS / COLS);

const mmss = (sec: number) => {
  const t = Math.max(0, Math.ceil(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export class ClockBoards {
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private last: string[] = [];

  constructor() {
    const c = document.createElement("canvas");
    c.width = CELL.w * COLS;
    c.height = CELL.h * ROWS;
    this.ctx = c.getContext("2d")!;
    this.ctx.fillStyle = "black";
    this.ctx.fillRect(0, 0, c.width, c.height);
    this.texture = new THREE.CanvasTexture(c);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
  }

  /** UV rectangle of station i's cell. */
  uv(i: number) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const pu = 2 / (CELL.w * COLS);
    const pv = 2 / (CELL.h * ROWS);
    return { u0: col / COLS + pu, u1: (col + 1) / COLS - pu, v0: 1 - (row + 1) / ROWS + pv, v1: 1 - row / ROWS - pv };
  }

  update() {
    let dirty = false;
    for (let i = 0; i < STATIONS; i++) {
      const tr = trainAt(i);
      const boarding = !!tr && tr.left > 1;
      const big = boarding ? mmss(tr!.left) : mmss(tr ? 0 : nextArrival(i));
      const key = `${boarding}|${big}`;
      if (key === this.last[i]) continue;
      this.last[i] = key;
      this.draw(i, boarding, big);
      dirty = true;
    }
    if (dirty) this.texture.needsUpdate = true;
  }

  private draw(i: number, boarding: boolean, big: string) {
    const { ctx } = this;
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const accent = LANDMARKS[i].accent;
    const next = districts[(i + 1) % STATIONS];
    ctx.save();
    ctx.translate(col * CELL.w, row * CELL.h);
    ctx.fillStyle = "#020306";
    ctx.fillRect(0, 0, CELL.w, CELL.h);
    // thin frame with corner ticks
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 14, CELL.w - 28, CELL.h - 28);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 5;
    for (const [x, y, dx, dy] of [[14, 14, 1, 1], [CELL.w - 14, 14, -1, 1], [14, CELL.h - 14, 1, -1], [CELL.w - 14, CELL.h - 14, -1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(x + dx * 26, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * 26);
      ctx.stroke();
    }
    ctx.shadowColor = accent;
    ctx.shadowBlur = 12;
    ctx.fillStyle = boarding ? colors.signalOrange : accent;
    ctx.font = `500 24px "JetBrains Mono", monospace`;
    ctx.fillText(boarding ? "NOW BOARDING · DEPARTS IN" : "LOOP LINE · NEXT TRAIN", 38, 62);
    ctx.fillStyle = "#e6eeff";
    ctx.shadowColor = boarding ? colors.signalOrange : accent;
    ctx.font = `800 112px Syne, sans-serif`;
    ctx.fillText(big, 34, 176);
    ctx.fillStyle = accent;
    ctx.font = `500 20px "JetBrains Mono", monospace`;
    ctx.fillText(`TOWARDS  ${next.name.toUpperCase()}`, 38, 220);
    // status dot: orange while a train is boarding
    ctx.beginPath();
    ctx.arc(CELL.w - 52, 56, 9, 0, Math.PI * 2);
    ctx.fillStyle = boarding ? colors.signalOrange : accent;
    ctx.fill();
    ctx.restore();
  }

  dispose() {
    this.texture.dispose();
  }
}
