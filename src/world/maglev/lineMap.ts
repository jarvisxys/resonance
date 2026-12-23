import * as THREE from "three/webgpu";
import { districts } from "@/content";
import { colors } from "@/styles/tokens";
import { LANDMARKS } from "../districts/landmarks";
import { CIRCUMFERENCE, deltaS, frameAt } from "../ring/geometry";
import { STATIONS, stationS, trains } from "./line";
import type { Board } from "./structure";

// The line map on every platform's back wall: the loop drawn as a ring of its ten
// stations (the same language as the HUD's ring map), with this station at the bottom
// marked YOU ARE HERE, and the trains as live dots moving round it. The ring is drawn
// once per station into a canvas atlas; the dots are one instanced mesh for every map.

const CELL = 400;
const COLS = 5;
const ROWS = Math.ceil(STATIONS / COLS);
/** Ring radius, as a fraction of the board's width. */
const RING = 0.34;
/** Train dots: size on the board (m) and how far in front of its face; a stopped train's dot grows. */
const DOT = { r: 0.055, lift: 0.03, stopped: 1.45, color: 2.4 };

/**
 * Where a station sits on a map drawn for station `here`, as (right, up) in units of
 * the ring's radius. Here is at the bottom; trains run along +s, which on a wall facing
 * the platform is the viewer's left, so the map runs clockwise from the bottom.
 */
const onRing = (rel: number): [number, number] => [-Math.sin(rel), -Math.cos(rel)];
const angleOf = (here: number, s: number) => {
  const d = deltaS(stationS(here), s);
  return ((d < 0 ? d + CIRCUMFERENCE : d) / CIRCUMFERENCE) * Math.PI * 2;
};

export class LineMaps {
  readonly texture: THREE.CanvasTexture;
  readonly dots: THREE.InstancedMesh;
  private frames: { i: number; o: THREE.Vector3; u: THREE.Vector3; y: THREE.Vector3; n: THREE.Vector3; r: number }[];
  private m = new THREE.Matrix4();
  private p = new THREE.Vector3();
  private sc = new THREE.Vector3();

  constructor(list: Board[]) {
    const c = document.createElement("canvas");
    c.width = CELL * COLS;
    c.height = CELL * ROWS;
    const ctx = c.getContext("2d")!;
    for (let i = 0; i < STATIONS; i++) draw(ctx, i);
    this.texture = new THREE.CanvasTexture(c);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;

    this.frames = list.map((b) => {
      const f = frameAt(stationS(b.i) + b.ds, b.z, b.h);
      const n = new THREE.Vector3().setFromMatrixColumn(f, 2).multiplyScalar(b.face);
      return {
        i: b.i,
        o: new THREE.Vector3().setFromMatrixColumn(f, 3).addScaledVector(n, DOT.lift),
        u: new THREE.Vector3().setFromMatrixColumn(f, 0).multiplyScalar(b.face),
        y: new THREE.Vector3().setFromMatrixColumn(f, 1),
        n,
        r: RING * b.w,
      };
    });
    const geo = new THREE.CircleGeometry(DOT.r, 20);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.ionCyan).multiplyScalar(DOT.color), toneMapped: false });
    this.dots = new THREE.InstancedMesh(geo, mat, Math.max(1, this.frames.length * trains.length));
    this.dots.frustumCulled = false;
  }

  /** UV rectangle of station i's map. */
  uv(i: number) {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const pu = 2 / (CELL * COLS);
    const pv = 2 / (CELL * ROWS);
    return { u0: col / COLS + pu, u1: (col + 1) / COLS - pu, v0: 1 - (row + 1) / ROWS + pv, v1: 1 - row / ROWS - pv };
  }

  /** Moves every map's train dots to where the trains are now. */
  update() {
    let k = 0;
    for (const f of this.frames) {
      for (const tr of trains) {
        const [x, y] = onRing(angleOf(f.i, tr.s));
        this.p.copy(f.o).addScaledVector(f.u, x * f.r).addScaledVector(f.y, y * f.r);
        this.sc.setScalar(tr.phase === "dwell" ? DOT.stopped : 1);
        this.m.makeBasis(f.u, f.y, f.n).scale(this.sc).setPosition(this.p);
        this.dots.setMatrixAt(k++, this.m);
      }
    }
    this.dots.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
    this.dots.geometry.dispose();
    (this.dots.material as THREE.Material).dispose();
    this.dots.dispose();
  }
}

