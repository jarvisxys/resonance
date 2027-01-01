import { deltaS, toWorld } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { probe } from "../probe/physics";
import { takeUse } from "../input";
import { viewFocus } from "../focus";
import * as THREE from "three/webgpu";
import { COMMS } from "./config";
import { closeDesk, commsAction, toDesk, useComms } from "./state";

// The message desk's cue: the prompt when Lyra is beside it, F (or the button) to write, F or Esc to
// step back. First the camera stands out on the boulevard and watches the dish swing round to Earth
// (any key or a tap goes straight on); then it holds the desk's framed shot while the form is open; as
// the message goes it glides out beside the tower, to look past the dish at Earth.

type Shot = { eye: readonly number[]; look: readonly number[] };
const ease = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);

export class MessageDesk {
  private ownFocus = false;
  /** 0 the writing shot .. 1 the sending shot */
  private pan = 0;
  /** 1 watching the dish turn .. 0 at the desk */
  private watch = 0;
  /** seconds for which an F press is not "step back": it was the one that skipped the turn */
  private deaf = 0;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();

  constructor(private still: boolean) {}

  /** out: the camera should be (or go) out beside the tower; tall: a portrait screen; turn: how far
   *  through its turn to Earth the dish is (0..1) */
  update(dt: number, pilot: boolean, out: boolean, tall: boolean, turn: number) {
    const D = COMMS.desk;
    const home = districtCenter(COMMS.district);
    const st = useComms.getState();
    let focus = st.focus;
    const near = pilot && !focus && probe.h < 3 && Math.hypot(deltaS(home + D.ds, probe.s), probe.z - D.z) < D.r;
    if (near !== st.prompt) useComms.setState({ prompt: near });
    if (focus) {
      if (st.turning && turn >= COMMS.turn.until) toDesk();
      this.deaf = st.turning ? 0.5 : Math.max(0, this.deaf - dt);
      const back = takeUse() && this.deaf <= 0;
      if (!pilot || back) {
        focus = false;
        closeDesk();
      }
    } else if (near && (takeUse() || commsAction.open)) {
      focus = true;
      const turning = !this.still && turn < COMMS.turn.skip;
      this.watch = turning ? 1 : 0;
      useComms.setState({ focus: true, prompt: false, stage: "write", draft: "", away: false, turning });
    }
    commsAction.open = false;

    if (!focus) {
      this.release();
      return;
    }
    const step = this.still ? 1 : dt / COMMS.time.pan;
    this.pan = Math.min(1, Math.max(0, this.pan + (out ? step : -step)));
    if (!useComms.getState().turning) this.watch = Math.max(0, this.watch - dt / COMMS.turn.settle);
    const V = COMMS.turn;
    const along = ease(Math.min(1, turn / V.until)) * 0.7 + Math.min(1, turn / V.until) * 0.3;
    const at = (s: Shot, what: "eye" | "look", to: THREE.Vector3) => toWorld(home + s[what][0], s[what][1], s[what][2], to);
    for (const what of ["eye", "look"] as const) {
      const to = what === "eye" ? viewFocus.pos : viewFocus.look;
      at(tall ? COMMS.writeTall : COMMS.write, what, to);
      if (this.watch > 0) {
        at(tall ? V.tallA : V.a, what, this.b).lerp(at(tall ? V.tallB : V.b, what, this.a), along);
        to.lerp(this.b, ease(this.watch));
      }
      to.lerp(at(COMMS.send, what, this.a), ease(this.pan));
    }
    viewFocus.active = this.ownFocus = true;
  }

  release() {
    if (this.ownFocus) viewFocus.active = this.ownFocus = false;
    // back at the desk next time (once the camera has left the shot)
    if (viewFocus.k <= 0) this.pan = 0;
  }
}
