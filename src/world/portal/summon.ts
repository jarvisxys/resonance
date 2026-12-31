import * as THREE from "three/webgpu";
import * as sfx from "../audio/sfx";
import { REST } from "../bot/wheel";
import { takeUse } from "../input";
import { useLoad } from "../load";
import { sceneFlash } from "../look/flash";
import { probe } from "../probe/physics";
import { probeAway } from "../probe/away";
import { deltaS } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { useWorld } from "../store";
import { PORTAL, SUMMON } from "./config";
import { Flight } from "./flight";
import { STORM } from "./fx/clouds";
import { PortalFx } from "./fx/effects";
import { buildCloudNoise } from "./fx/noise3d";
import { onStone, PLUGS, TIP } from "./fx/surface";
import {
  portalAction,
  portalFlash,
  portalFront,
  portalGlow,
  portalOpen,
  portalPower,
  portalRing,
  portalSurge,
  portalWave,
  usePortal,
  type PortalStage,
} from "./state";

// The summon at Broadcast Spire's portal tower. At the gate F (or the button) calls it:
//   storm    dark cloud gathers and turns over the crystal, its eye glowing; lightning strikes the
//            crystal, harder and closer together, thunder rolling after each flash
//   descend  the energy pours down the tower: a bright front sweeping from the crystal to the
//            ground, the veins lit behind it, arcs crawling over the stone with it, the collars
//            cracking as it passes, sparks spraying off the faces
//   ignite   it reaches the gate: the cables surge, arcs jump from their plugs into the ring, its
//            lamps come on from the top down with heavy clunks, arcs crackle across its middle,
//            mist begins to seep
//   burst    the portal bursts open from the middle in a flash, a surge of energy thrown out at the
//            street, sparks and a breath of bright mist blown down the steps
//   open     it turns, deep and alive: arcs on its rim, sparks dripping, mist rolling out and down
//            the steps, its light flickering over everything, the storm still turning overhead
// A cinematic camera watches it all (Esc skips), Lyra turned to face the gate, then hands back.
// Open, F at the gate flies her into it (flight.ts). It closes after a while or once she has gone
// (implodes in a flash), and the tower goes dark.

const S0 = districtCenter(PORTAL.district) + PORTAL.ds;
const Z0 = PORTAL.z;
const G = PORTAL.gate;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x: number) => {
  x = clamp01(x);
  return x * x * (3 - 2 * x);
};
const easeIn = (x: number) => clamp01(x) ** 2.2;
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const deg = Math.PI / 180;
/** the landing, steps and ground under a point (model frame) */
const floorAt = (x: number, z: number) => {
  const y = -z;
  if (Math.abs(x) > PORTAL.landingBox / 2 || y < PORTAL.landing.y0 - 2) return 0;
  return Math.max(0, Math.min(PORTAL.floor, PORTAL.floor - ((y - PORTAL.landing.y1) * PORTAL.floor) / (PORTAL.steps.n * PORTAL.steps.tread)));
};
const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);

export class Summon {
  readonly fx: PortalFx;
  /** Lyra's flight into the open portal and back */
  readonly flight: Flight;
  private stage: PortalStage = "idle";
  /** seconds in the stage, and last frame's (events fire as it crosses their times) */
  private t = 0;
  private prev = 0;
  /** the effects' own clock */
  private clock = 0;
  private cine = false;
  /** after it closes: the tower's light fading back to rest */
  private fade = -1;
  private next = { arc: 0, drip: 0, rim: 0, strike: 0, cloud: 0, mist: 0, crackle: 0, feed: 0, race: 0, side: 0, thunder: 0 };
  private hum: sfx.Hum | null = null;
  /** the legs of spider lightning still to crawl out across the cloud base */
  private spiders: { at: number; a: THREE.Vector3; b: THREE.Vector3; power: number }[] = [];
  private shake = 0;
  private lookY = 172;
  private yaw0 = 0;
  private camFrom = new THREE.Vector3();
  private lookFrom = new THREE.Vector3();
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private up = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private w = new THREE.Vector3();

  constructor(
    tier: "high" | "medium" | "low",
    private still: boolean,
  ) {
    this.fx = new PortalFx(tier);
    this.up.setFromMatrixColumn(this.fx.group.matrix, 1).normalize();
    this.flight = new Flight(this.fx, still, () => this.back());
  }

  /** the cinematic's views, for the city's shader warm-up (look/warm.ts): its first shot looks
   *  straight up at the ring's far side, which the arrival never sees */
  warmViews() {
    const sh = SUMMON.shots;
    const at = (p: number[]) => this.fx.toWorld(v3(p));
    return [
      { from: at(sh.up.from), to: at(sh.up.to), up: this.up.clone(), fov: sh.up.fov },
      { from: at(sh.down.from), to: at([0.3, 60, -4]), up: this.up.clone(), fov: sh.down.fov },
      { from: at(sh.gate.from), to: at(sh.gate.to), up: this.up.clone(), fov: sh.gate.fov },
      ...this.flight.warmViews(),
    ];
  }

