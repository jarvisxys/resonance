import * as THREE from "three/webgpu";
import { abs, exp, float, fract, length, max, mix, positionLocal, sin, smoothstep, step, time, uniform, uv, vec2, vec3 } from "three/tsl";
import { cityEnv } from "../bot/BotModel";
import { frameAt } from "../ring/geometry";
import { districtCenter } from "../ring/layout";
import { ELEVATOR } from "../elevator/config";
import { tetherCar } from "../elevator/state";
import { TOWERS } from "./config";

// Builds and runs the Docking Hub's tether (config.ts says what it is). Materials come from the
// model's names (body, panel, rail, window, amber, glow, glass, deckglass, sign, screen) and are
// swapped for the site's own: dark metal with the city's reflections, glass,
// and lights that move. The tether's car and doors follow the elevator (elevator/elevator.ts writes
// `tetherCar`); its lights stay dim below the Watcher hologram's head so the hologram reads cleanly.

const col = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/** the climber's light, seen from the street: a halo round it and a streak behind it */
const CLIMB = { halo: 16, haloRest: 0.35, trail: 40, trailR: 0.9, carMid: 1.7 };
/** where each part of the model is, for its height-driven lights: the tether's still parts, its
 *  car (which moves), its deck gates (at the deck) */
type Part = "tether" | "car" | "deck";
const DOOR_NAMES = ["car_door", "station_door", "deck_gate"] as const;
const ease = (x: number) => x * x * (3 - 2 * x);

export class Towers {
  readonly tether = new THREE.Group();
  private car: THREE.Object3D | null = null;
  private halo!: THREE.Sprite;
  private trail!: THREE.Mesh;
  private carH = uniform(ELEVATOR.low);
  private carV = uniform(0);
  private doors: { o: THREE.Object3D; sx: number; which: (typeof DOOR_NAMES)[number] }[] = [];
  private keep: { dispose(): void }[] = [];

  constructor(tetherScene: THREE.Object3D, private still: boolean) {
    const T = TOWERS.tether;
    frameAt(districtCenter(T.district) + T.ds, T.z, 0, this.tether.matrix);
    this.tether.matrixAutoUpdate = false;
    const tm = tetherScene.clone(true);
    this.car = tm.getObjectByName("tether_car") ?? null;
    const gates = tm.getObjectByName("deck_gate_root");
    if (this.car) this.dress(this.car, "car");
    if (gates) this.dress(gates, "deck");
    this.tether.add(this.dress(tm, "tether"));
    for (const which of DOOR_NAMES)
      for (const [side, sx] of [["L", -1], ["R", 1]] as const) {
        const o = tm.getObjectByName(`${which}_${side}`);
        if (o) this.doors.push({ o, sx, which });
      }
    this.tether.add(this.cable());
    if (this.car) this.climberLights();
    this.tether.updateMatrixWorld(true);
  }

  private k<X extends { dispose(): void }>(x: X) {
    this.keep.push(x);
    return x;
  }

