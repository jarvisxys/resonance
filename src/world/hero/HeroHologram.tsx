"use client";

import { use, useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three/webgpu";
import { abs, float, pow, sin, time, uniform, uv, vec3 } from "three/tsl";
import { districts, profile } from "@/content";
import { colors } from "@/styles/tokens";
import { view } from "../input";
import { GlyphHologram, holoFonts, type HoloLayout } from "../holo/GlyphHologram";
import { frameAt } from "../ring/geometry";
import { drawWord } from "../ring/textures";
import { HERO } from "./hero";

// The hero: Aditya's name and role, ~35 m tall over the Docking Hub stage, built from
// glyphs of the ring's script that stream up out of the stage's projector as the
// arrival shot swings round to it. Fan-shaped light sheets join the lens to the picture.

/** Glyph spacing in metres (smaller = finer letters, more glyphs). */
const SPACING = 0.2;
const STYLE = { intensity: 2.3, depthLayers: 2, depth: 0.5, cycling: 0.22 };
/** The projector's light sheets: count, how far they fan out (rad), brightness. */
const BEAM = { sheets: 3, fan: 0.32, glow: 0.16 };

function heroLayout(): HoloLayout {
  const { width: W, height: H } = HERO;
  return {
    width: W,
    height: H,
    spacing: SPACING,
    draw(ctx, k) {
      const m = (v: number) => v * k;
      ctx.lineCap = "square";

      // corner brackets
      ctx.lineWidth = m(0.32);
      const b = m(3);
      const e = m(0.3);
      for (const [x, y, sx, sy] of [
        [e, e, 1, 1],
        [m(W) - e, e, -1, 1],
        [e, m(H) - e, 1, -1],
        [m(W) - e, m(H) - e, -1, -1],
      ]) {
        ctx.beginPath();
        ctx.moveTo(x, y + sy * b);
        ctx.lineTo(x, y);
        ctx.lineTo(x + sx * b, y);
        ctx.stroke();
      }

      // kicker
      const hub = districts[0];
      const kicker = `RESONANCE  ·  01 / ${hub.name.toUpperCase()}`;
      ctx.font = `600 ${m(1.5)}px "JetBrains Mono", monospace`;
      ctx.fillText(kicker, (m(W) - ctx.measureText(kicker).width) / 2, m(2.6));
      ctx.lineWidth = m(0.18);
      ctx.beginPath();
      ctx.moveTo(m(8), m(3.6));
      ctx.lineTo(m(W - 8), m(3.6));
      ctx.stroke();

      // the name, word by word, as big as fits
      let y = m(4.4);
      for (const word of profile.name.toUpperCase().split(" ")) {
        ctx.font = `800 100px Syne, sans-serif`;
        const size = Math.min(m(10), (100 * m(W - 4)) / ctx.measureText(word).width);
        ctx.font = `800 ${size}px Syne, sans-serif`;
        y += size * 0.74;
        ctx.fillText(word, (m(W) - ctx.measureText(word).width) / 2, y);
        y += size * 0.16;
      }

      // the role
      const role = profile.role.toUpperCase();
      ctx.font = `600 100px "JetBrains Mono", monospace`;
      const rs = Math.min(m(2.1), (100 * m(W - 6)) / ctx.measureText(role).width);
      ctx.font = `600 ${rs}px "JetBrains Mono", monospace`;
      y += rs * 1.05;
      ctx.fillText(role, (m(W) - ctx.measureText(role).width) / 2, y);

      // a line of the ring's script, signing it off
      ctx.lineWidth = m(0.16);
      ctx.lineCap = "round";
      const glyph = m(1.3);
      const words = 3;
      const wordGlyphs = 4;
      const wordW = wordGlyphs * glyph * 0.95;
      const total = words * wordW + (words - 1) * m(1.2);
      let x = (m(W) - total) / 2;
      for (let i = 0; i < words; i++) {
        drawWord(ctx, x, y + m(1.4), glyph, wordGlyphs, 300 + i);
        x += wordW + m(1.2);
      }
    },
  };
}

/** Owns the hologram, its light sheets and the reveal clock. */
class HeroDirector {
  readonly group = new THREE.Group();
  private holo: GlyphHologram;
  private beams: THREE.Mesh;
  private beamLevel = uniform(0);
  private t = -1;

  constructor(private reducedMotion: boolean) {
    // the hologram's frame: on the stage, x reading left to right for someone on the
    // street, which faces -z across the ring, so turn the ring frame half round
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(frameAt(HERO.ds, HERO.z, 0)).multiply(new THREE.Matrix4().makeRotationY(Math.PI));

    this.holo = new GlyphHologram(heroLayout(), {
      color: colors.ionCyan,
      ...STYLE,
      emitter: new THREE.Vector3(0, HERO.lensH - HERO.base, 0),
      reducedMotion,
    });
    this.holo.mesh.position.y = HERO.base;
    this.group.add(this.holo.mesh);

    this.beams = this.makeBeams();
    this.group.add(this.beams);
  }

  private makeBeams() {
    // one trapezoid from the lens up to the picture's bottom edge, a few copies fanned round
    const w0 = 1.1;
    const w1 = HERO.width / 2;
    const y0 = HERO.lensH;
    const y1 = HERO.base + 0.4;
    const one = new THREE.BufferGeometry();
    one.setAttribute("position", new THREE.Float32BufferAttribute([-w0, y0, 0, w0, y0, 0, w1, y1, 0, -w1, y1, 0], 3));
    one.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    one.setIndex([0, 1, 2, 0, 2, 3]);
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < BEAM.sheets; i++) {
      const a = BEAM.sheets === 1 ? 0 : (i / (BEAM.sheets - 1) - 0.5) * 2 * BEAM.fan;
      geos.push(one.clone().rotateY(a));
    }
    const merged = new THREE.BufferGeometry();
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    geos.forEach((g, n) => {
      pos.push(...(g.getAttribute("position").array as Float32Array));
      uvs.push(...(g.getAttribute("uv").array as Float32Array));
      idx.push(...[0, 1, 2, 0, 2, 3].map((v) => v + n * 4));
      g.dispose();
    });
    one.dispose();
    merged.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    merged.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    merged.setIndex(idx);

    const m = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const u = uv();
    const t = this.reducedMotion ? float(0) : time;
    // bright at the lens, fading up; brighter along the edges; fine streaks drifting
    const fade = pow(float(1).sub(u.y), float(1.6));
    const edge = pow(abs(u.x.sub(0.5)).mul(2), float(6)).mul(1.5).add(0.5);
    const streak = sin(u.x.mul(140).add(t.mul(0.7))).mul(0.25).add(0.75);
    const c = new THREE.Color(colors.ionCyan);
    m.colorNode = vec3(c.r, c.g, c.b).mul(fade.mul(edge).mul(streak).mul(BEAM.glow).mul(this.beamLevel));
    const mesh = new THREE.Mesh(merged, m);
    mesh.renderOrder = 4;
    return mesh;
  }

  update(dt: number) {
    // start building as the arrival shot swings toward the stage
    if (this.t < 0 && view.arrival >= HERO.revealAt) this.t = 0;
    if (this.t >= 0) this.t += dt;
    const r = this.reducedMotion ? (this.t >= 0 ? 1 : 0) : Math.min(1, Math.max(0, this.t) / HERO.revealS);
    this.holo.reveal.value = r;
    this.beamLevel.value = this.t < 0 ? 0 : Math.min(1, this.t / 0.6);
  }

  dispose() {
    this.holo.dispose();
    this.beams.geometry.dispose();
    (this.beams.material as THREE.Material).dispose();
  }
}

export function HeroHologram({ reducedMotion }: { reducedMotion: boolean }) {
  use(holoFonts()); // the layout is drawn with the display fonts
  const director = useMemo(() => new HeroDirector(reducedMotion), [reducedMotion]);
  useEffect(() => () => director.dispose(), [director]);
  useFrame((_, dt) => director.update(dt));
  return <primitive object={director.group} />;
}
