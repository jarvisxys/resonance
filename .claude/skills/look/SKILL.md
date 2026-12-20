---
name: look
description: Screenshot RESONANCE with Playwright ("/" desktop, mobile, forced WebGL2, reduced motion, and "/lite") and critique it against the project's visual rules and avoid-list. Use after any visual change, before showing work to the user, or when asked to "look", "screenshot" or "check how it looks".
---

# /look

Every visual iteration gets looked at and critiqued **before** it is shown to the user.
The concept is in `docs/RESONANCE_portfolio_concept.pdf` (local only, not in git). It is a starting
point, not a rulebook: the user wants whatever looks best, so the palette and details may grow.
The avoid-list and the non-negotiables (5-second rule, /lite, fallbacks, performance) still hold.

## 1. Capture

```
npm run look                # all shots
npm run look -- --only lite # or: world
```

The script reuses a running dev server on :3000 or starts and stops its own.
It writes PNGs and `report.json` to `.look/<timestamp>/` (gitignored) and prints the report.

Then **Read every PNG** in that folder. Do not critique from the report alone.

## 2. Hard checks (from report.json)

Fail the iteration if any of these is false:

- [ ] `nameVisibleMs` < 5000 on every shot: name, role and a contact route within 5 seconds.
- [ ] `hasContactLink` and `hasLiteLink` true on "/" shots: /lite always one click away.
- [ ] `backend` is `webgpu` or `webgl2` on world shots, never `failed` or `starting`. `world-webgl2` must report `webgl2`.
      (Headless Chromium often has no WebGPU adapter, so `webgl2` on the plain shots is expected there; say so.)
- [ ] `loadedFonts` contains Syne, Instrument Sans and JetBrains Mono (next/font may suffix the names).
- [ ] `horizontalOverflow` false on every shot.
- [ ] `consoleErrors` empty, apart from the known three.js "WebGPU is not available, running under WebGL2" warning.
- [ ] `world-reduced-motion` renders the same scene without errors.

**Performance** is not measured by `/look`: headless Chromium's frame clock is irregular (even
`about:blank` runs ~48 fps), so its timings are meaningless. Use `npm run perf`, which opens a
headed window, drives the Probe and reports fps / p50 / p95 per DPR and tier. Target: p50 ≤ 16.7 ms
on the auto tier.

The world shots include `world-pilot` (takes control, flies forward 2.5 s). In dev builds the Probe
state is on `window.__probe` for scripted checks (position, heading, speed).

## 3. Token and avoid-list sweep (source)

Use Grep over `src/`:

- Hex colours outside `src/styles/tokens.ts`: `#[0-9a-fA-F]{3,8}\b`. New colours are welcome, but add them to `tokens.ts` with a name and a use; no stray hex values in components. Tints of tokens are fine (`rgb(23 24 28 / x)` = graphite).
- `backdrop-filter`: frosted glass. Allowed only on a single deliberate element, never as a card style.
- `linear-gradient|radial-gradient`: check none is purple-to-blue.
- Emoji in UI strings: `[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]`.
- Copy: `passionate|enthusiast|crafting|journey|innovative|cutting-edge|seamless`.

## 4. Visual critique (from the screenshots)

Judge each image against these rules, and be blunt. Judge by what looks best; if breaking a PDF rule would clearly look better, propose it.

**Palette (core six from the PDF, extendable in tokens.ts)**: Ceramic #EEEAE3 architecture and daylight UI · Graphite #17181C night, text, structure ·
Signal Orange #FF5A1F is *the one accent* (interaction, focus, Resonance Core), so count the orange things: more than ~3 focal uses per view is too many ·
Ion Cyan #6FE3F2 holograms, aurora, night light · Garden #5F8F63 terraces and planting · Haze Lilac #B9B4D6 fog, shadow tint, distance.
Added colours must each have a clear job and must not dilute Signal Orange as the single accent.

**Type**: Syne for display only (names, district titles). Instrument Sans for UI and body. JetBrains Mono for HUD labels and data. No other faces, and no Syne body text.

**Mood**: bright, optimistic future. White ceramic, warm sun, glass, gardens by day. Graphite, orange strips and cyan aurora by night. *Not* dark neon cyberpunk.

**UI**: thin-line HUD. Prefer labels projected into the world over floating panels.

**Light** (from phase 3 on): baked light on static architecture, sun shafts through the shutters, height fog softening the far side, bloom only on emissive surfaces.

**Avoid-list, each an automatic fail if present**: purple-blue gradients · frosted-glass cards everywhere · star-field backdrops · wall-to-wall neon · emoji in UI · generic "passionate developer" copy.

**Does it look AI-built?** Watch for: centred hero with gradient text, everything in rounded cards, evenly spaced icon grids, glow on everything, default drop shadows, lorem-style filler, symmetric layouts with no point of view. Name the specific element and the fix.

## 5. Report

Write the critique as:

1. **Verdict**: ship / fix first.
2. **Hard checks**: pass/fail list, with numbers.
3. **What works**: at most 3 points.
4. **Problems**: ranked, each with the screenshot name, what is wrong, which rule it breaks, and the concrete fix.

Fix what you can, run `/look` again, and only then show the user the final screenshots (give absolute paths).