  devHandle() {
    if (process.env.NODE_ENV !== "production")
      Object.assign(window, {
        __portal: { power: portalPower, summon: this, state: usePortal, open: portalOpen, glow: portalGlow, front: portalFront, ring: portalRing },
      });
  }

  /** Lyra in the model frame */
  private lyra(out: THREE.Vector3) {
    return out.set(deltaS(S0, probe.s), probe.h, probe.z - Z0);
  }

  private inZone() {
    const Z = SUMMON.zone;
    const x = deltaS(S0, probe.s);
    const y = Z0 - probe.z;
    return Math.abs(x) < Z.x && y > Z.y0 && y < Z.y1 && probe.h < REST + PORTAL.floor + 1.2;
  }

  private go(stage: PortalStage) {
    this.stage = stage;
    this.t = this.prev = 0;
    usePortal.setState({ stage, prompt: false });
  }

  /** did t cross `at` this frame */
  private at(at: number) {
    return this.prev < at && this.t >= at;
  }

  frame(dt: number, camera: THREE.PerspectiveCamera) {
    dt = Math.min(dt, 0.05);
    this.clock += dt;
    this.prev = this.t;
    this.t += dt;
    const fx = this.fx;
    if (fx.warming && useLoad.getState().stage === "world") fx.warming = false;
    const pilot = useWorld.getState().mode === "pilot";

    switch (this.stage) {
      case "idle": {
        this.rest(dt);
        const near = pilot && this.fade < 0 && this.inZone();
        if (near !== usePortal.getState().prompt) usePortal.setState({ prompt: near });
        if (near && (takeUse() || portalAction.summon)) this.start(camera);
        portalAction.summon = false;
        break;
      }
      case "summon":
        this.summon(dt);
        if (portalAction.skip && this.cine) this.skip();
        portalAction.skip = false;
        if (this.t >= SUMMON.burst.at + 1.1) {
          const t = this.t;
          this.stage = "open";
          usePortal.setState({ stage: "open" });
          this.t = this.prev = t; // keep the clock: the camera may still be watching
        }
        break;
      case "open":
        this.open(dt, camera);
        if (portalAction.skip && this.flight.active) this.flight.skip();
        portalAction.skip = false;
        break;
      case "closing":
        this.closing(dt);
        break;
    }
    if (this.cine) this.camera(dt, camera);
    this.crawlSpiders();
    this.flash(dt);
    fx.update(this.clock, camera);
  }

  // ------------------------------------------------------------------ idle

  private rest(dt: number) {
    if (this.fade < 0) return;
    // after closing: the light drains back out of the tower and the storm clears
    this.fade += dt;
    const k = 1 - Math.exp(-dt * 1.6);
    portalPower.value += (0 - portalPower.value) * k;
    portalRing.value += (0 - portalRing.value) * k * 1.4;
    portalGlow.value += (0 - portalGlow.value) * Math.min(1, dt * 6);
    portalSurge.value += (0 - portalSurge.value) * k;
    this.fx.storm.amount.value = Math.max(0, 1 - this.fade / 5);
    this.fx.storm.eye.value *= 1 - k;
    if (this.fade > 5.2) {
      this.fade = -1;
      portalPower.value = 0;
      portalRing.value = 0;
      portalFront.value = -20;
      this.fx.storm.amount.value = 0;
    }
  }

  private start(camera: THREE.PerspectiveCamera) {
    buildCloudNoise(Infinity); // normally long finished in the background
    this.go("summon");
    this.fade = -1;
    portalPower.value = 1;
    portalFront.value = 999;
    portalWave.value = 0;
    portalRing.value = 0;
    portalOpen.value = 0;
    this.next = { arc: 0, drip: 0, rim: 0, strike: 0, cloud: 0.6, mist: 0, crackle: 0, feed: 0, race: 0, side: 0, thunder: 0 };
    this.lookY = SUMMON.shots.up.to[1];
    if (!this.still) {
      // the cinematic owns the camera; Lyra waits, turned to the gate
      this.cine = true;
      useWorld.getState().setMode("portal");
      probeAway.hold = true;
      probe.vs = probe.vz = probe.vh = probe.v = probe.vLat = probe.yawRate = 0;
      this.yaw0 = probe.yaw;
      this.camFrom.copy(camera.position);
      camera.getWorldDirection(this.tmp);
      this.lookFrom.copy(camera.position).addScaledVector(this.tmp, 10);
    }
    sfx.riser(this.fx.toWorld(v3([0, 150, 0]), this.w), SUMMON.storm.form + 0.6, 0.45);
    this.riser2 = false;
  }

