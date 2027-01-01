import * as THREE from "three/webgpu";
import { rigMaterial } from "../assembly/rigs";
import { FPV } from "../look/fpv";
import { deltaS, upAt } from "../ring/geometry";
import { WINDOW_FIELD, hitWindow, nearWindow } from "../ring/shieldPass";
import { CAMERA, LINK, QUAD } from "./config";
import { Quad } from "./quad";
import { droneCmd, exitDrone, launch, nextMode, telemetry, useDrone } from "./state";
import { readSticks, resetKeyboardThrottle } from "./sticks";

// The flight loop behind DroneFlight.tsx: reads the sticks, steps the flight model at a fixed
// 240 Hz, handles arming, crashes and resets, writes the OSD's telemetry, and drives the
// camera: the FPV camera on the quad's nose (tilted up) or a chase view behind it.
//
// Keys: Space arm/disarm · M flight mode · C camera · V video (HD/analog) · [ ] camera tilt
//       R back to the pad · H help · K calibrate a radio · Esc leave

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const XA = new THREE.Vector3(1, 0, 0);

export class FlightLoop {
  readonly quad = new Quad();
  readonly group = new THREE.Group();
  private props: THREE.Object3D[] = [];
  private cache = new Map<string, THREE.Material>();
  private acc = 0;
  private crashT = 0;
  private armReq = false;
  private lastSwitch: boolean | null = null;
  private chaseInit = false;
  private tq = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private u = new THREE.Vector3();
  private f = new THREE.Vector3();
  private r = new THREE.Vector3();
  private cam = new THREE.Vector3();
  /** which side of the window's hex field it was on */
  private off = 0;

