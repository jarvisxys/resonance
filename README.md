# RESONANCE

A ring city in orbit that plays one song, together. A 3D portfolio world.

- `/`: the 3D world (client-only, three.js WebGPU renderer with WebGL2 fallback, React Three Fiber v9)
- `/lite`: fast, server-rendered résumé with the same content

## Run

```
npm install
npm run dev          # http://localhost:3000
npm run build
```

## Checks

```
npm run typecheck
npm run lint
npm run look          # Playwright screenshots + report into .look/
npm run asset-check   # asset sizes, glTF compression, licences
```

`/?gl=webgl2` forces the WebGL2 backend.

## Layout

- `src/content/*.ts`: all portfolio content, typed (placeholder for now)
- `src/styles/tokens.ts`: the six colour tokens, shared by CSS and three.js
- `src/world/`: the 3D scene
- `docs/`: concept and reference material