  private skip() {
    // straight to the burst, quietly: no crossing events fire for what was skipped
    this.t = this.prev = SUMMON.burst.at - 0.02;
    this.fx.storm.amount.value = 1;
    this.release();
  }

  private release() {
    if (!this.cine) return;
    this.cine = false;
    probeAway.hold = false;
    if (useWorld.getState().mode === "portal") useWorld.getState().setMode("pilot");
  }

  // ------------------------------------------------------------------ the summon

  private summon(dt: number) {
    const t = this.t;
    const fx = this.fx;
    const S = SUMMON;
    // Lyra turns to face the gate
    if (this.cine) {
      const l = this.lyra(this.tmp);
      const face = Math.atan2(-G.y - l.z, -l.x);
      probe.yaw = this.yaw0 + wrapPi(face - this.yaw0) * ease(t / 1.4);
      probe.v = 0;
    }
    // ---- the storm
    fx.storm.amount.value = ease(t / S.storm.form);
    fx.storm.eye.value = Math.max(fx.storm.eye.value * (1 - dt * 0.4), ease((t - 0.8) / 2.2) * 0.9);
    S.storm.strikes.forEach((at, i) => {
      if (this.at(at)) this.strike(0.8 + i * 0.12, i === S.storm.strikes.length - 1);
    });
    if (t < S.descend.at && this.clock > this.next.cloud) {
      this.cloudFlash();
      this.next.cloud = this.clock + rnd(0.35, 0.8);
    }
    // ---- the energy pouring down
    const D = S.descend;
    const u = (t - D.at) / (D.end - D.at);
    if (u >= 0 && u <= 1.05) {
      // the tower drinking the energy in, gathering pace on the way down
      const uu = Math.min(1, u);
      portalFront.value = D.from + (D.to - D.from) * (0.7 * uu + 0.3 * uu * uu);
      portalWave.value = Math.min(1, u * 6) * (1 - ease((u - 0.88) / 0.15));
      if (!this.riser2) {
        this.riser2 = true;
        sfx.riser(this.fx.toWorld(TIP, this.w), D.end - D.at, 0.5);
      }
      const c = this.clock;
      if (c > this.next.arc) {
        this.crawl();
        this.next.arc = c + rnd(D.crawl[0], D.crawl[1]);
      }
      // lightning still feeding the crystal from the storm
      if (u < 0.92 && c > this.next.feed) {
        this.strike(rnd(0.7, 1.0), false, true);
        this.next.feed = c + rnd(D.feed[0], D.feed[1]);
      }
      // bolts racing down the faces with the front
      if (c > this.next.race) {
        this.race();
        this.next.race = c + rnd(D.race[0], D.race[1]);
      }
      // strikes from the storm's edge onto the tower where the front is
      if (u < 0.85 && c > this.next.side) {
        this.sideStrike();
        this.next.side = c + rnd(D.side[0], D.side[1]);
      }
      for (const h of [112, 90, 50]) if (this.prevFront > h && portalFront.value <= h) this.collar(h);
    } else if (t < D.at) portalFront.value = 999;
    else {
      portalFront.value = D.to;
      portalWave.value = 0;
    }
    this.prevFront = portalFront.value;
    if (this.at(D.at)) {
      portalFlash.value = 1.2;
      sfx.crackle(fx.toWorld(TIP, this.w), 0.9, 0.8);
    }
    // ---- the ring igniting
    const I = S.ignite;
    if (t >= I.at) {
      portalRing.value = ease((t - I.at) / (I.end - I.at - 0.2));
      portalSurge.value = Math.min(1, (t - I.at) * 3) * (t < S.burst.at + 0.8 ? 1 : Math.max(0, 1 - (t - S.burst.at - 0.8)));
    }
    for (let k = 0; k < 8; k++) if (this.at(I.at + k * ((I.end - I.at - 0.2) / 8))) this.clunk(k);
    PLUGS.forEach((p, i) => {
      if (this.at(I.at + 0.05 + i * 0.13)) this.plugArc(p);
    });
    if (t > I.at + 0.4 && t < S.burst.at && this.clock > this.next.rim) {
      this.chord(1.3);
      this.next.rim = this.clock + rnd(0.05, 0.11);
    }
    if (t > I.at + 0.6 && t < S.burst.at) this.seep(dt, 4);
    // ---- the burst
    const B = S.burst;
    if (this.at(B.at)) this.burst();
    if (t >= B.at) this.opening(t - B.at);
    if (t >= B.at + 0.5) this.alive(dt, Math.min(1, (t - B.at - 0.5) / 1.5));
    if (this.cine && t >= S.camBack) this.release();
  }

  private prevFront = 999;
  private riser2 = false;

