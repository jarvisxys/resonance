import * as THREE from "three/webgpu";
import { cameraPosition, float, frontFacing, positionWorld, select, smoothstep, uniform } from "three/tsl";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { colors } from "@/styles/tokens";
import { frameAt } from "../ring/geometry";
import { BEAM } from "./kit";
import { LINE, TRAIN, carOffset, trains } from "./line";

// Puts a train model on the track each frame: one rigid frame per car (they follow
// the ring's curve like real articulated cars), doors that pop out and slide (only on
// the platform side), and the magnetic glow breathing with the bass. On the wall route
// the cars hang from the beam on slim hangers built here.
//
// Riders walk inside, so the shell is drawn from both sides and the window glass is
// clearer seen from inside than from outside.
//
// The model's materials are matched by name (scripts/blender/maglev_trains.py) and
// replaced here, so the look is tuned in code: change MATS, not the Blender file.

export type TrainStyle = "ceramic" | "glass";
export const TRAIN_URL: Record<TrainStyle, string> = {
  ceramic: "/models/maglev-ceramic.glb",
  glass: "/models/maglev-glass.glb",
};
export const DEFAULT_TRAIN: TrainStyle = "ceramic";

/** `?train=ceramic|glass` picks the train (both are built so they can be compared). */
export function chosenTrain(): TrainStyle {
  if (typeof window === "undefined") return DEFAULT_TRAIN;
  const q = new URLSearchParams(window.location.search).get("train");
  return q === "glass" || q === "ceramic" ? q : DEFAULT_TRAIN;
}

/** Door motion: out this far (plug door), then along this far. Matches DOOR in the Blender script. */
const DOOR = { out: 0.06, slide: 1.5, outShare: 0.2 };
/** Magnetic glow: resting level and how much the bass adds. */
const MAG = { rest: 0.7, swing: 2.2 };
/** Hangers (wall route): along each car, their length along the car and thickness. */
const HANGER = { at: [-3.4, 3.4], len: 2.6, thick: 0.22 };
/** Cabin light: how brightly the shell's inner faces, the floor and the seats glow (emissive, 0..1). */
const CABIN = { walls: 0.42, trim: 0.5, floor: 0.32, seats: 0.36 };
/** Window glass opacity seen from outside and from inside the car. */
const GLASS = { outside: 0.74, inside: 0.3 };
/**
 * Riding inside, the light lines (gangway frames, floor line) are a metre or two from the
 * camera and would bloom over the whole view: within `near` m they fade to `floor` of
 * their brightness, back to full by `far` m. From outside the train they look the same.
 */
const GLOW_NEAR = { near: 1.2, far: 5, floor: 0.3 };
/** The platform is on the +z side on both routes: doors on that side open. Blender side -1 is ring +z. */
const PLATFORM_SIDE = -1;