/** Station `here`'s map: the ring, its stations, the direction of travel, and the name in the middle. */
function draw(ctx: CanvasRenderingContext2D, here: number) {
  const accent = LANDMARKS[here].accent;
  const R = CELL * RING;
  const at = (rel: number, r: number): [number, number] => {
    const [x, y] = onRing(rel);
    return [CELL / 2 + x * r, CELL / 2 - y * r];
  };
  ctx.save();
  ctx.translate((here % COLS) * CELL, Math.floor(here / COLS) * CELL);
  ctx.fillStyle = "#020306";
  ctx.fillRect(0, 0, CELL, CELL);
  // corner ticks, as on the next-train boards
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  for (const [x, y, dx, dy] of [[12, 12, 1, 1], [CELL - 12, 12, -1, 1], [12, CELL - 12, 1, -1], [CELL - 12, CELL - 12, -1, -1]]) {
    ctx.beginPath();
    ctx.moveTo(x + dx * 22, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * 22);
    ctx.stroke();
  }
  // fine ticks round the outside, then the line itself
  ctx.strokeStyle = "#e6eeff";
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 1.5;
  for (let t = 0; t < 60; t++) {
    const a = (t / 60) * Math.PI * 2;
    const [x0, y0] = at(a, R + 26);
    const [x1, y1] = at(a, R + (t % 6 === 0 ? 36 : 31));
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.shadowColor = colors.ionCyan;
  ctx.shadowBlur = 10;
  ctx.strokeStyle = colors.ionCyan;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(CELL / 2, CELL / 2, R, 0, Math.PI * 2);
  ctx.stroke();
  // direction of travel: small chevrons midway between stations
  ctx.fillStyle = colors.ionCyan;
  for (let k = 0; k < STATIONS; k++) {
    const a = angleOf(here, stationS(k) + CIRCUMFERENCE / STATIONS / 2);
    const [x, y] = at(a, R);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a + Math.PI); // along the ring, pointing the way trains run
    ctx.beginPath();
    ctx.moveTo(-9, -6);
    ctx.lineTo(0, 0);
    ctx.lineTo(-9, 6);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#020306";
    ctx.stroke();
    ctx.restore();
  }
  // stations, numbered
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let k = 0; k < STATIONS; k++) {
    const a = angleOf(here, stationS(k));
    const [x, y] = at(a, R);
    const me = k === here;
    ctx.shadowColor = me ? accent : colors.ionCyan;
    ctx.beginPath();
    ctx.arc(x, y, me ? 13 : 8, 0, Math.PI * 2);
    ctx.fillStyle = "#020306";
    ctx.fill();
    ctx.lineWidth = me ? 5 : 3;
    ctx.strokeStyle = me ? accent : "#e6eeff";
    ctx.stroke();
    if (!me) {
      const [lx, ly] = at(a, R - 30);
      ctx.fillStyle = "#e6eeff";
      ctx.globalAlpha = 0.75;
      ctx.font = `500 17px "JetBrains Mono", monospace`;
      ctx.fillText(String(k + 1).padStart(2, "0"), lx, ly);
      ctx.globalAlpha = 1;
    }
  }
  // you are here, under the ring
  ctx.shadowColor = accent;
  ctx.fillStyle = accent;
  ctx.font = `500 16px "JetBrains Mono", monospace`;
  ctx.fillText("YOU ARE HERE", CELL / 2, CELL / 2 + R + 50);
  // the middle: line name, this station's number and name, the next stop
  ctx.fillStyle = accent;
  ctx.font = `500 15px "JetBrains Mono", monospace`;
  ctx.fillText("LOOP LINE", CELL / 2, CELL / 2 - 54);
  ctx.fillStyle = "#e6eeff";
  ctx.font = `800 58px Syne, sans-serif`;
  ctx.fillText(String(here + 1).padStart(2, "0"), CELL / 2, CELL / 2 - 10);
  ctx.font = `500 15px "JetBrains Mono", monospace`;
  ctx.fillText(districts[here].name.toUpperCase(), CELL / 2, CELL / 2 + 32);
  ctx.globalAlpha = 0.6;
  ctx.font = `500 12px "JetBrains Mono", monospace`;
  ctx.fillText(`NEXT  ${districts[(here + 1) % STATIONS].name.toUpperCase()}`, CELL / 2, CELL / 2 + 56);
  ctx.restore();
}
