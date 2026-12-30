import * as THREE from "three/webgpu";
import { projects } from "@/content/projects";
import type { Project } from "@/content/types";
import { deltaS, toWorld } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { probe, probeView } from "../probe/physics";
import { takeUse } from "../input";
import { viewFocus } from "../focus";
import { FOUNDRY } from "./config";
import { ProjectMedia } from "./media";
import { MonitorScreen } from "./monitor";
import { foundryAction, useFoundry } from "./state";

// The projects' big screen comes alive here: attract mode while nobody is viewing (the next
// project every few seconds), the visitor's pick while they are; the prompt when the Probe walks
// up, F to view (the camera frames the screen, the HUD's card beside it), F or Esc to step back.
// Which clips play: only the screen's shown and incoming projects, only while it is awake.

const BASE_FOV = 62;

export class FoundryScreen {
  readonly root = new THREE.Group();
  private screen: MonitorScreen;
  private media: ProjectMedia[];
  private list: Project[] = projects;
  private centre = new THREE.Vector3();
  private attract = 0;
  private ownFocus = false;
  /** which face is being viewed: 1 the front (boulevard side), -1 the back (window side) */
  private side = 1;

  constructor(private still: boolean) {
    const S = FOUNDRY.screen;
    const n = this.list.length;
    this.media = this.list.map((p, i) => new ProjectMedia(p, i, n, still));
    this.screen = new MonitorScreen(this.media, this.list, still);
    this.root.add(this.screen.root);
    toWorld(districtCenter(FOUNDRY.district) + S.ds, S.z, S.lift + S.h / 2, this.centre);
    // dev: put the Probe somewhere and open things, for the review scripts
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __press: { probe, state: useFoundry, root: this.root } });
  }

  update(dt: number, camera: THREE.PerspectiveCamera, pilot: boolean, renderer: THREE.WebGPURenderer | null) {
    dt = Math.min(dt, 0.05);
    const S = FOUNDRY.screen;
    const st = useFoundry.getState();
    const awake = camera.position.distanceTo(this.centre) < FOUNDRY.awake;
    if (!awake) {
      this.screen.update(0, st.current, false, camera, 0, null, null);
      this.media.forEach((m) => m.want(false));
      if (st.prompt || st.focus) useFoundry.setState({ prompt: false, focus: false });
      this.releaseFocus();
      return;
    }
    const n = this.list.length;
    if (n === 0) return;

    // ---- the prompt and F
    let focus = st.focus;
    if (!pilot && focus) {
      focus = false;
      useFoundry.setState({ focus: false });
    }
    const ds = deltaS(districtCenter(FOUNDRY.district) + S.ds, probe.s);
    const near = pilot && !focus && probe.h < 4 && Math.abs(ds) < S.zone.ds && probe.z > S.zone.z[0] && probe.z < S.zone.z[1];
    if (near !== st.prompt) useFoundry.setState({ prompt: near });
    if (focus) {
      if (takeUse()) {
        focus = false;
        useFoundry.setState({ focus: false });
      }
    } else if (near && (takeUse() || foundryAction.open)) {
      focus = true;
      this.side = probe.z >= S.z ? 1 : -1;
      useFoundry.setState({ focus: true, prompt: false });
    }
    foundryAction.open = false;

    // ---- attract mode: the next project every few seconds while nobody is viewing
    let current = useFoundry.getState().current;
    // (dev: the review scripts can hold the current project, __press.hold)
    const hold = process.env.NODE_ENV !== "production" && (window as unknown as { __press?: { hold?: boolean } }).__press?.hold === true;
    if (!focus && !this.still && !hold) {
      this.attract += dt;
      if (this.attract > FOUNDRY.attractEvery && !this.screen.swap.busy) {
        this.attract = 0;
        current = (current + 1) % n;
        useFoundry.setState({ current });
      }
    } else this.attract = 0;
    // Lyra driving through it: her outline on the picture (pass.ts)
    const lyra = pilot ? probeView.root : null;
    this.screen.update(dt, current, true, camera, focus || this.still ? 1 : this.attract / FOUNDRY.attractEvery, renderer, lyra);

    // ---- clips: the shown and the incoming project
    const sw = this.screen.swap;
    this.media.forEach((m, i) => {
      m.want(i === sw.shown || i === sw.target);
      m.update(dt);
    });

    if (focus) this.frameShot(camera);
    else this.releaseFocus();
  }

  /** the camera's framed shot of the screen, from the side the Probe stood on, the card on the right */
  private frameShot(camera: THREE.PerspectiveCamera) {
    const S = FOUNDRY.screen;
    const F = FOUNDRY.focus;
    const tanV = Math.tan(THREE.MathUtils.degToRad(BASE_FOV) / 2);
    const aspect = camera.aspect || 16 / 9;
    const tanH = tanV * aspect;
    const yc = S.lift + S.h / 2;
    let dist: number;
    let shift = 0;
    let drop = 0;
    if (aspect >= 1) {
      dist = Math.max(S.w / 2 / (tanH * F.fill), S.h / 2 / (tanV * 0.8));
      shift = dist * tanH * F.shift;
    } else {
      // portrait: the screen fills the width, sitting high, the card below it
      dist = S.w / 2 / (tanH * 0.96);
      drop = 0.32 * dist * tanV;
    }
    // from the boulevard (looking toward the window) the viewer's right is +s; from behind, -s
    const s0 = districtCenter(FOUNDRY.district) + S.ds + shift * this.side;
    const z0 = this.side > 0 ? S.z : S.z - S.depth;
    toWorld(s0, z0 + dist * this.side, yc - 0.3, viewFocus.pos);
    toWorld(s0, z0, yc - drop, viewFocus.look);
    viewFocus.active = true;
    this.ownFocus = true;
  }

  private releaseFocus() {
    if (!this.ownFocus) return;
    viewFocus.active = false;
    this.ownFocus = false;
  }

  dispose() {
    this.releaseFocus();
    useFoundry.setState({ prompt: false, focus: false });
    this.media.forEach((m) => m.dispose());
    this.screen.dispose();
  }
}
