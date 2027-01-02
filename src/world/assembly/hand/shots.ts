import * as THREE from "three/webgpu";
import type { V3 } from "./config";

// The ride's cameras (the review film's, film.py), in the model's frame: x, y toward the boulevard, height.
// Each drifts through its shot; from one to the next the camera glides, so the visitor never loses the place.

type Shot = {
  /** it ends at this moment of the clip (s) */
  until: number;
  cam: readonly [V3, V3];
  look: readonly [V3, V3];
  /** vertical, on a wide screen (deg); 0 = the visitor's own lens */
  fov: number;
};

export const SHOTS = {
  board: [
    // from the side: it bows and lays its palm down
    { until: 6.0, cam: [[-14.5, 19.0, 3.6], [-12.6, 17.2, 5.4]], look: [[0, 0, 8.6], [0.3, 1.6, 1.9]], fov: 50 },
    // she rolls over the bridge
    { until: 10.6, cam: [[-4.4, 15.2, 3.3], [-3.6, 11, 3]], look: [[0.4, 4, 0.9], [0.2, -2, 1.2]], fov: 44 },
    // the fingers close
    { until: 15.0, cam: [[-5.9, 9.6, 3.2], [-4.3, 7.3, 2.5]], look: [[-0.1, -1.8, 1.7], [-0.1, -1.6, 1.6]], fov: 44 },
    // down, and the doors over her
    { until: 20.8, cam: [[-7.4, 11, 7], [-4.2, 9.6, 8.6]], look: [[0, -0.6, 0.6], [0, 0.4, -4.5]], fov: 46 },
  ],
  back: [
    { until: 6.3, cam: [[-4.2, 9.6, 8.6], [-6.8, 11, 5.4]], look: [[0, 0.4, -4.5], [0, -1.6, 1.2]], fov: 46 },
    { until: 9.4, cam: [[-5.4, 9.4, 3.3], [-4.6, 8.6, 2.8]], look: [[-0.1, -1.8, 1.5], [0, -1.2, 1.3]], fov: 44 },
    // back before her as she rolls off and turns round to watch it stand up: where the visitor takes over
    { until: 13.2, cam: [[-5.2, 12.4, 3.0], [-1.0, 18.4, 2.3]], look: [[0, 1.0, 1.3], [0, 4.0, 1.9]], fov: 0 },
  ],
} as const satisfies Record<string, readonly Shot[]>;

/** seconds from one shot into the next, and from the visitor's own camera into the first */
const GLIDE = 1.9;
const IN = 3.0;
/** on a narrow screen: this much of the wide picture's width stays in view, with no wider lens than (deg) */
const NARROW = { keep: 0.6, most: 74 };

const D = Math.PI / 180;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => {
  const u = clamp01(x);
  return u * u * u * (u * (u * 6 - 15) + 10);
};
/** a drift: nearly even, soft at both ends */
const drift = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u) * 0.6 + u * 0.4;
};

type View = { at: THREE.Vector3; to: THREE.Vector3; fov: number };
const view = (): View => ({ at: new THREE.Vector3(), to: new THREE.Vector3(), fov: 45 });

export class RideCam {
  private now = view();
  private next = view();
  private from = view();
  private home = 62;
  private t = 0;
  private shake = 0;
  private w = new THREE.Vector3();
  private u = new THREE.Vector3();

  constructor(
    /** the model's frame on the ring */
    private place: (x: number, y: number, h: number, out: THREE.Vector3) => THREE.Vector3,
    private up: THREE.Vector3,
    private still: boolean,
  ) {}

  /** from wherever the visitor's camera is */
  begin(camera: THREE.PerspectiveCamera) {
    this.t = 0;
    this.home = this.from.fov = camera.fov;
    this.from.at.copy(camera.position);
    camera.getWorldDirection(this.w);
    this.from.to.copy(camera.position).addScaledVector(this.w, 12);
  }

  /** something heavy came to rest (m) */
  jolt(k: number) {
    if (!this.still) this.shake = Math.max(this.shake, k);
  }

  private shot(s: Shot, start: number, t: number, aspect: number, out: View) {
    const u = drift((t - start) / (s.until - start));
    const mix = (a: V3, b: V3, v: THREE.Vector3) => this.place(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, v);
    mix(s.cam[0], s.cam[1], out.at);
    mix(s.look[0], s.look[1], out.to);
    out.fov = s.fov || this.home;
    if (!s.fov || aspect > (16 / 9) * NARROW.keep) return;
    // a narrow screen: a wider lens, and a step back for what it cannot hold
    const need = (Math.tan((s.fov / 2) * D) * (16 / 9) * NARROW.keep) / aspect;
    const most = Math.tan((NARROW.most / 2) * D);
    out.fov = (2 * Math.atan(Math.min(need, most))) / D;
    if (need > most) out.at.sub(out.to).multiplyScalar(Math.min(1.45, need / most)).add(out.to);
  }

  /** moves the camera: the clip's shots at its moment t */
  frame(dt: number, shots: readonly Shot[], t: number, camera: THREE.PerspectiveCamera, aspect: number) {
    this.t += dt;
    let i = shots.findIndex((s) => t < s.until);
    if (i < 0) i = shots.length - 1;
    const start = (k: number) => (k ? shots[k - 1].until : 0);
    const { now, next } = this;
    this.shot(shots[i], start(i), t, aspect, now);
    // gliding out of this shot, or still out of the one before
    const half = GLIDE / 2;
    const blend = (other: number, k: number) => {
      this.shot(shots[other], start(other), t, aspect, next);
      now.at.lerp(next.at, k);
      now.to.lerp(next.to, k);
      now.fov += (next.fov - now.fov) * k;
    };
    if (i + 1 < shots.length && t > shots[i].until - half) blend(i + 1, ease((t - shots[i].until + half) / GLIDE));
    else if (i > 0 && t < start(i) + half) blend(i - 1, 1 - ease((t - start(i) + half) / GLIDE));
    const k = ease(this.t / IN);
    if (k < 1) {
      now.at.lerpVectors(this.from.at, now.at, k);
      now.to.lerpVectors(this.from.to, now.to, k);
      now.fov = this.from.fov + (now.fov - this.from.fov) * k;
    }
    if (this.shake > 1e-3) {
      const a = this.shake;
      now.at.add(this.u.set(Math.sin(this.t * 61) * a, Math.sin(this.t * 53 + 1) * a, Math.sin(this.t * 47 + 2) * a));
      this.shake *= Math.exp(-dt * 7);
    }
    camera.position.copy(now.at);
    camera.up.copy(this.up);
    camera.lookAt(now.to);
    if (Math.abs(camera.fov - now.fov) > 0.02) {
      camera.fov = now.fov;
      camera.updateProjectionMatrix();
    }
  }

  /** the ride's views, for the city's shader warm-up (look/warm.ts) */
  views() {
    return [...SHOTS.board, ...SHOTS.back].map((s: Shot) => ({
      from: this.place(...s.cam[1], new THREE.Vector3()),
      to: this.place(...s.look[1], new THREE.Vector3()),
      up: this.up.clone(),
      fov: s.fov || this.home,
    }));
  }
}
