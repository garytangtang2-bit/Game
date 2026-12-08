You are a senior character technical artist / graphics programmer (three.js r187, GLSL, TypeScript strict). Project: E:\CV\展示\Game. Key-logic comments in Traditional Chinese; never use `any`.

## Lead's browser review of the Boss "古岩守衛" (commit c4e8481)
Look at these screenshots with your Read tool:
- C:\Users\garyt\.claude\projects\E--CV----Game\4274a1cc-a069-4413-bd01-31555323155c\tool-results\mcp-Claude_Browser-blob-1796754509865-odcg2k.jpg (full view)
- C:\Users\garyt\.claude\projects\E--CV----Game\4274a1cc-a069-4413-bd01-31555323155c\tool-results\mcp-Claude_Browser-blob-1796754513211-xm07cr.png (zoom on the Boss)
Problems:
1. **Looks like a glowing leopard-print sponge, not a stone golem.** Orange emissive blotches cover most of the surface; the rocks are rounded lumps with no hard planes; nothing reads as carved/weathered stone.
2. **First use of each attack freezes the game**: first smash froze for 9,153 ms, first sweep 879 ms; second use ~60 ms. The Boss VFX (magma-fissure, hellfire-pillar, thousand-slashes, dark-gravity-sphere, dark-annihilation-beam, dark-lightning, dark-pillar-burst, colorful-big-explosion, spell indicators) and the terrain fissure stamp are not prewarmed.

## Standard
Read docs/standards/VISUAL_STANDARD.md. Study assets-src/vfx-ref/objects/nature/angular-rock.js (chipped, faceted rocks with hard planes), objects/building/stone-arch.js (`assembleObject`, per-part tone, `createWatercolorMaterial` surface detail), and the Boss code in src/gameplay/boss/** plus assets-src/dev/agy/T9c_report.md. Target mood: docs/concept/magic-duel-keyart.png.

## Task T9c_fix1
1. **Boss look** (keep the rig, pose driver, colliders, attacks and APIs unchanged):
   - Each body part = 1–3 large ANGULAR rock masses (planar cuts, bevelled edges, chipped corners, a few smaller rocks embedded), clearly stone: dark warm grey-brown base with per-face tone variation in vertex colour, moss on top-facing surfaces, lichen spots, edge wear highlights, ink-dark crevices, sunset rim light.
   - Glow ONLY in narrow rune channels along seams between rocks and a few carved rune lines on the chest/arms (≤ 8% of the visible surface), plus the chest core (bright, pulsing, with a stone frame around it) and two eye slits. Glow colour molten gold-orange; red when enraged; white flash on hit.
   - Add detail parts: broken castle pillar pieces and a stone ring on the shoulders, hanging roots and vines, small bushes/grass tufts on shoulders and back, carved band on the forearms, fist knuckle rocks.
   - Budget: ≤ 25 draw calls, ≤ 80k triangles.
2. **Prewarm**: at load, prewarm every Boss effect through VfxManager/BossVfx (compile + render once to a small target at several timeline points, like meteor-strike's `prewarm`), and warm the terrain fissure path (e.g. a stamp on a scratch field or compile the deform material variants). Goal: the first use of every Boss attack has no frame over 50 ms. Add `window.__game.debugBossFirstUse()` under ?debug that runs each attack once and logs the worst frame per attack.

## Ownership
Edit src/gameplay/boss/**, src/vfx/BossVfx.ts, and the prewarm call site in src/Game.ts (re-read right before editing; minimal change). You may add a prewarm entry point to src/vfx/VfxManager.ts if one is missing (do not change its behaviour otherwise). Never edit src/vfx/lib/**, src/arena/** (call existing APIs only), src/skills/**. `npm.cmd run typecheck` and `npm.cmd run build` must pass. Never git commit or push. Do not download anything.

## Done when
Report in Traditional Chinese to assets-src/dev/agy/T9c_fix1_report.md (what changed, draw calls/triangles, prewarm design). Last line: T9CF1-DONE
