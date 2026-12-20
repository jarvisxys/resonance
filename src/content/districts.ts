import type { District } from "./types";

// Ring order from the concept PDF, section 05. Index 0 sits at the top of the ring map.
export const districts: District[] = [
  {
    id: "docking-hub",
    name: "Docking Hub",
    holds: "Hero, mode select",
    moment: "The ring rotates into view; name and role on a 40 m hologram.",
    layer: "ambient",
  },
  {
    id: "origin-quarters",
    name: "Origin Quarters",
    holds: "About",
    moment: "A hologram tells the story; the room reconfigures for each chapter.",
    layer: "ambient",
  },
  {
    id: "signal-core",
    name: "Signal Core",
    holds: "Research",
    moment: "Flying pods queue at a sky junction conducted by an RL agent.",
    layer: "arp",
  },
  {
    id: "foundry-bays",
    name: "Foundry Bays",
    holds: "Projects",
    moment: "Each project is a machine in its own bay that powers on as you enter.",
    layer: "ambient",
  },
  {
    id: "assembly-district",
    name: "Assembly District",
    holds: "Robotics",
    moment: "Robots built in a zero-gravity hall under sodium light.",
    layer: "drums",
  },
  {
    id: "archive-vault",
    name: "Archive Vault",
    holds: "Achievements",
    moment: "Trophies float in stasis cases; scanning one plays its story.",
    layer: "chords",
  },
  {
    id: "academy-terraces",
    name: "Academy Terraces",
    holds: "Education",
    moment: "Terraces climb the curve of the ring, joined by light bridges.",
    layer: "ambient",
  },
  {
    id: "broadcast-spire",
    name: "Broadcast Spire",
    holds: "Posts",
    moment: "Screens orbit around you; the one in front plays.",
    layer: "ambient",
  },
  {
    id: "resonance-core",
    name: "Resonance Core",
    holds: "Music + multiplayer",
    moment: "Four harmony pads, the radio, the global light show.",
    layer: "lead",
  },
  {
    id: "comms-array",
    name: "Comms Array",
    holds: "Contact",
    moment: "A message fires as a beam of light toward Earth.",
    layer: "ambient",
  },
];
