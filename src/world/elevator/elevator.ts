import * as THREE from "three/webgpu";
import { REST, type Collider } from "../bot/wheel";
import { input, takeUse } from "../input";
import { deltaS, frameAt, wrapS } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { probe } from "../probe/physics";
import { probeAway } from "../probe/away";
import { useWorld } from "../store";
import { ELEVATOR as E } from "./config";
import { elevatorAction, tetherCar, useElevator, type ElevatorStage } from "./state";

// The Docking Hub's space elevator. Nobody aboard: the car runs up and down by itself. At the
// station's call ring F calls it: it comes down, the doors open, Lyra rolls in, turns to face out,
// the doors close and it climbs 150 m, the camera circling the glass cabin as the ring opens up
// below. On the sky deck she drives out and round (her own physics, in the deck's flat frame);
// F at the gates (or Esc, or the button) takes her back down and out onto the forecourt.
//
// Runs before the Probe and the tether each frame (Elevator.tsx: priority -1), so she, the car and
// the camera all move together.

const ST = districtCenter(E.district) + E.ds; // the tether's s
const TZ = E.z;
const zOf = (y: number) => TZ - y; // the model's y (toward the boulevard) to ring z
const IN = Math.PI / 2; // heading toward the tether (+z)
const OUT = -Math.PI / 2; // heading out toward the boulevard
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** deck camera: the lowest orbit angle (just over the floor), and how far the gaze tilts up past it */
const FLOOR_PITCH = 0.12;
const LOOK_UP = 1.38;
const ease = (x: number) => {
  x = clamp01(x);
  return x * x * (3 - 2 * x);
};
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const deg = Math.PI / 180;

/** the car's motion: accelerates, cruises, and eases off to stop exactly at its target */
class CarDrive {
  h: number = E.low;
  v = 0;
  target: number = E.low;
  get stopped() {
    return this.h === this.target && this.v === 0;
  }
  step(dt: number) {
    const C = E.car;
    const d = this.target - this.h;
    if (Math.abs(d) < 0.003 && Math.abs(this.v) < 0.05) {
      this.h = this.target;
      this.v = 0;
      return true;
    }
    const dir = Math.sign(d);
    const want = dir * Math.min(C.speed, Math.sqrt(2 * C.accel * Math.abs(d)));
    const dv = want - this.v;
    this.v += Math.sign(dv) * Math.min(Math.abs(dv), C.accel * dt * 1.6);
    this.h += this.v * dt;
    if ((dir > 0 && this.h >= this.target) || (dir < 0 && this.h <= this.target)) {
      this.h = this.target;
      this.v = 0;
      return true;
    }
    return false;
  }
}

/** the deck: inside the balustrade, clear of the truss, the car's shaft and the pylon */
const deckCollide: Collider = (b) => {
  const W = E.walk;
  let bx = b.s - ST;
  let by = TZ - b.z;
  let nx = 0;
  let ny = 0;
  const d = Math.hypot(bx, by);
  if (d > W.r) {
    bx *= W.r / d;
    by *= W.r / d;
    nx -= bx / W.r;
    ny -= by / W.r;
  }
  const push = (x0: number, y0: number, x1: number, y1: number) => {
    if (bx <= x0 || bx >= x1 || by <= y0 || by >= y1) return;
    const pen = [bx - x0, x1 - bx, by - y0, y1 - by];
    const m = Math.min(...pen);
    if (m === pen[0]) {
      bx = x0;
      nx -= 1;
    } else if (m === pen[1]) {
      bx = x1;
      nx += 1;
    } else if (m === pen[2]) {
      by = y0;
      ny -= 1;
    } else {
      by = y1;
      ny += 1;
    }
  };
  push(-W.truss, -W.truss, W.truss, W.truss);
  push(-W.shaftX, 2.6, W.shaftX, W.shaftY);
  const [px0, py0, px1, py1] = W.pylon;
  push(px0 - 0.45, py0 - 0.45, px1 + 0.45, py1 + 0.45);
  if (!nx && !ny) return null;
  b.s = ST + bx;
  b.z = TZ - by;
  const l = Math.hypot(nx, ny);
  return { nx: nx / l, nz: -ny / l };
};
const deckGround = () => E.deck;

