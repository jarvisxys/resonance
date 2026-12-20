import type { Track } from "./types";

// PLACEHOLDER: real tracks arrive in the music phase (4 stems + ambient bed each,
// same BPM and key per track). Until then the world uses Tone.js loops.
export const tracks: Track[] = [
  { title: "Placeholder loop", bpm: 96, key: "D minor", timeOfDay: "dusk" },
];

export const musicCredit = "Music by Aditya Singh";
