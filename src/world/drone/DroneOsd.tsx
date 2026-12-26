"use client";

import { useEffect, useRef, useState } from "react";
import { MODES } from "./config";
import { droneCmd, exitDrone, nextMode, telemetry, useDrone } from "./state";
import { activePad, CAL_STEPS, Calibration, releaseTouchStick, saveAxes, setTouchStick, sticks } from "./sticks";
import styles from "./droneOsd.module.css";

// The goggles: the screen inside an FPV headset with a Betaflight-style OSD on top. White
// type with a black edge, crosshair and artificial horizon in the middle, battery, timer and
// link on the edges, warnings in the centre. Numbers update from the flight loop's telemetry
// every animation frame by writing the DOM directly (no React renders per frame).

const MODE_NAME = { cine: "CINE", angle: "ANGL", acro: "ACRO" } as const;
const pad2 = (n: number) => String(Math.floor(n)).padStart(2, "0");

export function DroneOsd() {
  const d = useDrone();
  const root = useRef<HTMLDivElement>(null);
  const [padName, setPadName] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.fpv = "1";
    return () => {
      delete document.documentElement.dataset.fpv;
    };
  }, []);

  // the per-frame OSD
  useEffect(() => {
    let raf = 0;
    let lastPad = "";
    const r: Record<string, HTMLElement> = {};
    root.current?.querySelectorAll<HTMLElement>("[data-k]").forEach((el) => (r[el.dataset.k!] = el));
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = telemetry;
      const txt = (k: string, v: string) => {
        const el = r[k];
        if (el && el.textContent !== v) el.textContent = v;
      };
      txt("volt", `${t.volts.toFixed(1)}V`);
      txt("mah", `${Math.round(t.used)}MAH`);
      txt("amp", `${t.amps.toFixed(1)}A`);
      txt("time", `${pad2(t.time / 60)}:${pad2(t.time % 60)}`);
      txt("alt", `${t.alt.toFixed(1)}M`);
      txt("spd", `${Math.round(t.speed * 3.6)}KM/H`);
      txt("vario", `${t.vario >= 0 ? "↑" : "↓"}${Math.abs(t.vario).toFixed(1)}`);
      txt("thr", `THR ${Math.round(t.thr * 100)}`);
      txt("lq", `LQ ${t.lq}`);
      txt("home", `${Math.round(t.home)}M`);
      txt("src", sticks.name.toUpperCase());
      if (r.homeArrow) r.homeArrow.style.transform = `rotate(${(-t.homeDir * 180) / Math.PI + 90}deg)`;
      if (r.horizon) {
        const k = window.innerHeight / 1.6; // px per radian, about the lens's vertical spread
        r.horizon.style.transform = `translate(-50%, -50%) translateY(${t.pitch * k}px) rotate(${(-t.roll * 180) / Math.PI}deg)`;
      }
      if (r.volt) r.volt.dataset.low = t.volts / 4 < 3.55 ? "1" : "0";
      const name = activePad()?.id ?? "";
      if (name !== lastPad) {
        lastPad = name;
        setPadName(name || null);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const warn = d.crashed ? "CRASHED · RESETTING" : d.warn ?? (!d.armed ? "DISARMED" : null);

  return (
    <div ref={root} className={styles.goggles} data-video={d.video}>
      <div className={styles.screen}>
        <div className={styles.osd} aria-hidden="true">
          <span className={styles.tl}>
            <b>{MODE_NAME[d.mode]}</b> <span data-k="lq" /> <span data-k="src" className={styles.dim} />
          </span>
          <span className={styles.tr}>
            <span data-k="time" /> <span className={styles.dim}>{d.armed ? "ON" : "--"}</span>
          </span>
          <span className={styles.bl}>
            <span data-k="volt" className={styles.volt} /> <span data-k="amp" /> <span data-k="mah" />
          </span>
          <span className={styles.br}>
            <span data-k="alt" /> <span data-k="vario" /> <span data-k="spd" />
          </span>
          <span className={styles.bc}>
            <span data-k="thr" />
          </span>
          <span className={styles.tc}>
            <i data-k="homeArrow" className={styles.arrow}>
              ➤
            </i>{" "}
            <span data-k="home" />
          </span>
          <div data-k="horizon" className={styles.horizon}>
            <i />
            <i />
          </div>
          <div className={styles.cross}>
            <i />
            <b />
            <i />
          </div>
          {warn && <p className={styles.warn}>{warn}</p>}
        </div>
      </div>

      {d.help && !d.calibrating && <Help mode={d.mode} pad={padName} />}
      {d.calibrating && <Calibrate />}
      <TouchSticks />
      <nav className={styles.bar} aria-label="Drone">
        <button type="button" onClick={() => (droneCmd.arm = true)} aria-pressed={d.armed}>
          {d.armed ? "Disarm" : "Arm"} <kbd>Space</kbd>
        </button>
        <button type="button" onClick={() => useDrone.setState({ mode: nextMode(d.mode) })}>
          {MODE_NAME[d.mode]} <kbd>M</kbd>
        </button>
        <button type="button" onClick={() => useDrone.setState({ view: d.view === "fpv" ? "chase" : "fpv" })}>
          {d.view === "fpv" ? "FPV" : "Chase"} <kbd>C</kbd>
        </button>
        <button type="button" onClick={() => useDrone.setState({ video: d.video === "hd" ? "analog" : "hd" })}>
          {d.video === "hd" ? "HD" : "Analog"} <kbd>V</kbd>
        </button>
        <button type="button" onClick={() => (droneCmd.reset = true)}>
          Pad <kbd>R</kbd>
        </button>
        <button type="button" onClick={() => useDrone.setState({ help: !d.help })}>
          Help <kbd>H</kbd>
        </button>
        <button type="button" onClick={exitDrone}>
          Leave <kbd>Esc</kbd>
        </button>
      </nav>
    </div>
  );
}

function Help({ mode, pad }: { mode: keyof typeof MODE_NAME; pad: string | null }) {
  const cam = useDrone((s) => s.tilt);
  return (
    <aside className={styles.help}>
      <h2>FPV · {MODE_NAME[mode]}</h2>
      <p className={styles.dim}>
        {mode === "cine" && `Assisted: sticks ask for speed (up to ${MODES.cine.speed} m/s), it holds height and brakes when you let go.`}
        {mode === "angle" && `Self-levelling: stick = tilt up to ${MODES.angle.maxTilt}°. Throttle is yours.`}
        {mode === "acro" && "Rate mode, Betaflight actual rates 70/670°/s. Nothing levels for you."}
      </p>
      <dl>
        <dt>Throttle</dt>
        <dd>W / S {mode === "cine" ? "(climb · sink)" : "(hold to raise · lower)"}</dd>
        <dt>Yaw</dt>
        <dd>A / D</dd>
        <dt>Pitch · roll</dt>
        <dd>Arrow keys</dd>
        <dt>Camera</dt>
        <dd>
          [ ] tilt ({cam}°) · C chase view · V analog/HD
        </dd>
      </dl>
      <p className={styles.dim}>
        {pad
          ? `Controller: ${pad.slice(0, 40)} · Mode 2 · K to calibrate a radio`
          : "Plug in a gamepad or your radio (USB joystick, EdgeTX/ELRS) for real sticks · Mode 2"}
      </p>
    </aside>
  );
}

function Calibrate() {
  const [cal] = useState(() => new Calibration());
  const [step, setStep] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      cal.sample();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cal]);
  const next = () => {
    const done = cal.next();
    if (done) {
      useDrone.setState({ calibrating: false });
      return;
    }
    if (cal.step === step) setMsg("That stick didn't move far enough: move it end to end, then try again.");
    else setMsg(null);
    setStep(cal.step);
  };
  const s = CAL_STEPS[Math.min(step, CAL_STEPS.length - 1)];
  return (
    <aside className={styles.help} role="dialog" aria-label="Calibrate your radio">
      <h2>
        Calibrate · {step + 1}/{CAL_STEPS.length}
      </h2>
      {!activePad() ? <p>Connect your radio or gamepad by USB, then move a stick.</p> : <p>{s.text}</p>}
      {msg && <p className={styles.dim}>{msg}</p>}
      <div className={styles.row}>
        <button type="button" onClick={next}>
          Next
        </button>
        <button
          type="button"
          onClick={() => {
            saveAxes(null);
            useDrone.setState({ calibrating: false });
          }}
        >
          Use defaults
        </button>
        <button type="button" onClick={() => useDrone.setState({ calibrating: false })}>
          Cancel
        </button>
      </div>
    </aside>
  );
}