  /** the site's materials for a model, by its material names */
  private dress(model: THREE.Object3D, part: Part) {
    const cache = new Map<string, THREE.Material>();
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.dressed) return;
      mesh.userData.dressed = true;
      const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
        const name = m.name.replace(/\.\d+$/, "");
        let out = cache.get(name);
        if (!out) {
          out = this.material(name, part);
          cache.set(name, out);
        }
        return out;
      });
      mesh.material = mats.length === 1 ? mats[0] : mats;
      mesh.frustumCulled = false;
    });
    return model;
  }

  private material(name: string, part: Part): THREE.Material {
    const C = TOWERS.colors;
    const t = this.still ? float(0) : time;
    // height above the floor: the car's parts ride with it, the deck's gates sit at the deck
    const h = part === "car" ? positionLocal.y.add(this.carH) : part === "deck" ? positionLocal.y.add(ELEVATOR.deck) : positionLocal.y;
    // the tether's lights stay low behind the Watcher hologram, full above its head
    const Hd = ELEVATOR.holo;
    const holo = mix(float(Hd.dim), float(1), smoothstep(Hd.from, Hd.clear, h));
    if (name === "glass" || name === "deckglass") {
      const deck = name === "deckglass";
      const g = new THREE.MeshStandardMaterial({
        color: deck ? "#4f7a94" : "#9cc4d6",
        metalness: 0.1,
        roughness: 0.04,
        transparent: true,
        opacity: deck ? 0.34 : 0.15,
        depthWrite: false,
        side: THREE.DoubleSide,
        envMap: cityEnv(),
        envMapIntensity: 1.6,
      });
      return this.k(g);
    }
    if (name === "body" || name === "panel") {
      return this.k(
        new THREE.MeshStandardMaterial({
          color: name === "body" ? "#0b0e15" : "#161b25",
          metalness: 0.85,
          roughness: name === "body" ? 0.3 : 0.42,
          envMap: cityEnv(),
          envMapIntensity: 1.1,
        }),
      );
    }
    const m = this.k(new THREE.MeshBasicNodeMaterial());
    switch (name) {
      case "rail": {
        // the climber's light trail: bright at the car, streaming away behind it, dashes running
        // the way it goes; a slow pulse while it waits
        const d = h.sub(this.carH);
        const behind = d.mul(this.carV.sign().negate()).max(0);
        const trail = exp(behind.mul(-0.05)).mul(step(0, behind)).mul(abs(this.carV).div(ELEVATOR.car.speed));
        const at = exp(abs(d).mul(-0.6));
        const run = smoothstep(0.75, 1, fract(h.mul(0.08).sub(t.mul(this.carV.mul(0.08))))).mul(trail);
        const idle = sin(h.mul(0.05).sub(t.mul(0.8))).mul(0.5).add(0.5).mul(0.25);
        m.colorNode = col(C.rail).mul(float(0.18).add(idle).add(trail.mul(1.2)).add(run.mul(1.5)).add(at.mul(2.5)));
        break;
      }
      case "amber":
        // a steady, soft warm line
        m.colorNode = mix(col(C.amber), vec3(1, 0.85, 0.7), 0.35).mul(sin(t.mul(1.6).sub(h.mul(0.09))).mul(0.15).add(0.75)).mul(holo);
        break;
      case "window": {
        // lit rooms behind smoked glass: a warm glow brighter toward the top, a dark sill
        const v = fract(h.div(0.55).sub(2.7 / 0.55));
        m.colorNode = col(C.window).mul(float(0.18).add(v.pow(2).mul(0.55))).mul(holo.add(0.25));
        break;
      }
      case "sign":
        m.colorNode = col(C.sign).mul(1.5).mul(holo);
        break;
      case "screen": {
        // indicator and call screens: a soft panel with a slow scan running down it
        const scan = smoothstep(0.92, 1, fract(positionLocal.y.mul(3).sub(t.mul(0.6))));
        m.colorNode = col(C.screen).mul(float(0.7).add(scan.mul(0.8))).mul(holo);
        break;
      }
      default: {
        // glow: the station's light lines, the cabin's lights (brighter while it moves), the deck's
        // handrail and the relay node's band
        const move = abs(this.carV).div(ELEVATOR.car.speed);
        m.colorNode = col(C.glow).mul(float(1.4).add(move.mul(part === "car" ? 1.5 : 0)).add(sin(t.mul(2)).mul(0.2))).mul(holo);
      }
    }
    return m;
  }

  /** the climber's halo and the streak it leaves on the tether, both brighter the faster it goes */
  private climberLights() {
    const C = TOWERS.colors;
    const Hd = ELEVATOR.holo;
    const move = abs(this.carV).div(ELEVATOR.car.speed).mul(smoothstep(Hd.from, Hd.clear + 6, this.carH));
    const hm = this.k(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    const d = length(uv().sub(vec2(0.5)));
    const fall = exp(d.mul(-11)).add(exp(d.mul(-30)).mul(1.5)).mul(smoothstep(0.5, 0.35, d));
    hm.colorNode = mix(col(C.glow), col(C.amber), 0.25).mul(fall).mul(move.mul(1.6).add(smoothstep(Hd.from, Hd.clear + 6, this.carH).mul(CLIMB.haloRest)));
    this.halo = new THREE.Sprite(hm);
    this.halo.scale.setScalar(CLIMB.halo);
    this.halo.frustumCulled = false;
    this.tether.add(this.halo);

    const tm = this.k(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
    const t = this.still ? float(0) : time;
    const v = uv().y; // 1 at the car, 0 at the tail
    const streak = smoothstep(0.55, 1, fract(v.mul(7).add(t.mul(3)))).mul(0.6).add(0.4);
    tm.colorNode = col(C.glow).mul(v.pow(2.6)).mul(streak).mul(move).mul(0.7);
    const g = this.k(new THREE.CylinderGeometry(CLIMB.trailR, CLIMB.trailR * 0.35, 1, 10, 1, true));
    g.translate(0, -0.5, 0);
    this.trail = new THREE.Mesh(g, tm);
    this.trail.frustumCulled = false;
    this.tether.add(this.trail);
  }

  /** the cable from the relay node toward the axis, pulses running up it */
  private cable() {
    const K = TOWERS.tether.cable;
    const m = this.k(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    const t = this.still ? float(0) : time;
    const h = positionLocal.y;
    const pulse = smoothstep(0.85, 1, fract(h.mul(0.015).sub(t.mul(0.35))));
    m.colorNode = col(TOWERS.colors.glow).mul(float(0.35).add(pulse.mul(2)));
    m.opacityNode = max(float(0.25), pulse).mul(smoothstep(K.to, K.to - 30, h));
    const g = this.k(new THREE.CylinderGeometry(K.r, K.r, K.to - K.from, 6, 1, true));
    g.translate(0, (K.from + K.to) / 2, 0);
    return new THREE.Mesh(g, m);
  }

  /** the car and the doors, where the elevator has them */
  update() {
    if (!this.car) return;
    const h = tetherCar.h;
    const v = tetherCar.v;
    this.car.position.y = h;
    // the cabin's middle, in the model's frame (glTF: toward the boulevard is -z)
    const cz = -ELEVATOR.cab;
    this.halo.position.set(0, h + CLIMB.carMid, cz);
    // the streak trails behind: below on the way up, above on the way down
    const len = CLIMB.trail * Math.min(1, Math.abs(v) / ELEVATOR.car.speed) + 0.01;
    this.trail.position.set(0, h + (v >= 0 ? 0 : CLIMB.carMid * 2), cz);
    this.trail.scale.set(1, v >= 0 ? len : -len, 1);
    this.trail.visible = Math.abs(v) > 0.05 && !this.still;
    this.carH.value = h;
    this.carV.value = v;
    const open = { car_door: tetherCar.carDoor, station_door: tetherCar.stationDoor, deck_gate: tetherCar.deckGate };
    for (const d of this.doors) d.o.position.x = d.sx * ELEVATOR.doors.travel * ease(open[d.which]);
  }

  dispose() {
    this.keep.forEach((d) => d.dispose());
  }
}
