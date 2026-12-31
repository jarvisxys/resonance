import type * as THREE from "three/webgpu";

// Shader warm-up for the city, run while the loader scene is still on screen.
// Effects registers how the current tier draws the city (its scene pass, with the
// extra outputs of the high tier); World's ReadySignal awaits it before reporting 100%,
// so the arrival does not stall on a compile at the handover.
//
// A compile only covers what the camera sees (it culls like a frame does), and the arrival
// never looks straight up at the ring's far side or wherever else a feature will swing the
// camera. Such features register those views here (`warmViews`); the warm-up compiles from
// each in turn too, so the first look there does not stall either.

type Warm = () => Promise<void>;

export const cityWarm: { run: Warm | null } = { run: null };

/** a view to compile from: where the camera stands and looks (world), its up and field of view */
export type WarmView = { from: THREE.Vector3; to: THREE.Vector3; up: THREE.Vector3; fov: number };

/** features' extra views; each entry returns its views (add on mount, delete on unmount) */
export const warmViews = new Set<() => WarmView[]>();

/** runs `compile` with the camera posed at each registered view in turn (the compile picks what
 *  it sees at once, so the camera is put back straight after each call) */
export async function warmFromViews(camera: THREE.PerspectiveCamera, compile: () => Promise<void>) {
  const views = [...warmViews].flatMap((get) => get());
  for (const v of views) {
    const pos = camera.position.clone();
    const quat = camera.quaternion.clone();
    const up = camera.up.clone();
    const fov = camera.fov;
    camera.position.copy(v.from);
    camera.up.copy(v.up);
    camera.lookAt(v.to);
    camera.fov = v.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const done = compile();
    camera.position.copy(pos);
    camera.quaternion.copy(quat);
    camera.up.copy(up);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    await done.catch(() => {});
  }
}