  /** thunder, but never two on top of each other */
  private boom(p: THREE.Vector3, power: number, gap = 0.35) {
    if (this.clock < this.next.thunder) return;
    sfx.thunder(this.fx.toWorld(p, this.w), power);
    this.next.thunder = this.clock + gap;
  }

  /** a strike from the storm's eye onto the crystal (feed: one of the run of strikes feeding it
   *  while the energy pours down, a little lighter) */
  private strike(power: number, last = false, feed = false) {
    const fx = this.fx;
    // out of the wall cloud round the eye
    const a = rnd(0, Math.PI * 2);
    const r = rnd(STORM.eye + 2, STORM.eye + 14);
    const from = this.tmp.set(TIP.x + Math.cos(a) * r, rnd(STORM.base - 8, STORM.base + 4), TIP.z + Math.sin(a) * r);
    fx.lightning.strike(from, TIP, { width: last ? 7 : feed ? 4.5 : 5.5, life: 0.7, depth: 8, forks: feed ? 4 : 6, rough: 0.14, power: power * 1.5 });
    fx.storm.light(from, TIP, feed ? 0.8 : 1);
    portalFlash.value = Math.max(portalFlash.value, power);
    fx.sparks.burst(last ? 90 : feed ? 25 : 50, TIP, this.tmp2.set(0, 1, 0), 1.3, [4, 13], { kind: "hot", life: 2.2, size: 0.09, drag: 0.35, floor: PORTAL.top });
    fx.sparks.burst(feed ? 16 : 30, TIP, this.tmp2.set(0, -1, 0), 1.0, [6, 16], { kind: "electric", life: 0.8, size: 0.07, drag: 0.8 });
    this.boom(TIP, feed ? 0.55 : 0.6 + power * 0.5, feed ? 0.5 : 0.2);
    this.shake = Math.max(this.shake, last ? 0.5 : feed ? 0.12 : 0.25);
  }

  /** a bolt racing down the stone from above the front to it */
  private race() {
    const fx = this.fx;
    const f = Math.min(portalFront.value, PORTAL.top + 20);
    const a0 = Math.random() < 0.8 ? rnd(20, 160) : rnd(0, 360);
    const top = this.tmp;
    const bot = this.tmp2;
    if (f + 6 > PORTAL.top) top.copy(TIP).add(this.w.set(rnd(-1, 1), -rnd(2, 8), rnd(-1, 1)));
    else if (!onStone(Math.min(PORTAL.top, f + rnd(16, 42)), a0, top, 0.6)) return;
    if (!onStone(Math.max(1, Math.min(PORTAL.top, f + rnd(-2, 3))), a0 + rnd(-28, 28), bot, 0.5)) return;
    fx.lightning.strike(top, bot, { width: rnd(1.8, 3.2), life: rnd(0.22, 0.38), depth: 6, forks: 3, rough: 0.18, tint: 0.75, power: 1.5 });
    const n = onStone(Math.max(1, Math.min(PORTAL.top, f)), a0, this.w, 0.5);
    if (n) fx.sparks.burst(14, this.w, n, 1.0, [3, 10], { kind: "electric", life: 0.8, size: 0.06, drag: 0.8 });
  }

  /** a strike from the storm's edge onto the tower where the front is */
  private sideStrike() {
    const fx = this.fx;
    const f = Math.min(portalFront.value, PORTAL.top);
    const a0 = rnd(20, 160);
    const to = this.tmp2;
    if (!onStone(Math.max(4, f + rnd(0, 8)), a0, to, 0.4)) return;
    const ar = (a0 * Math.PI) / 180;
    const r = rnd(30, 60);
    const from = this.tmp.set(TIP.x + Math.cos(ar) * r, rnd(190, 202), TIP.z + Math.sin(ar) * r);
    fx.lightning.strike(from, to, { width: 4.5, life: 0.6, depth: 8, forks: 5, rough: 0.15, power: 1.3 });
    fx.storm.light(from, to, 1);
    fx.sparks.burst(40, to, this.w.copy(to).sub(from).normalize().negate(), 1.2, [4, 12], { kind: "hot", life: 1.8, size: 0.08, drag: 0.4 });
    this.boom(to, 0.8, 0.3);
    this.shake = Math.max(this.shake, 0.3);
  }

