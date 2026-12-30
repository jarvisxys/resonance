// The projects' big screen (Foundry Bays, district 3): one thin screen standing on the ground (no
// legs, no collider: Lyra drives through it, pass.ts) at the boulevard's edge
// on the window side, between the robot test yard (kit Va) and the robot clinic (Qa, the REPAIR
// shop), centred in the gap between them. Tune here; the screen is code-built (monitor.ts).
//
// History: the Foundry Press (a Blender forge-press frame with three bays, kit Fb) and a
// floating neon glass pane were built and compared first; Aditya chose this screen (2026-12-30).
// Their code and web exports are archived in D:\RESONANCE_assets\work\archive\foundry_press_web,
// the press's Blender source in D:\RESONANCE_assets\blender (building_f_press.py, press_scene.py).

export const FOUNDRY = {
  district: 3,
  /** the screen wakes (clips load and play) when the camera is this near (m) */
  awake: 220,
  /** while nobody is viewing, the next project comes up every this many seconds */
  attractEvery: 11,
  /** the wipe from one project to the next (s) */
  transition: 0.9,
  screen: {
    /** its centre on the ring from the district's centre, and its plane across: mid-gap between
     *  Va's fence (ends at ds -3.8) and Qa (starts at 30.75), set back from the boulevard (edge
     *  line at z -9) so its floor reflection stays off the road. Its front faces the boulevard. */
    ds: 13.5,
    z: -26,
    /** the picture (16:9) and how high its bottom edge stands: the casing sits on the ground
     *  (the ring's floor curves up along it, ~0.27 m higher at its ends, so its middle stands
     *  a hand off the floor and its ends meet it) */
    w: 26,
    h: 14.625,
    lift: 0.3,
    /** the thin casing round the picture (the picture shows on both faces) */
    bezel: 0.12,
    depth: 0.14,
    gain: 1.2,
    /** CRT: lines across the picture, colour fringes (share of the width), the glass's bulge */
    scanlines: 260,
    fringe: 0.0022,
    curve: 0.035,
    grain: 0.045,
    /** a soft bright band rolling down the picture every this many seconds */
    rollEvery: 7,
    /** the floor on each side: the picture's mirror image (blur, gain; it fades out by reach,
     *  m, and its ends soften by `soften` picture widths a metre), only where the city's mirror
     *  floor is off (look/mirror.ts), and the light the screen throws on the floor as a big area
     *  light, round past both ends too (light: the floor's share of it). The floor patch reaches
     *  this deep and this far past the ends (m); lift keeps it just above the street. */
    floor: { gain: 0.95, blur: 0.012, reach: 15, soften: 0.006, light: 0.7, depth: 26, past: 16, lift: 0.03 },
    /** the light it throws round itself (picture-coloured) */
    halo: 0.3,
    /** the casing's edge light: the picture's own colour, this bright */
    rim: 2.2,
    /** the viewfinder corners, the tag and the progress bar in the picture */
    accent: "#57e8ff",
    /** where its prompt shows: along the ring from its centre, and across (district z) */
    zone: { ds: 17, z: [-44, 5] as [number, number] },
    /** Lyra driving through it (pass.ts): her outline drawn on the picture while she is inside
     *  it. inside / reach: fully shown within this far of the screen's plane, gone by reach (m);
     *  size / res: the silhouette mask's square (m) and pixels; lift: her middle above her origin
     *  (m); edge / glow: the line's and its soft glow's brightness */
    pass: { inside: 0.45, reach: 1.3, size: 2.4, res: 256, lift: 0.3, edge: 2.6, glow: 0.7 },
  },
  focus: {
    /** viewing it: the share of the view's width the screen fills (landscape) */
    fill: 0.6,
    /** landscape: the screen sits left of centre by this share of the half-width, the card on the right */
    shift: 0.2,
  },
};
