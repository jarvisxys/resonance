// Writes the small "far" copy of every kit texture: public/textures/kit/far/<name>.webp
// at 1/SCALE of the full size. The city always draws these; the full textures stream in
// only near the camera (src/world/kit/stream.ts). Re-run after any kit bake:
//   npm run kit-far            (only missing or older copies)
//   npm run kit-far -- --all   (every copy)

import { mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const SCALE = 8; // 4096 -> 512, 2048 -> 256, 1024 -> 128
const MIN = 32;
const QUALITY = 82;

const SRC = join(import.meta.dirname, "..", "public", "textures", "kit");
const OUT = join(SRC, "far");
const ALL = process.argv.includes("--all");
mkdirSync(OUT, { recursive: true });

let made = 0;
for (const name of readdirSync(SRC).filter((f) => f.endsWith(".webp"))) {
  const src = join(SRC, name);
  const out = join(OUT, name);
  let fresh = false;
  try {
    fresh = !ALL && statSync(out).mtimeMs >= statSync(src).mtimeMs;
  } catch {}
  if (fresh) continue;
  const { width = 0, height = 0 } = await sharp(src).metadata();
  const w = Math.max(MIN, Math.round(width / SCALE));
  const h = Math.max(MIN, Math.round(height / SCALE));
  await sharp(src).resize(w, h, { kernel: "lanczos3" }).webp({ quality: QUALITY }).toFile(out);
  made++;
}
console.log(`kit-far: ${made} written to ${OUT}`);
