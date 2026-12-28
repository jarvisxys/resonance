// Phase 3, "the look": every number that sets the city's light and atmosphere lives here,
// so the mood can be tuned in one place. Colours are linear-ish hex picks, checked on screen.
//
//   atmosphere.ts  haze in depth + a low mist that hugs the floor (scene.fogNode)
//   ../Effects.tsx wet-floor reflections (SSR), bloom, colour grade, lens and grain
//   floor.ts       the wet street: puddles, roughness, light pools under signs

export const LOOK = {
  /** Depth haze: the far city sinks into coloured air instead of going black. */
  haze: {
    /** 1 - exp(-(d * density)^2): ~0.3 at 300 m, ~0.78 at 640 m (the far side of the ring) */
    density: 1 / 520,
    /** the haze colour drifts slowly round the ring between these two */
    colorA: "#15283d",
    colorB: "#221c40",
    /** how many colour swings per lap */
    swings: 3,
  },
  /** Ground mist: thick at the floor, gone by a few storeys up, builds up with distance. */
  mist: {
    color: "#0f2030",
    /** metres above the floor where it has thinned to 1/e */
    height: 7,
    /** metres of distance over which it builds up to full */
    distance: 160,
    amount: 0.42,
  },
  /** Screen-space reflections on the wet floor (high tier only). */
  ssr: {
    /** for the glass road (look/floor.ts FLOOR_LOOK.glass); off while that is off */
    enabled: false,
    /** render size relative to the screen */
    scale: 0.5,
    /** metres a reflection ray may travel */
    maxDistance: 140,
    /** metres of depth a hit may be behind the surface */
    thickness: 2.5,
    quality: 0.55,
    /** how strongly reflections are added over the floor */
    strength: 1.0,
    /** reflections fade out at the screen edge over this fraction */
    edgeFade: 0.18,
  },
  bloom: { strength: 0.55, radius: 0.45, threshold: 0.8 },
  /** Final grade: a cool lift in the shadows, a little lens and film. */
  grade: {
    exposure: 1.0,
    /** added to the darkest tones (keeps blacks from going dead flat) */
    lift: "#05080d",
    /** radial colour split at the screen edge, in uv units at the corners */
    aberration: 0.00035,
    grain: 0.035,
    vignette: 0.34,
  },
} as const;
