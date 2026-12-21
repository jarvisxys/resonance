"use client";

import { useEffect, useRef } from "react";
import { districts } from "@/content";
import { probe } from "../probe/physics";
import { ringFraction, useDistrict } from "../districts/tracker";
import styles from "./hud.module.css";

// The always-on ring map: the concept PDF's top view, small. Ten districts around the
// ring (Docking Hub at the top, clockwise in ring order), a marker for the Probe that
// moves every frame (written straight to the DOM, no re-renders), and the current
// district lit. Each district is a real button: click, tap or Tab + Enter to travel.

/** Map size in CSS px (the SVG scales; this is the drawing's coordinate space). */
const SIZE = 168;
const C = SIZE / 2;
const R = 62; // district ring radius
const TICKS = 40;

const angle = (f: number) => f * Math.PI * 2 - Math.PI / 2; // 0 = top, clockwise
const at = (f: number, r: number) => [C + Math.cos(angle(f)) * r, C + Math.sin(angle(f)) * r] as const;

export function RingMap({ onPick }: { onPick: (i: number) => void }) {
  const marker = useRef<SVGGElement>(null);
  const index = useDistrict((s) => s.index);
  const travelling = useDistrict((s) => s.travelling);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const f = ringFraction(probe.s);
      const deg = f * 360;
      marker.current?.setAttribute("transform", `rotate(${deg.toFixed(2)} ${C} ${C})`);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className={styles.map}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <circle cx={C} cy={C} r={R + 8} className={styles.ringLine} />
        <circle cx={C} cy={C} r={R - 8} className={styles.ringLine} />
        <circle cx={C} cy={C} r={R} className={styles.ringBand} />
        {Array.from({ length: TICKS }, (_, k) => {
          const [x0, y0] = at(k / TICKS, R + 8);
          const [x1, y1] = at(k / TICKS, R + 4);
          return <line key={k} x1={x0} y1={y0} x2={x1} y2={y1} className={styles.tick} />;
        })}
        {/* spokes to the axis, as in the concept PDF */}
        {[0.125, 0.375, 0.625, 0.875].map((f) => {
          const [x0, y0] = at(f, R - 8);
          const [x1, y1] = at(f, 13);
          return <line key={f} x1={x0} y1={y0} x2={x1} y2={y1} className={styles.spoke} />;
        })}
        <circle cx={C} cy={C} r={13} className={styles.ringLine} />
        <text x={C} y={C + 3} className={styles.axis}>
          {String(index + 1).padStart(2, "0")}
        </text>
        {districts.map((d, i) => {
          const [x, y] = at(i / districts.length, R);
          const core = d.id === "resonance-core";
          const here = i === index;
          return (
            <g key={d.id}>
              {here && <circle cx={x} cy={y} r={7.5} className={styles.here} />}
              <circle cx={x} cy={y} r={here ? 4 : 3} className={core ? styles.dotCore : styles.dot} />
              {travelling === i && <circle cx={x} cy={y} r={9} className={styles.target} />}
            </g>
          );
        })}
        {/* the Probe: rotates round the centre with its position on the ring */}
        <g ref={marker}>
          <path d={`M ${C} ${C - R - 13} l -4 -6 h 8 z`} className={styles.probe} />
        </g>
      </svg>
      {districts.map((d, i) => {
        const [x, y] = at(i / districts.length, R);
        return (
          <button
            key={d.id}
            type="button"
            className={styles.pick}
            style={{ left: `${(x / SIZE) * 100}%`, top: `${(y / SIZE) * 100}%` }}
            onClick={() => onPick(i)}
            aria-label={`Take me to ${d.name} (${d.holds})`}
            aria-current={i === index ? "location" : undefined}
          >
            <span className={styles.tip}>
              {String(i + 1).padStart(2, "0")} {d.name}
            </span>
          </button>
        );
      })}
    </div>
  );
}