const CARS = ["head", "mid", "tail"] as const;
const ease = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function makeMaterials(env: THREE.Texture) {
  const near = smoothstep(float(GLOW_NEAR.near), float(GLOW_NEAR.far), positionWorld.distance(cameraPosition))
    .mul(1 - GLOW_NEAR.floor)
    .add(GLOW_NEAR.floor);
  const glow = (hex: string, k: number) => {
    const m = new THREE.MeshBasicNodeMaterial();
    m.colorNode = uniform(new THREE.Color(hex).multiplyScalar(k)).mul(near);
    return m;
  };
  const mag = new THREE.MeshBasicNodeMaterial();
  const level = uniform(MAG.rest);
  mag.colorNode = uniform(new THREE.Color(colors.ionCyan)).mul(level);
  // inside the car the shell is lit by the cabin lights: its inner faces glow softly (CABIN)
  const solid = (hex: string, roughness: number, metalness: number, glowK: number, envK = 0.9, inside = glowK) => {
    const m = new THREE.MeshStandardNodeMaterial({ color: hex, roughness, metalness, envMap: env, envMapIntensity: envK });
    // the night city lights it from all sides; keep it readable
    m.emissiveNode = uniform(new THREE.Color(hex)).mul(select(frontFacing, float(glowK), float(inside)));
    return m;
  };
  const mats: Record<string, THREE.Material> = {
    ceramic: solid(colors.ceramic, 0.26, 0.05, 0.09, 1.1, CABIN.walls),
    rib: solid(colors.ceramic, 0.3, 0.05, 0.12, 1.0, CABIN.walls),
    trim: solid("#121318", 0.35, 0.7, 0, 1.2, CABIN.trim),
    bellows: solid("#0b0c0f", 0.8, 0.1, 0, 0.3, CABIN.trim),
    interior: solid("#3a3d47", 0.6, 0.1, CABIN.floor, 0.3),
    seat: solid("#4a4e5a", 0.6, 0.1, CABIN.seats, 0.3),
    glass: (() => {
      const g = new THREE.MeshStandardNodeMaterial({
        color: "#0b1218",
        roughness: 0.04,
        metalness: 0.85,
        envMap: env,
        envMapIntensity: 1.6,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      g.opacityNode = select(frontFacing, float(GLASS.outside), float(GLASS.inside));
      return g;
    })(),
    glass_clear: new THREE.MeshStandardMaterial({
      color: "#a8dcea",
      roughness: 0.03,
      metalness: 0.3,
      envMap: env,
      envMapIntensity: 1.4,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    glow_cyan: glow(colors.ionCyan, 2.6),
    glow_white: glow("#e6eeff", 3),
    glow_red: glow("#ff2a1a", 2.6),
    cabin_light: glow("#fff2e0", 2.2),
    mag,
  };
  // the shell and the gangways are seen from inside too
  for (const k of ["ceramic", "rib", "trim", "bellows", "interior"]) mats[k].side = THREE.DoubleSide;
  const setMag = (x: number) => {
    level.value = x;
  };
  return { mats, setMag };
}

type Door = { node: THREE.Object3D; base: THREE.Vector3; slide: number; side: number };

export class TrainRig {
  readonly root = new THREE.Group();
  private cars: THREE.Object3D[] = [];
  private doors: Door[] = [];
  private mats: Record<string, THREE.Material>;
  private setMag: (x: number) => void;
  private m = new THREE.Matrix4();
  /** Geometry built here (the hangers), to dispose with the rig. */
  private own: THREE.BufferGeometry[] = [];

  constructor(
    gltf: GLTF,
    env: THREE.Texture,
    private k: number,
  ) {
    const { mats, setMag } = makeMaterials(env);
    this.mats = mats;
    this.setMag = setMag;
    const scene = gltf.scene.clone(true);
    // car roots by name; the glass set's names carry Blender's ".001" suffix ("head001")
    for (const kind of CARS) {
      const car = scene.children.find((c) => c.name.startsWith(kind));
      if (!car) throw new Error(`train model has no "${kind}" car`);
      this.cars.push(car);
    }
    for (const car of this.cars) {
      car.matrixAutoUpdate = false;
      this.root.add(car);
      car.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          const src = mesh.material as THREE.Material;
          const name = src.name.replace(/\.\d+$/, "");
          const mat = mats[name];
          if (mat) mesh.material = mat;
          if (name.startsWith("glass")) mesh.renderOrder = 2;
        }
        if (o !== car && o.name.startsWith("door")) {
          const ud = o.userData as { slide?: number; side?: number };
          this.doors.push({ node: o, base: o.position.clone(), slide: ud.slide ?? 1, side: ud.side ?? 1 });
        }
      });
      if (LINE.hang) car.add(this.hangers());
    }
  }

  /** Wall route: slim ceramic fins from the roof up into the beam's slot, a light line down each. */
  private hangers() {
    const g = new THREE.Group();
    const top = BEAM.bottom - LINE.floorH + 0.45;
    const h = top - (TRAIN.roof - 0.08);
    for (const x of HANGER.at) {
      const geo = (w: number, hh: number, d: number) => {
        const b = new THREE.BoxGeometry(w, hh, d);
        this.own.push(b);
        return b;
      };
      const fin = new THREE.Mesh(geo(HANGER.len, h, HANGER.thick), this.mats.ceramic);
      fin.position.set(x, TRAIN.roof - 0.08 + h / 2, 0);
      const foot = new THREE.Mesh(geo(HANGER.len + 0.9, 0.16, 0.9), this.mats.trim);
      foot.position.set(x, TRAIN.roof - 0.02, 0);
      for (const side of [-1, 1]) {
        const line = new THREE.Mesh(geo(HANGER.len - 0.3, 0.035, 0.01), this.mats.glow_cyan);
        line.position.set(x, TRAIN.roof + h * 0.55, side * (HANGER.thick / 2 + 0.006));
        g.add(line);
      }
      g.add(fin, foot);
    }
    return g;
  }

  update(reducedMotion: boolean, bass: number) {
    const train = trains[this.k];
    const h = LINE.floorH;
    this.cars.forEach((car, k) => {
      frameAt(train.s + carOffset(k), LINE.z, h, this.m);
      car.matrix.copy(this.m);
      car.matrixWorldNeedsUpdate = true;
    });
    const p = train.doors;
    const out = ease(clamp01(p / DOOR.outShare)) * DOOR.out;
    const along = ease(clamp01((p - DOOR.outShare) / (1 - DOOR.outShare))) * DOOR.slide;
    for (const d of this.doors) {
      // Blender +Y is glTF -Z; only the platform side opens
      const k = d.side === PLATFORM_SIDE ? 1 : 0;
      d.node.position.set(d.base.x + d.slide * along * k, d.base.y, d.base.z - d.side * out * k);
    }
    this.setMag(MAG.rest + MAG.swing * (reducedMotion ? 0.3 : bass * bass));
  }

  dispose() {
    Object.values(this.mats).forEach((m) => m.dispose());
    this.own.forEach((g) => g.dispose());
  }
}