  /** spider lightning: a bolt crawling out across the cloud base, leg after leg, lighting the
   *  cloud as it goes */
  private cloudFlash(power = 0.55) {
    let a = rnd(0, Math.PI * 2);
    let r = rnd(STORM.eye + 12, STORM.reach * 0.72);
    const turn = (Math.random() < 0.5 ? -1 : 1) * rnd(0.12, 0.3);
    const base = () => rnd(STORM.base - 5, STORM.base + 5);
    let p = new THREE.Vector3(TIP.x + Math.cos(a) * r, base(), TIP.z + Math.sin(a) * r);
    let at = this.clock;
    const legs = Math.ceil(rnd(1.5, 4));
    for (let k = 0; k < legs; k++) {
      a += turn * rnd(0.7, 1.3);
      r = Math.min(STORM.reach * 0.8, Math.max(STORM.eye + 10, r + rnd(-24, 24)));
      const q = new THREE.Vector3(TIP.x + Math.cos(a) * r, base(), TIP.z + Math.sin(a) * r);
      this.spiders.push({ at, a: p, b: q, power: power * (1 - k * 0.12) });
      p = q;
      at += rnd(0.05, 0.1);
    }
  }

  private crawlSpiders() {
    const fx = this.fx;
    while (this.spiders.length && this.clock >= this.spiders[0].at) {
      const { a, b, power } = this.spiders.shift()!;
      fx.lightning.strike(a, b, { width: rnd(2.4, 3.8), life: rnd(0.35, 0.6), depth: 8, forks: 5, rough: 0.22, power: power * 1.6 });
      fx.storm.light(a, b, 0.9);
      if (Math.random() < 0.45) this.boom(this.w.copy(a).add(b).multiplyScalar(0.5), 0.35, 0.6);
    }
  }

  /** an arc crawling over the stone at the front, carried down with it */
  private crawl() {
    const fx = this.fx;
    const a0 = Math.random() < 0.75 ? rnd(25, 155) : rnd(0, 360);
    const dh = rnd(3, 9);
    const da = rnd(-32, 32);
    const arc = fx.lightning.arc(TIP, TIP, {
      life: rnd(0.16, 0.34),
      width: rnd(1.4, 2.6),
      power: 1.5,
      depth: 5,
      forks: 2,
      crawl: 0.045,
      ends: (a, b) => {
        const f = Math.min(portalFront.value, PORTAL.top);
        onStone(Math.max(2, f + rnd(0, dh)), a0 + rnd(-5, 5), a, 0.35);
        onStone(Math.max(1, f - rnd(0, dh)), a0 + da + rnd(-6, 6), b, 0.35);
      },
    });
    const n = onStone(Math.min(portalFront.value, PORTAL.top), a0, this.tmp2, 0.4);
    if (n && Math.random() < 0.7) fx.sparks.burst(9, this.tmp2, n, 0.9, [3, 9], { kind: "electric", life: 0.7, size: 0.05, drag: 0.9 });
    if (this.clock > this.next.crackle) {
      sfx.crackle(fx.toWorld(arc.a, this.w), 0.35, 0.5);
      this.next.crackle = this.clock + 0.22;
    }
  }

  /** the front passing a collar: arcs round it, a crack, hot sparks */
  private collar(h: number) {
    const fx = this.fx;
    for (let k = 0; k < 5; k++) {
      const a0 = rnd(0, 360);
      fx.lightning.arc(TIP, TIP, {
        life: 0.3,
        width: 1.3,
        power: 1.5,
        crawl: 0.04,
        ends: (a, b) => {
          onStone(h, a0 + rnd(-4, 4), a, 0.5);
          onStone(h + rnd(-2, 2), a0 + rnd(25, 55), b, 0.5);
        },
      });
    }
    const n = onStone(h, 90, this.tmp2, 0.6);
    if (n) fx.sparks.burst(70, this.tmp2, n, 1.1, [3, 10], { kind: "hot", life: 2.6, size: 0.07, drag: 0.4 });
    sfx.clunk(fx.toWorld(this.tmp2, this.w), 0.8);
    sfx.crackle(this.w, 0.5, 0.7);
  }

  /** a point on the ring's front face at angle a (model frame), radius r */
  private ringAt(a: number, r: number, out: THREE.Vector3, z = -G.y - 0.75) {
    return out.set(Math.cos(a) * r, G.h + Math.sin(a) * r, z);
  }

  private clunk(k: number) {
    const a = Math.PI / 2 - (k / 8) * Math.PI;
    sfx.clunk(this.fx.toWorld(this.ringAt(a, G.R, this.tmp), this.w), 0.7);
  }

  /** an arc from a cable's plug into the ring; hot sparks off the plug */
  private plugArc(p: THREE.Vector3) {
    const fx = this.fx;
    const a = Math.atan2(p.y - G.h, p.x);
    fx.lightning.arc(p, p, {
      life: 0.55,
      width: 0.6,
      power: 1.6,
      crawl: 0.04,
      ends: (s, e) => {
        s.copy(p);
        this.ringAt(a + rnd(-0.12, 0.12), G.r + rnd(0.2, 0.6), e);
      },
    });
    const out = this.tmp.set(p.x, p.y - G.h, -0.6).normalize();
    fx.sparks.burst(28, p, out, 0.9, [2, 7], { kind: "hot", life: 1.5, size: 0.05, drag: 0.5, floor: floorAt(p.x, p.z) });
    sfx.crackle(fx.toWorld(p, this.w), 0.5, 0.6);
  }

