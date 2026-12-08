You are a senior rendering performance engineer (three.js r187, pmndrs postprocessing, Rapier, TypeScript strict). Project: E:\CV\展示\Game. Key-logic comments in Traditional Chinese; never use `any`.

## Problem (measured by the lead in the browser, medium quality, 1024×768)
After the detail redo (sky, buildings, ground, grass, island props, characters, 00GameDevs VFX), the game is too heavy for the target (MacBook Air M1 8 GB, ≥ 50 fps medium):
- idle, nothing cast: ~1.41M triangles, 211 draw calls, 33 ms frames;
- in combat (opponent casting): 1.59M triangles, 309–332 draw calls, 55–133 ms frames (7–18 fps).
Budget: medium ≤ 900k triangles and ≤ 250 draw calls in combat; frame ≤ 20 ms on M1 (≈ ≤ 12 ms on a desktop GPU). Do NOT reduce visible detail near the camera — the owner's top complaint is lack of detail. Win the budget from things the player cannot see.

## Task T9p
1. Measure first. Add `window.__game.debugPerf()` under ?debug that logs, per top-level group (sky, clouds, distant islands, buildings, ground/flagstones, grass, island body, props, characters, VFX, debris), its draw calls and triangles (walk the scene, count visible meshes × instanceCount) plus `renderer.info`. Put the table in your report before and after.
2. Then reduce, in order of payoff:
   - LOD by distance for props, grass patches, bushes/trees, distant islands and building ornaments (impostor or lower-subdivision variants, instance count by distance band); frustum-cull instanced groups per patch with proper bounding spheres (several `frustumCulled = false` meshes exist — fix their bounds instead);
   - grass: density falloff with distance, no grass behind buildings/outside the camera;
   - flagstone/brick geometry: fewer bevel segments for far tiles;
   - cloud lobes: subdivision by distance;
   - VFX: cap simultaneous heavy effects (VfxManager quality caps), lower `density`/`detail` for effects far from the camera, the opponent's effects at reduced density;
   - shadows: check the shadow map caster list (exclude grass, debris, tiny props, distant islands, clouds) and shadow resolution;
   - postprocessing: check N8AO/bloom resolution on medium.
   - dynamic resolution already exists: make sure it reacts.
3. Keep all public APIs. Low preset must be clearly cheaper than medium.

## Ownership
You may edit any file under src/ for performance changes EXCEPT src/vfx/lib/** and src/objects/lib/** (vendor code — wrap/configure, never edit) and except src/arena/sky/**, src/arena/CloudSea.ts, src/arena/SunsetSky.ts while another agent is still working there (check `git status`; if assets-src/dev/agy/T9b1r2_report_final.md exists and ends with T9B1R2-DONE you may edit them). Another agent (task T9g) is working in parallel on src/gameplay/opponent/**, src/skills/BasicAttackSystem.ts, src/skills/AimRaycaster.ts, src/skills/SkillManager.ts and src/ui/** — do not edit those files. Never revert other people's changes. `npm.cmd run typecheck` and `npm.cmd run build` must pass. Never git commit or push. Do not download anything.

## Done when
Report in Traditional Chinese to assets-src/dev/agy/T9p_report.md with the before/after tables. Last line: T9P-DONE
