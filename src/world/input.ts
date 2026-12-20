// Keyboard + touch input, read every frame by the Probe. Kept outside React so
// key repeats never cause re-renders.

export const input = {
  forward: 0, // -1..1
  turn: 0, // -1..1, + = right
  boost: false,
  hopQueued: false,
};

const keys = new Set<string>();

const recompute = () => {
  const k = (...codes: string[]) => codes.some((c) => keys.has(c));
  input.forward = (k("KeyW", "ArrowUp") ? 1 : 0) - (k("KeyS", "ArrowDown") ? 1 : 0);
  input.turn = (k("KeyD", "ArrowRight") ? 1 : 0) - (k("KeyA", "ArrowLeft") ? 1 : 0);
  input.boost = k("ShiftLeft", "ShiftRight");
};

const typing = (e: Event) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
};

/**
 * Attaches listeners; `onActivate` fires on the first deliberate input (key or tap),
 * which is what hands control from the intro shot to the Probe.
 */
export function attachInput(surface: HTMLElement, onActivate: () => void) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Tab") return;
    onActivate();
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
    if (e.code === "Space" && !e.repeat) input.hopQueued = true;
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
  };

  // Touch: drag on the left side is a joystick, a tap on the right side hops.
  let stickId: number | null = null;
  let ox = 0;
  let oy = 0;
  const onPointerDown = (e: PointerEvent) => {
    onActivate();
    if (e.pointerType === "mouse") return;
    const rect = surface.getBoundingClientRect();
    if (e.clientX - rect.left < rect.width * 0.55 && stickId === null) {
      stickId = e.pointerId;
      ox = e.clientX;
      oy = e.clientY;
    } else {
      input.hopQueued = true;
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    const R = 60;
    input.forward = Math.max(-1, Math.min(1, -(e.clientY - oy) / R));
    input.turn = Math.max(-1, Math.min(1, (e.clientX - ox) / R));
    input.boost = Math.hypot(e.clientX - ox, e.clientY - oy) > R * 1.6;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    input.forward = 0;
    input.turn = 0;
    input.boost = false;
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  surface.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    surface.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
  };
}