  /** an arc across the ring's middle */
  private chord(power: number) {
    const a = rnd(0, Math.PI * 2);
    const b = a + Math.PI + rnd(-0.9, 0.9);
    this.fx.lightning.arc(this.ringAt(a, G.r - 0.1, this.tmp, -G.y), this.ringAt(b, G.r - 0.1, this.tmp2, -G.y), {
      life: rnd(0.1, 0.2),
      width: 0.45,
      power,
      depth: 5,
      forks: 2,
      crawl: 0.035,
    });
    if (this.clock > this.next.crackle) {
      sfx.crackle(this.fx.toWorld(this.tmp, this.w), 0.25, 0.45);
      this.next.crackle = this.clock + 0.18;
    }
  }

  /** mist seeping out of the ring, n puffs a second */
  private seep(dt: number, rate: number) {
    this.next.mist += dt * rate;
    while (this.next.mist >= 1) {
      this.next.mist -= 1;
      const hi = Math.random() < 0.3;
      const x = rnd(-4.8, 4.8);
      const o = this.tmp.set(x, hi ? rnd(4, 11) : rnd(2.3, 4.5), -G.y - rnd(0.3, 0.9));
      const v = this.tmp2.set(x * 0.12 + rnd(-0.35, 0.35), 0, -rnd(0.9, 1.8));
      this.fx.mist.spawn(o, v, [rnd(1.2, 2.0), rnd(3.2, 5.2)], rnd(6, 9), 0);
    }
  }

  private burst() {
    const fx = this.fx;
    fx.vortex.burst.value = 1;
    portalFlash.value = 1;
    // sparks thrown off the ring all round, and a forward blast of electric ones
    for (let i = 0; i < 260; i++) {
      const a = rnd(0, Math.PI * 2);
      const o = this.ringAt(a, G.r + rnd(-0.2, 0.4), this.tmp, -G.y - 0.4);
      const d = this.tmp2.set(Math.cos(a) * 0.7, Math.sin(a) * 0.7, -rnd(0.5, 1.2)).normalize();
      fx.sparks.burst(1, o, d, 0.4, [5, 15], { kind: "hot", life: 1.8, size: 0.06, drag: 0.45, floor: floorAt(o.x, o.z) });
    }
    fx.sparks.burst(140, this.ringAt(0, 0, this.tmp, -G.y), this.tmp2.set(0, 0.1, -1).normalize(), 0.8, [8, 22], { kind: "electric", life: 0.9, size: 0.06, drag: 0.9, floor: PORTAL.floor });
    // its breath, and the blast rolling mist out across the landing
    for (let i = 0; i < 40; i++) {
      const o = this.tmp.set(rnd(-3.5, 3.5), G.h + rnd(-3.5, 3.5), -G.y - 0.5);
      const v = this.tmp2.set(o.x * rnd(0.6, 1.4), (o.y - G.h) * rnd(0.4, 1), -rnd(6, 13));
      fx.mist.spawn(o, v, [rnd(2.5, 4), rnd(7, 11)], rnd(1.0, 1.6), 1);
    }
    for (let i = 0; i < 28; i++) {
      const a = rnd(-Math.PI * 0.85, -Math.PI * 0.15);
      const o = this.tmp.set(rnd(-4, 4), PORTAL.floor + 0.6, -G.y - 1);
      const v = this.tmp2.set(Math.cos(a) * rnd(3, 6), 0, Math.sin(a) * rnd(4, 9));
      fx.mist.spawn(o, v, [rnd(2, 3), rnd(6, 9)], rnd(4, 6.5), 0);
    }
    const gate = fx.toWorld(this.tmp.set(0, G.h, -G.y), this.w);
    sfx.whoosh(gate, false, 1);
    sfx.thunder(gate, 0.7);
    this.shake = Math.max(this.shake, 0.7);
    this.hum ??= sfx.hum(gate);
  }

  /** the portal opening from the burst: open, overshoot, wobble, settle; the surge out and back */
  private opening(u: number) {
    const B = SUMMON.burst;
    const fx = this.fx;
    let open: number;
    if (u < B.open) open = (1 - (1 - u / B.open) ** 3) * B.overshoot;
    else open = 1 + (B.overshoot - 1) * Math.exp(-(u - B.open) * 4.5) * Math.cos((u - B.open) * 10);
    portalOpen.value = fx.vortex.open.value = open;
    fx.vortex.surge.value = u < B.surge ? Math.sin(Math.PI * (u / B.surge)) ** 0.7 : 0;
    fx.vortex.burst.value = Math.exp(-u * 5);
  }

