// Design tokens from RESONANCE_portfolio_concept.pdf, section 10.
// Single source of truth: CSS reads these as custom properties (see app/layout.tsx),
// three.js imports them directly.

export const colors = {
  /** Architecture, daylight UI */
  ceramic: "#EEEAE3",
  /** Night, text, structure */
  graphite: "#17181C",
  /** The one accent: interaction, focus, Resonance Core */
  signalOrange: "#FF5A1F",
  /** Holograms, aurora, night light */
  ionCyan: "#6FE3F2",
  /** Terraces and planting */
  garden: "#5F8F63",
  /** Fog, shadow tint, distance */
  hazeLilac: "#B9B4D6",
} as const;

export type ColorToken = keyof typeof colors;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `--c-ceramic`, `--c-signal-orange`, ... for inline style on <html>. */
export const colorCssVars = Object.fromEntries(
  Object.entries(colors).map(([k, v]) => [`--c-${kebab(k)}`, v]),
) as Record<string, string>;
