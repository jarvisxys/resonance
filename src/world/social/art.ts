import type { PostArt } from "../../content/types";

// The drawings etched on the social displays' glass beside a post (content/posts.ts items' art):
// neon line work in the display's colour with a few accents, each telling its post at a glance.
//   road  AdaptaDrive: an unstructured road from above, its risk patches; the lane-follower's
//         straight line stopping at a pedestrian at 44 m, AdaptaDrive's path weaving on to 243 m
//   twin  the Institute Day twin: a robot arm and its digital twin in wireframe, the link between
//         them, the XR headset driving it, the first-place medal
//   sun   solaris-vipv: a car under the sun among buildings, its roof's PV cells lit and shaded,
//         the power they give along the drive
//   map   geoinfer-airgap: a radar tile's speckle, building footprints traced over it, one tile
//         being read
//   code  resonance: the ring city round its curve, the Earth behind, Lyra driving it
// Drawn into a box (x, y, w, h) on a canvas; `c` is the display's colour.

type G = CanvasRenderingContext2D;

const ACCENT = { hot: "#ff4f8b", warm: "#ffb347", cold: "#7fe9ff", white: "rgba(255,255,255,0.92)" };

/** a seeded random (the same drawing every time) */
function rand(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** strokes the current path as a neon tube: a wide glow, then a bright core */
function tube(g: G, color: string, width: number, core = true) {
  g.save();
  g.shadowColor = color;
  g.shadowBlur = width * 3;
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
  if (core) {
    g.shadowBlur = 0;
    g.strokeStyle = "rgba(255,255,255,0.8)";
    g.lineWidth = Math.max(1, width * 0.32);
    g.stroke();
  }
  g.restore();
}

/** the font the labels are set in (drawArt sets it) */
let FAMILY = "sans-serif";

function label(g: G, text: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = "left") {
  g.save();
  g.font = `700 ${size}px ${FAMILY}`;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.shadowColor = color;
  g.shadowBlur = 14;
  g.fillStyle = color;
  g.fillText(text, x, y);
  g.shadowBlur = 0;
  g.fillStyle = "rgba(255,255,255,0.9)";
  g.fillText(text, x, y);
  g.restore();
}

/** a soft glowing patch (a risk, a light) */
function glowPatch(g: G, x: number, y: number, r: number, color: string, a: number) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, color);
  gr.addColorStop(1, "rgba(0,0,0,0)");
  g.save();
  g.globalAlpha = a;
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function road(g: G, x: number, y: number, w: number, h: number, c: string, font: string) {
  const rnd = rand(11);
  const cx = x + w / 2;
  // metres up the road (0 at the bottom, 243 at the top)
  const yOf = (m: number) => y + h - (m / 250) * h;
  const edge = (m: number, side: number) => {
    const wob = Math.sin(m * 0.045 + side * 0.7) * w * 0.07 + Math.sin(m * 0.13 + side) * w * 0.018;
    const half = w * (0.2 + 0.05 * Math.sin(m * 0.03 + 1.3) + (side > 0 ? 0.02 : 0));
    return cx + wob + side * half;
  };
  // the risk the planner reads off the road: potholes, the market crowd, a cow, the pedestrian
  for (const [m, dx, r, col, a] of [
    [44, 0.02, 0.13, ACCENT.hot, 0.75],
    [92, -0.09, 0.1, ACCENT.warm, 0.55],
    [128, 0.1, 0.12, ACCENT.hot, 0.5],
    [176, -0.06, 0.14, ACCENT.warm, 0.6],
    [214, 0.08, 0.09, ACCENT.hot, 0.45],
  ] as [number, number, number, string, number][])
    glowPatch(g, cx + dx * w, yOf(m), r * w, col, a);
  // the road's ragged edges, and its broken centre line
  for (const side of [-1, 1]) {
    g.beginPath();
    for (let m = 0; m <= 250; m += 4) {
      const px = edge(m, side) + (rnd() - 0.5) * 3;
      if (m === 0) g.moveTo(px, yOf(m));
      else g.lineTo(px, yOf(m));
    }
    tube(g, c, 3, false);
  }
  // a distance scale up its side
  g.save();
  g.font = `400 20px ${font}`;
  g.fillStyle = "rgba(210,220,255,0.55)";
  g.strokeStyle = "rgba(210,220,255,0.35)";
  g.lineWidth = 1.5;
  for (let m = 0; m <= 250; m += 50) {
    g.beginPath();
    g.moveTo(x + 4, yOf(m));
    g.lineTo(x + 18, yOf(m));
    g.stroke();
    g.fillText(`${m}`, x + 24, yOf(m) + 7);
  }
  g.restore();
  // the lane-follower: straight up its lane, into the pedestrian at 44 m
  g.save();
  g.setLineDash([10, 9]);
  g.beginPath();
  g.moveTo(cx + w * 0.02, yOf(0));
  g.lineTo(cx + w * 0.02, yOf(41));
  tube(g, "rgba(255,255,255,0.7)", 2.5, false);
  g.restore();
  const px = cx + w * 0.02;
  const py = yOf(44);
  g.beginPath();
  g.moveTo(px - 13, py - 13);
  g.lineTo(px + 13, py + 13);
  g.moveTo(px + 13, py - 13);
  g.lineTo(px - 13, py + 13);
  tube(g, ACCENT.hot, 4);
  label(g, "44 m", px + 24, py, ACCENT.hot, 26);
  // AdaptaDrive: slowing, yielding round the pedestrian, re-planning past every patch to 243 m
  const path: [number, number][] = [
    [0, 0.0],
    [22, 0.0],
    [36, -0.08],
    [50, -0.12],
    [66, -0.05],
    [86, 0.06],
    [104, 0.04],
    [122, -0.06],
    [146, -0.04],
    [168, 0.06],
    [190, 0.07],
    [212, -0.03],
    [243, 0.0],
  ];
  g.beginPath();
  path.forEach(([m, dx], i) => {
    const qx = cx + dx * w * 1.6;
    const qy = yOf(m);
    if (i === 0) g.moveTo(qx, qy);
    else {
      const [pm, pdx] = path[i - 1];
      const mx = (pm + m) / 2;
      g.bezierCurveTo(cx + pdx * w * 1.6, yOf(mx), qx, yOf(mx), qx, qy);
    }
  });
  tube(g, ACCENT.cold, 5);
  // its head, and where it ended
  const ty = yOf(243);
  g.beginPath();
  g.moveTo(cx - 14, ty + 18);
  g.lineTo(cx, ty);
  g.lineTo(cx + 14, ty + 18);
  tube(g, ACCENT.cold, 4);
  label(g, "243 m", cx + 26, ty + 10, ACCENT.cold, 30);
}