  // ------------------------------------------------------------------ open

  /** what goes on while it is open (k: 0..1 easing in after the burst) */
  private alive(dt: number, k: number) {
    const fx = this.fx;
    const c = this.clock;
    // its light flickers: slow breathing, a faster shimmer, the odd stutter
    const flick = 0.82 + 0.1 * Math.sin(c * 2.1) + 0.06 * Math.sin(c * 7.3 + 1) + (Math.random() < 0.02 ? -0.25 : 0);
    portalGlow.value += (flick * k - portalGlow.value) * Math.min(1, dt * 12);
    this.hum?.level(k);
    fx.storm.eye.value += (0.45 - fx.storm.eye.value) * dt;
    this.seep(dt, SUMMON.mistRate * k);
    if (c > this.next.rim) {
      this.rimArc();
      this.next.rim = c + rnd(SUMMON.rimArcs[0], SUMMON.rimArcs[1]);
    }
    if (c > this.next.drip) {
      const a = rnd(200, 340) * deg;
      const o = this.ringAt(a, G.r + rnd(0, 0.3), this.tmp, -G.y - 0.6);
      fx.sparks.burst(Math.ceil(rnd(2, 6)), o, this.tmp2.set(0, -0.3, -1).normalize(), 0.6, [0.6, 2.5], {
        kind: "hot",
        life: 1.6,
        size: 0.04,
        drag: 0.3,
        floor: PORTAL.floor,
      });
      this.next.drip = c + rnd(0.25, 0.7);
    }
    if (this.next.strike === 0) this.next.strike = c + rnd(SUMMON.restrike[0], SUMMON.restrike[1]);
    if (c > this.next.strike) {
      this.strike(0.7);
      this.next.strike = c + rnd(SUMMON.restrike[0], SUMMON.restrike[1]);
    }
    if (c > this.next.cloud) {
      this.cloudFlash(0.4);
      this.next.cloud = c + rnd(2.5, 6);
    }
  }

  /** a short arc along the ring's rim */
  private rimArc() {
    const fx = this.fx;
    const a = rnd(0, Math.PI * 2);
    const b = a + rnd(0.3, 0.9) * (Math.random() < 0.5 ? -1 : 1);
    fx.lightning.arc(this.ringAt(a, G.r + 0.1, this.tmp), this.ringAt(b, G.r + 0.1, this.tmp2), {
      life: rnd(0.12, 0.3),
      width: 0.4,
      power: 1.3,
      depth: 4,
      forks: 1,
      crawl: 0.04,
    });
    fx.sparks.burst(8, this.tmp, this.tmp2.set(Math.cos(a), Math.sin(a), -0.5).normalize(), 0.7, [1.5, 5], { kind: "electric", life: 0.6, size: 0.04, drag: 0.8 });
    sfx.crackle(fx.toWorld(this.tmp, this.w), rnd(0.15, 0.35), 0.4);
  }

  private open(dt: number, camera: THREE.PerspectiveCamera) {
    this.alive(dt, 1);
    if (this.t < SUMMON.burst.at + 1.6) this.opening(this.t - SUMMON.burst.at);
    else {
      portalOpen.value = this.fx.vortex.open.value = 1;
      this.fx.vortex.surge.value = 0;
      this.fx.vortex.burst.value *= 1 - Math.min(1, dt * 5);
    }
    portalSurge.value = Math.max(0, portalSurge.value - dt);
    if (this.cine && this.t >= SUMMON.camBack) this.release();
    // flying her in: it stays open while she is away
    if (this.flight.active) {
      this.flight.frame(dt, camera);
      return;
    }
    const near = !this.cine && useWorld.getState().mode === "pilot" && this.inZone();
    if (near !== usePortal.getState().prompt) usePortal.setState({ prompt: near });
    if (near && (takeUse() || portalAction.enter)) {
      usePortal.setState({ prompt: false });
      this.flight.start(camera);
      portalAction.enter = false;
      return;
    }
    portalAction.enter = false;
    const l = this.lyra(this.tmp);
    const far = Math.hypot(l.x, l.z + G.y) > SUMMON.leave;
    const mode = useWorld.getState().mode;
    const gone = !this.cine && mode !== "pilot" && mode !== "portal";
    if (this.t - SUMMON.burst.at > SUMMON.openFor || far || gone) this.startClose();
  }

  /** she is back from the portal: it stays open a while longer */
  private back() {
    this.t = this.prev = SUMMON.burst.at + 1.6;
  }

  // ------------------------------------------------------------------ closing

  private startClose() {
    this.release();
    usePortal.setState({ prompt: false });
    this.go("closing");
    sfx.whoosh(this.fx.toWorld(this.tmp.set(0, G.h, -G.y), this.w), true, 0.9);
  }

