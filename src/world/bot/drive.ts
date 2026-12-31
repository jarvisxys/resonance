// What the Probe's body and face react to. The world fills it from physics; the
// studio fills it from buttons. Plain data, no three.js, so physics can import it.

export const EXPRESSIONS = [
  "neutral",
  "happy",
  "love",
  "star",
  "surprised",
  "curious",
  "wink",
  "focus",
  "sad",
  "squeeze",
  "dizzy",
  "sleepy",
  "sleep",
  "off",
] as const;
export type Expression = (typeof EXPRESSIONS)[number];

export type BotEvent =
  | "wake" // power on: the face boots up
  | "greet" // love eyes and a wave
  | "wave"
  | "hop"
  | "land"
  | "hardLand"
  | "bump"
  | "boost"
  | "spin";

/** What the face screen can show instead of the eyes (see face.ts). */
export const SCREEN_PROGRAMS = [
  "wave", // voice / hum: a live oscilloscope trace
  "eq", // spectrum bars dancing to the music
  "heart",
  "note",
  "alert",
  "question",
  "arrow",
  "battery",
  "loading",
  "ticker", // dot-matrix text
] as const;
export type ScreenProgram = (typeof SCREEN_PROGRAMS)[number];
export type ScreenCue = {
  /** "off" clears the screen back to the eyes */
  program: ScreenProgram | "off";
  dur?: number;
  text?: string;
  /** cut in now, dropping the queue */
  now?: boolean;
};

/**
 * A hand target set by a scene (loader choreography), in the bot's own frame:
 * metres from the hand's rest position (x forward, y up, z right) and a rotation
 * (rad, the hand's local x / y / z). Springs still carry the hand there.
 */
export type HandPose = { x: number; y: number; z: number; rx?: number; ry?: number; rz?: number };

/** Where a hand's jet leaves the palm: a world point (m) and the way it points (unit). */
export type Nozzle = { at: [number, number, number]; dir: [number, number, number] };

export type BotPose = {
  /** glTF hand_L (the Probe's right hand), hand_R (its left); null = procedural */
  hands: [HandPose | null, HandPose | null];
  /** extra head turn, rad: yaw (+ to its left), pitch (+ nods down), roll */
  head: { yaw: number; pitch: number; roll: number };
  /** 0..1 self-assembly progress; null = fully built */
  assemble: number | null;
};

export type BotDrive = {
  /** forward speed, m/s */
  speed: number;
  /** 0..1, how close to full boost */
  boostFrac: number;
  /** heading change, rad/s (+ = turning right) */
  turnRate: number;
  /** vertical velocity, m/s */
  vh: number;
  grounded: boolean;
  /** distance from the bot's origin down to the floor, m (places the floor glow) */
  altitude: number;
  /** body lean over the wheel, rad (+ top forward, + top to the right) */
  pitch: number;
  roll: number;
  /** realised acceleration in the body frame, m/s^2 */
  accF: number;
  accR: number;
  /** wheel rolling angle, rad */
  wheel: number;
  /** suspension travel from rest, m (+ = wheel pushed up into the fork) */
  squash: number;
  /** 0..1: braking hard; fighting for balance */
  brake: number;
  flail: number;
  /** may doze off when left alone */
  canSleep: boolean;
  /** gaze target for eyes and head, -1..1 (x: bot's right, y: up); null = wander */
  gaze: { x: number; y: number } | null;
  /** studio override */
  force: Expression | null;
  events: BotEvent[];
  /** queued screen programs */
  cues: ScreenCue[];
  /** choreography overrides */
  pose: BotPose;
  /** 0..1 (a little over for a surge): hand repulsors firing (the Loop line lift and the portal
   *  flight fly on them) */
  thrust: number;
  /** where the jets point: 0 straight down (hovering, climbing), 1 out of the palms (flying) */
  thrustAim: number;
  /** written back by the body on each frame its jets fire: where they leave the palms (glTF
   *  hand_L, hand_R, as pose.hands), for effects that stream off them (the flight's sparks) */
  nozzles: [Nozzle, Nozzle];
};

export const makeDrive = (): BotDrive => ({
  speed: 0,
  boostFrac: 0,
  turnRate: 0,
  vh: 0,
  grounded: true,
  altitude: 0.617,
  pitch: 0,
  roll: 0,
  accF: 0,
  accR: 0,
  wheel: 0,
  squash: 0,
  brake: 0,
  flail: 0,
  canSleep: false,
  gaze: null,
  force: null,
  events: [],
  cues: [],
  pose: { hands: [null, null], head: { yaw: 0, pitch: 0, roll: 0 }, assemble: null },
  thrust: 0,
  thrustAim: 0,
  nozzles: [
    { at: [0, 0, 0], dir: [0, -1, 0] },
    { at: [0, 0, 0], dir: [0, -1, 0] },
  ],
});

/** Hands the queued events to the bot and clears the queue. */
export const takeEvents = (d: BotDrive): BotEvent[] => d.events.splice(0);

export const pushEvent = (d: BotDrive, e: BotEvent) => {
  d.events.push(e);
};

export const pushCue = (d: BotDrive, c: ScreenCue) => {
  d.cues.push(c);
};

export const takeCues = (d: BotDrive): ScreenCue[] => d.cues.splice(0);