function arm(g: G, bx: number, by: number, s: number, color: string, dashed: boolean) {
  g.save();
  if (dashed) g.setLineDash([9, 7]);
  // base, shoulder, upper arm, elbow, forearm, wrist, the two fingers
  const sh = [bx, by - s * 0.26];
  const el = [bx + s * 0.34, by - s * 0.72];
  const wr = [bx + s * 0.78, by - s * 0.58];
  g.beginPath();
  g.moveTo(bx - s * 0.24, by);
  g.lineTo(bx + s * 0.24, by);
  g.lineTo(bx + s * 0.14, by - s * 0.14);
  g.lineTo(bx - s * 0.14, by - s * 0.14);
  g.closePath();
  g.moveTo(bx, by - s * 0.14);
  g.lineTo(sh[0], sh[1]);
  tube(g, color, 4, !dashed);
  g.beginPath();
  g.moveTo(sh[0], sh[1]);
  g.lineTo(el[0], el[1]);
  g.lineTo(wr[0], wr[1]);
  tube(g, color, 7, !dashed);
  g.beginPath();
  g.moveTo(wr[0], wr[1]);
  g.lineTo(wr[0] + s * 0.12, wr[1] - s * 0.07);
  g.lineTo(wr[0] + s * 0.2, wr[1] - s * 0.02);
  g.moveTo(wr[0], wr[1]);
  g.lineTo(wr[0] + s * 0.12, wr[1] + s * 0.06);
  g.lineTo(wr[0] + s * 0.2, wr[1] + s * 0.02);
  tube(g, color, 4, !dashed);
  g.restore();
  for (const [jx, jy, r] of [
    [sh[0], sh[1], s * 0.06],
    [el[0], el[1], s * 0.05],
    [wr[0], wr[1], s * 0.04],
  ]) {
    g.beginPath();
    g.arc(jx, jy, r, 0, Math.PI * 2);
    tube(g, color, 3, !dashed);
  }
}

