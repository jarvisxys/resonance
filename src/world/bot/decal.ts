import * as THREE from "three/webgpu";
import { signatureBot } from "@/content/probe";
import { colors } from "@/styles/tokens";

// Lyra's callsign stencilled on the back of her cabinet (idea #12): LYRA-01 and the
// maker's mark, printed like a racing number so the pilot camera, which rides behind her,
// always reads it. The text comes from content/probe.ts; change it there.

/** Where on the body node (its own frame: the cabinet back is at z = -0.179, its box spans y -0.30..0.14), under the jack socket, and how big (m). */
export const DECAL = { y: -0.214, z: -0.1812, w: 0.27, h: 0.08 };

/** How the name behaves while Lyra ghosts (bot/ghost.ts amount: 0 solid, 0.5 hairline mesh
 *  only, 1 gone). The printed ink fades with her shell; a light copy of the name fades in
 *  over it, so it still reads on the see-through mesh against the dark street, and leaves
 *  with the mesh. */
export const DECAL_GHOST = {
  /** amounts over which the printed ink fades out */
  print: [0.05, 0.4] as const,
  /** amounts over which the light name fades in, and out again */
  glowIn: [0.08, 0.38] as const,
  glowOut: [0.62, 0.95] as const,
  /** the light name's colour and strength */
  glow: "#d9f6fb",
  glowOpacity: 0.9,
};

const W = 768;
const H = Math.round((W * DECAL.h) / DECAL.w);

function drawDecal(c: HTMLCanvasElement, ink: string, accent: string) {
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, W, H);
  // a thin frame line on the left with a ring mark (the ring city), then the name
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(H * 0.42, H * 0.5, H * 0.26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(H * 0.42, H * 0.5, H * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(H * 0.86, H * 0.16, 5, H * 0.68);
  ctx.textBaseline = "alphabetic";
  // the callsign as large as fits the plate (Syne runs wide)
  const room = W - H * 1.04 - H * 0.08;
  let size = Math.round(H * 0.5);
  ctx.font = `800 ${size}px Syne, sans-serif`;
  const wide = ctx.measureText(signatureBot.callsign).width;
  if (wide > room) size = Math.floor((size * room) / wide);
  ctx.font = `800 ${size}px Syne, sans-serif`;
  ctx.fillText(signatureBot.callsign, H * 1.04, H * 0.6);
  ctx.font = `500 ${Math.round(H * 0.15)}px "JetBrains Mono", monospace`;
  ctx.globalAlpha = 0.85;
  ctx.fillText(signatureBot.maker.toUpperCase(), H * 1.06, H * 0.84);
  // the accent: a short signal-orange bar
  ctx.globalAlpha = 1;
  ctx.fillStyle = accent;
  ctx.fillRect(H * 1.06, H * 0.12, H * 0.5, H * 0.07);
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function plate(ink: string, accent: string) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  drawDecal(canvas, ink, accent);
  const tex = new THREE.CanvasTexture(canvas);
  // the display fonts may still be loading: draw again once they are in
  Promise.all([document.fonts.load(`800 40px Syne`), document.fonts.load(`500 20px "JetBrains Mono"`)]).then(() => {
    drawDecal(canvas, ink, accent);
    tex.needsUpdate = true;
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** The decal, to add to the body node (it faces the cabinet's back, -z). */
export function makeDecal() {
  const printTex = plate(colors.graphite, colors.signalOrange);
  const glowTex = plate(DECAL_GHOST.glow, colors.signalOrange);
  const shared = {
    transparent: true,
    alphaTest: 0.02,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  };
  const print = new THREE.MeshStandardMaterial({ ...shared, map: printTex, roughness: 0.55, metalness: 0 });
  // unlit, so the name keeps its light while the shell around it is gone
  const glow = new THREE.MeshBasicMaterial({ ...shared, map: glowTex, opacity: 0, polygonOffsetFactor: -3 });
  const geo = new THREE.PlaneGeometry(DECAL.w, DECAL.h);
  const mesh = new THREE.Group();
  mesh.name = "callsign_decal";
  mesh.position.set(0, DECAL.y, DECAL.z);
  mesh.rotation.y = Math.PI;
  const printMesh = new THREE.Mesh(geo, print);
  const glowMesh = new THREE.Mesh(geo, glow);
  printMesh.renderOrder = 1;
  glowMesh.renderOrder = 2;
  glowMesh.visible = false;
  mesh.add(printMesh, glowMesh);
  let last = -1;
  return {
    mesh,
    /** follow Lyra's ghost amount (0 solid .. 1 gone) */
    fade(amount: number) {
      if (amount === last) return;
      last = amount;
      const g = DECAL_GHOST;
      print.opacity = 1 - smooth(g.print[0], g.print[1], amount);
      glow.opacity = g.glowOpacity * smooth(g.glowIn[0], g.glowIn[1], amount) * (1 - smooth(g.glowOut[0], g.glowOut[1], amount));
      printMesh.visible = print.opacity > 0.01;
      glowMesh.visible = glow.opacity > 0.01;
    },
    dispose() {
      printTex.dispose();
      glowTex.dispose();
      print.dispose();
      glow.dispose();
      geo.dispose();
    },
  };
}
