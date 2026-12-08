You are a senior gameplay VFX programmer (three.js r187, GLSL, TypeScript strict). Project: E:\CV\展示\Game (Vite + three.js + Rapier + pmndrs `postprocessing`). Write code comments for key logic in Chinese (Traditional). Never use `any`.

## Owner direction (most important)
- "Use the 00GameDevs effects for ALL of our magic. I don't want my magic and the monster's magic to look different."
- The 00GameDevs library is the visual standard for the whole game. Read docs/standards/VISUAL_STANDARD.md in full first.
- The effect modules are already in the repo (MIT, SHA-256 verified):
  - src/vfx/lib/legacyRuntime.js — shared runtime (exports `createEffect`), extracted byte-for-byte from 58 effects;
  - src/vfx/lib/presets/<id>.js — each exports `default createVFX(options)` and `defaultOptions`;
  - src/vfx/lib/standalone/<id>.js — effects with their own runtime, same `default createVFX` contract.
  - Do NOT edit anything under src/vfx/lib/** (vendor code). Wrap it instead.
- Reference: assets-src/vfx-ref/INDEX.md and each `<id>.meta.json` next to the source (lifecycle, parameters, integration notes, prewarm instructions). Read the meta for every effect you wire.
- Every module is plain JS: write a typed wrapper (`src/vfx/types.ts` with a `VfxHandle` interface as in the standard §1, and `src/vfx/VfxLibrary.ts` that imports the modules and casts once, in one place).

## Task T9d: replace all magic visuals with the library, shared by player and Boss
1. **VfxManager** (src/vfx/VfxManager.ts):
   - `spawn(id, {position, direction?, normal?, color?, size?, speed?, endpoints?})` returns a handle; manager calls `update(dt)` each frame and disposes handles when `finished`.
   - Pools per id (reuse with `reset()` instead of re-creating); cap concurrent instances per id; global cap.
   - `prewarm(renderer, camera, scene)` at load for every id used (use each effect's `prewarm` if present; otherwise create, render once to a 16×16 target at a few times, keep in the pool). No shader compile hitch on first cast.
   - Projectiles: `setDirection(dir, speed)` then call `hit(point, normal)` from our collision code; beams: `setEndpoints(start, end)`.
   - Do NOT call `fx.render(...)` (fireball's own glow pipeline). Our RenderPipeline (ACES tone mapping + Bloom) renders everything; check each effect still reads well with ACES, and set `toneMapped=false` on its materials only if it looks washed out (document which).
   - Expose `window.__game.debugVfx(id, x?, z?)` under `?debug` to spawn any effect in front of the camera.
2. **Mapping** (player AND Boss use the same set; recolour with `color` where noted):

| Game event | Effect ids |
|---|---|
| Left-click basic attack (fire/ice/lightning/wind/earth) | standalone/flame-magic-bolt (fire), presets/ice-shard (ice), presets/plasma-bolt (lightning), presets/spiral-gale (wind), presets/plasma-bolt recoloured amber (earth); impact = the effect's own `hit()` |
| Fire skill (FireTornadoSkill) | presets/fire-vortex travelling along the aim ray; on arrival presets/fire-explosion + presets/billowing-airburst |
| Ice skill (GlacierSpikeSkill) | 3 × presets/ice-shard; at hit standalone/ice-pillar-skill oriented by surface normal + presets/ice-shatter |
| Lightning skill (LightningDragonSkill) | presets/electric-magic-arrow-strike; at hit presets/thunder-strike + presets/energy-burst |
| Wind skill (WindCycloneSkill) | presets/wind-vortex travelling; presets/dust-devil at its base; presets/shockwave puffs where it breaks walls |
| Earth skill (MeteorFallSkill) | standalone/meteor-strike at the aim point (also used by Boss rock throw) |
| F ultimate (UltimatePillarSkill) | standalone/starblade-cataclysm → standalone/starblade-explosion; standalone/impact-frame at the moment of impact |
| Building break / big debris landing | presets/smoke-puff, presets/shockwave (small size) |
| Player landing from flight, dodge | presets/smoke-puff (small) |
| Block / parry (if any) | presets/prism-parry |
| Boss telegraphs (hooks only, Boss is another task) | standalone/spell-indicator-circle / -sector / -rectangle with `progressMode:'manual'` |
| Boss attacks (hooks only) | smash: presets/shockwave + presets/magma-fissure; core beam: presets/charged-beam; enrage: standalone/dark-lightning; rise: presets/shockwave + presets/smoke-column; death: standalone/colorful-big-explosion |

   - Export a `BossVfx` facade (functions per Boss event above) so the Boss task only calls it.
   - Remove the old hand-made skill shader/pool files that are fully replaced (e.g. *Shaders.ts, *Pools.ts, MagicCircle.ts, BasicAttackVisuals.ts) — delete them, do not leave dead code. Keep gameplay logic (damage, hit timing, `explode` calls, travel speed, cooldowns) unchanged unless the new visual timing requires a small change (e.g. damage at the effect's impact time: meteor-strike impacts at 1.0 s visual time).
3. **impact-frame** is a post-process pass written for three's pass system; our pipeline is pmndrs `postprocessing`. Integrate it correctly (adapt as a pmndrs `Pass`/`Effect` wrapper in src/vfx/ — do not edit the vendor file) and keep it OFF except for its short flash. If it cannot be done cleanly, say so in the report and replace it with a short white/ink impact flash written to the standard.
4. Performance: at medium quality, firing every skill once in 5 s must stay < 33 ms frame time and ≤ 400 draw calls total. Use `density` and `detail` options for the low preset.

## Ownership (other agents run in parallel)
- You own: src/skills/**, src/vfx/** (except src/vfx/lib/**), src/render/RenderPipeline.ts (only for impact-frame), small wiring edits in src/Game.ts.
- Do NOT edit: src/arena/**, src/gameplay/player/**, src/gameplay/character/**, src/gameplay/opponent/Opponent.ts, src/ui/**, src/render/AtmosphericEffects.ts, src/render/HeightFog.ts, src/vfx/lib/**, assets-src/**.
- If tsc errors appear only in files you do not own, ignore them; your files must compile.

## Commands
- `npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
- Write assets-src/dev/agy/T9d_report.md in Traditional Chinese: final mapping table, which effects needed toneMapped=false, impact-frame result, deleted files, perf estimate, anything not verified.
- Last line: T9D-DONE