function twin(g: G, x: number, y: number, w: number, h: number, c: string, font: string) {
  // the floor in perspective under both
  g.save();
  g.strokeStyle = "rgba(160,190,255,0.22)";
  g.lineWidth = 1.5;
  const fy = y + h * 0.86;
  const vx = x + w / 2;
  for (let k = -6; k <= 6; k++) {
    g.beginPath();
    g.moveTo(vx + k * w * 0.02, fy - h * 0.12);
    g.lineTo(vx + k * w * 0.11, y + h);
    g.stroke();
  }
  for (let k = 0; k < 4; k++) {
    const yy = fy - h * 0.12 + ((k + 1) ** 1.6 / 7) * h * 0.26;
    g.beginPath();
    g.moveTo(x + w * 0.08, yy);
    g.lineTo(x + w * 0.92, yy);
    g.stroke();
  }
  g.restore();
  const s = Math.min(w * 0.36, h * 0.85);
  // the arm, and its twin in wireframe beside it
  arm(g, x + w * 0.16, fy, s, c, false);
  arm(g, x + w * 0.6, fy, s, ACCENT.cold, true);
  // the link between them: a stream of pulses
  g.save();
  g.setLineDash([3, 10]);
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(x + w * 0.36, y + h * 0.36);
  g.quadraticCurveTo(x + w * 0.5, y + h * 0.18, x + w * 0.64, y + h * 0.36);
  tube(g, ACCENT.white, 4, false);
  g.restore();
  // the headset that drives the twin
  const hx = x + w * 0.79;
  const hy = y + h * 0.13;
  g.beginPath();
  g.roundRect(hx - 52, hy - 22, 104, 44, 18);
  tube(g, ACCENT.hot, 3.5);
  g.beginPath();
  g.ellipse(hx - 24, hy + 2, 15, 11, 0, 0, Math.PI * 2);
  g.ellipse(hx + 24, hy + 2, 15, 11, 0, 0, Math.PI * 2);
  tube(g, ACCENT.hot, 2.5, false);
  g.beginPath();
  g.moveTo(hx, hy + 30);
  g.lineTo(x + w * 0.73, y + h * 0.4);
  g.save();
  g.setLineDash([6, 8]);
  tube(g, ACCENT.hot, 2, false);
  g.restore();
  // first place
  const mx = x + w * 0.1;
  const my = y + h * 0.14;
  g.beginPath();
  g.moveTo(mx - 16, my + 30);
  g.lineTo(mx - 28, my + 66);
  g.moveTo(mx + 16, my + 30);
  g.lineTo(mx + 28, my + 66);
  tube(g, ACCENT.warm, 5, false);
  g.beginPath();
  g.arc(mx, my, 38, 0, Math.PI * 2);
  tube(g, ACCENT.warm, 4);
  label(g, "1ST", mx, my + 2, ACCENT.warm, 28, "center");
  void font;
}

