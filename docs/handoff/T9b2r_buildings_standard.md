You are a senior technical artist / graphics programmer (three.js r187, GLSL, Rapier 0.21, TypeScript strict). Project: E:\CV\展示\Game. Write code comments for key logic in Chinese (Traditional). Never use `any`.

## Owner direction (most important)
- The 00GameDevs library is now THE visual standard: "what that site makes matches exactly the result I want". All existing buildings must be redone to it, and "all current visuals are very un-detailed".
- Read docs/standards/VISUAL_STANDARD.md in full, then assets-src/vfx-ref/INDEX.md. Study and copy techniques from:
  - assets-src/vfx-ref/objects/building/stone-arch.js, roof-module.js, wooden-fence.js — `assembleObject` (many parts, per-part `tone` in vertex colour, merged per material), `createWatercolorMaterial` (onBeforeCompile detail without textures);
  - assets-src/vfx-ref/objects/nature/angular-rock.js — chipped stone shapes;
  - assets-src/vfx-ref/effects/area/golden-chain-rain.js — ground cracks + crack glow + chips;
  - assets-src/vfx-ref/effects/area/meteor-strike.js — 3D toon smoke (InstancedMesh, ridge noise, opaque discard), upturned slabs, crater texture, staged debris;
  - assets-src/vfx-ref/effects/burst/billowing-airburst.js and effects/smoke/smoke-puff.js — dust and smoke bodies.
- Then read assets-src/dev/agy/T9b2_report.md (the previous pass) and the current src/arena/destruction/**, src/arena/ProceduralStoneTex.ts, src/arena/ArenaLevel.ts.

## Task T9b2r: buildings, ground and destruction to the standard
1. **Building look**: keep the structure and public API from T9b2, but bring the surfaces to the standard: per-stone tone variation through vertex colour, an onBeforeCompile stone material (grain, chips, moss in crevices, soot/stains under windows, edge highlight), warm sunset rim, ink-dark crevices. Add more small parts the reference objects have (lintels, keystones, drain spouts, banner poles and cloth with vertex-shader wind, ivy strands, iron brackets). Keep 1 draw call per material.
2. **Destruction look**: replace soft billboard dust with 3D solid dust/smoke bodies (meteor-strike toon cloud technique: InstancedMesh, opaque + discard erosion, sunset-lit cel bands), add ground cracks with glow/scorch where big pieces land (golden-chain-rain technique), chips with gravity and tumbling, staged timing (flash/crack → chunks → dust rise → settle). Keep the physics and two-stage breakage from T9b2.
3. **Arena ground**: redo the floor tiles to the standard (bevelled flagstones with tone variation, worn edges, grout moss), and add the painterly grass from src/vfx/lib/presets/painterly-grass.js (owner request: "草地 use this") along tile edges, building bases and island rims. Grass is ~480 instances per patch over ~3.7 m radius; place patches with a seeded layout, low preset uses fewer. Put this in a new folder src/arena/ground/ and wire it in src/arena/ArenaLevel.ts with a minimal edit (another agent may also make a tiny wiring edit there: re-read the file right before editing and change only the lines you need).
4. Public API must stay stable: DestructionSystem `group`, `explode(center, radius, force, upward)` returning bricks broken, `slice`, `reset`, `update`, `dispose`, `swirlDebris`, `pushDebris`, `findNearbyBricks`, `onCollapse`; `ArenaLevel.buildingSlots`; `EXPLOSION_PRESETS`.
5. Make wall/brick colliders match the visual stones (another task is fixing character clipping and may report collider mismatches; avoid thin colliders and gaps).

## Ownership (other agents run in parallel)
- You own: src/arena/destruction/**, src/arena/ProceduralStoneTex.ts, src/arena/ground/** (new). Minimal wiring in src/arena/ArenaLevel.ts.
- Do NOT edit: src/arena/sky/**, src/arena/distant/**, src/arena/CloudSea.ts, src/arena/SunsetSky.ts, src/arena/DistantIslands.ts, src/arena/DistantCastleGeo.ts, src/gameplay/**, src/skills/**, src/vfx/**, src/ui/**, src/render/**, assets-src/**.
- If tsc errors appear only in files you do not own, ignore them; your files must compile.

## Budget
- Your additions vs. now: ≤ +30 draw calls, ≤ +300k triangles at medium; ≥ 50 fps on M1. Low preset must drop grass density and dust counts.

## Commands
- `npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
- Write assets-src/dev/agy/T9b2r_report.md in Traditional Chinese: reference files/techniques followed, what changed, draw calls/triangles, anything not verified.
- Last line: T9B2R-DONE
