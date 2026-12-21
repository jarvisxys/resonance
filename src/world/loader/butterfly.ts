import * as THREE from "three/webgpu";
import { clamp01, smooth } from "./stage";

// A glowing white butterfly: a little living light. Translucent wings drawn on a canvas
// that flap (with glides now and then), a soft halo, a real point light that lights
// whatever it passes, wispy trails of light behind it and glints shed from its wings.
// It wanders around a centre on a loose, fluttering orbit, and can be sent to perch on
// any object (it lands, then slowly opens and closes its wings).
// Its path is a pure function of time, so the trail is drawn through where it really
// was a moment ago: smooth curves at any frame rate, never a kinked polyline.
//
// Plain class, no React: a scene creates one, adds `root` to its scene and calls
// update() every frame. Reusable anywhere (the city could have them later).

// ---- look (tune freely) ----
const SPAN = 0.074; // one wing, hinge to tip (m)
const WING_GLOW = 3; // >1 so the bloom picks it up
const BODY_GLOW = 3.2;
const HALO = { size: 0.32, glow: 0.3, core: 0.07, coreGlow: 0.8 };
const LIGHT = { color: "#e6edff", intensity: 1.1, distance: 1.9 };

// ---- wings ----
const FLAP_HZ = 6.2;
const FLAP_UP = 1.2; // rad above flat at the top of the stroke
const FLAP_DOWN = -0.5;
const GLIDE_EVERY = 4.6; // s between glides
const GLIDE_FOR = 0.9; // s
const GLIDE_ANGLE = 0.28;
const BOB = 0.012; // the body lifts on every downstroke (m)

// ---- flight ----
const TURN_RATE = 6; // how fast it swings round to its heading
const BANK = 0.22; // lean per rad/s of turning
const NOSE_UP = 0.42; // body angle in flight (rad)
const LAND_TIME = 1.5; // s to fly onto a perch

// ---- trail and glints ----
/** the trail: `points` samples `every` seconds apart into the past, drawn as soft ribbons */
const TRAIL = { points: 72, every: 0.024, sink: 0.09 };
/** the strands of the trail: a bright core and wisps that drift apart with age, plus a faint haze */
const STRANDS = [
  { width: 0.0055, glow: 1.5, spread: 0.012, twist: 0 },
  { width: 0.0035, glow: 0.85, spread: 0.06, twist: 2.1 },
  { width: 0.003, glow: 0.7, spread: 0.075, twist: 4.2 },
  { width: 0.03, glow: 0.1, spread: 0.02, twist: 1 },
];
const GLINTS = { count: 110, rate: 30, life: [0.8, 1.8] as const, size: 0.0034, glow: 2.6 };

export type Orbit = {
  /** what it circles (world) */
  center: THREE.Vector3;
  /** radii of the loop around it (m), x and z */
  rx: number;
  rz: number;
  /** height band (world y) */
  y: [number, number];
  /** rad/s around the loop */
  speed: number;
};