  private closing(dt: number) {
    const fx = this.fx;
    const C = SUMMON.close;
    const u = this.t / C;
    // drawn in, faster and faster, then gone in a flash
    portalOpen.value = fx.vortex.open.value = Math.max(0, 1 - easeIn(u)) * (1 + 0.05 * Math.sin(this.t * 30));
    portalGlow.value = Math.max(0, 1 - u) * (0.8 + Math.random() * 0.3);
    this.hum?.level(Math.max(0, 1 - u));
    if (u > 0.3 && this.clock > this.next.rim) {
      this.chord(1.2);
      this.next.rim = this.clock + rnd(0.05, 0.12);
    }
    if (u >= 1) {
      fx.vortex.burst.value = 0.8;
      fx.sparks.burst(120, this.ringAt(0, 0, this.tmp, -G.y), this.tmp2.set(0, 0, -1), 1.4, [4, 12], { kind: "electric", life: 0.8, size: 0.05, drag: 0.9, floor: PORTAL.floor });
      sfx.thunder(fx.toWorld(this.tmp, this.w), 0.5);
      this.hum?.stop();
      this.hum = null;
      portalOpen.value = fx.vortex.open.value = 0;
      portalWave.value = 0;
      this.go("idle");
      this.fade = 0;
    }
    fx.vortex.burst.value *= 1 - Math.min(1, dt * 5);
  }

  // ------------------------------------------------------------------ light, flash, camera

  private flash(dt: number) {
    const fx = this.fx;
    portalFlash.value *= Math.exp(-dt * 5);
    // the screen's flash merges a strike's return strokes into one (never more than ~3 a second)
    const want = this.still ? 0 : Math.min(0.55, fx.lightning.flash * 0.28 + fx.vortex.burst.value * 0.5);
    const v = sceneFlash.value;
    sceneFlash.value = want > v ? v + (want - v) * Math.min(1, dt * 30) : v * Math.exp(-dt * 4.5);
  }

  /** the cinematic: up at the storm and the crystal, down the tower with the energy, then the gate */
  private camera(dt: number, camera: THREE.PerspectiveCamera) {
    const S = SUMMON;
    const sh = S.shots;
    const t = this.t;
    const { pos, look } = this;
    const up = v3(sh.up.from).add(this.tmp.set(0.4, 0.4, 1.8).multiplyScalar(clamp01(t / S.descend.at)));
    const down = v3(sh.down.from);
    const gate = v3(sh.gate.from).add(this.tmp.set(-0.5, -0.3, 2.6).multiplyScalar(ease((t - S.ignite.at) / 3.6)));
    // where the look goes down the tower: following the front, a little behind it
    const target = t < S.descend.at ? sh.up.to[1] : Math.max(9, Math.min(sh.up.to[1], portalFront.value + 10));
    this.lookY += (target - this.lookY) * (1 - Math.exp(-dt * 3.2));
    let fov: number;
    if (t < S.descend.at) {
      pos.copy(up);
      look.set(sh.up.to[0], this.lookY, sh.up.to[2]);
      fov = sh.up.fov;
    } else if (t < S.ignite.at + 0.2) {
      pos.lerpVectors(up, down, ease((t - S.descend.at) / 1.6));
      look.set(0.3, this.lookY, -4);
      fov = sh.up.fov + (sh.down.fov - sh.up.fov) * ease((t - S.descend.at) / 1.6);
    } else {
      const k = ease((t - S.ignite.at - 0.2) / 1.4);
      pos.lerpVectors(down, gate, k);
      look.set(0.3, this.lookY, -4).lerp(v3(sh.gate.to), k);
      fov = sh.down.fov + (sh.gate.fov - sh.down.fov) * k;
    }
    this.fx.toWorld(pos, pos);
    this.fx.toWorld(look, look);
    // in from wherever the camera was
    const k = ease(t / 1.5);
    pos.lerpVectors(this.camFrom, pos, k);
    look.lerpVectors(this.lookFrom, look, k);
    if (this.shake > 0.001) {
      this.shake *= Math.exp(-dt * 4);
      const a = this.shake * 0.35;
      pos.add(this.tmp.set(rnd(-a, a), rnd(-a, a), rnd(-a, a)));
    }
    camera.position.copy(pos);
    camera.up.copy(this.up);
    camera.lookAt(look);
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov += (fov - camera.fov) * (1 - Math.exp(-3 * dt));
      camera.updateProjectionMatrix();
    }
  }

  dispose() {
    this.release();
    this.flight.dispose();
    this.hum?.stop();
    portalPower.value = 0;
    portalOpen.value = 0;
    portalGlow.value = 0;
    portalRing.value = 0;
    portalSurge.value = 0;
    portalWave.value = 0;
    portalFront.value = -20;
    sceneFlash.value = 0;
    this.fx.dispose();
  }
}
