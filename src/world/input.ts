// Keyboard, mouse and touch input, read every frame. Kept outside React so key
// repeats and pointer moves never cause re-renders.
//
// Desktop: WASD / arrows move (relative to the camera), Shift boosts, Space hops,
//          drag with the mouse to look around (up at the ring too), wheel zooms,
//          Q / E turn the camera, F uses what's in front of you (a lift).
// Touch:   left side is a joystick; drag on the right side looks, tap it to hop.

export const input = {
  moveX: 0, // -1..1, + = right of the camera
  moveY: 0, // -1..1, + = away from the camera
  boost: false,
  hopQueued: false,
  actionQueued: false, // F: use what's in front of you (the Loop line's lift)
  useQueued: false, // the same F press, for machines that aren't the lift (read it with takeUse)
  useAt: 0, // performance.now() of that press
  up: false, // Space held (raises an arm's tool while driving one)
  camTurn: 0, // Q / E
  lookDX: 0, // accumulated pointer deltas (px), consumed by the camera
  lookDY: 0,
  zoom: 0, // accumulated wheel delta, consumed by the camera
  lastLook: -1e9, // performance.now() of the last manual camera move
};

/** An F press for a machine (Assembly District, Foundry Press): true once per press, and only
 *  while it is fresh, so a press made elsewhere never fires something you walk up to later.
 *  Call it only when you have something to offer. */
export function takeUse(maxAge = 400) {
  if (!input.useQueued) return false;
  input.useQueued = false;
  return performance.now() - input.useAt < maxAge;
}

/** Written by CameraDirector: camera yaw in heading space (read by the physics) and
 *  arrival-shot progress 0..1 (read by the Probe, which turns to face you at the end). */
export const view = { yaw: 0, arrival: 0 };

const keys = new Set<string>();
/** whether a key (KeyboardEvent.code) is held: for modes that read keys of their own (the drone) */
export const isHeld = (code: string) => keys.has(code);

const recompute = () => {
  const k = (...codes: string[]) => codes.some((c) => keys.has(c));
  input.moveY = (k("KeyW", "ArrowUp") ? 1 : 0) - (k("KeyS", "ArrowDown") ? 1 : 0);
  input.moveX = (k("KeyD", "ArrowRight") ? 1 : 0) - (k("KeyA", "ArrowLeft") ? 1 : 0);
  input.boost = k("ShiftLeft", "ShiftRight");
  input.up = k("Space");
  input.camTurn = (k("KeyE") ? 1 : 0) - (k("KeyQ") ? 1 : 0);
  if (input.camTurn) input.lastLook = performance.now();
};

const typing = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
};

const onUi = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t?.closest("a, button, nav, header");
};

/**
 * Attaches listeners; `onActivate` fires on the first deliberate input (key, click
 * or tap), which is what hands control from the arrival shot to the Probe.
 */
export function attachInput(surface: HTMLElement, onActivate: () => void) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Tab") return;
    onActivate();
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
    if (e.code === "Space" && !e.repeat) input.hopQueued = true;
    if (e.code === "KeyF" && !e.repeat) {
      input.actionQueued = input.useQueued = true;
      input.useAt = performance.now();
    }
    keys.add(e.code);
    recompute();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
    recompute();
  };
  const onBlur = () => {
    keys.clear();
    recompute();
    dragId = null;
    stickId = null;
    lookId = null;
    input.moveX = input.moveY = 0;
  };

  // pointers: one joystick (touch), one look drag (mouse or touch)
  let stickId: number | null = null;
  let lookId: number | null = null;
  let dragId: number | null = null;
  let sx = 0;
  let sy = 0;
  let lx = 0;
  let ly = 0;
  let downX = 0;
  let downY = 0;
  let downT = 0;

  const onPointerDown = (e: PointerEvent) => {
    if (onUi(e)) return;
    onActivate();
    if (e.pointerType === "mouse") {
      dragId = e.pointerId;
      lx = e.clientX;
      ly = e.clientY;
      surface.setPointerCapture?.(e.pointerId);
      surface.dataset.dragging = "true";
      return;
    }
    const rect = surface.getBoundingClientRect();
    if (e.clientX - rect.left < rect.width * 0.45 && stickId === null) {
      stickId = e.pointerId;
      sx = e.clientX;
      sy = e.clientY;
    } else if (lookId === null) {
      lookId = e.pointerId;
      lx = downX = e.clientX;
      ly = downY = e.clientY;
      downT = performance.now();
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerId === stickId) {
      const R = 60;
      input.moveX = Math.max(-1, Math.min(1, (e.clientX - sx) / R));
      input.moveY = Math.max(-1, Math.min(1, -(e.clientY - sy) / R));
      input.boost = Math.hypot(e.clientX - sx, e.clientY - sy) > R * 1.6;
    } else if (e.pointerId === lookId || e.pointerId === dragId) {
      const k = e.pointerType === "mouse" ? 1 : 1.4;
      input.lookDX += (e.clientX - lx) * k;
      input.lookDY += (e.clientY - ly) * k;
      lx = e.clientX;
      ly = e.clientY;
      input.lastLook = performance.now();
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerId === stickId) {
      stickId = null;
      input.moveX = input.moveY = 0;
      input.boost = false;
    } else if (e.pointerId === lookId) {
      lookId = null;
      const tap = performance.now() - downT < 260 && Math.hypot(e.clientX - downX, e.clientY - downY) < 12;
      if (tap && e.type === "pointerup") input.hopQueued = true;
    } else if (e.pointerId === dragId) {
      dragId = null;
      delete surface.dataset.dragging;
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (onUi(e)) return;
    e.preventDefault();
    input.zoom += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    input.lastLook = performance.now();
  };
  const onContext = (e: Event) => e.preventDefault();

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  surface.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  surface.addEventListener("wheel", onWheel, { passive: false });
  surface.addEventListener("contextmenu", onContext);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    surface.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    surface.removeEventListener("wheel", onWheel);
    surface.removeEventListener("contextmenu", onContext);
  };
}
