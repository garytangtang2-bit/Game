You are a senior environment technical artist (three.js r187, GLSL, TypeScript strict). Project: E:\CV\展示\Game. Code comments for key logic in Chinese (Traditional). Never use `any`.

## Owner direction (most important)
- "Every single object in our game must be remade, very detailed; it still looks far too rough."
- The 00GameDevs library is THE visual standard ("it matches exactly the result I want"). Read docs/standards/VISUAL_STANDARD.md in full, docs/standards/OBJECT_AUDIT.md, and assets-src/vfx-ref/INDEX.md.
- Study and follow how these are written:
  - assets-src/vfx-ref/objects/nature/angular-rock.js — chipped rock silhouettes;
  - assets-src/vfx-ref/objects/plants/*.js (pine-tree, round-tree, watercolor-tree, watercolor-bush, grass-clump, flower-clump) — branches, leaf stamps, falling leaves, `createVegetationMaterial`, wind in the vertex shader;
  - assets-src/vfx-ref/objects/building/*.js and objects/furniture/*.js (stone-arch, wooden-fence, wooden-barrel, wooden-crate, treasure-chest) — `assembleObject` (many parts, per-part tone in vertex colour, merged per material), `createWatercolorMaterial` (onBeforeCompile detail).
- You may also USE those object modules directly: copy the needed files unchanged (keep the license header) from assets-src/vfx-ref/objects/<cat>/<id>.js to src/objects/lib/<id>.js and wrap them in typed TS (src/objects/ObjectLibrary.ts). Recolour them to our sunset palette via their `setOptions({primary, secondary, accent})`. List every copied file in your report.

## Task T9f: main island body and island props, to the standard
Current code: src/arena/ArenaTerrain.ts, src/arena/islandGeo.ts, src/arena/IslandProps.ts (low-poly icosahedron rocks and blobs), docs/concept/magic-duel-keyart.png (target).
1. **Island body**: the floating island cliffs and underside must read as layered rock strata with overhangs, cracks, hanging roots and moss, chipped edges and small rock clusters along the rim; per-face tone variation in vertex colour + onBeforeCompile rock material (grain, strata lines, moss on top-facing surfaces, stains, warm sunset rim, ink-dark crevices). Keep `sampleIslandHeight`, `islandEdgeRadius`, `stonePathFactor` behaviour and the play surface height exactly the same (gameplay and physics depend on them); only add detail around and under it. Keep the physics colliders matching the walkable surface.
2. **Props**: replace the blob rocks/bushes with detailed props placed with a seeded layout around the plaza and island rim, avoiding the existing exclusion zones: angular rock clusters, bushes and small trees with wind, flower clumps, a few wooden crates/barrels/fence pieces near buildings, stone lanterns or banner posts if they fit the key art. Instance repeated props (InstancedMesh or merged), 1 draw call per material.
3. Do NOT touch the plaza floor tiles and grass: another agent (T9b2r) is replacing src/arena/PlazaSlabs.ts and src/arena/GrassField.ts with src/arena/ground/**. Leave those files and their wiring alone.
4. Low quality preset: fewer props, lower subdivision.

## Ownership (other agents run in parallel)
- You own: src/arena/ArenaTerrain.ts (except the GrassField / PlazaSlabs wiring lines), src/arena/islandGeo.ts, src/arena/IslandProps.ts, src/objects/** (new).
- Do NOT edit: src/arena/destruction/**, src/arena/ground/**, src/arena/sky/**, src/arena/distant/**, src/arena/GrassField.ts, src/arena/PlazaSlabs.ts, src/arena/ArenaLevel.ts, src/gameplay/**, src/skills/**, src/vfx/**, src/ui/**, src/render/**, assets-src/** (read-only).
- Ignore tsc errors only in files you do not own; your files must compile.

## Budget
- Your additions: ≤ 30 draw calls, ≤ 250k triangles at medium; ≥ 50 fps on M1.

## Commands
`npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
Write assets-src/dev/agy/T9f_report.md (Traditional Chinese): reference files/techniques followed, copied object files, what changed, draw calls/triangles, anything not verified. Last line: T9F-DONE
