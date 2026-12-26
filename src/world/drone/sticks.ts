import { isHeld } from "../input";
import { KEYS, PAD } from "./config";
import type { Sticks } from "./quad";

// Where the sticks come from. A gamepad or a USB radio wins when one is connected; otherwise
// the keyboard emulates them. Mode 2: left stick throttle + yaw, right stick pitch + roll.
//   keyboard  W/S throttle (cine: climb/descend), A/D yaw, arrows pitch and roll
//   gamepad   standard mapping (left Y throttle, centred = 50%)
//   radio     EdgeTX/OpenTX/ELRS handsets as USB joysticks: AETR, throttle is non-centring
// A radio whose channel order differs is set up once with the calibration wizard (saved).

type Axis = "thr" | "yaw" | "pitch" | "roll";
export type AxisMap = { thr: number; yaw: number; pitch: number; roll: number; inv: Record<Axis, boolean>; min?: number[]; max?: number[] };

export const sticks: Sticks & { source: "keyboard" | "gamepad" | "radio"; name: string; armSwitch: boolean | null } = {
  thr: 0, yaw: 0, pitch: 0, roll: 0, source: "keyboard", name: "Keyboard", armSwitch: null,
};

let saved: AxisMap | null = null;
const load = () => {
  if (saved || typeof window === "undefined") return saved;
  try {
    const raw = window.localStorage.getItem(PAD.storage);
    if (raw) saved = JSON.parse(raw) as AxisMap;
  } catch {
    saved = null;
  }
  return saved;
};
export function saveAxes(m: AxisMap | null) {
  saved = m;
  try {
    if (m) window.localStorage.setItem(PAD.storage, JSON.stringify(m));
    else window.localStorage.removeItem(PAD.storage);
  } catch {
    /* private mode: keep it for this visit */
  }
}

export const activePad = () => {
  if (typeof navigator === "undefined" || !navigator.getGamepads) return null;
  for (const g of navigator.getGamepads()) if (g && g.connected && g.axes.length >= 4) return g;
  return null;
};

const dead = (x: number) => (Math.abs(x) < PAD.deadband ? 0 : (x - Math.sign(x) * PAD.deadband) / (1 - PAD.deadband));
const towards = (cur: number, to: number, k: number) => cur + (to - cur) * Math.min(1, k);

let kbThr = 0;

/** two on-screen sticks for touch screens (the OSD writes them); used while touched */
export const touchSticks = { active: false, thr: 0.5, yaw: 0, pitch: 0, roll: 0 };
/** a thumb on stick `side` (0 left: throttle + yaw, 1 right: pitch + roll) at x, y in -1..1 */
export function setTouchStick(side: 0 | 1, x: number, y: number) {
  touchSticks.active = true;
  if (side === 0) {
    touchSticks.yaw = x;
    touchSticks.thr = (y + 1) / 2;
  } else {
    touchSticks.roll = x;
    touchSticks.pitch = y;
  }
}
/** the thumb lifted: the stick springs back to the middle */
export const releaseTouchStick = (side: 0 | 1) => setTouchStick(side, 0, 0);

