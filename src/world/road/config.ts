import type { Tier } from "../store";
import { CIRCUMFERENCE } from "../ring/geometry";

// The city's street (2027-01-02, Aditya: "replace it with some good roads that suit our futuristic
// city and its lighting", like the deck in the giant hand's Blender pictures: dark satin plates with
// thin seams and long, soft streaks of light under every sign; and "our road is of a ring not flat").
//   deck.ts    the surface: plates and seams to the ring's own measure, real scanned wear (CC0), the
//              city's light baked on it from the real buildings (road_light.py), the reflection on top
//   sheen.ts   the reflection: the buildings once more, hung upside down under the floor, each in its
//              own piece of the ring (so it follows the curve), blurred the way a satin surface blurs:
//              sharp where a thing touches the floor, longer and softer the higher it is
// Nothing else in the city changes: the floor keeps its shape and height, and what lies on it
// (the Uplink's and the portal's glow, the big screen's reflection, Lyra's shadow) stays as it was.

export type RoadStyle = "deck" | "stone";

const pick = (): RoadStyle => {
  if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
    const q = new URLSearchParams(window.location.search).get("road");
    if (q === "deck" || q === "stone") return q;
  }
  return "deck";
};

export const ROAD = {
  /** "stone": the first floor (look/floor.ts), kept to compare; dev: `?road=stone` */
  style: pick(),

  /** the plates: length along the ring and width across (m). Lengths are whole parts of the ring,
   *  four to a wall module, so the seams meet the wall's ribs and close on themselves. `lanes` are
   *  the boulevard's seams across, measured from its middle; outside it the plates go on every `walk` m */
  plate: {
    len: CIRCUMFERENCE / 400,
    lanes: [0, 4.5, 9] as const,
    walk: { len: CIRCUMFERENCE / 400, wide: 5.1 },
    /** the seam's gap, and the rounded edge either side of it (m) */
    seam: 0.018,
    edge: 0.014,
  },

  /** the surface: colour (linear), how rough, and how much one plate differs from the next */
  surface: {
    road: { color: [0.036, 0.040, 0.048], rough: 0.30 },
    walk: { color: [0.048, 0.052, 0.060], rough: 0.36 },
    seam: { color: [0.006, 0.007, 0.009], rough: 0.75 },
    vary: { color: 0.16, rough: 0.05, tilt: 0.005, shine: 0.16 },
    /** the scanned wear: its tile (m), how much it marks the colour and the reflection */
    wear: { tile: 3.35, color: 0.9, rough: 1.3 },
    /** wide, slow patches where the floor is duller (m, a whole part of the ring) */
    patch: { tile: CIRCUMFERENCE / 49, amount: 0.34 },
    /** what Lyra's own lamps and other live lights see (a sharper floor would glare under her) */
    liveRough: 0.62,
  },

  /** the baked light: strength on the floor's own colour */
  light: {
    url: "/textures/road/light.webp",
    wear: "/textures/road/wear.webp",
    gain: 2,
    /** the cyan edge lines' glow on the plates beside them: strength, reach (m) */
    edge: [0.055, 1.05] as const,
  },

  sheen: {
    enabled: true,
    /** picture size (relative to the screen), and the spread's steps per tier: toward what stands
     *  lower than the mirror image, toward what stands higher (the long side), sideways */
    tier: {
      high: { scale: 0.3, samples: 4, low: 6, high: 12, side: 4 },
      medium: { scale: 0.25, samples: 4, low: 5, high: 9, side: 4 },
      low: { scale: 0.22, samples: 1, low: 4, high: 6, side: 3 },
    } as Record<Tier, { scale: number; samples: number; low: number; high: number; side: number }>,
    /** overall strength, and the plates' mirror share seen from straight above. They are metal; and the
     *  city's signs glow at a third of their baked strength (kit.ts glowGain), which this makes up for */
    gain: 1.25,
    f0: 0.8,
    /** how soon a very bright light stops growing on the floor (0: never) */
    knee: 0.3,
    /** buildings hang under the floor within this far along the ring (m); the floor's reflection
     *  fades out between these distances from the camera (m) */
    reach: { high: 150, medium: 130, low: 100 } as Record<Tier, number>,
    fade: [110, 210] as const,
    /** Earth on the floor by the window: brightness of its day side */
    earth: 0.9,
    /** the open night above: a faint cold light so the plates never go dead black */
    sky: [0.013, 0.0175, 0.028] as const,
  },
};

export const roadDeck = () => ROAD.style === "deck";
