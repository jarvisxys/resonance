import { deltaS, toWorld } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { probe } from "../probe/physics";
import { takeUse } from "../input";
import { viewFocus } from "../focus";
import * as THREE from "three/webgpu";
import { COMMS } from "./config";
import { closeDesk, commsAction, useComms } from "./state";

// The message desk's cue: the prompt when Lyra is beside it, F (or the button) to write, F or Esc to
// step back. While the form is open the camera holds the desk's framed shot; as the message goes it
// glides out beside the tower, to look past the dish at Earth.

type Shot = { eye: readonly number[]; look: readonly number[] };
const ease = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);

export class MessageDesk {
  private ownFocus = false;
  /** 0 the writing shot .. 1 the sending shot */
  private pan = 0;
  private a = new THREE.Vector3();

  constructor(private still: boolean) {}

  /** out: the camera should be (or go) out beside the tower; tall: a portrait screen */
  update(dt: number, pilot: boolean, out: boolean, tall: boolean) {
    const D = COMMS.desk;
    const home = districtCenter(COMMS.district);
    const st = useComms.getState();
    let focus = st.focus;
    const near = pilot && !focus && probe.h < 3 && Math.hypot(deltaS(home + D.ds, probe.s), probe.z - D.z) < D.r;
    if (near !== st.prompt) useComms.setState({ prompt: near });
    if (focus) {
      if (!pilot || takeUse()) {
        focus = false;
        closeDesk();
      }
    } else if (near && (takeUse() || commsAction.open)) {
      focus = true;
      useComms.setState({ focus: true, prompt: false, stage: "write", draft: "", away: false });
    }
    commsAction.open = false;

    if (!focus) {
      this.release();
      return;
    }
    const step = this.still ? 1 : dt / COMMS.time.pan;
    this.pan = Math.min(1, Math.max(0, this.pan + (out ? step : -step)));
    const k = ease(this.pan);
    const put = (s: Shot, t: Shot, what: "eye" | "look", to: THREE.Vector3) => {
      const [p, q] = [s[what], t[what]];
      toWorld(home + p[0], p[1], p[2], to);
      to.lerp(toWorld(home + q[0], q[1], q[2], this.a), k);
    };
    const write = tall ? COMMS.writeTall : COMMS.write;
    put(write, COMMS.send, "eye", viewFocus.pos);
    put(write, COMMS.send, "look", viewFocus.look);
    viewFocus.active = this.ownFocus = true;
  }

  release() {
    if (this.ownFocus) viewFocus.active = this.ownFocus = false;
    // back at the desk next time (once the camera has left the shot)
    if (viewFocus.k <= 0) this.pan = 0;
  }
}