function sun(g: G, x: number, y: number, w: number, h: number, c: string, font: string) {
  const rnd = rand(5);
  // the sun, and its light falling past the buildings
  const sx = x + w * 0.12;
  const sy = y + h * 0.16;
  glowPatch(g, sx, sy, w * 0.16, ACCENT.warm, 0.7);
  g.beginPath();
  g.arc(sx, sy, 26, 0, Math.PI * 2);
  tube(g, ACCENT.warm, 4);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    g.beginPath();
    g.moveTo(sx + Math.cos(a) * 38, sy + Math.sin(a) * 38);
    g.lineTo(sx + Math.cos(a) * 52, sy + Math.sin(a) * 52);
    tube(g, ACCENT.warm, 3, false);
  }
  // buildings behind (their outlines, lit windows), a long shadow from each
  const gy = y + h * 0.7;
  let bx = x + w * 0.3;
  while (bx < x + w * 0.98) {
    const bw = w * (0.06 + rnd() * 0.07);
    const bh = h * (0.18 + rnd() * 0.34);
    g.save();
    g.globalAlpha = 0.16;
    g.fillStyle = "#000000";
    g.beginPath();
    g.moveTo(bx, gy);
    g.lineTo(bx + bw, gy);
    g.lineTo(bx + bw + bh * 0.9, gy + h * 0.1);
    g.lineTo(bx + bh * 0.9, gy + h * 0.1);
    g.fill();
    g.restore();
    g.beginPath();
    g.rect(bx, gy - bh, bw, bh);
    tube(g, c, 2.5, false);
    g.save();
    g.fillStyle = "rgba(255,210,140,0.55)";
    for (let wy = gy - bh + 12; wy < gy - 10; wy += 16)
      for (let wx = bx + 8; wx < bx + bw - 8; wx += 14) if (rnd() < 0.35) g.fillRect(wx, wy, 6, 7);
    g.restore();
    bx += bw + w * 0.02;
  }
  // the car on the road, its roof's PV cells (lit, and in the buildings' shade)
  const cx = x + w * 0.12;
  const cy = y + h * 0.84;
  const L = w * 0.46;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx + L * 0.06, cy - L * 0.16);
  g.lineTo(cx + L * 0.3, cy - L * 0.2);
  g.lineTo(cx + L * 0.44, cy - L * 0.34);
  g.lineTo(cx + L * 0.78, cy - L * 0.34);
  g.lineTo(cx + L * 0.94, cy - L * 0.2);
  g.lineTo(cx + L, cy - L * 0.12);
  g.lineTo(cx + L, cy);
  tube(g, ACCENT.cold, 4);
  for (const wx of [0.22, 0.8]) {
    g.beginPath();
    g.arc(cx + L * wx, cy, L * 0.075, 0, Math.PI * 2);
    tube(g, ACCENT.cold, 3.5);
  }
  for (let k = 0; k < 8; k++) {
    const shade = k > 4;
    g.save();
    g.fillStyle = shade ? "rgba(90,110,180,0.35)" : ACCENT.warm;
    g.shadowColor = ACCENT.warm;
    g.shadowBlur = shade ? 0 : 10;
    g.fillRect(cx + L * (0.46 + k * 0.038), cy - L * 0.37, L * 0.03, L * 0.025);
    g.restore();
  }
  // the power the roof gives along the drive
  g.beginPath();
  for (let k = 0; k <= 60; k++) {
    const t = k / 60;
    const p = 0.55 + 0.3 * Math.sin(t * 9) * Math.exp(-((t - 0.6) ** 2) * 6) - (t > 0.62 && t < 0.78 ? 0.32 : 0);
    const px = x + w * (0.08 + t * 0.86);
    const py = y + h * (0.99 - p * 0.12);
    if (k === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  tube(g, c, 2.5, false);
  void font;
}

function map(g: G, x: number, y: number, w: number, h: number, c: string, font: string) {
  const rnd = rand(9);
  // the radar tile's speckle
  g.save();
  for (let k = 0; k < 2600; k++) {
    const a = rnd();
    g.fillStyle = `rgba(190,205,255,${0.05 + a * a * 0.3})`;
    g.fillRect(x + rnd() * w, y + rnd() * h, 2, 2);
  }
  g.restore();
  // the tiles it is cut into
  g.save();
  g.strokeStyle = "rgba(170,190,255,0.28)";
  g.lineWidth = 1.5;
  g.setLineDash([6, 6]);
  for (let k = 1; k < 3; k++) {
    g.beginPath();
    g.moveTo(x + (w * k) / 3, y);
    g.lineTo(x + (w * k) / 3, y + h);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(x, y + h / 2);
  g.lineTo(x + w, y + h / 2);
  g.stroke();
  g.restore();
  // building footprints traced over it (streets between rows), a few still being read
  const rows = 5;
  for (let r = 0; r < rows; r++) {
    let bx = x + w * 0.04 + rnd() * 20;
    const by = y + h * (0.06 + (r * 0.92) / rows);
    while (bx < x + w * 0.94) {
      const bw = 24 + rnd() * 46;
      const bh = 20 + rnd() * (h / rows - 34);
      const rot = (rnd() - 0.5) * 0.12;
      g.save();
      g.translate(bx + bw / 2, by + bh / 2);
      g.rotate(rot);
      g.beginPath();
      if (rnd() < 0.25) {
        // an L-shaped block
        g.moveTo(-bw / 2, -bh / 2);
        g.lineTo(bw / 2, -bh / 2);
        g.lineTo(bw / 2, 0);
        g.lineTo(0, 0);
        g.lineTo(0, bh / 2);
        g.lineTo(-bw / 2, bh / 2);
        g.closePath();
      } else g.rect(-bw / 2, -bh / 2, bw, bh);
      const read = bx > x + w * 0.34 && bx < x + w * 0.66 && by < y + h / 2;
      g.fillStyle = read ? "rgba(127,233,255,0.18)" : "rgba(127,233,255,0.06)";
      g.fill();
      tube(g, read ? ACCENT.cold : c, read ? 2.5 : 2, read);
      g.restore();
      bx += bw + 10 + rnd() * 18;
    }
  }
  // the tile being read: a scan line across it
  const tx = x + w / 3;
  g.beginPath();
  g.rect(tx, y, w / 3, h / 2);
  tube(g, ACCENT.cold, 2.5);
  g.beginPath();
  g.moveTo(tx, y + h * 0.31);
  g.lineTo(tx + w / 3, y + h * 0.31);
  tube(g, ACCENT.white, 2);
  void font;
}

function code(g: G, x: number, y: number, w: number, h: number, c: string, font: string) {
  const rnd = rand(3);
  // the Earth behind the ring
  const ex = x + w * 0.72;
  const ey = y + h * 0.3;
  const er = h * 0.26;
  const gr = g.createRadialGradient(ex - er * 0.3, ey - er * 0.3, er * 0.1, ex, ey, er);
  gr.addColorStop(0, "rgba(90,160,255,0.55)");
  gr.addColorStop(0.7, "rgba(40,80,200,0.3)");
  gr.addColorStop(1, "rgba(20,30,90,0.0)");
  g.fillStyle = gr;
  g.beginPath();
  g.arc(ex, ey, er, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(ex, ey, er, Math.PI * 0.75, Math.PI * 1.9);
  tube(g, ACCENT.cold, 2, false);
  // the ring's curve, towers standing along its inner rim
  const rx = x + w / 2;
  const ry = y + h * 1.55;
  const R = h * 1.2;
  g.beginPath();
  g.ellipse(rx, ry, R * 1.25, R, 0, Math.PI * 1.15, Math.PI * 1.85);
  tube(g, c, 5);
  g.beginPath();
  g.ellipse(rx, ry, R * 1.25 - 26, R - 26, 0, Math.PI * 1.18, Math.PI * 1.82);
  tube(g, c, 2.5, false);
  for (let k = 0; k < 26; k++) {
    const a = Math.PI * (1.2 + (k / 25) * 0.6);
    const px = rx + Math.cos(a) * (R * 1.25 - 4);
    const py = ry + Math.sin(a) * (R - 4);
    const th = 16 + rnd() * 52 * (1 - Math.abs(k - 12.5) / 16);
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(px, py - th);
    tube(g, rnd() < 0.3 ? ACCENT.hot : ACCENT.cold, 3, false);
  }
  // Lyra driving it, a trail behind her
  const la = Math.PI * 1.42;
  const lx = rx + Math.cos(la) * (R * 1.25 - 14);
  const ly = ry + Math.sin(la) * (R - 14);
  g.beginPath();
  g.ellipse(rx, ry, R * 1.25 - 14, R - 14, 0, Math.PI * 1.3, la);
  tube(g, ACCENT.hot, 3, false);
  glowPatch(g, lx, ly, 26, ACCENT.hot, 0.9);
  g.beginPath();
  g.arc(lx, ly, 7, 0, Math.PI * 2);
  tube(g, ACCENT.white, 4);
  void font;
}

/** draws a post's art into the box */
export function drawArt(g: G, art: PostArt, x: number, y: number, w: number, h: number, color: string, font: string) {
  FAMILY = font;
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";
  g.font = `400 20px ${font}`;
  const f = { road, twin, sun, map, code }[art];
  f(g, x, y, w, h, color, font);
  g.restore();
}
