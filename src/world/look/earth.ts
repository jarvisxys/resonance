import * as THREE from "three/webgpu";
import { exp, mx_noise_float, positionWorld, sin, smoothstep, uniform, vec3 } from "three/tsl";

// Places on Earth (look/Space.tsx draws it), and the glow with which one of them answers a message
// sent from the Comms Array (comms/uplink.ts sets it).

/** Earth's turning globe (Space.tsx sets the mesh). `facing`: a longitude to bring round to face a
 *  point of the ring; while it is set the globe turns there and stays, else it just spins */
export const globe: { mesh: THREE.Object3D | null; facing: { lon: number; from: THREE.Vector3 } | null; rate: number } = {
  mesh: null,
  facing: null,
  rate: 0,
};

/** the fastest it turns to face somewhere (rad/s), and how eagerly */
const TURN = { most: 0.3, pull: 0.7, ease: 1.6 };
const v = new THREE.Vector3();
const q = new THREE.Quaternion();

/** one frame of the globe's turning (Space.tsx) */
export function spinGlobe(spin: number, dt: number) {
  const mesh = globe.mesh;
  if (!mesh?.parent) return;
  let want = spin;
  if (globe.facing) {
    // both as angles round the globe's own axis
    mesh.parent.getWorldQuaternion(q).invert();
    mesh.parent.getWorldPosition(v);
    v.subVectors(globe.facing.from, v).applyQuaternion(q);
    const ph = THREE.MathUtils.degToRad(globe.facing.lon + 180);
    const d = Math.atan2(v.x, v.z) - Math.atan2(-Math.cos(ph), Math.sin(ph)) - mesh.rotation.y;
    want += THREE.MathUtils.clamp(Math.atan2(Math.sin(d), Math.cos(d)) * TURN.pull, -TURN.most, TURN.most);
  }
  globe.rate += (want - globe.rate) * (1 - Math.exp(-dt * TURN.ease));
  mesh.rotation.y += globe.rate * dt;
}

/** a place on Earth (degrees) in world space, where it is right now; its direction from the centre */
export function earthPlace(lat: number, lon: number, out: THREE.Vector3) {
  const th = THREE.MathUtils.degToRad(90 - lat);
  const ph = THREE.MathUtils.degToRad(lon + 180);
  // three's sphere, the map's left edge at -180
  out.set(-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th));
  if (!globe.mesh) return out.set(0, 0, 1);
  globe.mesh.updateWorldMatrix(true, false);
  return out.transformDirection(globe.mesh.matrixWorld);
}

export const ANSWER_LOOK = {
  /** the point of light (m), the glow on the clouds round it (m) */
  core: 9,
  wide: 62,
  /** the light running out over the surface in waves: how fast (m/s), one every (s), how much the land
   *  swells with them (0..1), how bright the clouds and how far (m) */
  speed: 78,
  every: 1.7,
  beat: 0.5,
  clouds: 0.5,
  reach: 230,
  /** the country lit by it: how far (m), how bright the land and its cities turn */
  land: 185,
  ground: 1.5,
  cities: 7,
  color: [1.0, 0.74, 0.42] as const,
};

/** where it answers (world), seconds since the message arrived (below 0: nothing), its strength */
export const answer = { pos: uniform(new THREE.Vector3()), age: uniform(-1), level: uniform(0) };

/** the answer's light on Earth's surface: how cloudy it is there (clouds catch the glow), the land's
 *  own colour, and its cities (0..1) */
export function answerLight(cloud: THREE.Node<"float">, ground: THREE.Node<"vec3">, city: THREE.Node<"float">) {
  const A = ANSWER_LOOK;
  const a = answer.age;
  const d = positionWorld.sub(answer.pos).length();
  const core = exp(d.div(A.core).pow(2).negate()).mul(7);
  const wide = exp(d.div(-A.wide)).mul(cloud.mul(0.7).add(0.5)).mul(sin(a.mul(5)).mul(0.15).add(0.85)).mul(0.9);
  // the light runs out over the surface in slow, broad waves. Nothing is drawn for them: they show only
  // in what they cross, the land, its cities and the clouds (a drawn front reads as a target's circles)
  const rough = mx_noise_float(positionWorld.mul(0.013)).mul(38).add(mx_noise_float(positionWorld.mul(0.045)).mul(14));
  const since = a.sub(d.add(rough).max(0).div(A.speed)); // when the light here now left the centre
  const swell = sin(since.mul((Math.PI * 2) / A.every)).mul(0.5).add(0.5).mul(smoothstep(0, 0.8, since));
  const clouds = cloud.mul(cloud).mul(swell).mul(smoothstep(A.reach, 0, d)).mul(A.clouds);
  // the land comes up out of the night, its cities burning brighter, as the light reaches them
  const here = exp(d.div(A.land).pow(2).negate()).mul(smoothstep(0, 1.6, since)).mul(swell.mul(A.beat).add(1 - A.beat / 2));
  const land = ground.mul(A.ground).add(city.mul(city).mul(A.cities)).mul(here);
  const c = vec3(...A.color).mul(core.add(wide).add(land));
  return c.add(vec3(...A.color).mul(clouds)).mul(answer.level);
}
