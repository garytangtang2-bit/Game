You are a senior character technical artist / gameplay programmer (three.js r187, GLSL, Rapier 0.21, TypeScript strict). Project: E:\CV\展示\Game. Write code comments for key logic in Chinese (Traditional). Never use `any`.

## Owner feedback (most important)
- "Characters clip through things while walking." (人物行行下就會穿模)
- "All current visuals are very un-detailed." Everything must be redone to the new standard.
- The 00GameDevs library is the visual standard for the whole game. Read docs/standards/VISUAL_STANDARD.md in full first, then assets-src/vfx-ref/INDEX.md. Study:
  - assets-src/vfx-ref/objects/building/stone-arch.js — `createWatercolorMaterial` (MeshStandardMaterial + onBeforeCompile surface detail, `customProgramCacheKey`), `assembleObject` (many parts, per-part tone, merged per material);
  - assets-src/vfx-ref/objects/weapons/staff.js and objects/weapons/*.js — how small detailed props are modelled from many parts;
  - assets-src/vfx-ref/effects/environment/painterly-grass.js — wind/secondary motion in the vertex shader;
  - assets-src/vfx-ref/effects/area/meteor-strike.js — `getStageInfo` style staged timing (for cast poses).

Current code: src/gameplay/player/MageAvatar.ts, src/gameplay/player/PlayerController.ts, src/gameplay/character/* (KayKitRig, CharacterAnimController, AnimConfig, CapeTexture, HitFlash), src/gameplay/opponent/* , src/physics/Groups.ts, docs/concept/magic-duel-keyart.png (target). Characters are KayKit CC0 models restyled.

## Task T9e: no clipping, and characters redone to the standard
1. **Clipping — find the real cause first, write it in the report.** Use `?debug` + the physics wireframe toggle and measure. Candidates:
   - visual mesh wider/taller than the capsule (arms, robe, cape, staff stick out of the collider);
   - capsule radius too small vs. brick/wall colliders, or wall/brick colliders thinner than the visual stones;
   - kinematic character controller offset/skin too small, or snapping to ground pushing into tiles;
   - feet not following uneven tiles (floating or sinking);
   - cape/robe cloth passing through the body or legs;
   - player and opponent (and later the Boss) overlapping.
   Fix every cause you confirm: collider sized to the visual silhouette, proper controller offset, slope/step settings, foot ground alignment (raycast per foot, small hip offset), cape collision against body spheres, character–character push-apart. Add `window.__game.debugClipTest()` under `?debug` that walks the player into each building face and the opponent for a few seconds and reports the maximum penetration depth in metres (must be < 0.03 m).
2. **Characters to the standard (both player and opponent):**
   - Material detail via onBeforeCompile (no new texture downloads): cloth weave and fold shading, gold trim with sparkle, leather grain, subtle rim light toward the sunset, edge wear; keep the red-robe hero / opponent colour identities.
   - More parts in the assembleObject way: layered robe hem, sash with tails, shoulder mantle, belt pouches, staff/focus with gem and rune rings, hood edge trim; each part with its own tone, merged per material.
   - Secondary motion: cape and sash tails driven in the vertex shader (wind + velocity + banking, like the grass wind field), robe hem sway; no visible popping.
   - Hand/cast layers to the standard: hand glow, small rune ring at the palm while casting, charge particles (use instanced quads with seeds); keep them cheap.
   - Keep the exported flight/animation interfaces from T9a (PlayerController flight state, UiState) working.
3. Budget: each character ≤ 12 draw calls, ≤ 40k triangles. Target ≥ 50 fps on M1 at medium quality.

## Ownership (other agents run in parallel)
- You own: src/gameplay/player/**, src/gameplay/character/**, src/gameplay/opponent/**, src/physics/Groups.ts.
- Do NOT edit: src/skills/**, src/vfx/**, src/arena/**, src/render/**, src/ui/**, assets-src/**. Small wiring edits in src/Game.ts only if unavoidable.
- If the cause of clipping is in a building/brick collider (src/arena/destruction/**), do not edit it: describe exactly what must change in the report.
- If tsc errors appear only in files you do not own, ignore them; your files must compile.

## Commands
- `npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
- Write assets-src/dev/agy/T9e_report.md in Traditional Chinese: clipping causes found and fixes, debugClipTest numbers, which reference files/techniques you followed, draw calls/triangles per character, anything not verified.
- Last line: T9E-DONE
