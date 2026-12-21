import * as THREE from "three/webgpu";
import { abs, dot, float, normalView, positionViewDirection, positionWorld, pow, smoothstep, uniform, uv } from "three/tsl";
import { clamp01 } from "./stage";

// Little effects the loader scenes share: light you can see (a beam in dusty air),
// the dust itself, welding sparks, and a floor. Plain factories, no React: the scenes
// own them in their directors and update them each frame.

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

/**
 * A visible beam: an open cone, bright along its axis and towards the lamp, fading out
 * at its silhouette (facing ratio), with distance, and where it meets the floor, so
 * there is never a hard edge. Additive, so it reads as light in the air.
 */
export function makeBeam({
  radius,
  length,
  color,
  intensity = 1,
  floorY = 0,
}: {
  radius: number;
  length: number;
  color: THREE.ColorRepresentation;
  intensity?: number;
  floorY?: number;
}) {
  const geo = new THREE.ConeGeometry(radius, length, 64, 1, true);
  geo.translate(0, -length / 2, 0); // apex at the origin, opening down -Y
  const uColor = uniform(new THREE.Color(color));
  const uIntensity = uniform(intensity);
  const uFloor = uniform(floorY);
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const along = uv().y; // 1 at the lamp, 0 at the far end
  const facing = pow(abs(dot(normalView, positionViewDirection)), float(2.2));
  const fall = pow(along, float(1.8)).mul(float(1).sub(smoothstep(0.965, 1, along)));
  const floorFade = smoothstep(uFloor, uFloor.add(0.45), positionWorld.y);
  mat.colorNode = uColor.mul(facing.mul(fall).mul(floorFade).mul(uIntensity).mul(0.5));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  const dir = new THREE.Vector3();
  return {
    mesh,
    uIntensity,
    /** Put the apex at `from`, pointing at `to`. */
    aim(from: THREE.Vector3, to: THREE.Vector3) {
      mesh.position.copy(from);
      dir.subVectors(to, from).normalize();
      mesh.quaternion.setFromUnitVectors(DOWN, dir);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Dust in the air: tiny motes drifting in a box, visible only where a light catches
 * them. `lit(p)` says how much light a point gets (0..1+); the scene supplies it.
 */
export function makeDust({
  count,
  min,
  max,
  color = "#ffe9cf",
  size = 0.0032,
}: {
  count: number;
  min: [number, number, number];
  max: [number, number, number];
  color?: THREE.ColorRepresentation;
  size?: number;
}) {
  const geo = new THREE.OctahedronGeometry(size, 0);
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = 11;
  const base = new THREE.Color(color);
  const lo = new THREE.Vector3(...min);
  const hi = new THREE.Vector3(...max);
  const ps = Array.from({ length: count }, () => ({
    p: new THREE.Vector3(
      lo.x + Math.random() * (hi.x - lo.x),
      lo.y + Math.random() * (hi.y - lo.y),
      lo.z + Math.random() * (hi.z - lo.z),
    ),
    seed: Math.random() * 100,
    s: 0.5 + Math.random() * 0.9,
  }));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const c = new THREE.Color();
  const span = new THREE.Vector3().subVectors(hi, lo);
  for (let i = 0; i < count; i++) mesh.setColorAt(i, c.setRGB(0, 0, 0));
  return {
    mesh,
    update(dt: number, t: number, lit: (p: THREE.Vector3) => number, still = false) {
      const k = still ? 0 : 1;
      for (let i = 0; i < count; i++) {
        const d = ps[i];
        // slow convection: a lazy curl of drift, a little sinking
        d.p.x += Math.sin(t * 0.21 + d.seed) * 0.018 * dt * k;
        d.p.y += (Math.sin(t * 0.17 + d.seed * 1.7) * 0.012 - 0.004) * dt * k;
        d.p.z += Math.cos(t * 0.19 + d.seed * 0.6) * 0.018 * dt * k;
        for (const ax of ["x", "y", "z"] as const) {
          if (d.p[ax] < lo[ax]) d.p[ax] += span[ax];
          else if (d.p[ax] > hi[ax]) d.p[ax] -= span[ax];
        }
        const twinkle = 0.55 + 0.45 * Math.sin(t * (1.3 + d.s) + d.seed * 3);
        const l = clamp01(lit(d.p)) * twinkle;
        mesh.setColorAt(i, c.copy(base).multiplyScalar(l * 2.4));
        q.setFromAxisAngle(UP, d.seed + t * 0.5 * k);
        m.compose(d.p, q, sc.setScalar(d.s));
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** How much a cone of light (apex, unit axis, half-angle) lights a point: 1 on the axis, 0 outside. */
export function inCone(p: THREE.Vector3, apex: THREE.Vector3, axis: THREE.Vector3, halfAngle: number, reach: number) {
  const vx = p.x - apex.x;
  const vy = p.y - apex.y;
  const vz = p.z - apex.z;
  const along = vx * axis.x + vy * axis.y + vz * axis.z;
  if (along <= 0 || along > reach) return 0;
  const r2 = vx * vx + vy * vy + vz * vz - along * along;
  const rMax = Math.tan(halfAngle) * along;
  const r = Math.sqrt(Math.max(0, r2)) / rMax;
  if (r >= 1) return 0;
  return (1 - r * r) * (1 - along / reach) * Math.min(1, 1.2 / (0.3 + along));
}

/**
 * Hot sparks: thin streaks thrown out on a burst, falling, skittering on the floor
 * and cooling from white to orange to nothing.
 */
export function makeSparks({
  count = 160,
  floorAt = () => 0,
}: {
  count?: number;
  /** floor height under a point, for the bounce */
  floorAt?: (x: number, z: number) => number;
}) {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;
  const sp = Array.from({ length: count }, () => ({
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    life: 0,
    max: 1,
  }));
  let next = 0;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const c = new THREE.Color();
  const hot = new THREE.Color("#fff2d6");
  const warm = new THREE.Color("#ffab4a");
  const cool = new THREE.Color("#ff4a12");
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, zero);
    mesh.setColorAt(i, c.setRGB(0, 0, 0));
  }
  return {
    mesh,
    /** Throw `n` sparks from `at`, mostly outward from `normal`. */
    burst(at: THREE.Vector3, n: number, speed = 2.2, normal?: THREE.Vector3) {
      for (let k = 0; k < n; k++) {
        const s = sp[next];
        next = (next + 1) % count;
        s.p.copy(at);
        dir.set(Math.random() - 0.5, Math.random() * 0.9 + 0.1, Math.random() - 0.5).normalize();
        if (normal) dir.addScaledVector(normal, 0.9).normalize();
        s.v.copy(dir).multiplyScalar(speed * (0.35 + Math.random() * 0.9));
        s.max = 0.35 + Math.random() * 0.6;
        s.life = s.max;
      }
    },
    update(dt: number) {
      for (let i = 0; i < count; i++) {
        const s = sp[i];
        if (s.life <= 0) {
          mesh.setMatrixAt(i, zero);
          continue;
        }
        s.life -= dt;
        s.v.y -= 9.8 * dt;
        s.v.multiplyScalar(Math.exp(-0.9 * dt)); // air drag
        s.p.addScaledVector(s.v, dt);
        const fy = floorAt(s.p.x, s.p.z);
        if (s.p.y < fy + 0.004 && s.v.y < 0) {
          s.p.y = fy + 0.004;
          s.v.y *= -0.32; // bounce and skitter
          s.v.x *= 0.6;
          s.v.z *= 0.6;
        }
        const f = Math.max(0, s.life / s.max); // 1 new .. 0 dead
        const speed = s.v.length();
        if (speed > 1e-4) q.setFromUnitVectors(UP, dir.copy(s.v).divideScalar(speed));
        // streak length follows speed (motion blur), thin and bright
        sc.set(0.0022, Math.min(0.09, 0.012 + speed * 0.018), 0.0022);
        m.compose(s.p, q, sc);
        mesh.setMatrixAt(i, m);
        if (f > 0.6) c.copy(warm).lerp(hot, (f - 0.6) / 0.4);
        else c.copy(cool).lerp(warm, f / 0.6);
        mesh.setColorAt(i, c.multiplyScalar(6 * f * f + 0.4 * f));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** A dark studio floor: slightly polished concrete, so lamps leave soft, broken reflections. */
export function makeFloor({ size = 24, color = "#26262c", roughness = 0.62 } = {}) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(256, 256);
  // value noise at a few scales: roughness varies, so reflections break up
  const rnd = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x: number, y: number, f: number) => {
    const xi = Math.floor(x * f);
    const yi = Math.floor(y * f);
    const xf = x * f - xi;
    const yf = y * f - yi;
    const w = (i: number, j: number) => rnd(((xi + i) % f) + 0.5, ((yi + j) % f) + 0.5);
    const sx = xf * xf * (3 - 2 * xf);
    const sy = yf * yf * (3 - 2 * yf);
    return (w(0, 0) * (1 - sx) + w(1, 0) * sx) * (1 - sy) + (w(0, 1) * (1 - sx) + w(1, 1) * sx) * sy;
  };
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const v = y / 256;
      const n = noise(u, v, 4) * 0.5 + noise(u, v, 16) * 0.3 + noise(u, v, 64) * 0.2;
      const g = Math.round(150 + (n - 0.5) * 150);
      const i = (y * 256 + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = g;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const rough = new THREE.CanvasTexture(c);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(size / 3, size / 3);
  const albedo = rough.clone();
  albedo.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ color, roughness, roughnessMap: rough, map: albedo, metalness: 0 });
  const geo = new THREE.PlaneGeometry(size, size);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
      rough.dispose();
      albedo.dispose();
    },
  };
}

/** A canvas-backed screen texture (synth display, pod charge readout). */
export function makeScreen(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { canvas, ctx, texture };
}
