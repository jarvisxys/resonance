"use client";

import { use, useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import {
  abs, attribute, float, floor, fract, fwidth, length, max, mix, mod, select, sin, smoothstep, step, texture, time,
  uniform, uv, vec2, vec3,
} from "three/tsl";
import { districts } from "@/content";
import { view } from "../input";
import { probe } from "../probe/physics";
import { tangentAt, toWorld, upAt } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { roadDeck } from "../road/config";
import { streetSheen } from "../road/deck";
import { LANDMARKS } from "./landmarks";
import { useDistrict } from "./tracker";

// LED displays set into the boulevard (idea #14, and the PDF's "entering a district
// projects its name onto the ground"). Each district has two panels, one inside each
// gateway. They are displays, so the text always turns to read the right way up for
// the direction you're looking. Entering a district wipes its name on, near to far;
// the others glow dimly so you can read them up the curve of the ring.

/** Panel size: across the road, and along it (letters are stretched along the road). */
const PANEL = { across: 12, along: 22 };
/** Where the panels sit, as distance from the district centre (just inside the gateways). */
const PANEL_AT = 37;
/** LED pitch in metres. */
const PITCH = 0.12;
const LEDS = vec2(Math.round(PANEL.across / PITCH), Math.round(PANEL.along / PITCH));
/** Brightness: lit text, the name of a district you're not in, LEDs that are off. */
const LIT = 1.7;
const IDLE = 0.22;
const OFF = 0.018;
/** On the satin street (road/): how much of its reflection runs across the panel's glass, how rough the
 *  glass is, and how much brighter the LEDs are to stand out as they did on the black road. */
const GLASS = { sheen: 0.5, rough: 0.3, leds: 1.2 };
/** Seconds for the name to wipe on. */
const REVEAL_S = 1.6;
const SEGMENTS = 11; // the panel follows the ring's curve

// ---------------------------------------------------------------- texture

const COLS = 5;
const ROWS = 2;
const CW = 512;
const CH = 1024;
/** Letters drawn this much taller than wide, so they read at a low angle (like road markings). */
const STRETCH = 3;

function drawCell(ctx: CanvasRenderingContext2D, i: number) {
  const d = districts[i];
  ctx.fillStyle = "white";
  ctx.strokeStyle = "white";

  // Seen from the road, the far end is the top of the picture, so it reads top-down
  // like a page: chevrons pointing on, the name word by word, then the label nearest you.
  ctx.lineWidth = 12;
  for (let k = 0; k < 3; k++) {
    const cy = 60 + k * 34;
    ctx.beginPath();
    ctx.moveTo(CW / 2 - 70, cy + 40);
    ctx.lineTo(CW / 2, cy);
    ctx.lineTo(CW / 2 + 70, cy + 40);
    ctx.stroke();
  }

  let y = 210;
  for (const word of d.name.toUpperCase().split(" ")) {
    ctx.font = `800 100px Syne, sans-serif`;
    const size = Math.min(120, (100 * (CW - 50)) / ctx.measureText(word).width);
    ctx.font = `800 ${size}px Syne, sans-serif`;
    y += size * 0.74 * STRETCH;
    ctx.save();
    ctx.translate((CW - ctx.measureText(word).width) / 2, y);
    ctx.scale(1, STRETCH);
    ctx.fillText(word, 0, 0);
    ctx.restore();
    y += 46;
  }

  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(40, y + 10);
  ctx.lineTo(CW - 40, y + 10);
  ctx.stroke();

  ctx.font = `500 46px "JetBrains Mono", monospace`;
  ctx.save();
  ctx.translate(0, y + 110);
  ctx.scale(1, 2);
  const label = `${String(i + 1).padStart(2, "0")} / ${d.holds.toUpperCase()}`;
  ctx.fillText(label, (CW - ctx.measureText(label).width) / 2, 0);
  ctx.restore();
}

let pending: Promise<THREE.CanvasTexture> | null = null;
function loadRoadTexture() {
  pending ??= (async () => {
    await Promise.all([document.fonts.load('800 64px "Syne"'), document.fonts.load('500 24px "JetBrains Mono"')]).catch(() => {});
    const c = document.createElement("canvas");
    c.width = CW * COLS;
    c.height = CH * ROWS;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, c.width, c.height);
    districts.forEach((_, i) => {
      ctx.save();
      ctx.translate((i % COLS) * CW, Math.floor(i / COLS) * CH);
      ctx.beginPath();
      ctx.rect(0, 0, CW, CH);
      ctx.clip();
      drawCell(ctx, i);
      ctx.restore();
    });
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace; // a mask, not a colour
    t.anisotropy = 8;
    return t;
  })();
  return pending;
}

// ---------------------------------------------------------------- geometry

