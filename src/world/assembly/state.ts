import { create } from "zustand";
import { ASSEMBLY } from "./config";

// What the visitor can do in the Assembly District, and the Training Gym's learning run.
//   F at the Arm Works: take an arm (WASD / stick moves the tool, Space up, Shift down, the
//     tool welds where it touches a part); F again lets go.
//   F at the Training Gym: train harder (x10 learning for 30 s); the walkers improve, the
//     reward graph on the back screen climbs.

export type AssemblyPrompt = { kind: "arm" | "gym" | "drone"; label: string } | null;

type AssemblyHud = {
  prompt: AssemblyPrompt;
  /** the visitor is driving an arm */
  arm: boolean;
  welds: number;
  boosting: boolean;
};

export const useAssembly = create<AssemblyHud>()(() => ({ prompt: null, arm: false, welds: 0, boosting: false }));

/** read every frame by the Probe: while true it balances in place and ignores the stick */
export const assemblyHold = { active: false };

/** touch controls for raising and lowering the arm's tool (the HUD's buttons write this) */
export const armRise = { value: 0 };

/** asks the district to toggle what the prompt offers (button or F) */
export const assemblyAction = { queued: false };
export const pressMachine = () => {
  assemblyAction.queued = true;
};

// ---------------------------------------------------------------- the learning run
export type Episode = { r: number; ok: boolean };

export const gym = {
  /** the policy's skill 0..1, shared by the six walkers (each adds its own jitter) */
  skill: 0.08,
  gen: 1,
  episodes: 0,
  history: [] as Episode[],
  boost: 0,
  mastered: 0,

  /** an episode ended: distance walked (0..1 of the lane), and whether it reached the end */
  finish(dist: number, ok: boolean) {
    const G = ASSEMBLY.gym;
    const r = Math.round(dist * 100 + (ok ? 60 : 0) - (ok ? 0 : 12));
    this.history.push({ r, ok });
    if (this.history.length > G.window) this.history.shift();
    this.episodes++;
    const rate = G.learn * (this.boost > 0 ? G.boost : 1);
    this.skill = Math.min(0.985, this.skill + rate * (1 - this.skill) * (0.6 + 0.8 * dist));
  },

  step(dt: number) {
    const G = ASSEMBLY.gym;
    if (this.boost > 0) {
      this.boost = Math.max(0, this.boost - dt);
      if (this.boost === 0) useAssembly.setState({ boosting: false });
    }
    // a mastered policy shows off for a while, then the next generation starts over
    this.mastered = this.skill > 0.95 ? this.mastered + dt : 0;
    if (this.mastered > G.holdMastered) {
      this.gen++;
      this.skill = G.restart;
      this.history.length = 0;
      this.mastered = 0;
    }
  },

  train() {
    this.boost = ASSEMBLY.gym.boostTime;
    useAssembly.setState({ boosting: true });
  },

  successRate(n = 30) {
    const h = this.history.slice(-n);
    return h.length ? h.filter((e) => e.ok).length / h.length : 0;
  },
};

// ---------------------------------------------------------------- the reward graph
const C = {
  bg: "#05080d",
  grid: "rgba(120,200,255,0.10)",
  axis: "rgba(150,210,255,0.45)",
  dot: "rgba(255,170,80,0.55)",
  dotOk: "rgba(120,255,170,0.85)",
  line: "#5ee0ff",
  text: "#cfeeff",
  dim: "rgba(170,215,240,0.6)",
  amber: "#ffb45a",
  green: "#7dffae",
};

/** Draws the Gym's back screen: the reward per episode with its moving average. */
export function drawGym(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  const G = ASSEMBLY.gym;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  const L = 70, R = w - 230, T = 52, B = h - 34;

  // heading
  ctx.fillStyle = C.text;
  ctx.font = "600 26px ui-monospace, Menlo, Consolas, monospace";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(`EPISODE REWARD  ·  POLICY GEN ${gym.gen}`, L, 34);
  ctx.fillStyle = C.dim;
  ctx.font = "18px ui-monospace, Menlo, Consolas, monospace";
  ctx.fillText("PPO · 6 envs · walk the lane", R - 270, 34);

  // grid
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  const lo = -20, hi = 170;
  const Y = (r: number) => B - ((r - lo) / (hi - lo)) * (B - T);
  ctx.beginPath();
  for (let r = 0; r <= 150; r += 50) {
    ctx.moveTo(L, Y(r));
    ctx.lineTo(R, Y(r));
  }
  ctx.stroke();
  ctx.fillStyle = C.dim;
  ctx.font = "15px ui-monospace, Menlo, Consolas, monospace";
  for (let r = 0; r <= 150; r += 50) ctx.fillText(String(r), 22, Y(r) + 5);
  ctx.strokeStyle = C.axis;
  ctx.beginPath();
  ctx.moveTo(L, T - 6);
  ctx.lineTo(L, B);
  ctx.lineTo(R, B);
  ctx.stroke();

  // episodes: dots, then the moving average
  const hist = gym.history;
  const n = hist.length;
  const X = (i: number) => L + (i / Math.max(G.window - 1, 1)) * (R - L);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = hist[i].ok ? C.dotOk : C.dot;
    ctx.fillRect(X(i) - 2, Y(hist[i].r) - 2, 4, 4);
  }
  if (n > 1) {
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 3.5;
    ctx.shadowColor = C.line;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    let acc = 0;
    const k = 12;
    for (let i = 0; i < n; i++) {
      acc += hist[i].r;
      if (i >= k) acc -= hist[i - k].r;
      const avg = acc / Math.min(i + 1, k);
      if (i === 0) ctx.moveTo(X(i), Y(avg));
      else ctx.lineTo(X(i), Y(avg));
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // the side panel
  const px = R + 30;
  const stat = (label: string, value: string, y: number, color = C.text) => {
    ctx.fillStyle = C.dim;
    ctx.font = "15px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillText(label, px, y);
    ctx.fillStyle = color;
    ctx.font = "600 28px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillText(value, px, y + 30);
  };
  stat("EPISODES", String(gym.episodes), 70);
  stat("SUCCESS", `${Math.round(gym.successRate() * 100)}%`, 140, C.green);
  stat("SKILL", gym.skill.toFixed(2), 210, C.amber);
  if (gym.boost > 0 && Math.floor(t * 2) % 2 === 0) {
    ctx.fillStyle = C.amber;
    ctx.font = "700 20px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillText(`TRAINING x${G.boost}`, px, h - 22);
  } else if (gym.skill > 0.95) {
    ctx.fillStyle = C.green;
    ctx.font = "700 20px ui-monospace, Menlo, Consolas, monospace";
    ctx.fillText("POLICY MASTERED", px, h - 22);
  }
}
