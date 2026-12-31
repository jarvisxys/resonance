// A colour laid over the whole picture, above the canvas and under the HUD (hud/Veil.tsx draws
// it): the dive into the portal whites out into its light and the picture comes back out of it.
// In the page rather than the render pipeline, so every tier (the low tier draws without post)
// shows it the same. Whoever sets it sets it every frame it runs, and 0 when done.

export const screenVeil = { el: null as HTMLDivElement | null, level: 0, color: "#ffffff" };

/** never quite opaque: with the canvas fully covered the browser stops presenting it, and bringing
 *  it back stalls ~0.7 s (measured on the portal flight's way out) */
const MOST = 0.985;

/** 0 none .. 1 the colour alone (all but: MOST) */
export function setVeil(level: number, color = screenVeil.color) {
  const v = screenVeil;
  const l = Math.max(0, Math.min(MOST, level));
  if (Math.abs(l - v.level) < 0.002 && color === v.color) return;
  v.level = l;
  v.color = color;
  paint();
}

/** puts the current veil on the element (also when it mounts) */
export function paint() {
  const { el, level, color } = screenVeil;
  if (!el) return;
  el.style.opacity = level.toFixed(3);
  el.style.background = color;
  el.style.visibility = level > 0.002 ? "visible" : "hidden";
}
