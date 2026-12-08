You are a senior technical artist / graphics programmer (three.js r187, GLSL, TypeScript strict). Project: E:\CV\展示\Game (Vite + three.js + Rapier). Write code comments for key logic in Chinese (Traditional). Never use `any`.

## New quality standard (most important)
The project owner has chosen the 00GameDevs effect library as THE visual standard for everything in this game:
"What that site makes matches exactly the result I want." Every component must now be written the way those files are written.

Read these BEFORE touching code:
1. docs/standards/VISUAL_STANDARD.md — the standard, in full.
2. assets-src/vfx-ref/INDEX.md — index of 141 reference source files (MIT), sorted by category.
3. Study these reference files closely and copy their techniques:
   - assets-src/vfx-ref/effects/area/meteor-strike.js — `toonCloudVert` / `toonCloudFrag` (3D sculpted cloud made of InstancedMesh spheres, ridge-noise vertex displacement, 3-tone cel shading, opaque with depthWrite) and how cloud instances are placed with seeds.
   - assets-src/vfx-ref/effects/burst/billowing-airburst.js — lobes, `billow()` noise, light wrap, opaque erosion with discard.
   - assets-src/vfx-ref/effects/smoke/smoke-column.js and ground-fog.js — `smokeOptics`, soft layered smoke.
   - assets-src/vfx-ref/objects/building/stone-arch.js and objects/nature/angular-rock.js — `assembleObject` (many parts, per-part tone in vertex colour, merged per material = 1 draw call) and `createWatercolorMaterial` (onBeforeCompile surface detail without textures).
   - assets-src/vfx-ref/objects/plants/pine-tree.js — vegetation material and wind.
Then read the current code: src/arena/CloudSea.ts, src/arena/SunsetSky.ts, src/arena/DistantIslands.ts, src/arena/DistantCastleGeo.ts, src/arena/sky/*, src/arena/distant/*, assets-src/dev/agy/T9b1_report.md (what the previous pass did), docs/concept/magic-duel-keyart.png (target image).

## Owner feedback still open
- Clouds flicker and look cheap; distant islands and castles must be readable; "all current visuals are very un-detailed".

## Task T9b1r: redo sky, clouds and distant scenery to the standard
1. **Clouds = 3D solid cloud bodies, not texture cards.** Rebuild the cumulus clouds and the cloud sea using the meteor-strike toon-cloud technique:
   - each cloud is a cluster of displaced sphere instances (InstancedMesh, one draw call per cloud layer);
   - ridge/fbm noise displacement along the normal in the vertex shader, slow drift from uTime (no seed recomputed from moving positions);
   - opaque, depthWrite true, erosion by noise threshold + discard at the edges, optional screen-door dither for distance fade — no alpha sorting, so no flicker;
   - sunset palette shading: 3-tone cel bands with soft `fwidth` edges, warm rim light toward the sun, cool shadow side, ink-dark underside;
   - keep the high-altitude wisps and sun halo from SunsetSky but make sure they match.
   - Remove the texture-card / atlas path if it is no longer needed (delete unused files).
2. **Distant islands and castles = assembled objects.** Use the `assembleObject` approach: many small parts (rock strata, overhangs, roots, towers, spires, crenellations, windows, bridges, banners), per-part tone in vertex colour, merged per material; add an onBeforeCompile detail material (rock grain, moss, stains, edge wear) in the spirit of `createWatercolorMaterial`, adapted to our sunset palette (not paper-white). Add aerial perspective so far islands fade into the sky colour.
3. Low quality preset must still fall back to fewer instances.

## Ownership (other agents run in parallel)
- You own: src/arena/CloudSea.ts, src/arena/SunsetSky.ts, src/arena/DistantIslands.ts, src/arena/DistantCastleGeo.ts, src/arena/sky/**, src/arena/distant/**, src/render/AtmosphericEffects.ts, src/render/HeightFog.ts, src/data/atmosphere.json. Small wiring edits to src/arena/ArenaLevel.ts only.
- Do NOT edit src/arena/destruction/**, src/gameplay/**, src/skills/**, src/ui/**, src/core/**, src/Game.ts, src/main.ts, assets-src/vfx-ref/**.
- If tsc reports errors only in files you do not own, ignore them; your files must compile.

## Budget
- Your additions: ≤ 60 draw calls, ≤ 500k triangles at medium quality. Target ≥ 50 fps on a MacBook Air M1.

## Commands
- `npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
- Write assets-src/dev/agy/T9b1r_report.md in Traditional Chinese: which reference files you followed and which functions/techniques you copied, what changed, draw calls and triangles estimate.
- Last line of the report: T9B1R-DONE