function wingTexture() {
  // one right wing: hinge down the left edge, the head end at the top
  const S = 256;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const fore = new Path2D();
  fore.moveTo(4, 78);
  fore.bezierCurveTo(60, 10, 170, -4, 236, 22);
  fore.bezierCurveTo(252, 40, 246, 78, 214, 98);
  fore.bezierCurveTo(160, 126, 80, 132, 4, 126);
  fore.closePath();
  const hind = new Path2D();
  hind.moveTo(4, 122);
  hind.bezierCurveTo(90, 118, 176, 128, 186, 168);
  hind.bezierCurveTo(194, 206, 150, 232, 112, 236);
  hind.bezierCurveTo(96, 250, 70, 252, 58, 238); // a little tail
  hind.bezierCurveTo(30, 212, 10, 186, 4, 168);
  hind.closePath();

  const fill = (path: Path2D, cx: number, cy: number, r: number) => {
    const grad = g.createRadialGradient(cx, cy, 4, cx, cy, r);
    grad.addColorStop(0, "rgba(255,255,255,0.95)");
    grad.addColorStop(0.35, "rgba(240,244,255,0.55)");
    grad.addColorStop(1, "rgba(220,230,255,0.16)");
    g.fillStyle = grad;
    g.fill(path);
  };
  fill(fore, 20, 100, 240);
  fill(hind, 20, 130, 190);

  // veins fanning out from the hinge
  g.save();
  g.clip(fore);
  g.strokeStyle = "rgba(255,255,255,0.45)";
  g.lineWidth = 1.6;
  for (const [x, y] of [
    [236, 26],
    [226, 64],
    [200, 98],
    [150, 116],
    [90, 124],
  ]) {
    g.beginPath();
    g.moveTo(6, 104);
    g.quadraticCurveTo(x * 0.45, (y + 104) * 0.5 - 8, x, y);
    g.stroke();
  }
  g.restore();
  g.save();
  g.clip(hind);
  g.strokeStyle = "rgba(255,255,255,0.4)";
  for (const [x, y] of [
    [182, 160],
    [164, 204],
    [116, 232],
    [64, 232],
  ]) {
    g.beginPath();
    g.moveTo(6, 130);
    g.quadraticCurveTo(x * 0.5, (y + 130) * 0.5, x, y);
    g.stroke();
  }
  g.restore();

  // glowing rims, brightest at the outer edge
  g.shadowColor = "rgba(255,255,255,1)";
  g.shadowBlur = 12;
  g.strokeStyle = "rgba(255,255,255,0.95)";
  g.lineWidth = 3;
  g.stroke(fore);
  g.stroke(hind);
  g.shadowBlur = 0;
  // a few soft spots near the tips, like scales catching light
  for (const [x, y, r] of [
    [206, 40, 12],
    [180, 70, 8],
    [150, 196, 10],
  ]) {
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, "rgba(255,255,255,0.9)");
    s.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = s;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function glowTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.18, "rgba(235,242,255,0.55)");
  grad.addColorStop(0.5, "rgba(210,225,255,0.14)");
  grad.addColorStop(1, "rgba(200,220,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const additive = (opts: THREE.MeshBasicMaterialParameters = {}) =>
  new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    ...opts,
  });

