// Screenshots the site for the /look skill.
// Usage: node scripts/look.mjs [--base http://localhost:3000] [--only lite|world]
// Starts `npm run dev` if nothing answers at --base, and stops it afterwards.
// Writes PNGs + report.json to .look/<timestamp>/ and prints the report.

import { spawn, execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = arg("base", "http://localhost:3000");
const ONLY = arg("only", "");

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

const SHOTS = [
  { name: "world-desktop", path: "/", viewport: DESKTOP, world: true },
  { name: "world-mobile", path: "/", viewport: MOBILE, world: true },
  { name: "world-pilot", path: "/", viewport: DESKTOP, world: true, drive: true },
  { name: "world-webgl2", path: "/?gl=webgl2", viewport: DESKTOP, world: true },
  { name: "world-reduced-motion", path: "/", viewport: DESKTOP, world: true, reducedMotion: true },
  { name: "lite-desktop", path: "/lite", viewport: DESKTOP, fullPage: true },
  { name: "lite-mobile", path: "/lite", viewport: MOBILE, fullPage: true },
].filter((s) => !ONLY || s.name.startsWith(ONLY));

async function isUp(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await isUp(BASE)) return null;
  console.error(`[look] nothing at ${BASE}, starting npm run dev`);
  const proc = spawn("npm", ["run", "dev"], { shell: true, stdio: "ignore" });
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await isUp(BASE)) return proc;
  }
  throw new Error("dev server did not start within 90 s");
}

function stopServer(proc) {
  if (!proc) return;
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: "ignore" });
    } catch {}
  } else {
    proc.kill("SIGTERM");
  }
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outDir = join(".look", stamp);
mkdirSync(outDir, { recursive: true });

const server = await ensureServer();

// Warm every route first so dev-mode compile time is not counted against the 5-second rule.
for (const p of [...new Set(SHOTS.map((s) => s.path.split("?")[0]))]) {
  await fetch(BASE + p).catch(() => {});
}

// Full Chromium in new-headless mode can reach the real GPU; the bundled headless
// shell only has SwiftShader, whose WebGPU device drops right after init.
const browser = await chromium.launch({
  channel: "chromium",
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu"],
});

const report = { base: BASE, outDir, gpu: null, shots: [] };

try {
  for (const shot of SHOTS) {
    const context = await browser.newContext({
      viewport: shot.viewport,
      deviceScaleFactor: 1,
      reducedMotion: shot.reducedMotion ? "reduce" : "no-preference",
    });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") consoleErrors.push(`${m.type()}: ${m.text()}`);
    });
    page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));

    const t0 = Date.now();
    await page.goto(BASE + shot.path, { waitUntil: "domcontentloaded" });
    // 5-second rule: the h1 (name) must be visible quickly.
    await page.locator("h1").first().waitFor({ state: "visible", timeout: 10000 });
    const nameVisibleMs = Date.now() - t0;

    let backend = null;
    if (shot.world) {
      try {
        await page.waitForFunction(
          () => {
            const el = document.querySelector("[data-renderer]");
            return el && el.getAttribute("data-renderer") !== "starting";
          },
          null,
          { timeout: 20000 },
        );
      } catch {}
      backend = await page.locator("[data-renderer]").getAttribute("data-renderer").catch(() => null);
      await page.waitForTimeout(2500); // let textures build and a few frames land
      if (shot.drive) {
        // take control and fly forward for a moment
        await page.keyboard.down("KeyW");
        await page.waitForTimeout(2500);
        await page.keyboard.up("KeyW");
        await page.waitForTimeout(600);
      }
    }
    await page.evaluate(() => document.fonts.ready);

    const facts = await page.evaluate(() => {
      const loadedFonts = [...document.fonts]
        .filter((f) => f.status === "loaded")
        .map((f) => f.family.replace(/['"]/g, ""));
      const h1 = document.querySelector("h1");
      const hasContactLink = !!document.querySelector('a[href^="mailto:"]');
      const hasLiteLink = !!document.querySelector('a[href="/lite"]') || location.pathname === "/lite";
      const hScroll = document.documentElement.scrollWidth > window.innerWidth;
      return {
        title: document.title,
        loadedFonts: [...new Set(loadedFonts)],
        h1Font: h1 ? getComputedStyle(h1).fontFamily : null,
        hasContactLink,
        hasLiteLink,
        horizontalOverflow: hScroll,
      };
    });

    if (shot.world && !report.gpu) {
      report.gpu = await page.evaluate(async () => {
        const a = await navigator.gpu?.requestAdapter();
        return a?.info ? `${a.info.vendor} / ${a.info.architecture}` : "no WebGPU adapter";
      });
    }

    const file = join(outDir, `${shot.name}.png`);
    await page.screenshot({ path: file, fullPage: !!shot.fullPage });
    const errorsAtScreenshot = [...consoleErrors];
    page.removeAllListeners("console");
    page.removeAllListeners("pageerror");
    report.shots.push({
      name: shot.name,
      path: shot.path,
      file,
      nameVisibleMs,
      backend,
      ...facts,
      consoleErrors: errorsAtScreenshot,
    });
    await context.close();
  }
} finally {
  await browser.close();
  stopServer(server);
}

writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
