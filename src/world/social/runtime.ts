import * as THREE from "three/webgpu";
import { makeDrive, pushEvent } from "../bot/drive";
import { Ghost } from "../bot/ghost";
import { REST, WheelBody, writeDrive } from "../bot/wheel";
import { input, takeUse } from "../input";
import { darkEnv } from "../loader/stage";
import { setVeil } from "../look/veil";
import { Sparks } from "../portal/fx/sparks";
import { useWorld, type Tier } from "../store";
import { probeAway } from "../probe/away";
import { SocialCamera } from "./camera";
import { LAYER, SOCIAL } from "./config";
import { Plaza } from "./plaza";
import * as sound from "./sound";
import { socialStage } from "./stage";
import { enterSocial, leaveSocial, socialAction, useSocial, type SocialPrompt } from "./state";
import { Visit, type VisitPhase } from "./trip";

// The social world at run time (SocialWorld.tsx mounts it): the plaza, Lyra (her own body and
// drive: the city's stay where they are, inside its portal), the camera and the visit. Each frame:
// the visit's cinematic parts (trip.ts) or, once she has landed, the visitor driving her round the
// plaza: the displays wake as she nears them, F at one frames it and opens its card
// (hud/SocialHud.tsx), F at the portal (or the HUD's button) takes her home.