export class Elevator {
  private stage: ElevatorStage = "ambient";
  private t = 0;
  private car = new CarDrive();
  private wait = 4;
  /** doors' targets (0 shut, 1 open); tetherCar holds where they are */
  private want = { car: 0, station: 0, gate: 0 };
  private from = { s: 0, z: 0, yaw: 0 };
  /** the deck walk back to the gates (model x, y), then the time it ended */
  private route: { x: number; y: number }[] = [];
  private routeDone = -1;
  /** the probe's flat frame (s − ST, h, z) and the tether model's frame (model x, z, −y) */
  private M = frameAt(ST, 0, 0);
  private MT = frameAt(ST, TZ, 0);
  private up = new THREE.Vector3();
  private cam = { yaw: OUT, pitch: 0.2, dist: 6.5, yawS: OUT, pitchS: 0.2, ox: 0, oy: 0 };
  /** the deck camera's distance after pulling in for the truss */
  private cDist = 6.5;
  private camFrom = new THREE.Vector3();
  private lookFrom = new THREE.Vector3();
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private lastCam: THREE.PerspectiveCamera | null = null;
  private prev = { s: 0, z: 0 };

  constructor(private still: boolean) {
    this.up.setFromMatrixColumn(this.M, 1);
  }

  /** dev: the review scripts' handle (set by the mounted instance only) */
  devHandle() {
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __elevator: { probe, elevator: this, state: useElevator, car: tetherCar } });
  }

  /** a place in the tether model's terms (x, y toward the boulevard, z up) in world space */
  private B(x: number, y: number, z: number, out: THREE.Vector3) {
    return out.set(x, z, -y).applyMatrix4(this.MT);
  }

  private go(stage: ElevatorStage) {
    this.stage = stage;
    this.t = 0;
    if (this.lastCam) {
      this.camFrom.copy(this.lastCam.position);
      this.lastCam.getWorldDirection(this.tmp);
      this.lookFrom.copy(this.lastCam.position).addScaledVector(this.tmp, 8);
    }
    useElevator.setState({ stage, prompt: false });
  }

  frame(dt: number, camera: THREE.PerspectiveCamera) {
    dt = Math.min(dt, 0.05);
    this.lastCam = camera;
    this.t += dt;
    const t = this.t;
    const pilot = useWorld.getState().mode === "pilot";
    const st = useElevator.getState();

    switch (this.stage) {
      case "ambient": {
        if (this.car.stopped) {
          this.wait -= dt;
          if (this.wait <= 0) {
            this.car.target = this.car.target === E.low ? E.high : E.low;
            this.wait = this.car.target === E.low ? E.car.wait[1] : E.car.wait[0];
          }
        } else this.car.step(dt);
        const near = pilot && this.nearCall();
        if (near !== st.prompt) useElevator.setState({ prompt: near });
        if (near && (takeUse() || elevatorAction.call)) {
          this.go("call");
          this.car.target = E.low;
          useElevator.setState({ prompt: true });
        }
        elevatorAction.call = false;
        break;
      }
      case "call": {
        const there = this.car.step(dt);
        if (!pilot || this.callDist() > E.zone * 3) {
          this.go("ambient");
          this.wait = 6;
        } else if (there) this.startBoard();
        break;
      }
      case "board":
        this.board(t, dt);
        break;
      case "up":
        this.ride(dt, "outDeck");
        break;
      case "outDeck":
        this.outDeck(t, dt);
        break;
      case "deck":
        this.deck(dt);
        break;
      case "boardDeck":
        this.boardDeck(t, dt);
        break;
      case "down":
        this.ride(dt, "outStation");
        break;
      case "outStation":
        this.outStation(t, dt);
        break;
    }
    this.doors(dt);
    tetherCar.h = this.car.h;
    tetherCar.v = this.car.v;
    const alt = Math.round(this.car.h);
    if (alt !== st.alt && this.stage !== "ambient") useElevator.setState({ alt });
    if (this.stage !== "ambient" && this.stage !== "call") this.camera(dt, camera);
  }

  // ------------------------------------------------------------------ the station

  private callDist() {
    return Math.hypot(deltaS(ST, probe.s), probe.z - zOf(E.callRing));
  }

  private nearCall() {
    return probe.h < REST + 1 && this.callDist() < E.zone;
  }

  private startBoard() {
    useWorld.getState().setMode("elevator");
    probeAway.hold = true;
    this.from = { s: probe.s, z: probe.z, yaw: probe.yaw };
    this.prev = { s: probe.s, z: probe.z };
    probe.vs = probe.vz = probe.vh = probe.v = probe.vLat = probe.yawRate = 0;
    this.go("board");
  }

  /** places her (ring terms) and gives her wheels the speed she moved at */
  private place(s: number, z: number, h: number, yaw: number, dt: number) {
    const moved = Math.hypot(deltaS(this.prev.s, s), z - this.prev.z);
    probe.s = s;
    probe.z = z;
    probe.h = h;
    probe.yaw = yaw;
    probe.v = dt > 0 ? moved / dt : 0;
    probe.vs = probe.vz = probe.vh = probe.vLat = probe.yawRate = 0;
    this.prev = { s, z };
  }

  private board(t: number, dt: number) {
    this.want.station = t < 4.6 ? 1 : 0;
    this.want.car = t > 0.2 && t < 4.4 ? 1 : 0;
    const ring = zOf(E.callRing);
    const cab = zOf(E.cab);
    const f = this.from;
    let s = ST;
    let z = cab;
    let yaw = OUT;
    if (t < 1.5) {
      // to the call ring, turning to face the doors
      const k = ease((t - 0.3) / 1.2);
      s = f.s + deltaS(f.s, ST) * k;
      z = f.z + (ring - f.z) * k;
      yaw = f.yaw + wrapPi(IN - f.yaw) * k;
    } else if (t < 3.5) {
      z = ring + (cab - ring) * ease((t - 1.5) / 2);
      yaw = IN;
    } else yaw = IN + Math.PI * ease((t - 3.5) / 1.2);
    this.place(wrapS(s), z, REST + this.car.h, yaw, dt);
    if (t >= 5.8) {
      this.car.target = E.high;
      this.go("up");
    }
  }

  private ride(dt: number, next: ElevatorStage) {
    const there = this.car.step(dt);
    this.place(wrapS(ST), zOf(E.cab), REST + this.car.h, OUT, dt);
    probe.v = 0;
    if (there) this.go(next);
  }

  private outStation(t: number, dt: number) {
    this.want.car = t < 3.6 ? 1 : 0;
    this.want.station = t > 0.2 && t < 3.8 ? 1 : 0;
    const k = ease((t - 1.2) / 2);
    const z = zOf(E.cab) + (zOf(E.callRing + 1.2) - zOf(E.cab)) * k;
    this.place(wrapS(ST), z, REST + (k < 0.4 ? this.car.h : 0), OUT, dt);
    if (t >= 3.4) {
      // the forecourt: hers again (the pilot camera picks up behind her)
      probeAway.hold = false;
      probeAway.frame = null;
      probe.h = REST;
      probe.v = probe.vs = probe.vz = 0;
      useWorld.getState().setMode("pilot");
      this.want.car = this.want.station = 0;
      this.go("ambient");
      this.wait = 6;
    }
  }

  // ------------------------------------------------------------------ the sky deck

  private outDeck(t: number, dt: number) {
    this.want.car = t < 3.6 ? 1 : 0;
    this.want.gate = t > 0.2 && t < 3.8 ? 1 : 0;
    const k = ease((t - 1.2) / 2);
    const z = zOf(E.cab) + (zOf(E.deckOut) - zOf(E.cab)) * k;
    if (t > 1.2 && !probeAway.frame) {
      probeAway.frame = this.M;
      probeAway.s0 = ST;
    }
    this.place(ST, z, REST + (k < 0.4 ? this.car.h : E.deck), OUT, dt);
    if (t >= 3.4) {
      // off her left shoulder, clear of the truss behind her, looking out along the deck
      this.cam.yaw = this.cam.yawS = OUT + 1.0;
      this.cam.pitch = this.cam.pitchS = 0.2;
      this.go("deck");
    }
  }

  private gateDist() {
    return Math.hypot(probe.s - ST, TZ - probe.z - E.deckCall);
  }

  private deck(dt: number) {
    const inp = this.still
      ? { moveX: input.moveX, moveY: input.moveY, boost: false, hop: false, camYaw: this.cam.yawS }
      : { moveX: input.moveX, moveY: input.moveY, boost: input.boost, hop: input.hopQueued, camYaw: this.cam.yawS };
    probe.step(dt, inp, deckCollide, deckGround);
    input.hopQueued = false;
    const near = this.gateDist() < 2.4;
    if (near !== useElevator.getState().prompt) useElevator.setState({ prompt: near });
    if ((near && takeUse()) || elevatorAction.down) this.startBoardDeck();
    elevatorAction.down = false;
  }

  private startBoardDeck() {
    // the way back to the gates: round the deck if she is off to a side or behind, then in
    const bx = probe.s - ST;
    const by = TZ - probe.z;
    const r = Math.hypot(bx, by);
    const a = Math.atan2(by, bx);
    const da = wrapPi(Math.PI / 2 - a);
    this.route = [];
    if (Math.abs(da) > 0.35) {
      const R = Math.max(8.4, Math.min(r, 10.5));
      const n = Math.ceil(Math.abs(da) / 0.2);
      for (let i = 1; i <= n; i++) this.route.push({ x: Math.cos(a + (da * i) / n) * R, y: Math.sin(a + (da * i) / n) * R });
    }
    this.route.push({ x: 0, y: E.deckCall });
    this.routeDone = -1;
    this.prev = { s: probe.s, z: probe.z };
    probe.vs = probe.vz = probe.vh = probe.v = 0;
    this.go("boardDeck");
  }

  private boardDeck(t: number, dt: number) {
    if (this.routeDone < 0) {
      // walk the route
      const p = this.route[0];
      const bx = probe.s - ST;
      const by = TZ - probe.z;
      const dx = p.x - bx;
      const dy = p.y - by;
      const d = Math.hypot(dx, dy);
      const step = 4.5 * dt;
      const k = d <= step ? 1 : step / d;
      if (d <= step) this.route.shift();
      const heading = Math.atan2(-dy, dx);
      const yaw = probe.yaw + wrapPi(heading - probe.yaw) * Math.min(1, dt * 8);
      this.place(ST + bx + dx * k, TZ - (by + dy * k), REST + E.deck, yaw, dt);
      if (!this.route.length) {
        this.routeDone = t;
        this.from.yaw = probe.yaw;
      }
      return;
    }
    const u = t - this.routeDone;
    this.want.car = u < 3.9 ? 1 : 0;
    this.want.gate = u < 4.1 ? 1 : 0;
    const call = zOf(E.deckCall);
    const cab = zOf(E.cab);
    let z = call;
    let yaw: number;
    if (u < 1.0) yaw = this.from.yaw + wrapPi(IN - this.from.yaw) * ease(u / 1.0);
    else if (u < 3.0) {
      z = call + (cab - call) * ease((u - 1.0) / 2);
      yaw = IN;
    } else {
      z = cab;
      yaw = IN + Math.PI * ease((u - 3.0) / 1.2);
    }
    const inCab = z > zOf(E.doorway) - 0.4;
    if (inCab && probeAway.frame) probeAway.frame = null; // aboard: back on the ring's own terms
    this.place(inCab ? wrapS(ST) : ST, z, REST + (inCab ? this.car.h : E.deck), yaw, dt);
    if (u >= 5.4) {
      this.car.target = E.low;
      this.go("down");
    }
  }

  // ------------------------------------------------------------------ doors

  private doors(dt: number) {
    const r = dt / E.doors.time;
    const toward = (v: number, w: number) => (v < w ? Math.min(w, v + r) : Math.max(w, v - r));
    tetherCar.carDoor = toward(tetherCar.carDoor, this.want.car);
    tetherCar.stationDoor = toward(tetherCar.stationDoor, this.want.station);
    tetherCar.deckGate = toward(tetherCar.deckGate, this.want.gate);
  }

  // ------------------------------------------------------------------ the camera

  private camera(dt: number, camera: THREE.PerspectiveCamera) {
    const { pos, look } = this;
    const t = this.t;
    let blend = 1.4;
    switch (this.stage) {
      case "board":
        // from the forecourt as she rolls in, then closer as she turns to face out
        this.B(-4.6, 15.5, 2.3, pos).lerp(this.B(-2.4, 11.8, 1.75, this.tmp), ease((t - 3.5) / 2.3));
        this.B(0, 6.2, 1.2, look).lerp(this.B(0, 4.9, 1.0, this.tmp), ease((t - 3.0) / 2.3));
        blend = 1.2;
        break;
      case "up":
      case "down":
        this.orbit(dt);
        blend = 1.6;
        break;
      case "outDeck":
        this.B(4.8, 12.2, E.deck + 1.9, pos);
        this.B(0, 6.8, E.deck + 0.9, look);
        break;
      case "deck":
        this.chase(dt);
        blend = 1.0;
        break;
      case "boardDeck":
        if (this.routeDone < 0) {
          this.chase(dt);
          this.camFrom.copy(camera.position);
          this.lookFrom.copy(look);
          blend = 0;
        } else {
          this.B(-4.8, 12.2, E.deck + 1.9, pos);
          this.B(0, 6.4, E.deck + 0.9, look);
        }
        break;
      case "outStation":
        this.B(-4.4, 16.5, 2.4, pos);
        this.B(0, 8.0, 1.0, look);
        break;
    }
    const since = this.stage === "boardDeck" && this.routeDone >= 0 ? t - this.routeDone : t;
    const k = blend > 0 ? ease(since / blend) : 1;
    camera.position.lerpVectors(this.camFrom, pos, k);
    this.tmp.lerpVectors(this.lookFrom, look, k);
    camera.up.copy(this.up);
    camera.lookAt(this.tmp);
    if (Math.abs(camera.fov - E.fov) > 0.05) {
      camera.fov += (E.fov - camera.fov) * (1 - Math.exp(-3 * dt));
      camera.updateProjectionMatrix();
    }
  }

  /** the ride: circling the cabin, swinging wide and high as it climbs; drag to look around */
  private orbit(dt: number) {
    const c = this.cam;
    c.ox = Math.max(-1.6, Math.min(1.6, c.ox + input.lookDX * 0.004 + input.camTurn * 1.6 * dt));
    c.oy = Math.max(-0.5, Math.min(0.6, c.oy + input.lookDY * 0.003));
    input.lookDX = input.lookDY = input.zoom = 0;
    const u = clamp01((this.car.h - E.low) / (E.high - E.low));
    const w = this.still ? 0.5 : ease(Math.min(1, u * 1.4));
    const phi = (118 - 95 * ease(u)) * deg + c.ox;
    const R = 6.5 + 17 * w;
    const dz = 0.8 + 5.2 * ease(u) + c.oy * R;
    const h = this.car.h;
    this.B(Math.cos(phi) * R, E.cab + Math.sin(phi) * R, h + 1.4 + dz, this.pos);
    this.B(0, E.cab, h + 1.0, this.look);
  }

  /** on the deck: a chase camera in the deck's flat frame */
  private chase(dt: number) {
    const c = this.cam;
    c.yaw += input.lookDX * 0.0045 + input.camTurn * 2.2 * dt;
    c.pitch = Math.min(1.1, Math.max(-LOOK_UP - FLOOR_PITCH, c.pitch + input.lookDY * 0.0035));
    c.dist = Math.min(14, Math.max(2.5, c.dist * Math.exp(input.zoom * 0.0012)));
    input.lookDX = input.lookDY = input.zoom = 0;
    const idle = (performance.now() - input.lastLook) / 1000;
    if (idle > 1.5 && probe.speed > 2) c.yaw += wrapPi(probe.yaw - c.yaw) * (1 - Math.exp(-1.4 * dt));
    const kr = 1 - Math.exp(-12 * dt);
    c.yawS += wrapPi(c.yaw - c.yawS) * kr;
    c.pitchS += (c.pitch - c.pitchS) * kr;
    const tx = probe.s - ST;
    const ty = probe.h + 0.9;
    const tz = probe.z;
    // the orbit stops just above the deck; dragging further tilts the gaze up instead, to the sky
    const pp = Math.max(c.pitchS, -FLOOR_PITCH);
    const up = Math.max(0, -FLOOR_PITCH - c.pitchS);
    const cp = Math.cos(pp);
    // pull in when the truss or the car's shaft is in the way
    const ox = -Math.cos(c.yawS) * cp;
    const oz = -Math.sin(c.yawS) * cp;
    const oy = Math.sin(pp);
    let dist = c.dist;
    for (let i = 1; i <= 16; i++) {
      const d = (c.dist * i) / 16;
      const bx = tx + ox * d;
      const by = TZ - (tz + oz * d);
      const y = ty + oy * d;
      const inTruss = Math.abs(bx) < E.walk.truss + 0.2 && Math.abs(by) < E.walk.truss + 0.2;
      const inShaft = Math.abs(bx) < E.walk.shaftX && by > 2.4 && by < E.walk.shaftY && y < E.deck + 4.6;
      if (inTruss || inShaft) {
        dist = Math.max(1.2, (c.dist * (i - 1)) / 16);
        break;
      }
    }
    this.cDist += (dist - this.cDist) * (1 - Math.exp(-(dist < this.cDist ? 25 : 4) * dt));
    const cy = Math.max(E.deck + 0.5, ty + oy * this.cDist);
    const cx = tx + ox * this.cDist;
    const cz = tz + oz * this.cDist;
    this.pos.set(cx, cy, cz).applyMatrix4(this.M);
    if (up > 0) {
      const hd = Math.hypot(tx - cx, tz - cz);
      const e = Math.min(1.5, Math.atan2(ty - cy, hd) + up);
      const fx = Math.cos(c.yawS);
      const fz = Math.sin(c.yawS);
      this.look.set(cx + fx * Math.cos(e) * hd, cy + Math.sin(e) * hd, cz + fz * Math.cos(e) * hd).applyMatrix4(this.M);
    } else this.look.set(tx, ty, tz).applyMatrix4(this.M);
  }

  dispose() {
    if (this.stage !== "ambient" && this.stage !== "call") {
      probeAway.hold = false;
      probeAway.frame = null;
      if (useWorld.getState().mode === "elevator") useWorld.getState().setMode("pilot");
    }
    tetherCar.carDoor = tetherCar.stationDoor = tetherCar.deckGate = 0;
  }
}
