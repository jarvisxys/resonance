import * as THREE from "three/webgpu";
import {
  atan,
  dFdx,
  dFdy,
  exp,
  float,
  floor,
  fract,
  hash,
  mix,
  normalView,
  positionLocal,
  positionView,
  positionWorld,
  sin,
  smoothstep,
  step,
  texture,
  time,
  triplanarTexture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { cityEnv } from "../bot/BotModel";
import { frameAt } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { PORTAL } from "./config";
import { portalFlash, portalFront, portalGlow, portalPower, portalRing, portalSurge, portalWave } from "./state";

// Builds the portal tower from its model (config.ts). Materials come from the model's names and
// are swapped for the site's own: stone, steel, amber paint and paving get tiling Poly Haven
// textures mapped triplanar (the model has no UVs), with a bump from the texture, and a baked-style
// light of their own (the city's buildings are lit the same way): the gate's cyan spill, the
// crystal's glow at the top, the signs' magenta on the ground near them, a faint bounce from the
// street. The veins glow with light climbing toward the crystal; the cables' stripes carry pulses
// into the gate. At rest it all stays low, the tower dark against the city with only its signs
// bright. The summon (state.ts) brings it up: energy pours down from the crystal as a front, lit
// above it with a bright band riding it (POWER at full where it has reached), the ring's lamps
// light from the top down, the cables surge, a strike flashes the crystal and the crown, and the
// open portal throws its own flickering light over the stone, the steps and the landing.

type Look = keyof typeof PORTAL.surfaces;
type Maps = Record<"rock" | "plate" | "paving", THREE.Texture>;
type F = THREE.Node<"float">;

const col = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/** a bump from any height value, by its screen-space slopes (no UVs needed) */
export function bump(height: F, strength: number | F) {
  const sx = dFdx(positionView).normalize();
  const sy = dFdy(positionView).normalize();
  const n = normalView;
  const r1 = sy.cross(n);
  const r2 = n.cross(sx);
  const det = sx.dot(r1);
  const grad = det.sign().mul(r1.mul(dFdx(height)).add(r2.mul(dFdy(height)))).mul(strength);
  return det.abs().mul(n).sub(grad).normalize();
}

/** the baked-style light: how far the gate's spill reaches (m), its strength; the crown's; the
 *  signs' spill radius and strength; the street's bounce; the stone's own faint glow */
const LIGHT = { gateReach: 18, signReach: 10, sign: 0.9, bounce: 0.16 };
/** each light at rest (portalPower 0) and summoned (1): the gate's spill, the crown's, the stone's
 *  own glow; the gate's lamps and light lines; the veins and their climbing waves; the crystal's
 *  core and body; the cables' stripes and their pulses */
const POWER = {
  gate: [0.22, 1.8],
  crown: [0.25, 0.9],
  self: [0.025, 0.08],
  glow: [0.55, 1.7],
  vein: [0.25, 1.0],
  climb: [0.35, 1.6],
  core: [0.7, 2.6],
  crystal: [0.12, 0.6],
  cable: [0.1, 0.5],
  pulse: [0.5, 2.4],
} as const;
/** the summon: the band riding the energy front (m wide, brightness on the veins and the stone);
 *  a strike's flash on the crystal and the crown; the open portal's light (reach m, strength) */
const SUMMON_LIGHT = { band: 6, bandVein: 9, bandStone: 1.4, flashCore: 7, flashCrown: 1.6, portalReach: 24, portal: 0.9 };
/** how lit a point is: 0 at rest, 1 where the summon's energy has reached (above the front) */
const energyAt = (h: F) => portalPower.mul(smoothstep(portalFront.sub(3), portalFront.add(3), h));
/** the band of light riding the front */
const bandAt = (h: F) => exp(h.sub(portalFront).div(SUMMON_LIGHT.band).pow(2).negate()).mul(portalWave);
const lv = (k: keyof typeof POWER, e: F) => mix(float(POWER[k][0]), float(POWER[k][1]), e);

export class PortalBuild {
  readonly group = new THREE.Group();
  private keep: { dispose(): void }[] = [];
  /** world -> the tower's own frame (the model's, glTF: x along, y up, z = -toward the boulevard) */
  private toModel = uniform(new THREE.Matrix4());
  private lit!: THREE.Node<"vec3">;
  /** this fragment in the model's frame, and the summon's energy there */
  private pm!: THREE.Node<"vec3">;
  private e!: F;

  constructor(scene: THREE.Object3D, maps: THREE.Texture[], private still: boolean) {
    const [rock, plate, paving] = maps;
    for (const m of maps) {
      m.wrapS = m.wrapT = THREE.RepeatWrapping;
      m.colorSpace = THREE.SRGBColorSpace;
      m.anisotropy = 8;
      m.needsUpdate = true;
    }
    const tex: Maps = { rock, plate, paving };
    frameAt(districtCenter(PORTAL.district) + PORTAL.ds, PORTAL.z, 0, this.group.matrix);
    this.group.matrixAutoUpdate = false;
    this.toModel.value.copy(this.group.matrix).invert();
    // (heights count from the floor either way, so its copy under the street is lit as it is: road/sheen.ts)
    const pm = this.toModel.mul(vec4(positionWorld, 1)).xyz;
    this.pm = vec3(pm.x, pm.y.abs(), pm.z) as unknown as THREE.Node<"vec3">;
    this.e = energyAt(this.pm.y);
    this.lit = this.light();
    const model = scene.clone(true);
    const cache = new Map<string, THREE.Material>();
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
        const name = m.name.replace(/\.\d+$/, "");
        let out = cache.get(name);
        if (!out) {
          out = this.material(name, tex);
          cache.set(name, out);
        }
        return out;
      });
      mesh.material = mats.length === 1 ? mats[0] : mats;
    });
    this.group.add(model);
    this.group.updateMatrixWorld(true);
  }

  private k<X extends { dispose(): void }>(x: X) {
    this.keep.push(x);
    return x;
  }

  /** the light falling on a point, from the tower's own lamps (see LIGHT) */
  private light() {
    const C = PORTAL.colors;
    const G = PORTAL.gate;
    const p = this.pm;
    const e = this.e;
    const S = SUMMON_LIGHT;
    const toGate = p.sub(vec3(0, G.h, -G.y)).length();
    const gate = smoothstep(LIGHT.gateReach, 0, toGate).pow(2).mul(lv("gate", e));
    const crownAt = smoothstep(PORTAL.top - 24, PORTAL.top + 8, p.y);
    const crown = crownAt.mul(lv("crown", e).add(portalFlash.mul(S.flashCrown)));
    // the open portal's light, flickering (portalGlow carries the flicker), violet-blue
    const portal = smoothstep(S.portalReach, 0, toGate).pow(1.6).mul(portalGlow).mul(S.portal);
    const toSign = vec2(p.x.abs().sub(PORTAL.signs.x), p.z.add(PORTAL.signs.y)).length();
    const sign = smoothstep(LIGHT.signReach, 0, toSign).pow(1.5).mul(smoothstep(14, 0, p.y)).mul(LIGHT.sign);
    const bounce = exp(p.y.mul(-0.1)).mul(LIGHT.bounce);
    // the gate's lights are near white (amber stays amber under them); the crystal and the
    // stone's own glow are the veins' cyan
    return col(C.glow)
      .mul(gate)
      .add(col(C.vein).mul(crown.add(lv("self", e)).add(bandAt(p.y).mul(S.bandStone))))
      .add(vec3(0.42, 0.55, 1.0).mul(portal))
      .add(vec3(0.6, 0.7, 0.9).mul(bounce))
      .add(col(C.sign).mul(sign));
  }

  /** a textured surface: colour, roughness (the map's alpha) and bump, all mapped triplanar */
  private surface(look: Look, map: THREE.Texture, metal: number, rough: number) {
    const L = PORTAL.surfaces[look];
    const t = triplanarTexture(texture(map), null, null, float(1 / L.tile));
    const lum = t.rgb.dot(vec3(0.299, 0.587, 0.114));
    const m = this.k(new THREE.MeshStandardNodeMaterial({ envMap: cityEnv(), envMapIntensity: look === "steel" ? 1.1 : 0.6 }));
    const albedo = mix(vec3(lum), t.rgb, L.sat).mul(L.gain).mul(vec3(L.tint[0], L.tint[1], L.tint[2]));
    m.colorNode = albedo;
    m.emissiveNode = albedo.mul(this.lit);
    m.roughnessNode = t.a.mul(rough).add(0.08);
    m.metalnessNode = float(metal);
    m.normalNode = bump(lum, L.bump);
    return m;
  }

  private material(name: string, tex: Maps): THREE.Material {
    const C = PORTAL.colors;
    const t = this.still ? float(0) : time;
    const h = positionLocal.y;
    switch (name) {
      case "stone":
        return this.surface("stone", tex.rock, 0, 0.85);
      case "steel":
        return this.surface("steel", tex.plate, 0.85, 0.9);
      case "paint":
        return this.surface("paint", tex.plate, 0.35, 0.75);
      case "paving":
        return this.surface("paving", tex.paving, 0, 1);
      case "crystal":
      case "crystal_m": {
        const hex = name === "crystal" ? C.crystal : C.crystalM;
        const c = this.k(
          new THREE.MeshStandardNodeMaterial({
            color: hex,
            metalness: 0.1,
            roughness: 0.05,
            transparent: true,
            opacity: name === "crystal" ? 0.55 : 0.62,
            depthWrite: false,
            envMap: cityEnv(),
            envMapIntensity: 2,
          }),
        );
        c.emissiveNode = col(hex).mul(lv("crystal", this.e).add(portalFlash.mul(1.5)));
        return c;
      }
      case "sign_panel":
        return this.k(new THREE.MeshStandardMaterial({ color: "#05070b", metalness: 0.3, roughness: 0.15, envMap: cityEnv(), envMapIntensity: 1 }));
      case "cable": {
        const c = this.k(new THREE.MeshStandardNodeMaterial({ color: "#161a21", metalness: 0.25, roughness: 0.36, envMap: cityEnv(), envMapIntensity: 0.9 }));
        c.emissiveNode = col("#161a21").mul(this.lit).mul(2.5);
        return c;
      }
    }
    // lights: both sides drawn (some are single faces: the cracks' glow, the pod's triangle)
    const m = this.k(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }));
    switch (name) {
      case "vein": {
        // energy in the cracks, waves of it climbing toward the crystal
        const climb = smoothstep(0.82, 1, fract(h.div(PORTAL.top).mul(2.2).sub(t.mul(0.22))));
        const e = this.e;
        m.colorNode = col(C.vein).mul(
          lv("vein", e)
            .add(climb.mul(lv("climb", e)))
            .add(sin(t.mul(0.7)).mul(0.06))
            .add(bandAt(this.pm.y).mul(SUMMON_LIGHT.bandVein)),
        );
        break;
      }
      case "crystal_core":
        m.colorNode = col(C.crystalCore).mul(lv("core", this.e).add(sin(t.mul(1.3)).mul(0.25)).add(portalFlash.mul(SUMMON_LIGHT.flashCore)));
        break;
      case "cable_glow": {
        // pulses running along each cable into the gate (u: metres from the gate's end)
        const pulse = smoothstep(0.75, 1, fract(uv().x.mul(0.35).add(t.mul(0.9))));
        // and when the summon surges, fast hard pulses racing in
        const surge = smoothstep(0.7, 1, fract(uv().x.mul(0.6).add(t.mul(4.2)))).mul(portalSurge).mul(4);
        m.colorNode = col(C.vein).mul(lv("cable", this.e).add(pulse.mul(lv("pulse", this.e))).add(surge).add(portalSurge.mul(0.4)));
        break;
      }
      case "sign": {
        // neon, with the odd flicker
        const flick = float(1).sub(step(0.975, hash(floor(t.mul(14)))).mul(0.45));
        m.colorNode = col(C.sign).mul(2).mul(flick);
        break;
      }
      case "sign_c":
        m.colorNode = col(C.signC).mul(1.6);
        break;
      default: {
        // glow: the gate's lights, the light lines on the steps, collars and crystal cradle. The
        // ring's own lamps wait for the summon's ignition, lighting from its top down both sides
        const G = PORTAL.gate;
        const p = this.pm;
        const rx = p.x;
        const ry = p.y.sub(G.h);
        const onRing = smoothstep(G.r - 0.6, G.r - 0.2, vec2(rx, ry).length())
          .mul(float(1).sub(smoothstep(G.R + 0.8, G.R + 1.4, vec2(rx, ry).length())))
          .mul(float(1).sub(smoothstep(2.2, 3, p.z.add(G.y).abs())));
        const down = atan(rx.abs(), ry).div(Math.PI); // 0 at the top .. 1 at the bottom
        const lamp = smoothstep(down.sub(0.04), down, portalRing);
        const lvl = mix(lv("glow", this.e), mix(float(POWER.glow[0]), float(POWER.glow[1] * 1.25), lamp), onRing);
        m.colorNode = col(C.glow).mul(lvl.add(sin(t.mul(2).add(h.mul(0.3))).mul(0.08)).add(bandAt(this.pm.y).mul(2)));
      }
    }
    return m;
  }

  dispose() {
    this.keep.forEach((d) => d.dispose());
  }
}
