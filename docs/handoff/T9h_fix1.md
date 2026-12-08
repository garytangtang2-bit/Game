You are a performance engineer (three.js r187, Rapier 0.21, TypeScript strict). Project: E:\CV\展示\Game. Key-logic comments in Traditional Chinese; never use `any`.

## Problem (measured by the lead in the browser)
`TerrainDeformer.stamp('crater', r=6 m, depth 2.5 m)` costs 11.3 ms in one frame (fieldMs 5.2, colliderMs 3.8, 9 collider tiles rebuilt). Budget: ≤ 4 ms in the impact frame, no visible hitch. Code: src/arena/terrain/** (TerrainField, TerrainDeformer, TiledTerrainCollider, DeformableTerrainMaterial, CraterEjecta), report assets-src/dev/agy/T9h_report.md.

## Task T9h_fix1
1. Profile each step and cut the cost: write only the touched texel rectangle to the GPU (`texSubImage2D`-style partial update via `Texture.updateRanges` or a sub-region update) instead of the whole 224×224 texture; avoid per-cell allocations; precompute the stamp kernel.
2. Spread collider tile rebuilds over the next frames (at most 2 tiles per frame, nearest to characters first); until a tile is rebuilt, characters standing inside the crater must still be handled correctly (e.g. keep the old tile but clamp character/projectile height with `sampleIslandHeight`).
3. Also fix: `debugCrater` argument order is confusing — make it `debugCrater(x, z, kind = 'crater', radius?, depth?)` with defaults per kind.
4. Report before/after timings measured with `performance.now()` around each step (log them under ?debug).

## Ownership
Only edit src/arena/terrain/** and the debugCrater lines in src/arena/ArenaLevel.ts. Other agents are editing src/skills, src/vfx, src/gameplay, src/Game.ts in parallel; never touch or revert them. `npm.cmd run typecheck` and `npm.cmd run build` must pass for your files. Never git commit or push. Do not download anything.

## Done when
Report in Traditional Chinese to assets-src/dev/agy/T9h_fix1_report.md. Last line: T9HF1-DONE
