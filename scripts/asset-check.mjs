// Asset audit for the /asset-check skill: sizes, glTF compression, licences.
// Usage: node scripts/asset-check.mjs [--dir public] [--json]
// Exit code 1 when any error is found (missing/invalid licence, uncompressed glTF over budget).

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, extname, sep } from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const DIR = arg("dir", "public");
const AS_JSON = args.includes("--json");

// Budgets from the concept PDF: first load under 6 MB on a mid-range phone.
const FIRST_LOAD_BUDGET = 6 * 1024 * 1024;
const LIMITS = {
  model: 1.5 * 1024 * 1024,
  texture: 1 * 1024 * 1024,
  audio: 3 * 1024 * 1024,
  video: 4 * 1024 * 1024,
  font: 150 * 1024,
};

const KIND = {
  ".glb": "model", ".gltf": "model", ".bin": "model",
  ".ktx2": "texture", ".png": "texture", ".jpg": "texture", ".jpeg": "texture",
  ".webp": "texture", ".avif": "texture", ".hdr": "texture", ".exr": "texture",
  ".opus": "audio", ".ogg": "audio", ".mp3": "audio", ".m4a": "audio", ".aac": "audio", ".wav": "audio",
  ".mp4": "video", ".webm": "video",
  ".woff2": "font", ".woff": "font", ".ttf": "font", ".otf": "font",
};

const ALLOWED_LICENCES = new Set(["CC0", "CC-BY-4.0", "Standard", "Own", "Unlicensed"]);
// "Unlicensed": a third-party file used without a licence, by the owner's choice (credited,
// named on every run). Replace it with licensed or own material before launch.

const fmt = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${(b / 1024).toFixed(1)} KB`);
const posix = (p) => p.split(sep).join("/");

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Reads the JSON chunk of a .glb or a .gltf file. */
function readGltfJson(file) {
  const buf = readFileSync(file);
  if (extname(file) === ".gltf") return JSON.parse(buf.toString("utf8"));
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not a glTF binary");
  const len = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + len).toString("utf8"));
}

function inspectGltf(file) {
  const j = readGltfJson(file);
  const ext = j.extensionsUsed ?? [];
  let triangles = 0;
  for (const mesh of j.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const mode = prim.mode ?? 4;
      const acc = prim.indices !== undefined ? j.accessors?.[prim.indices] : j.accessors?.[prim.attributes?.POSITION];
      if (acc && mode === 4) triangles += Math.floor(acc.count / 3);
    }
  }
  const images = j.images ?? [];
  const uncompressedImages = images.filter(
    (im) => !(im.mimeType === "image/ktx2" || (im.uri ?? "").endsWith(".ktx2")),
  ).length;
  return {
    meshes: (j.meshes ?? []).length,
    triangles,
    materials: (j.materials ?? []).length,
    images: images.length,
    geometryCompression: ext.includes("EXT_meshopt_compression")
      ? "meshopt"
      : ext.includes("KHR_draco_mesh_compression")
        ? "draco"
        : "none",
    ktx2: ext.includes("KHR_texture_basisu"),
    uncompressedImages,
    extensionsUsed: ext,
  };
}

const credits = JSON.parse(readFileSync("src/content/credits.json", "utf8"));
const covered = new Map();
const errors = [];
const warnings = [];

credits.forEach((c, i) => {
  const where = `credits.json[${i}] (${c.asset ?? "unnamed"})`;
  if (!ALLOWED_LICENCES.has(c.licence)) errors.push(`${where}: licence "${c.licence}" not allowed (CC0, CC-BY-4.0, Standard, Own, Unlicensed)`);
  if (c.licence === "Unlicensed")
    warnings.push(`${where}: used WITHOUT a licence (${(c.files ?? []).join(", ")}); replace before launch`);
  if (c.licence !== "Own") {
    for (const k of ["author", "source", "url"]) if (!c[k]) errors.push(`${where}: missing ${k}`);
  }
  for (const f of c.files ?? []) covered.set(posix(f).replace(/^\/?(public\/)?/, ""), c);
});

const files = walk(DIR).filter((f) => KIND[extname(f).toLowerCase()]);
const rows = files.map((f) => {
  const rel = posix(relative(DIR, f));
  const kind = KIND[extname(f).toLowerCase()];
  const size = statSync(f).size;
  // a kit texture's smaller copies (npm run kit-far) is covered by its full texture's entry
  const credit = covered.get(rel) ?? covered.get(rel.replace(/^textures\/kit\/(far|half|quarter)\//, "textures/kit/"));
  const row = { file: rel, kind, size, licence: credit?.licence ?? null };

  if (!credit) errors.push(`${rel}: no entry in src/content/credits.json`);
  if (size > LIMITS[kind]) warnings.push(`${rel}: ${fmt(size)} is over the ${kind} guide of ${fmt(LIMITS[kind])}`);
  if (kind === "texture" && [".png", ".jpg", ".jpeg"].includes(extname(f).toLowerCase()) && size > 256 * 1024)
    warnings.push(`${rel}: large ${extname(f)} texture; convert to KTX2 or WebP`);
  if (kind === "audio" && [".wav", ".mp3"].includes(extname(f).toLowerCase()))
    warnings.push(`${rel}: stems should be Opus with an AAC fallback`);

  if ([".glb", ".gltf"].includes(extname(f).toLowerCase())) {
    try {
      row.gltf = inspectGltf(f);
      if (row.gltf.geometryCompression === "none" && size > 200 * 1024)
        errors.push(`${rel}: ${fmt(size)} with no Meshopt/Draco compression`);
      if (row.gltf.uncompressedImages > 0)
        warnings.push(`${rel}: ${row.gltf.uncompressedImages} embedded texture(s) not KTX2`);
    } catch (e) {
      errors.push(`${rel}: could not parse glTF (${e.message})`);
    }
  }
  return row;
});

for (const [f] of covered) if (!existsSync(join(DIR, f))) warnings.push(`credits.json lists ${f} but it is not in ${DIR}/`);

const total = rows.reduce((s, r) => s + r.size, 0);
if (total > FIRST_LOAD_BUDGET)
  warnings.push(`${DIR}/ holds ${fmt(total)}; first load must stay under ${fmt(FIRST_LOAD_BUDGET)}, so most of it has to stream in later`);

const result = { dir: DIR, totalBytes: total, total: fmt(total), budget: fmt(FIRST_LOAD_BUDGET), files: rows, errors, warnings };

if (AS_JSON) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Assets in ${DIR}/: ${rows.length} file(s), ${fmt(total)} (first-load budget ${fmt(FIRST_LOAD_BUDGET)})`);
  for (const r of rows.sort((a, b) => b.size - a.size)) {
    const g = r.gltf ? `  tris ${r.gltf.triangles}, ${r.gltf.geometryCompression}, ktx2 ${r.gltf.ktx2 ? "yes" : "no"}` : "";
    console.log(`  ${fmt(r.size).padStart(10)}  ${r.kind.padEnd(7)}  ${(r.licence ?? "NO LICENCE").padEnd(10)}  ${r.file}${g}`);
  }
  if (warnings.length) console.log(`\nWarnings:\n  ${warnings.join("\n  ")}`);
  if (errors.length) console.log(`\nErrors:\n  ${errors.join("\n  ")}`);
  if (!warnings.length && !errors.length) console.log("\nNo problems found.");
}
process.exit(errors.length ? 1 : 0);