  constructor(scene: THREE.Object3D) {
    const tpl = scene.getObjectByName("rig_drone");
    if (tpl) {
      const m = tpl.clone(true);
      m.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) mesh.material = rigMaterial(mesh.material as THREE.Material, this.cache);
      });
      this.group.add(m);
      this.props = [0, 1, 2, 3].map((k) => m.getObjectByName(`drone_prop${k}`)).filter(Boolean) as THREE.Object3D[];
    }
    this.group.visible = false;
  }

  key(e: KeyboardEvent) {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const d = useDrone.getState();
    if (d.calibrating && e.code !== "Escape") return;
    switch (e.code) {
      case "Space":
        this.armReq = true;
        break;
      case "KeyM": {
        const m = nextMode(d.mode);
        useDrone.setState({ mode: m });
        if (!this.quad.armed) resetKeyboardThrottle(m === "cine" ? 0.5 : 0);
        break;
      }
      case "KeyC":
        useDrone.setState({ view: d.view === "fpv" ? "chase" : "fpv" });
        break;
      case "KeyV":
        useDrone.setState({ video: d.video === "hd" ? "analog" : "hd" });
        break;
      case "BracketLeft":
      case "BracketRight": {
        const T = CAMERA.tilts;
        const i = T.indexOf(d.tilt);
        const j = Math.max(0, Math.min(T.length - 1, (i < 0 ? 4 : i) + (e.code === "BracketRight" ? 1 : -1)));
        useDrone.setState({ tilt: T[j] });
        break;
      }
      case "KeyR":
        droneCmd.reset = true;
        break;
      case "KeyH":
        useDrone.setState({ help: !d.help });
        break;
      case "KeyK":
        useDrone.setState({ calibrating: true });
        break;
      case "Escape":
        if (d.calibrating) useDrone.setState({ calibrating: false });
        else exitDrone();
        break;
    }
  }

  frame(camera: THREE.PerspectiveCamera, aspect: number, rawDt: number, flying: boolean, reduced: boolean) {
    const d = useDrone.getState();
    const quad = this.quad;
    FPV.on.value = flying && d.view === "fpv" ? 1 : 0;
    FPV.analog.value = d.video === "analog" ? 1 : 0;
    FPV.barrel.value = CAMERA.barrel;
    this.group.visible = flying && d.view === "chase";
    if (!flying) {
      if (camera.near !== 0.1) {
        camera.near = 0.1;
        camera.updateProjectionMatrix();
      }
      return;
    }
    const dt = Math.min(rawDt, 0.05);
    quad.mode = d.mode;

    if (droneCmd.reset) {
      droneCmd.reset = false;
      quad.place(launch.s, launch.z, launch.h, launch.yaw);
      resetKeyboardThrottle(d.mode === "cine" ? 0.5 : 0);
      this.crashT = 0;
      this.chaseInit = false;
      this.off = quad.z - WINDOW_FIELD.z;
      telemetry.time = 0;
      useDrone.setState({ armed: false, crashed: false, warn: null });
    }

    const st = readSticks(dt, d.mode === "cine");
    // arming: Space / the OSD button toggles; a radio's arm switch is followed as it moves
    if (st.armSwitch !== null && st.armSwitch !== this.lastSwitch) {
      if (this.lastSwitch !== null && st.armSwitch !== quad.armed) this.armReq = true;
      this.lastSwitch = st.armSwitch;
    }
    if (droneCmd.arm) {
      droneCmd.arm = false;
      this.armReq = true;
    }
    if (this.armReq) {
      this.armReq = false;
      if (quad.armed) quad.armed = false;
      else if (this.crashT > 0) {
        /* wait for the reset */
      } else if (d.mode !== "cine" && st.thr > 0.12) {
        useDrone.setState({ warn: "THROTTLE HIGH · LOWER TO ARM" });
      } else {
        quad.armed = true;
        // the help card has done its job once you take off (H brings it back)
        useDrone.setState({ warn: null, help: false });
      }
      if (quad.armed !== d.armed) useDrone.setState({ armed: quad.armed });
    }

    // the flight model at a fixed step
    this.acc += dt;
    while (this.acc >= QUAD.step) {
      this.acc -= QUAD.step;
      const hit = quad.step(QUAD.step, st);
      if (hit?.crash && quad.armed && this.crashT === 0) {
        quad.armed = false;
        this.crashT = 2.6;
        telemetry.crashes++;
        useDrone.setState({ armed: false, crashed: true });
      }
    }
    if (this.crashT > 0) {
      this.crashT -= dt;
      if (this.crashT <= 0) droneCmd.reset = true;
    }
    if (quad.armed) telemetry.time += dt;

    // the window's hex field: its cells light as the quad comes up to it, and fire as it goes through
    const off = quad.z - WINDOW_FIELD.z;
    if (off * this.off < 0) hitWindow("drone", quad.p.x, quad.p.y, 0.75 + Math.min(0.6, quad.v.length() / 30));
    this.off = off || this.off;
    nearWindow("drone", quad.p.x, quad.p.y, off);

    // ---- telemetry ----
    const { u, f, r, v } = this;
    upAt(quad.s, u);
    f.set(0, 0, -1).applyQuaternion(quad.q);
    r.set(1, 0, 0).applyQuaternion(quad.q);
    telemetry.alt = quad.h - QUAD.skid;
    telemetry.speed = quad.v.length();
    telemetry.vario = quad.v.dot(u);
    telemetry.volts = quad.volts;
    telemetry.amps = quad.amps;
    telemetry.used = quad.used;
    telemetry.thr = quad.throttle;
    telemetry.pitch = Math.asin(Math.max(-1, Math.min(1, f.dot(u))));
    telemetry.roll = -Math.asin(Math.max(-1, Math.min(1, r.dot(u))));
    const hd = quad.heading();
    telemetry.heading = hd;
    const ds = deltaS(quad.s, launch.s);
    const dz = launch.z - quad.z;
    telemetry.home = Math.hypot(ds, dz, quad.h - launch.h);
    telemetry.homeDir = Math.atan2(dz, ds) - hd;
    const link = smoothstep(LINK.clean, LINK.noisy, telemetry.home);
    telemetry.lq = Math.round(100 - 62 * link);
    FPV.noise.value = link * LINK.maxNoise + (this.crashT > 0 ? 0.5 : 0);
    if (quad.volts / 4 < 3.5 && quad.armed && !d.warn) useDrone.setState({ warn: "LOW BATTERY · LAND SOON" });

    // ---- camera ----
    if (d.view === "fpv") {
      const vfov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(CAMERA.hfov) / 2) / aspect));
      const fov = Math.min(vfov, 118);
      if (Math.abs(camera.fov - fov) > 0.01 || camera.near !== 0.03) {
        camera.fov = fov;
        camera.near = 0.03;
        camera.updateProjectionMatrix();
      }
      this.tq.setFromAxisAngle(XA, THREE.MathUtils.degToRad(d.tilt));
      camera.position.copy(quad.p).addScaledVector(f, 0.06);
      camera.quaternion.copy(quad.q).multiply(this.tq);
    } else {
      const C = CAMERA.chase;
      if (Math.abs(camera.fov - C.fov) > 0.01 || camera.near !== 0.1) {
        camera.fov = C.fov;
        camera.near = 0.1;
        camera.updateProjectionMatrix();
      }
      // behind the quad along its heading on the floor, a little above, following smoothly
      const flat = v.copy(f).addScaledVector(u, -f.dot(u));
      if (flat.lengthSq() < 1e-4) flat.copy(r).cross(u);
      flat.normalize();
      const want = this.cam.copy(quad.p).addScaledVector(flat, -C.back).addScaledVector(u, C.up);
      if (!this.chaseInit) {
        camera.position.copy(want);
        this.chaseInit = true;
      } else camera.position.lerp(want, 1 - Math.exp(-C.follow * dt));
      camera.up.copy(u);
      camera.lookAt(quad.p);
    }

    // the model (chase view): its props spin with the thrust
    this.group.position.copy(quad.p);
    this.group.quaternion.copy(quad.q);
    const spin = (quad.armed ? 40 + quad.thrust * 6 : 0) * dt * (reduced ? 0.3 : 1);
    this.props.forEach((p, k) => (p.rotation.y += (k % 2 ? -1 : 1) * spin));
  }

  dispose() {
    this.cache.forEach((m) => m.dispose());
    FPV.on.value = 0;
  }
}