const UP = new THREE.Vector3(0, 1, 0);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Butterfly {
  /** add this to the scene (trail and glints live in world space, so keep it at the origin) */
  readonly root = new THREE.Group();
  /** the butterfly itself */
  readonly body = new THREE.Group();
  readonly light = new THREE.PointLight(LIGHT.color, LIGHT.intensity, LIGHT.distance, 2);
  /** where it is (world), before the wingbeat bob */
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();

  private pose = new THREE.Group(); // flight attitude, under body
  private wingR: THREE.Mesh;
  private wingL: THREE.Mesh;
  private halo: THREE.Mesh;
  private core: THREE.Mesh;
  private wingTex = wingTexture();
  private glowTex = glowTexture();
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];

  private th0 = Math.random() * Math.PI * 2;
  private flapPh = 0;
  private yaw = 0;
  private bank = 0;
  private perchTo: THREE.Object3D | null = null;
  private perchAt = new THREE.Vector3();
  private perchT = 0;
  private landed = false;

  private trail = Array.from({ length: TRAIL.points }, () => new THREE.Vector3());
  private trailGeo: THREE.BufferGeometry;
  private stripeTex: THREE.CanvasTexture;
  private trailPos: Float32Array;
  private trailCol: Float32Array;

  private glints: THREE.InstancedMesh;
  private gl = Array.from({ length: GLINTS.count }, () => ({
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    life: 0,
    max: 1,
    seed: Math.random() * 50,
  }));
  private nextGlint = 0;
  private glintDebt = 0;

  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  private prev = new THREE.Vector3();
  private c3 = new THREE.Vector3();
  private c4 = new THREE.Vector3();

  constructor() {
    // wings: a plane hinged on the body axis, the head end towards +Z
    const wg = new THREE.PlaneGeometry(SPAN, SPAN);
    wg.translate(SPAN / 2, 0, 0);
    wg.rotateX(Math.PI / 2); // lie flat: the texture's top (the head end) goes to +Z
    const wm = additive({ map: this.wingTex, side: THREE.DoubleSide, color: new THREE.Color().setScalar(WING_GLOW) });
    this.wingR = new THREE.Mesh(wg, wm);
    this.wingL = new THREE.Mesh(wg, wm);
    this.wingL.scale.x = -1;
    // the body: a slim glowing capsule with two antennae
    const bg = new THREE.CapsuleGeometry(0.0034, SPAN * 0.5, 4, 8);
    bg.rotateX(Math.PI / 2);
    const bm = additive({ color: new THREE.Color().setScalar(BODY_GLOW) });
    const bodyMesh = new THREE.Mesh(bg, bm);
    const ag = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.002, 0, SPAN * 0.27),
      new THREE.Vector3(0.008, 0.012, SPAN * 0.5),
      new THREE.Vector3(0.016, 0.02, SPAN * 0.62),
      new THREE.Vector3(-0.002, 0, SPAN * 0.27),
      new THREE.Vector3(-0.008, 0.012, SPAN * 0.5),
      new THREE.Vector3(-0.016, 0.02, SPAN * 0.62),
    ]);
    ag.setIndex([0, 1, 1, 2, 3, 4, 4, 5]);
    const am = new THREE.LineBasicMaterial({ color: new THREE.Color().setScalar(1.6), transparent: true, opacity: 0.8, fog: false });
    const antennae = new THREE.LineSegments(ag, am);
    this.pose.add(this.wingR, this.wingL, bodyMesh, antennae);
    for (const o of [this.wingR, this.wingL, bodyMesh, antennae]) o.renderOrder = 13;

    // the glow around it: a wide soft halo and a hot little core, always facing the camera
    const hg = new THREE.PlaneGeometry(1, 1);
    this.halo = new THREE.Mesh(hg, additive({ map: this.glowTex, color: new THREE.Color().setScalar(HALO.glow) }));
    this.halo.scale.setScalar(HALO.size);
    this.core = new THREE.Mesh(hg, additive({ map: this.glowTex, color: new THREE.Color().setScalar(HALO.coreGlow) }));
    this.core.scale.setScalar(HALO.core);
    this.halo.renderOrder = this.core.renderOrder = 12;
    this.body.add(this.pose, this.halo, this.core, this.light);
    this.root.add(this.body);

    // trails: ribbons of light along where it has been, a few strands twisting round each other
    const n = TRAIL.points * STRANDS.length * 2;
    this.trailPos = new Float32Array(n * 3);
    this.trailCol = new Float32Array(n * 3);
    const uvs = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) uvs[i * 2 + 1] = i % 2; // across the ribbon: 0 one edge, 1 the other
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute("position", new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.trailGeo.setAttribute("color", new THREE.BufferAttribute(this.trailCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.trailGeo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    // soft across its width: bright down the middle, nothing at the edges
    const sc = document.createElement("canvas");
    sc.width = 4;
    sc.height = 64;
    const sg = sc.getContext("2d")!;
    const grad = sg.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, "#000");
    grad.addColorStop(0.3, "#444");
    grad.addColorStop(0.5, "#fff");
    grad.addColorStop(0.7, "#444");
    grad.addColorStop(1, "#000");
    sg.fillStyle = grad;
    sg.fillRect(0, 0, 4, 64);
    this.stripeTex = new THREE.CanvasTexture(sc);
    const idx: number[] = [];
    for (let s = 0; s < STRANDS.length; s++) {
      const o = s * TRAIL.points * 2;
      for (let i = 0; i < TRAIL.points - 1; i++) {
        const a = o + i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    this.trailGeo.setIndex(idx);
    const trail = new THREE.Mesh(this.trailGeo, additive({ vertexColors: true, map: this.stripeTex, side: THREE.DoubleSide }));
    trail.frustumCulled = false;
    trail.renderOrder = 11;
    this.root.add(trail);

    // glints shed from the wings, drifting down and twinkling out
    const gg = new THREE.OctahedronGeometry(GLINTS.size, 0);
    this.glints = new THREE.InstancedMesh(gg, additive(), GLINTS.count);
    this.glints.frustumCulled = false;
    this.glints.renderOrder = 12;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < GLINTS.count; i++) {
      this.glints.setMatrixAt(i, zero);
      this.glints.setColorAt(i, this.c.setRGB(0, 0, 0));
    }
    this.root.add(this.glints);

    this.mats.push(wm, bm, am, this.halo.material as THREE.Material, this.core.material as THREE.Material, trail.material as THREE.Material, this.glints.material as THREE.Material);
    this.geos.push(wg, bg, ag, hg, this.trailGeo, gg);
  }

  /** Fly onto `target` and settle at `local` (in its frame). null takes off again. */
  perch(target: THREE.Object3D | null, local?: THREE.Vector3) {
    if (target === this.perchTo) return;
    this.perchTo = target;
    if (local) this.perchAt.copy(local);
    this.perchT = 0;
    this.landed = false;
  }

  /** true once it has landed on its perch */
  get resting() {
    return this.landed;
  }

  /**
   * Where it is at time `t` (world), `perchT` seconds after being sent to its perch
   * (<= 0: not perching). Pure, so the trail can ask where it was a moment ago.
   */
  private where(out: THREE.Vector3, t: number, orbit: Orbit, k: number, perchT: number) {
    // a loose loop round the centre: speed, radius and height all breathe
    const th = this.th0 + orbit.speed * k * (t - (0.35 / 0.37) * Math.cos(t * 0.37));
    const rx = orbit.rx * (1 + 0.12 * Math.sin(t * 0.71 + 1));
    const rz = orbit.rz * (1 + 0.12 * Math.sin(t * 0.53));
    const [lo, hi] = orbit.y;
    const y = (lo + hi) / 2 + ((hi - lo) / 2) * (0.62 * Math.sin(t * 0.83 * k) + 0.38 * Math.sin(t * 1.9 * k + 2));
    out.set(
      orbit.center.x + Math.cos(th) * rx + Math.sin(t * 3.1) * 0.018 * k,
      y + Math.sin(t * 4.3) * 0.01 * k,
      orbit.center.z + Math.sin(th) * rz + Math.cos(t * 2.7) * 0.016 * k,
    );
    if (this.perchTo && perchT > 0) {
      const land = smooth(0, LAND_TIME, perchT);
      const at = this.perchTo.localToWorld(this.w.copy(this.perchAt));
      at.y += (1 - land) * Math.sin(land * Math.PI) * 0.12; // swoop in from above
      out.lerp(at, land);
    }
    return out;
  }

  update(dt: number, t: number, orbit: Orbit, camera: THREE.Camera, still = false) {
    const k = still ? 0.3 : 1;
    if (this.perchTo) {
      this.perchT += dt;
      this.perchTo.updateWorldMatrix(true, false);
    }
    const land = this.perchTo ? smooth(0, LAND_TIME, this.perchT) : 0;
    if (land >= 1 && !this.landed) {
      this.landed = true;
      this.burst(14);
    }
    this.where(this.pos, t, orbit, k, this.perchT);
    this.where(this.prev, t - 0.02, orbit, k, this.perchT - 0.02);
    this.vel.subVectors(this.pos, this.prev).divideScalar(0.02);

    // ---- wings: flapping, gliding now and then, slow fanning at rest ----
    const glide = smooth(0, 0.25, ((t % GLIDE_EVERY) / GLIDE_FOR)) * (1 - smooth(0.7, 1, (t % GLIDE_EVERY) / GLIDE_FOR));
    const gliding = still ? 0 : glide * (1 - land);
    this.flapPh += dt * FLAP_HZ * Math.PI * 2 * (1 - gliding * 0.9) * (still ? 0.25 : 1);
    // a sharp downstroke and a slower recovery
    const s = Math.sin(this.flapPh);
    const stroke = s > 0 ? s : -Math.pow(-s, 0.7);
    let a = (FLAP_UP + FLAP_DOWN) / 2 + ((FLAP_UP - FLAP_DOWN) / 2) * stroke;
    a = a * (1 - gliding) + GLIDE_ANGLE * gliding;
    // at rest: wings mostly closed up, slowly opening flat and folding again
    const rest = 0.25 + 1.1 * (0.5 + 0.5 * Math.sin(t * 1.7));
    a = a * (1 - land) + rest * land;
    this.wingR.rotation.z = a;
    this.wingL.rotation.z = -a;
    const bob = BOB * stroke * (1 - gliding) * (1 - land);

    // ---- attitude: nose along its path, banking into turns; on a perch, sit on it ----
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (speed > 0.02) {
      const want = Math.atan2(this.vel.x, this.vel.z);
      const dy = wrap(want - this.yaw);
      const turn = dy * TURN_RATE;
      this.yaw += dy * Math.min(1, TURN_RATE * dt); // never past the heading, even on a slow frame
      this.bank += (THREE.MathUtils.clamp(-turn * BANK, -0.7, 0.7) - this.bank) * Math.min(1, dt * 5);
    }
    const climb = THREE.MathUtils.clamp(this.vel.y * 1.5, -0.4, 0.5);
    this.q.setFromEuler(new THREE.Euler(-(NOSE_UP + climb) * (1 - land), this.yaw, this.bank * (1 - land), "YXZ"));
    if (this.perchTo && land > 0) {
      // facing the way its perch faces, a little turned
      const pq = this.perchTo.getWorldQuaternion(new THREE.Quaternion());
      pq.multiply(new THREE.Quaternion().setFromAxisAngle(UP, 0.5));
      this.q.slerp(pq, land);
    }
    this.body.position.copy(this.pos).addScaledVector(UP, bob);
    this.pose.quaternion.copy(this.q);

    // glow faces the camera and breathes with the wings
    this.halo.quaternion.copy(camera.quaternion);
    this.core.quaternion.copy(camera.quaternion);
    const beat = 0.85 + 0.15 * Math.cos(this.flapPh);
    this.halo.scale.setScalar(HALO.size * (beat * (1 - land) + 0.9 * land)); // still glowing at rest
    this.light.intensity = LIGHT.intensity * beat;

    this.root.updateMatrixWorld(true);
    this.updateTrail(t, orbit, k, camera, still, land);
    this.updateGlints(dt, t, orbit, k, still, land);
  }

  private updateTrail(t: number, orbit: Orbit, k: number, camera: THREE.Camera, still: boolean, land: number) {
    // where it was, every few hundredths of a second back; old trail sinks as it fades
    const tr = this.trail;
    const N = TRAIL.points;
    for (let i = 0; i < N; i++) {
      const age = i * TRAIL.every;
      this.where(tr[i], t - age, orbit, k, this.perchT - age);
      tr[i].y -= TRAIL.sink * Math.pow(age, 1.4);
    }
    const camPos = camera.getWorldPosition(this.c3);
    const tan = new THREE.Vector3();
    const side = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    const up = new THREE.Vector3();
    const p = new THREE.Vector3();
    const fade = (still ? 0.4 : 1) * (1 - land * 0.9);
    STRANDS.forEach((st, s) => {
      for (let i = 0; i < N; i++) {
        const base = tr[i];
        tan.subVectors(tr[Math.max(0, i - 1)], tr[Math.min(N - 1, i + 1)]);
        if (tan.lengthSq() < 1e-12) tan.set(0, 0, 1);
        tan.normalize();
        toCam.subVectors(camPos, base).normalize();
        side.crossVectors(tan, toCam);
        if (side.lengthSq() < 1e-12) side.set(1, 0, 0);
        side.normalize();
        up.crossVectors(side, tan).normalize();
        const f = i / (N - 1);
        // wisps drift apart with age and twist slowly round the core
        const spread = st.spread * Math.pow(f, 1.2);
        const ph = f * 7 - t * 1.3 + st.twist;
        p.copy(base)
          .addScaledVector(side, Math.sin(ph) * spread)
          .addScaledVector(up, Math.cos(ph * 0.8 + st.twist) * spread * 0.6);
        const wdt = st.width * (1 - f * 0.6) * 0.5;
        const v = (s * N + i) * 2 * 3;
        this.trailPos[v] = p.x + side.x * wdt;
        this.trailPos[v + 1] = p.y + side.y * wdt;
        this.trailPos[v + 2] = p.z + side.z * wdt;
        this.trailPos[v + 3] = p.x - side.x * wdt;
        this.trailPos[v + 4] = p.y - side.y * wdt;
        this.trailPos[v + 5] = p.z - side.z * wdt;
        // fades in just behind the body and out along its length
        const bright = st.glow * Math.pow(1 - f, 1.6) * smooth(0, 0.05, f) * fade;
        for (let e = 0; e < 6; e += 3) {
          this.trailCol[v + e] = bright * 0.92;
          this.trailCol[v + e + 1] = bright * 0.95;
          this.trailCol[v + e + 2] = bright;
        }
      }
    });
    this.trailGeo.attributes.position.needsUpdate = true;
    this.trailGeo.attributes.color.needsUpdate = true;
  }

  /** a puff of glints (on landing, say) */
  burst(n: number) {
    for (let i = 0; i < n; i++) this.spawnGlint(0.12);
  }

  private spawnGlint(kick = 0.03, at?: THREE.Vector3) {
    const g = this.gl[this.nextGlint];
    this.nextGlint = (this.nextGlint + 1) % GLINTS.count;
    if (at) {
      // somewhere along the way it came this frame, within a wingspan of the body
      g.p.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(SPAN * 1.6).add(at);
    } else {
      // somewhere on a wing (its local frame: hinge at x 0, span along +x)
      const wing = Math.random() < 0.5 ? this.wingR : this.wingL;
      wing.localToWorld(g.p.set(Math.random() * SPAN * 0.9, 0, (Math.random() - 0.5) * SPAN * 0.8));
    }
    g.v.set((Math.random() - 0.5) * kick, (Math.random() - 0.3) * kick, (Math.random() - 0.5) * kick);
    g.v.addScaledVector(this.vel, -0.08);
    g.max = GLINTS.life[0] + Math.random() * (GLINTS.life[1] - GLINTS.life[0]);
    g.life = g.max;
  }

  private updateGlints(dt: number, t: number, orbit: Orbit, k: number, still: boolean, land: number) {
    if (!still) {
      this.glintDebt += dt * GLINTS.rate * (1 - land * 0.8);
      while (this.glintDebt >= 1) {
        this.glintDebt -= 1;
        const back = Math.random() * dt;
        this.spawnGlint(0.03, this.where(this.c4, t - back, orbit, k, this.perchT - back));
      }
    }
    const sc = new THREE.Vector3();
    for (let i = 0; i < GLINTS.count; i++) {
      const g = this.gl[i];
      if (g.life <= 0) {
        this.glints.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        continue;
      }
      g.life -= dt;
      g.v.y -= 0.06 * dt; // drifting down, barely
      g.v.multiplyScalar(Math.exp(-1.6 * dt));
      g.p.addScaledVector(g.v, dt);
      const f = clamp01(g.life / g.max);
      const tw = 0.55 + 0.45 * Math.sin(g.seed + (g.max - g.life) * 22);
      this.q.setFromAxisAngle(UP, g.seed + g.life * 3);
      this.glints.setMatrixAt(i, this.m.compose(g.p, this.q, sc.setScalar((0.5 + f) * tw)));
      this.glints.setColorAt(i, this.c.setRGB(0.9, 0.94, 1).multiplyScalar(GLINTS.glow * f * f * tw));
    }
    this.glints.instanceMatrix.needsUpdate = true;
    if (this.glints.instanceColor) this.glints.instanceColor.needsUpdate = true;
  }

  dispose() {
    for (const m of this.mats) m.dispose();
    for (const g of this.geos) g.dispose();
    this.wingTex.dispose();
    this.stripeTex.dispose();
    this.glowTex.dispose();
  }
}