const IDLE = { moveX: 0, moveY: 0, boost: false, hop: false, camYaw: 0 };
/** dev: window.__socialSlow slows the visit down for screenshots */
const slow = () => (process.env.NODE_ENV !== "production" ? ((globalThis as { __socialSlow?: number }).__socialSlow ?? 1) : 1);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class SocialRuntime {
  readonly plaza: Plaza;
  readonly drive = { current: makeDrive() };
  readonly body: WheelBody;
  readonly cam = new SocialCamera();
  readonly jets = new Sparks();
  readonly ghost = new Ghost();
  /** her shell reflects the neon round her */
  readonly env = darkEnv([
    [0.12, 0.5, 150, "#ff3fa4", 0.6],
    [0.38, 0.45, 120, "#7a5cff", 0.55],
    [0.62, 0.5, 150, "#46e4ff", 0.6],
    [0.88, 0.42, 110, "#ffb347", 0.35],
    [0.5, 0.08, 240, "#3a2a66", 0.5],
    [0.5, 0.95, 200, "#24124a", 0.45],
  ]);
  readonly visit: Visit;
  private reduced = false;
  private wake: Float32Array;
  private armed: boolean[];
  private ambience: sound.Loop | null = null;
  private layersAt = -1;
  private m = new THREE.Matrix4();
  private f = new THREE.Vector3();
  private u = new THREE.Vector3(0, 1, 0);
  private r = new THREE.Vector3();
  private c = new THREE.Vector3();

  /** her model animates only while the world is drawn (or warming); her jets compile then */
  readonly live = () => socialStage.active || socialStage.warming;
  readonly prime = () => socialStage.warming;

  constructor(tier: Tier) {
    this.plaza = new Plaza(tier);
    const b = new WheelBody((e) => pushEvent(this.drive.current, e));
    [b.s, b.z] = SOCIAL.land;
    b.h = REST;
    b.yaw = Math.PI / 2;
    this.body = b;
    const n = SOCIAL.arc.angles.length;
    this.wake = new Float32Array(n);
    this.armed = new Array(n).fill(true);
    this.visit = new Visit(this.body, this.drive.current, this.cam, this.plaza.gate, this.jets, {
      tunnel: () => {},
      world: () => useSocial.setState({ phase: "world" }),
      leave: () => leaveSocial(),
      still: () => this.reduced,
    });
  }

  /** into its scene; the returned function takes it out and frees it */
  mount() {
    socialStage.scene.add(this.plaza.group);
    if (process.env.NODE_ENV !== "production") {
      // dev: straight in (no city flight), and the parts, for scripted checks
      // (as the portal flight would: the city in its portal mode, Lyra held there)
      const enter = () => {
        useWorld.getState().setMode("portal");
        probeAway.hold = true;
        return enterSocial(() => {
          setVeil(0);
          probeAway.hold = false;
          useWorld.getState().setMode("pilot");
        });
      };
      Object.assign(window, { __social: { enter, rt: this, stage: socialStage } });
    }
    return () => {
      socialStage.scene.remove(this.plaza.group);
      this.visit.dispose();
      this.ambience?.stop();
      this.plaza.dispose();
      this.jets.dispose();
      this.env.dispose();
    };
  }

  setReduced(v: boolean) {
    this.reduced = v;
  }

  /** the visit, her, the prompts (before her model and the camera) */
  frame(now: number, rawDt: number, root: THREE.Object3D | null) {
    const S = socialStage;
    const dt = Math.min(rawDt, 0.05) * slow();
    const { visit, body, cam, plaza } = this;
    if (!S.active && !S.warming) {
      if (visit.phase !== "idle") visit.reset();
      if (this.ambience) {
        this.ambience.stop();
        this.ambience = null;
      }
      return;
    }
    const social = useSocial.getState();
    // a visit starting (the city's portal flight handed over)
    if (S.active && social.phase === "trip" && visit.phase === "idle") {
      visit.begin();
      cam.focusOn = false;
      cam.focusK = 0;
      this.wake.fill(0);
      this.armed.fill(true);
      this.ambience?.stop();
      this.ambience = sound.ambience();
      this.ambience?.level(0.35);
    }
    // the HUD's buttons and keys
    if (socialAction.skip) {
      socialAction.skip = false;
      visit.skip();
    }
    if (socialAction.home) {
      socialAction.home = false;
      this.goHome();
    }
    if (socialAction.back) {
      socialAction.back = false;
      if (social.viewing !== null) this.close();
    }
    if (socialAction.step && social.viewing !== null) {
      const n = plaza.slots.length;
      this.view((social.viewing + socialAction.step + n) % n);
      sound.tick();
    }
    socialAction.step = 0;
    if (socialAction.card && social.viewing !== null) {
      plaza.displays.items[social.viewing]?.step(socialAction.card);
      sound.tick();
    }
    socialAction.card = 0;
    socialAction.open = false;
    // F (and the HUD's prompt button)
    const pressed = socialAction.use || (visit.phase === "world" && takeUse());
    socialAction.use = false;
    input.actionQueued = false;

    plaza.update(now, dt, this.reduced);
    this.jets.update(now);

    if (visit.phase === "world") {
      // driving, unless viewing a display
      const viewing = useSocial.getState().viewing;
      if (viewing === null) body.step(dt, { moveX: input.moveX, moveY: input.moveY, boost: input.boost, hop: input.hopQueued, camYaw: cam.yawS }, plaza.collide);
      else body.step(dt, { ...IDLE, camYaw: cam.yawS }, plaza.collide);
      input.hopQueued = false;
      const prompt = viewing === null ? this.promptAt() : null;
      if (!same(prompt, useSocial.getState().prompt)) useSocial.setState({ prompt });
      if (pressed && viewing === null && prompt) {
        if (prompt.kind === "display") this.view(prompt.i);
        else this.goHome();
      }
      this.ambience?.level(1);
    } else {
      visit.frame(dt);
      if (visit.phase === "settle") this.ambience?.level(0.8);
    }
    writeDrive(this.drive.current, body);

    // the displays wake as she nears them; the one viewed holds its card (the HUD shows it)
    const viewing = useSocial.getState().viewing;
    plaza.displays.items.forEach((d, i) => (d.paused = viewing === i));
    const shown = viewing !== null ? (plaza.displays.items[viewing]?.card ?? 0) : 0;
    if (shown !== useSocial.getState().card) useSocial.setState({ card: shown });
    plaza.displays.items.forEach((d, i) => {
      const dist = Math.hypot(body.s - d.slot.x, body.z - d.slot.z);
      const on = viewing === i ? 1 : 0;
      const want = Math.max(on, 1 - smooth(SOCIAL.wake.near, SOCIAL.wake.far, dist));
      const w = this.wake[i] + (want - this.wake[i]) * (1 - Math.exp(-dt * (want > this.wake[i] ? 2.2 : 1.2)));
      this.wake[i] = w;
      d.wake.value = S.warming ? 1 : w;
      d.focus.value += (on - d.focus.value) * (1 - Math.exp(-dt * 4));
      if (this.armed[i] && w > 0.5 && !S.warming) {
        this.armed[i] = false;
        sound.chime({ x: d.slot.x, y: 2, z: d.slot.z }, i);
      } else if (!this.armed[i] && w < 0.2) this.armed[i] = true;
    });

    // what is drawn: the tunnel only while she is in it; the floor's mirror follows
    const inTunnel = S.warming || visit.inTunnel;
    plaza.tunnel.group.visible = inTunnel;
    plaza.floor.tunnelOn.value = inTunnel ? 1 : 0;
    plaza.gate.tunnelOn.value = inTunnel ? 1 : 0;
    // the back of the portal's horizon: not while she flies in (she sees the plaza through it)
    const flyingIn = visit.phase === "tunnel" || visit.phase === "arrive";
    plaza.gate.back.visible = S.warming || !flyingIn;
    plaza.floor.backGlow.value = flyingIn ? 0 : 1;
    plaza.floor.mirrorLayers(S.camera, !S.warming && visit.inTunnel);
    // no rain falls in the tunnel; it comes back as she flies out into it
    const rain = plaza.air.rain;
    rain.value += ((visit.inTunnel ? 0 : 1) - rain.value) * (1 - Math.exp(-dt * (visit.inTunnel ? 20 : 2.5)));

    if (root) this.place(root, now, dt);
  }

  /** her model where her body is; her layer; see-through when the camera comes close */
  private place(g: THREE.Object3D, now: number, dt: number) {
    const { f, u, r, m, body } = this;
    f.set(Math.cos(body.yaw), 0, Math.sin(body.yaw));
    r.crossVectors(f, u);
    m.makeBasis(f, u, r);
    g.position.set(body.s, body.h, body.z);
    g.quaternion.setFromRotationMatrix(m);
    g.updateMatrixWorld();
    // everything of hers in her layer (always in the mirror), her lights seen by every camera
    if (now - this.layersAt > 0.5 || now < this.layersAt) {
      this.layersAt = now;
      g.traverse((o) => {
        if ((o as THREE.Light).isLight) o.layers.enableAll();
        else o.layers.set(LAYER.lyra);
      });
      this.jets.mesh.layers.set(LAYER.lyra);
    }
    const d = this.cam.pos.distanceTo(this.c.copy(g.position).setY(g.position.y + 0.38));
    // and while a display is framed, if she stands near the shot
    const near = 1 - smooth(0.9, 1.6, d);
    const framed = this.cam.focusK * (1 - smooth(2.5, 4, d));
    const target = this.visit.phase === "world" && !this.reduced ? Math.max(near, framed) : 0;
    const a = this.ghost.amount;
    a.value += (target - a.value) * Math.min(1, dt * 8);
    this.ghost.toBot.value.copy(g.matrixWorld).invert();
  }

  /** the banks of cloud into their picture (after the camera; not in the tunnel, where the plaza
   *  shows only through the portal) */
  clouds(gl: THREE.WebGPURenderer) {
    const S = socialStage;
    const drawn = S.active && !this.visit.inTunnel;
    this.plaza.screens?.want(S.active);
    this.plaza.banks.render(gl, S.camera, drawn, S.warming);
  }

  /** the camera (after her) */
  shoot(rawDt: number, aspect: number) {
    const S = socialStage;
    if (!S.active) return;
    const dt = Math.min(rawDt, 0.05) * slow();
    const p: VisitPhase = this.visit.phase;
    if (p === "world" || p === "settle" || p === "idle") this.cam.pilot(dt, this.body, this.plaza.blocked, this.reduced, p !== "world");
    this.cam.apply(S.camera, dt, aspect, this.reduced);
  }

  private goHome() {
    if (useSocial.getState().viewing !== null) this.close();
    this.visit.home();
    if ((this.visit.phase as VisitPhase) === "turn") useSocial.setState({ phase: "home", prompt: null });
  }

  private close() {
    this.cam.frame(null);
    useSocial.setState({ viewing: null });
  }

  private view(i: number) {
    this.cam.frame(this.plaza.slots[i]);
    const seen = [...useSocial.getState().seen];
    seen[i] = true;
    useSocial.setState({ viewing: i, seen, prompt: null });
  }

  private promptAt(): SocialPrompt {
    const b = this.body;
    let best: SocialPrompt = null;
    let bestD = Infinity;
    this.plaza.slots.forEach((s, i) => {
      const dx = b.s - s.x;
      const dz = b.z - s.z;
      const along = dx * s.nx + dz * s.nz;
      const across = Math.abs(dx * s.nz - dz * s.nx);
      if (along > 0.4 && along < SOCIAL.wake.prompt && across < 2.0 && along < bestD) {
        best = { kind: "display", i };
        bestD = along;
      }
    });
    if (best) return best;
    const G = SOCIAL.gate;
    const gx = G.x - b.s;
    const gz = G.z - b.z;
    const gd = Math.hypot(gx, gz);
    const facing = (Math.cos(b.yaw) * gx + Math.sin(b.yaw) * gz) / Math.max(gd, 1e-3);
    if (gd < G.r + 1.6 + SOCIAL.gateZone.r && facing > 0.3) return { kind: "gate" };
    return null;
  }
}

function same(a: SocialPrompt, b: SocialPrompt) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  return a.kind === "gate" || (b.kind === "display" && a.i === b.i);
}