function buildPanels() {
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const did: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const H = 0.035;

  districts.forEach((_, i) => {
    const accent = new THREE.Color(LANDMARKS[i].accent);
    for (const side of [-1, 1]) {
      const s0 = districtCenter(i) + side * PANEL_AT - PANEL.along / 2;
      const base = pos.length / 3;
      for (let k = 0; k <= SEGMENTS; k++) {
        const v = k / SEGMENTS;
        const s = s0 + v * PANEL.along;
        upAt(s, n);
        for (const u of [0, 1]) {
          // u runs across from -z (left, facing +s) to +z
          toWorld(s, (u - 0.5) * PANEL.across, H, p);
          pos.push(p.x, p.y, p.z);
          nor.push(n.x, n.y, n.z);
          uvs.push(u, v);
          did.push(i);
          col.push(accent.r, accent.g, accent.b);
        }
      }
      for (let k = 0; k < SEGMENTS; k++) {
        const a = base + k * 2;
        // counter-clockwise seen from above (toward the axis)
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("did", new THREE.Float32BufferAttribute(did, 1));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------- director

/** Owns the material and its uniforms; the component calls update() every frame. */
class RoadDirector {
  readonly material = new THREE.MeshBasicNodeMaterial();
  private facing = uniform(1);
  private active = uniform(-1);
  private reveal = uniform(0);
  private shown = -1;
  private t = 0;
  private fwd = new THREE.Vector3();
  private tan = new THREE.Vector3();

  constructor(
    tex: THREE.Texture,
    private reducedMotion: boolean,
  ) {
    const id = attribute("did", "float");
    const accent = attribute("color", "vec3");
    // the display turns its picture to the viewer: rotate 180° when looking toward -s
    const fuv = select(this.facing.greaterThan(0), uv(), vec2(1, 1).sub(uv()));
    const grid = fuv.mul(LEDS);
    const cellUv = floor(grid).add(0.5).div(LEDS);
    const atlas = vec2(
      mod(id, COLS).add(cellUv.x).div(COLS),
      float(1).sub(floor(id.div(COLS)).add(1).div(ROWS)).add(cellUv.y.div(ROWS)),
    );
    const text = texture(tex, atlas).r;

    // round LEDs up close, a smooth average where they get smaller than a pixel
    const blur = smoothstep(0.35, 0.9, max(fwidth(grid.x), fwidth(grid.y)));
    const led = mix(smoothstep(0.44, 0.3, length(fract(grid).sub(0.5))), float(0.5), blur);

    const isActive = float(1).sub(step(0.5, abs(id.sub(this.active))));
    const front = this.reveal.mul(1.15);
    const wiped = mix(float(1), step(fuv.y, front), isActive);
    const level = mix(float(IDLE), float(1), isActive).mul(wiped);
    const scan = smoothstep(0.05, 0, abs(fuv.y.sub(front))).mul(isActive).mul(step(this.reveal, 0.99));
    // a soft shimmer sweeping along the panel
    const shimmer = sin(fuv.y.mul(9).sub(time.mul(reducedMotion ? 0 : 1.4))).mul(0.12).add(0.94);

    const lit = text.mul(level).mul(LIT).mul(shimmer).add(scan.mul(1.4)).add(OFF);
    const picture = vec3(0.012, 0.013, 0.018).add(accent.mul(lit.mul(led)));
    this.material.colorNode = roadDeck() ? picture.mul(GLASS.leds).add(streetSheen(GLASS.rough, GLASS.sheen)) : picture;
  }

  update(camera: THREE.Camera, dt: number) {
    // which way is the viewer looking along the ring? (with hysteresis, so it never flickers)
    camera.getWorldDirection(this.fwd);
    const along = this.fwd.dot(tangentAt(probe.s, this.tan));
    if (along > 0.2) this.facing.value = 1;
    else if (along < -0.2) this.facing.value = -1;

    const { index, inside } = useDistrict.getState();
    // the Docking Hub's name waits for the arrival shot to turn toward the road
    const ready = view.arrival > 0.45;
    const target = inside && ready ? index : -1;
    if (target !== this.shown) {
      this.shown = target;
      this.t = 0;
    }
    this.t += dt;
    this.active.value = this.shown;
    this.reveal.value = this.reducedMotion ? 1 : Math.min(1, this.t / REVEAL_S);
  }

  dispose() {
    this.material.dispose();
  }
}

// ---------------------------------------------------------------- component

export function RoadDisplay({ reducedMotion }: { reducedMotion: boolean }) {
  const tex = use(loadRoadTexture());
  const geo = useMemo(() => buildPanels(), []);
  const director = useMemo(() => new RoadDirector(tex, reducedMotion), [tex, reducedMotion]);

  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => director.dispose(), [director]);
  useFrame(({ camera }, dt) => director.update(camera, dt));

  return <mesh geometry={geo} material={director.material} renderOrder={1} />;
}
