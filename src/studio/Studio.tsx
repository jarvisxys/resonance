"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three/webgpu";
import { Canvas, useFrame } from "@react-three/fiber";
import { colors } from "@/styles/tokens";
import { signatureBot } from "@/content";
import { BotModel } from "@/world/bot/BotModel";
import { EXPRESSIONS, SCREEN_PROGRAMS, makeDrive, pushCue, pushEvent, type Expression, type ScreenProgram } from "@/world/bot/drive";
import { REST, WheelBody, writeDrive } from "@/world/bot/wheel";
import { Effects } from "@/world/Effects";
import { createRenderer, useGpuLossFallback, usePrefersReducedMotion } from "@/world/renderer";
import styles from "./studio.module.css";

// The Probe on a turntable stage, with every expression and action on buttons.
// For reviewing the character; not linked from the site.

const FLOAT = REST; // bot origin height above the stage
const TARGET = new THREE.Vector3(0, 0.62, 0);

type Motion = "idle" | "walk" | "boost";

// Plain module state shared by the buttons (events) and the frame loop.
const drive = makeDrive();
const driveRef = { current: drive };
const body = new WheelBody((e) => pushEvent(drive, e));
const floorShift = { s: 0, z: 0 };
const ctl = {
  hop: 0, // queued hop
  dir: 0, // travel direction for walk / boost
  motion: "idle" as Motion,
  turn: 0,
  eyesFollow: true,
  turntable: false,
  orbit: { theta: 0.55, phi: 0.12, r: 3 },
};
type Ctl = typeof ctl;
const setCtl = (patch: Partial<Ctl>) => Object.assign(ctl, patch);
const setForce = (e: Expression | null) => Object.assign(drive, { force: e });
const placeFloor = (t: THREE.Texture) => t.offset.set(floorShift.s / 1.5, -floorShift.z / 1.5);

function floorTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = colors.deepSpace;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = "rgba(185,180,214,0.16)";
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 256, 256);
  ctx.fillStyle = "rgba(111,227,242,0.5)";
  ctx.fillRect(124, 124, 8, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(16, 16);
  t.anisotropy = 8;
  return t;
}

function Stage() {
  const map = useMemo(() => floorTexture(), []);
  useEffect(() => () => map.dispose(), [map]);
  useFrame(() => placeFloor(map)); // the floor slides under the bot as it "travels"
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[12, 96]} />
        <meshStandardMaterial map={map} roughness={0.42} metalness={0.4} color={colors.ceramic} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
        <torusGeometry args={[1.05, 0.012, 8, 128]} />
        <meshBasicMaterial color={new THREE.Color(colors.ionCyan).multiplyScalar(1.6)} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}>
        <torusGeometry args={[1.45, 0.008, 8, 128]} />
        <meshBasicMaterial color={new THREE.Color(colors.pulseMagenta).multiplyScalar(1.2)} />
      </mesh>
    </group>
  );
}

function Rig({ reducedMotion }: { reducedMotion: boolean }) {
  const bot = useRef<THREE.Group>(null);

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 1 / 20);

    // ---- the same wheel physics as the world, on a treadmill ----
    ctl.dir += ctl.turn * dt;
    body.step(dt, {
      moveX: 0,
      moveY: ctl.motion === "idle" ? 0 : 1,
      boost: ctl.motion === "boost",
      hop: ctl.hop > 0,
      camYaw: ctl.dir,
    });
    ctl.hop = 0;
    floorShift.s += body.vs * dt;
    floorShift.z += body.vz * dt;
    body.s = 0;
    body.z = 0;
    writeDrive(drive, body);
    if (bot.current) {
      bot.current.position.y = body.h;
      bot.current.rotation.y = -body.yaw;
    }

    // ---- camera orbit ----
    const o = ctl.orbit;
    if (ctl.turntable && !reducedMotion) o.theta += dt * 0.35;
    const cam = state.camera;
    cam.position.set(
      TARGET.x + o.r * Math.cos(o.phi) * Math.cos(o.theta),
      TARGET.y + o.r * Math.sin(o.phi),
      TARGET.z + o.r * Math.cos(o.phi) * Math.sin(o.theta),
    );
    cam.lookAt(TARGET);

    // eyes and head follow the camera while it is in front of the face
    const th = Math.atan2(Math.sin(o.theta - body.yaw), Math.cos(o.theta - body.yaw));
    const front = Math.cos(th) > -0.1;
    drive.canSleep = false;
    drive.gaze =
      ctl.eyesFollow && front ? { x: Math.max(-1, Math.min(1, th / 1.1)), y: Math.max(-1, Math.min(1, o.phi / 0.7)) } : null;
  });

  return (
    <group ref={bot} position={[0, FLOAT, 0]}>
      <BotModel drive={driveRef} reducedMotion={reducedMotion} />
    </group>
  );
}

const SCREEN_TEXT: Partial<Record<ScreenProgram, string>> = { ticker: `HI, I'M ${signatureBot.name.toUpperCase()}!`, loading: "42%", arrow: "right" };
const showProgram = (program: ScreenProgram) => pushCue(drive, { program, text: SCREEN_TEXT[program], now: true });

const ACTIONS: { label: string; run: () => void }[] = [
  { label: "Power on", run: () => pushEvent(drive, "wake") },
  { label: "Hello", run: () => pushEvent(drive, "greet") },
  { label: "Wave", run: () => pushEvent(drive, "wave") },
  { label: "Hop", run: () => setCtl({ hop: 1 }) },
  { label: "Spin", run: () => pushEvent(drive, "spin") },
  { label: "Bump", run: () => pushEvent(drive, "bump") },
  { label: "Boost", run: () => pushEvent(drive, "boost") },
];

