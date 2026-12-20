// Frame-time benchmark for "/". Opens a real (headed) Chromium window, because
// headless frame timing is unreliable (its rAF clock is irregular, even on about:blank).
// Usage: node scripts/perf.mjs [--base http://localhost:3000] [--width 1440 --height 810]
// Drives the Probe forward and reports fps, p50 and p95 frame times per DPR and tier.

import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = arg("base", "http://localhost:3000");
const W = Number(arg("width", 1440));
const H = Number(arg("height", 810));

const browser = await chromium.launch({ headless: false, args: ["--enable-unsafe-webgpu"] });
const rows = [];
try {
  for (const dsf of [1, 1.5]) {
    for (const q of ["?tier=high", "?tier=medium", "?tier=low", ""]) {
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dsf });
      await page.goto(`${BASE}/${q}`);
      await page.waitForFunction(
        () => document.querySelector("[data-renderer]")?.getAttribute("data-renderer") !== "starting",
        null,
        { timeout: 30000 },
      );
      await page.waitForTimeout(3500);
      await page.keyboard.down("KeyW");
      const r = await page.evaluate(
        () =>
          new Promise((res) => {
            const times = [];
            let last = performance.now();
            const t0 = last;
            const tick = () => {
              const now = performance.now();
              times.push(now - last);
              last = now;
              if (now - t0 < 5000) requestAnimationFrame(tick);
              else {
                times.sort((a, b) => a - b);
                res({
                  fps: times.length / 5,
                  p50: times[Math.floor(times.length / 2)],
                  p95: times[Math.floor(times.length * 0.95)],
                });
              }
            };
            requestAnimationFrame(tick);
          }),
      );
      const facts = await page.evaluate(() => {
        const el = document.querySelector("[data-renderer]");
        return { tier: el?.getAttribute("data-tier"), backend: el?.getAttribute("data-renderer") };
      });
      rows.push({ dpr: dsf, query: q || "(auto)", ...facts, fps: +r.fps.toFixed(1), p50: +r.p50.toFixed(1), p95: +r.p95.toFixed(1) });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
console.table(rows);
console.log("Target: p50 <= 16.7 ms (60 fps) on the auto tier. Dev builds are slower than production.");