/** two thumb sticks on touch screens: left throttle (springs to the middle) + yaw, right pitch + roll */
function TouchSticks() {
  const move = (side: 0 | 1, e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget as HTMLElement;
    const b = el.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, ((e.clientX - b.left) / b.width) * 2 - 1));
    const y = Math.max(-1, Math.min(1, -(((e.clientY - b.top) / b.height) * 2 - 1)));
    setTouchStick(side, x, y);
    const k = el.firstElementChild as HTMLElement | null;
    if (k) k.style.transform = `translate(calc(-50% + ${x * 40}px), calc(-50% + ${-y * 40}px))`;
  };
  const up = (side: 0 | 1, e: React.PointerEvent<HTMLDivElement>) => {
    releaseTouchStick(side);
    const k = (e.currentTarget as HTMLElement).firstElementChild as HTMLElement | null;
    if (k) k.style.transform = "translate(-50%, -50%)";
  };
  return (
    <div className={styles.touch}>
      {([0, 1] as const).map((s) => (
        <div
          key={s}
          className={styles.stick}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            move(s, e);
          }}
          onPointerMove={(e) => {
            if (e.buttons || e.pointerType === "touch") move(s, e);
          }}
          onPointerUp={(e) => up(s, e)}
        >
          <i />
        </div>
      ))}
    </div>
  );
}
