// Writes the smaller copies of every kit texture, one folder per level:
//   public/textures/kit/half/    1/2 size  (the full texture's mip 1 and down)
//   public/textures/kit/quarter/ 1/4 size  (mip 2 and down)
//   public/textures/kit/far/     1/8 size  (mip 3 and down; always loaded)
// The site loads, per building, the level the GPU would sample at the camera's distance
// (src/world/kit/stream.ts), so the copies never show less than the full texture would.
// Resized in linear light, like the GPU builds its mips, so glow and lettering keep their
// brightness. Re-run after any kit bake (kit_to_web.py does):
//   npm run kit-far            (only missing or older copies)
//   npm run kit-far -- --all   (every copy)

import { mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const LEVELS = { half: 2, quarter: 4, far: 8 };
const MIN = 32;
const QUALITY = 88;

const SRC = join(import.meta.dirname, "..", "public", "textures", "kit");
const ALL = process.argv.includes("--all");

let made = 0;
for (const [dir, div] of Object.entries(LEVELS)) {
  const OUT = join(SRC, dir);
  mkdirSync(OUT, { recursive: true });
  for (const name of readdirSync(SRC).filter((f) => f.endsWith(".webp"))) {
    const src = join(SRC, name);
    const out = join(OUT, name);
    let fresh = false;
    try {
      fresh = !ALL && statSync(out).mtimeMs >= statSync(src).mtimeMs;
    } catch {}
    if (fresh) continue;
    const { width = 0, height = 0 } = await sharp(src).metadata();
    const w = Math.max(MIN, Math.round(width / div));
    const h = Math.max(MIN, Math.round(height / div));
    await sharp(src)
      .gamma(2.2) // resize in (near) linear light
      .resize(w, h, { kernel: "lanczos3" })
      .webp({ quality: QUALITY })
      .toFile(out);
    made++;
  }
}
console.log(`kit-far: ${made} copies written under ${SRC}`);
