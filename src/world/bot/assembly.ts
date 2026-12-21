// How the Probe builds itself on the assembly bay (loader scene 1), bottom-up like a
// real bench build: tyre, fork, springs, cabinet, woofer, VU, knobs, hands, head, face,
// headphones, fader, antenna, bow, and last the patch cable.
//
// A part fitted onto another starts only after that one has landed.
// Each part flies in during its `window` of the 0..1 assembly progress and is home at
// the end of it. The path never passes home (so nothing sinks into the part below): it
// eases in, then rebounds a few millimetres back the way it came and settles.
// Shared by the model (moves the parts) and the scene (sparks and a clunk on each one).
//
// Frames: `from` is an offset from home in the bot frame (x forward, y up, z right;
// metres), measured in the part's parent, so a knob's `from` is relative to the body.

export type SpinAxis = "up" | "front" | "side";

export type AssemblyPart = {
  /** glTF node names moved together */
  nodes: string[];
  window: [number, number];
  from: [number, number, number];
  /** turns while flying in (rad), about `axis` of the part (default up) */
  spin?: number;
  axis?: SpinAxis;
  /** spin this child node instead of the part itself (the tyre inside its axle) */
  spinNode?: string;
  /** height of the arc it flies on (m); default scales with the distance */
  arc?: number;
  /** how far it rebounds after landing (m) */
  bounce?: number;
  /** spark / flash / camera-shake strength */
  size: "big" | "small" | "tiny";
  /** where the sparks fly from: offset from the node's origin, bot frame */
  spark?: [number, number, number];
};

export const ASSEMBLY: AssemblyPart[] = [
  // the running gear
  { nodes: ["wheel_susp"], window: [0.0, 0.11], from: [0, 1.7, 0], spin: 9, axis: "side", spinNode: "wheel", arc: 0, bounce: 0.05, size: "big", spark: [0, -0.167, 0] },
  { nodes: ["wheel_fork"], window: [0.07, 0.19], from: [-0.2, 1.5, 0.4], spin: 1.4, bounce: 0.012, size: "big" },
  { nodes: ["spring_L"], window: [0.2, 0.26], from: [0, 0.32, 0.4], spin: 7, size: "tiny" },
  { nodes: ["spring_R"], window: [0.22, 0.28], from: [0, 0.32, -0.4], spin: -7, size: "tiny" },
  // the cabinet and its fittings
  { nodes: ["body"], window: [0.23, 0.39], from: [-0.5, 2.3, 0.3], spin: -1.2, bounce: 0.014, size: "big", spark: [0, -0.26, 0] },
  { nodes: ["woofer"], window: [0.41, 0.49], from: [0.9, 0.06, 0], spin: 4, axis: "front", arc: 0.05, size: "small" },
  { nodes: ["vu_screen"], window: [0.45, 0.52], from: [0.7, 0.18, 0], arc: 0.04, size: "tiny" },
  { nodes: ["knob_L"], window: [0.48, 0.54], from: [0, 0.34, 0], spin: 10, arc: 0, size: "tiny" },
  { nodes: ["knob_R"], window: [0.5, 0.56], from: [0, 0.34, 0], spin: -10, arc: 0, size: "tiny" },
  { nodes: ["hand_L"], window: [0.5, 0.61], from: [0.3, 0.4, 1.9], spin: 3, bounce: 0.01, size: "small" },
  { nodes: ["hand_R"], window: [0.54, 0.65], from: [0.2, 0.6, -2.0], spin: -3, bounce: 0.01, size: "small" },
  // the head and everything on it
  { nodes: ["head"], window: [0.6, 0.76], from: [0, 2.5, -0.4], spin: 2.2, bounce: 0.014, size: "big" },
  { nodes: ["face_screen"], window: [0.77, 0.83], from: [0.75, 0.04, 0], arc: 0.03, size: "small" },
  { nodes: ["ear_L"], window: [0.79, 0.86], from: [0.15, 0.4, 1.2], spin: 4, size: "small" },
  { nodes: ["ear_R"], window: [0.81, 0.88], from: [0.15, 0.4, -1.2], spin: -4, size: "small" },
  { nodes: ["fader"], window: [0.85, 0.9], from: [0, 0.28, 0], arc: 0, size: "tiny" },
  { nodes: ["antenna"], window: [0.86, 0.93], from: [-0.3, 1.3, 0.5], spin: 5, size: "small" },
  { nodes: ["bow"], window: [0.9, 0.955], from: [0.5, 1.1, -0.5], spin: -5, size: "tiny" },
];

/** The patch cable plugs in last. */
export const CABLE_AT = 0.97;

/** The rebound after landing lasts this much of the assembly progress. */
export const BOUNCE_W = 0.035;
/** Default arc height per metre flown. */
export const ARC_PER_M = 0.12;
/** Default rebound (m). */
export const BOUNCE = 0.006;

/**
 * How far along `from` a part is at assembly progress `asm`: 1 = where it starts, 0 = home.
 * Eases in without overshoot, then a small damped rebound back along `from` after landing.
 * `along` is the fraction of `from`; `lift` is the arc height in metres.
 */
export function partOffset(part: AssemblyPart, asm: number): { along: number; lift: number } {
  const [w0, w1] = part.window;
  const dist = Math.hypot(...part.from);
  const arc = part.arc ?? ARC_PER_M * dist;
  if (asm < w1) {
    const u = Math.max(0, (asm - w0) / (w1 - w0));
    // drifts in out of the dark, then is pulled home fast: it arrives with speed and
    // stops dead (a clunk, not a float), and the rebound below carries that impact
    const k = Math.cos((u * Math.PI) / 2);
    return { along: k, lift: Math.sin(u * Math.PI) * arc * k };
  }
  const q = (asm - w1) / BOUNCE_W;
  if (q >= 1 || dist < 1e-6) return { along: 0, lift: 0 };
  const rebound = (part.bounce ?? BOUNCE) * Math.sin(q * Math.PI) * (1 - q);
  return { along: rebound / dist, lift: 0 };
}