/** read the sticks for this frame; `centredThrottle` = the mode wants 50% = hover (cine) */
export function readSticks(dt: number, centredThrottle: boolean) {
  const pad = activePad();
  if (pad) {
    const radio = PAD.radioIds.test(pad.id) || !!load();
    const m: AxisMap = load() ?? (radio ? PAD.radio : PAD.standard);
    const ax = (a: Axis) => {
      const i = m[a];
      let v = pad.axes[i] ?? 0;
      if (m.min && m.max && m.max[i] > m.min[i]) v = ((v - m.min[i]) / (m.max[i] - m.min[i])) * 2 - 1;
      return Math.max(-1, Math.min(1, m.inv[a] ? -v : v));
    };
    sticks.source = radio ? "radio" : "gamepad";
    sticks.name = pad.id.replace(/\s*\(.*\)\s*/g, " ").trim().slice(0, 32) || "Gamepad";
    sticks.thr = (ax("thr") + 1) / 2;
    sticks.yaw = dead(ax("yaw"));
    sticks.pitch = dead(ax("pitch"));
    sticks.roll = dead(ax("roll"));
    // a radio's arm switch usually arrives as button 0 held down
    sticks.armSwitch = radio && pad.buttons.length ? pad.buttons[0].pressed : null;
    return sticks;
  }
  sticks.armSwitch = null;
  if (touchSticks.active) {
    sticks.source = "keyboard";
    sticks.name = "Touch";
    sticks.thr = centredThrottle ? touchSticks.thr : Math.max(0, touchSticks.thr * 2 - 1);
    sticks.yaw = touchSticks.yaw;
    sticks.pitch = touchSticks.pitch;
    sticks.roll = touchSticks.roll;
    return sticks;
  }
  sticks.source = "keyboard";
  sticks.name = "Keyboard";
  const k = (c: string) => (isHeld(c) ? 1 : 0);
  const thrIn = k("KeyW") - k("KeyS");
  if (centredThrottle) {
    sticks.thr = towards(sticks.thr, 0.5 + 0.5 * thrIn, dt * KEYS.stickRate);
    kbThr = sticks.thr;
  } else {
    kbThr = Math.max(0, Math.min(1, kbThr + thrIn * KEYS.throttleRate * dt * (thrIn < 0 ? 1.6 : 1)));
    sticks.thr = kbThr;
  }
  sticks.yaw = towards(sticks.yaw, k("KeyD") - k("KeyA"), dt * KEYS.stickRate);
  sticks.pitch = towards(sticks.pitch, k("ArrowUp") - k("ArrowDown"), dt * KEYS.stickRate);
  sticks.roll = towards(sticks.roll, k("ArrowRight") - k("ArrowLeft"), dt * KEYS.stickRate);
  return sticks;
}

/** keyboard throttle back to zero (on arming in angle/acro: arming needs low throttle) */
export const resetKeyboardThrottle = (to = 0) => {
  kbThr = to;
  sticks.thr = to;
};

// ---------------------------------------------------------------- calibration
/** The wizard: for each stick, move it fully both ways and finish holding it up / right. */
export const CAL_STEPS: { axis: Axis; text: string }[] = [
  { axis: "thr", text: "Move the THROTTLE stick fully up and down, then hold it UP" },
  { axis: "yaw", text: "Move YAW (left stick, sideways) fully both ways, then hold it RIGHT" },
  { axis: "pitch", text: "Move PITCH (right stick, up/down) fully both ways, then hold it UP" },
  { axis: "roll", text: "Move ROLL (right stick, sideways) fully both ways, then hold it RIGHT" },
];

export class Calibration {
  step = 0;
  private min: number[] = [];
  private max: number[] = [];
  private map: { thr?: number; yaw?: number; pitch?: number; roll?: number; inv: Partial<Record<Axis, boolean>> } = { inv: {} };
  private allMin: number[] = [];
  private allMax: number[] = [];

  /** sample the pad every frame while the wizard is open */
  sample() {
    const pad = activePad();
    if (!pad) return;
    pad.axes.forEach((v, i) => {
      this.min[i] = Math.min(this.min[i] ?? v, v);
      this.max[i] = Math.max(this.max[i] ?? v, v);
      this.allMin[i] = Math.min(this.allMin[i] ?? v, v);
      this.allMax[i] = Math.max(this.allMax[i] ?? v, v);
    });
  }

  /** the user says this step is done; returns true when the whole wizard is finished */
  next() {
    const pad = activePad();
    if (!pad) return false;
    const used = new Set([this.map.thr, this.map.yaw, this.map.pitch, this.map.roll].filter((x) => x !== undefined));
    let best = -1;
    let span = 0.4; // a stick that barely moved isn't the one
    this.max.forEach((mx, i) => {
      const sp = mx - (this.min[i] ?? mx);
      if (!used.has(i) && sp > span) {
        span = sp;
        best = i;
      }
    });
    if (best < 0) return false;
    const s = CAL_STEPS[this.step];
    const mid = (this.max[best] + this.min[best]) / 2;
    this.map[s.axis] = best;
    this.map.inv[s.axis] = pad.axes[best] < mid; // held up/right should read positive
    this.min = [];
    this.max = [];
    this.step++;
    if (this.step < CAL_STEPS.length) return false;
    saveAxes({
      thr: this.map.thr!, yaw: this.map.yaw!, pitch: this.map.pitch!, roll: this.map.roll!,
      inv: this.map.inv as Record<Axis, boolean>, min: this.allMin, max: this.allMax,
    });
    return true;
  }
}
