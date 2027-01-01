import * as THREE from "three/webgpu";
import { Fn, clamp, dot, float, log2, mat3, max, min, mix, pow, select, uniform, vec3 } from "three/tsl";
import { LOOK } from "./look";

// The film the city is developed on: how a neon tube and an unlit wall, thousands of times apart, both
// fit on a screen. Everything is drawn in real light levels; this is the last step before the screen.
//
//   neutral  the first look (Khronos PBR Neutral): made for product pictures in bright rooms. It takes a
//            little off every colour, which a night city feels: a dark wall comes out three times darker
//   open     the same, without taking that little off: the darks keep their light, colours stay as they are
//   blender  close to the look the buildings are made and shown in (AgX): darks stay readable, and a
//            bright light melts to white in its middle like in a photograph. With more colour than
//            Blender's own, and every light keeps its hue (on plain AgX orange neon turns amber)
//
// `?film=` picks one to compare. Only the city is developed on it; the loader and the social world keep
// the first look, which they were made with.

type V3 = THREE.Node<"vec3">;
type F = THREE.Node<"float">;
export type FilmName = "neutral" | "open" | "blender";

export const FILM = {
  /** what visitors get */
  name: "neutral" as FilmName,
  /** brightness, and for `blender` how hard it is around mid grey (Blender's medium high contrast is
   *  1.2), how colourful, and how much of a light's own hue it keeps (0 plain AgX, 1 all of it) */
  open: { exposure: 1 },
  blender: { exposure: 1.25, contrast: 1.25, saturation: 1.35, hue: 0.75 },
  /** with `blender`, the air round a lamp glows wider and softer too, as in the Blender stage's haze
   *  (the first look keeps LOOK.bloom) */
  glow: { strength: 0.62, radius: 0.72 },
};

/** the strengths, adjustable while the page runs (`?film=trial`, window.__film): style 0 neutral, 1 open, 2 blender */
export const filmLive = {
  style: uniform(0),
  exposure: uniform(1),
  contrast: uniform(FILM.blender.contrast),
  saturation: uniform(FILM.blender.saturation),
  hue: uniform(FILM.blender.hue),
};

/** the weakest and the strongest of a colour's three channels */
const least = (c: V3) => min(c.x, min(c.y, c.z));
const most = (c: V3) => max(c.x, max(c.y, c.z));

/** bright colours bend toward white instead of clipping (the upper half of Khronos PBR Neutral) */
const shoulder = (c: V3): V3 => {
  const start = 0.76;
  const d = 1 - start;
  const peak = most(c);
  const bent = float(1).sub(float(d * d).div(peak.add(d - start)));
  const pale = float(1).sub(float(1).div(peak.sub(bent).mul(0.15).add(1)));
  return select(peak.lessThan(start), c, mix(c.mul(bent.div(peak.max(1e-6))), vec3(bent), pale)) as unknown as V3;
};

const neutral = (c: V3): V3 => {
  const x = least(c);
  return shoulder(c.sub(select(x.lessThan(0.08), x.sub(x.mul(x).mul(6.25)), float(0.04))) as unknown as V3);
};

// AgX (Troy Sobotka; the numbers as three.js and Blender carry them)
const TO_2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.088), vec3(0.0433, 0.0113, 0.8956));
const FROM_2020 = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
const INSET = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
const OUTSET = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
const STOPS = { from: -12.47393, to: 4.026069 };
const MID = Math.log2(0.18);

const agx = (c: V3, contrast: F, saturation: F, hue: F): V3 => {
  // in stops of light, pulled apart around mid grey
  const stops = log2(max(INSET.mul(TO_2020.mul(c)), vec3(1e-10)) as unknown as V3);
  const x = clamp(stops.sub(MID).mul(contrast).add(MID).sub(STOPS.from).div(STOPS.to - STOPS.from), 0, 1).toVar();
  const x2 = x.mul(x).toVar();
  const x4 = x2.mul(x2).toVar();
  const curve = x4.mul(x2).mul(15.5).sub(x4.mul(x).mul(40.14)).add(x4.mul(31.96)).sub(x2.mul(x).mul(6.868)).add(x2.mul(0.4298)).add(x.mul(0.1191)).sub(0.00232);
  const out = (clamp(FROM_2020.mul(pow(max(OUTSET.mul(curve as unknown as V3), vec3(0)), vec3(2.2))), 0, 1) as unknown as V3).toVar() as unknown as V3;
  // the middle channel back where the light had it, between the strongest and the weakest: its hue
  const own = c.sub(least(c)).div(most(c).sub(least(c)).max(1e-5));
  const kept = mix(out, own.mul(most(out).sub(least(out))).add(least(out)), hue) as unknown as V3;
  const grey = dot(kept, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(grey), kept, saturation), vec3(0)) as unknown as V3;
};

/** the film to use: `?film=`, or what visitors get */
function chosen(): FilmName | "trial" {
  const q = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("film");
  return (["neutral", "open", "blender", "trial"] as const).find((n) => n === q) ?? FILM.name;
}

/** the glow round the city's lights that goes with the film */
export const filmGlow = () => (chosen() === "blender" ? FILM.glow : LOOK.bloom);

/** teaches the renderer the film asked for; returns the tone mapping to develop the city with */
export function installFilm(gl: THREE.WebGPURenderer): THREE.ToneMapping {
  const name = chosen();
  if (name === "neutral") return THREE.NeutralToneMapping;
  const styles = {
    open: (c: V3) => shoulder(c.mul(FILM.open.exposure) as unknown as V3),
    blender: (c: V3) => agx(c.mul(FILM.blender.exposure) as unknown as V3, float(FILM.blender.contrast), float(FILM.blender.saturation), float(FILM.blender.hue)),
    // all of them, to switch while the page runs
    trial: (c: V3) => {
      const k = c.mul(filmLive.exposure) as unknown as V3;
      const s = filmLive.style;
      return select(s.lessThan(0.5), neutral(k), select(s.lessThan(1.5), shoulder(k), agx(k, filmLive.contrast as unknown as F, filmLive.saturation as unknown as F, filmLive.hue as unknown as F))) as unknown as V3;
    },
  };
  if (!gl.library.getToneMappingFunction(THREE.CustomToneMapping)) {
    const develop = Fn(([color, exposure]: [V3, F]) => styles[name](color.mul(exposure) as unknown as V3).clamp(0, 1));
    gl.library.addToneMapping(develop as never, THREE.CustomToneMapping);
  }
  if (process.env.NODE_ENV !== "production") Object.assign(window, { __film: filmLive });
  return THREE.CustomToneMapping;
}

/** draws straight to the screen on that film (for a tier that runs without the passes, see Effects.tsx) */
export function onFilm(gl: THREE.WebGPURenderer, film: THREE.ToneMapping, draw: () => void) {
  const was = gl.toneMapping;
  gl.toneMapping = film;
  draw();
  gl.toneMapping = was;
}
