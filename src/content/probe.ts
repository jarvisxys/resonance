// The signature bot (idea #12). Change the name here and it changes everywhere:
// loader captions, the greeting on its face screen, the studio.
// PLACEHOLDER story: Aditya may rewrite it; it will be told at Origin Quarters.

export const signatureBot = {
  name: "Lyra",
  /** Callsign, as stencilled on her shell and shown on screens. */
  callsign: "LYRA-01",
  /** Maker's mark. */
  maker: "Built by Aditya Singh",
  /** Why the name: Lyra is the constellation of the lyre, the first instrument placed among the stars. */
  meaning: "Named after Lyra, the lyre among the stars",
  story: [
    "Lyra was put together from spare audio gear on a night shift in the Assembly District.",
    "Aditya gave her a speaker for a heart, a screen for a face and one job: listen to the ring and help it play its song.",
    "She has been rolling around RESONANCE ever since, the first to greet everyone who docks.",
  ],
} as const;