export default function Studio() {
  const reducedMotion = usePrefersReducedMotion();
  const [forceWebGL, setForceWebGL] = useState(false);
  const [expr, setExpr] = useState<Expression | null>(null);
  const [motion, setMotion] = useState<Motion>("idle");
  const [turn, setTurn] = useState(0);
  const [follow, setFollow] = useState(true);
  const [turntable, setTurntable] = useState(false);
  const [backend, setBackend] = useState("starting");
  const surface = useRef<HTMLDivElement>(null);

  const onLoss = useCallback(() => setForceWebGL(true), []);
  useGpuLossFallback(!forceWebGL, onLoss);

  // power on shortly after the stage appears
  useEffect(() => {
    const id = setTimeout(() => pushEvent(drive, "wake"), 500);
    return () => clearTimeout(id);
  }, []);

  // drag to orbit, wheel to zoom
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    let id: number | null = null;
    let x = 0;
    let y = 0;
    const down = (e: PointerEvent) => {
      id = e.pointerId;
      x = e.clientX;
      y = e.clientY;
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      ctl.orbit.theta += (e.clientX - x) * 0.008;
      ctl.orbit.phi = Math.max(-0.35, Math.min(1.3, ctl.orbit.phi + (e.clientY - y) * 0.006));
      x = e.clientX;
      y = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId === id) id = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      ctl.orbit.r = Math.max(1.4, Math.min(8, ctl.orbit.r * Math.exp(e.deltaY * 0.001)));
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
    };
  }, []);

  const pickExpr = (e: Expression | null) => {
    setExpr(e);
    setForce(e);
  };
  const pickMotion = (m: Motion) => {
    setMotion(m);
    setCtl({ motion: m });
  };
  const pickTurn = (t: number) => {
    setTurn(t);
    setCtl({ turn: t });
  };

  return (
    <div className={styles.studio}>
      <div ref={surface} className={styles.canvas} data-renderer={backend}>
        <Canvas
          key={forceWebGL ? "webgl2" : "auto"}
          dpr={[1, 1.5]}
          camera={{ fov: 34, near: 0.05, far: 60 }}
          onCreated={({ gl }) => {
            gl.toneMapping = THREE.NeutralToneMapping;
            gl.toneMappingExposure = 1.05;
          }}
          gl={async (props) => {
            const { renderer, backend: b } = await createRenderer(props, { forceWebGL, onLost: onLoss });
            setBackend(b);
            return renderer;
          }}
        >
          <color attach="background" args={[colors.deepSpace]} />
          <fog attach="fog" args={[colors.deepSpace, 5, 16]} />
          <hemisphereLight args={[colors.hazeLilac, colors.deepSpace, 0.75]} />
          <directionalLight position={[3, 4, 2]} intensity={2.1} color={colors.ceramic} />
          <pointLight position={[2.4, 1.2, -0.6]} intensity={2.5} distance={7} color={colors.ceramic} />
          <pointLight position={[-2, 1.7, -1.6]} intensity={5} distance={8} color={colors.pulseMagenta} />
          <pointLight position={[-2, 1.4, 1.8]} intensity={6} distance={8} color={colors.ionCyan} />
          <Stage />
          <Suspense fallback={null}>
            <Rig reducedMotion={reducedMotion} />
          </Suspense>
          <Effects loader={false} />
        </Canvas>
      </div>

      <header className={styles.title}>
        <p className={styles.kicker}>RESONANCE / character studio</p>
        <h1 className={styles.name}>The Probe</h1>
        <p className={styles.note}>Draft 2: music-gear bot, hand-built in Blender, balancing on one wheel with real physics. Drag to orbit, scroll to zoom.</p>
      </header>

      <aside className={styles.panel} aria-label="Probe controls">
        <section>
          <h2>Face</h2>
          <div className={styles.chips}>
            <button aria-pressed={expr === null} onClick={() => pickExpr(null)}>
              auto
            </button>
            {EXPRESSIONS.map((e) => (
              <button key={e} aria-pressed={expr === e} onClick={() => pickExpr(e)}>
                {e}
              </button>
            ))}
          </div>
        </section>
        <section>
          <h2>Actions</h2>
          <div className={styles.chips}>
            {ACTIONS.map((a) => (
              <button key={a.label} onClick={a.run}>
                {a.label}
              </button>
            ))}
          </div>
        </section>
        <section>
          <h2>Screen</h2>
          <div className={styles.chips}>
            {SCREEN_PROGRAMS.map((p) => (
              <button key={p} onClick={() => showProgram(p)}>
                {p}
              </button>
            ))}
          </div>
        </section>
        <section>
          <h2>Motion</h2>
          <div className={styles.chips}>
            {(["idle", "walk", "boost"] as Motion[]).map((m) => (
              <button key={m} aria-pressed={motion === m} onClick={() => pickMotion(m)}>
                {m}
              </button>
            ))}
            {[
              { label: "turn left", v: -2 },
              { label: "straight", v: 0 },
              { label: "turn right", v: 2 },
            ].map((t) => (
              <button key={t.label} aria-pressed={turn === t.v} onClick={() => pickTurn(t.v)}>
                {t.label}
              </button>
            ))}
          </div>
        </section>
        <section>
          <h2>View</h2>
          <div className={styles.chips}>
            <button
              aria-pressed={follow}
              onClick={() => {
                setFollow(!follow);
                setCtl({ eyesFollow: !follow });
              }}
            >
              eyes follow camera
            </button>
            <button
              aria-pressed={turntable}
              onClick={() => {
                setTurntable(!turntable);
                setCtl({ turntable: !turntable });
              }}
            >
              turntable
            </button>
          </div>
        </section>
      </aside>
    </div>
  );
}
