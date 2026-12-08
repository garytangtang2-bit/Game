You are a senior engine / technical-art programmer (three.js r187, GLSL, Rapier 0.21, TypeScript strict). Project: E:\CV\展示\Game. Code comments for key logic in Chinese (Traditional). Never use `any`.

## Owner request (most important)
- "Big spells should directly change the terrain, the same as reality. For example a meteor hit leaves a big hole."
- All visuals follow docs/standards/VISUAL_STANDARD.md and the 00GameDevs references (assets-src/vfx-ref/INDEX.md). Study: effects/area/meteor-strike.js (crater data texture `createCraterDataTexture`, upturned slabs, glowing cracks dissolving), effects/area/golden-chain-rain.js (crack geometry + crack glow + chips), effects/burst/magma-fissure.js (molten fissures), effects/area/burning-ground.js (scorch).
- Read first: src/arena/islandGeo.ts (`sampleIslandHeight` — used in ~57 places), src/arena/ArenaTerrain.ts (trimesh collider), src/arena/ground/** (floor tiles + grass from T9b2r), src/arena/destruction/** (DestructionSystem API), src/skills/** and src/vfx/** (where big spells land), assets-src/dev/agy/T9b2r_report.md, T9f_report.md.

## Task T9h: persistent, physical terrain deformation
1. **Deformation field**: a height-offset grid over the main island (e.g. 192×192 cells, ~0.35 m each) stored in a Float32Array plus a GPU DataTexture (float or half-float). `sampleIslandHeight(x,z)` must return base height + offset so every existing caller (movement, AI, props, aim) follows the new ground without other changes. Add `sampleTerrainNormal`.
2. **Visual terrain**: the island top surface is displaced in its vertex shader from the offset texture (normals from finite differences in the shader), with enough tessellation where craters can appear. A second texture (or channels) stores scorch / molten heat / age, so new craters glow (molten rim, cracks) and cool to dark scorched rock over ~6 s, then stay. Ejecta: raised rim, scattered rocks (instanced, the angular-rock look), upturned slabs (meteor-strike technique).
3. **Physics**: rebuild only the affected collider region after each stamp — split the island top collider into tiles (e.g. 8×8 heightfield or trimesh tiles) and rebuild just the touched tiles in the same frame; no hitch over 4 ms. Characters, debris and projectiles must collide with the new shape.
4. **Floor tiles, grass and props over a crater**: tiles inside the crater break into physical debris through DestructionSystem or the ground system (fall into the hole), grass/props inside are removed or flattened, props on the rim are pushed outward. Buildings whose base is undercut collapse through the existing support check.
5. **Stamps** (public API `TerrainDeformer.stamp(kind, center, radius, depth, dir?)`):
   - `crater` — bowl + raised rim + ejecta (earth meteor: r 6 m, depth 2.5 m; F ultimate: r 8 m, depth 3.5 m, glassy molten floor);
   - `scorch` — shallow 0.3 m dent and burn (fire skill explosion);
   - `trench` — along a path (wind cyclone: shallow 0.4 m furrow; Boss sweep later);
   - `fissure` — cracked line with molten glow (for the Boss smash later).
   Do NOT edit src/skills/** (another agent, T9d2, is editing it right now). Trigger stamps from inside the arena instead: the big spells already call `DestructionSystem.explode(center, radius, force, upward)` at their impact time (meteor and ultimate use the large presets, fire explosion medium, the wind cyclone calls small explodes along its path). Hook there (you own src/arena/destruction/**): map explode radius/force to stamp kind and size (large → crater, medium → scorch, repeated small along a path → trench). Check each skill file (read-only) to confirm which explode parameters each spell uses.
6. Limits: max total depth 5 m, keep the island edge intact (no hole through the island), clamp to the island radius. `reset()` restores the island on match restart. Add a debug crater command under ?debug (see ownership for where to attach it).
7. Performance on M1 medium: a crater stamp ≤ 4 ms total CPU in its frame; no extra draw calls beyond +6.

## Ownership
- You own: src/arena/islandGeo.ts, src/arena/ArenaTerrain.ts, new src/arena/terrain/**, small integration edits in src/arena/ground/**, src/arena/IslandProps.ts and src/arena/destruction/** needed for the crater interaction, wiring through src/arena/ArenaLevel.ts. Do NOT edit src/skills/**, src/vfx/** or src/Game.ts (T9d2 is editing them); expose `debugCrater` by attaching it from ArenaLevel to `window.__game` only if that object already exists, otherwise via a `window.__arenaDebug` object.
- Do NOT edit: src/vfx/lib/**, src/gameplay/player/**, src/gameplay/character/**, src/ui/**, src/render/**, assets-src/**.

## Commands
`npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
Write assets-src/dev/agy/T9h_report.md (Traditional Chinese): design, grid size, collider tiling and measured rebuild cost if possible, how tiles/grass/props/buildings react, references followed. Last line: T9H-DONE
