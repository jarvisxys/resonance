---
name: asset-check
description: Audit RESONANCE's assets in public/ for file size, glTF compression (Meshopt/Draco, KTX2), triangle counts, the 6 MB first-load budget, and licences (CC0, CC BY 4.0, Standard, or Own, each credited in src/content/credits.json). Use after adding, downloading or exporting any model, texture, audio or video, and before every commit that touches public/.
---

# /asset-check

Rule from the concept PDF: *every downloaded asset is CC0, CC BY or Standard-licensed and credited on /lite*,
and *first load under 6 MB*.

## 1. Run

```
npm run asset-check            # table + warnings + errors, exits 1 on errors
npm run asset-check -- --json  # machine-readable
npm run asset-check -- --dir "D:/RESONANCE_assets/blender/export"   # audit exports before copying them in
```

## 2. What it checks

- **Licence coverage**: every asset file in `public/` must appear in some entry's `files` in
  `src/content/credits.json`. Allowed licences: `CC0`, `CC-BY-4.0`, `Standard`, `Own`.
  Non-`Own` entries need `author`, `source` and `url` (CC BY requires attribution; /lite prints it).
- **Sizes** against guides: model 1.5 MB, texture 1 MB, audio 3 MB, video 4 MB, font 150 KB.
- **glTF**: geometry compression (meshopt/draco/none), KTX2 textures, triangle count, material count.
  An uncompressed model over 200 KB is an error.
- **Audio** should be Opus with an AAC fallback; WAV/MP3 get a warning.
- **Budget**: the total of `public/` against 6 MB. Above that, confirm the extra is streamed per district, not loaded at start.

## 3. Verify licences by hand

The script trusts `credits.json`. For each **new** third-party entry, check the source page itself:

- **Poly Haven**: always CC0.
- **Poly Pizza**: per-model, either CC0 or CC BY. Read the model page.
- **Sketchfab**: read the licence on the model page. Accept only CC0, CC BY 4.0, or "Standard" (Sketchfab Store licence, bought). Reject NC, ND, SA and Editorial.
- **Anything else**: find the licence text. If it is unclear, do not use the asset and tell the user.

Downloads are staged in `D:\RESONANCE_assets\downloads\<library>\`. Keep the original licence or readme next to each one.

## 4. Fix or report

- Compress models: `npx @gltf-transform/cli optimize in.glb out.glb --compress meshopt --texture-compress ktx2`
  (check the current gltf-transform docs with Context7 first).
- Add or complete the `credits.json` entry, including `files` paths relative to `public/`.
- Report to the user: a table of new or changed assets (size, triangles, compression, licence, author), then errors, then warnings.
  Never commit while the script exits 1.
