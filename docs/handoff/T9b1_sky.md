You are a senior technical artist / graphics programmer (three.js r187, GLSL, TypeScript strict). Project: E:\CV\展示\Game (Vite + three.js + Rapier). Write code comments for key logic in Chinese (Traditional). Never use `any`.

Read first: docs/plan/magic-duel.md, docs/concept/magic-duel-keyart.png (the target image), src/arena/CloudSea.ts, src/arena/SunsetSky.ts, src/arena/DistantIslands.ts, src/arena/DistantCastleGeo.ts, src/arena/ArenaLevel.ts, src/render/RenderPipeline.ts, src/data/atmosphere.json.

## Feedback from the project owner
- "The background clouds keep flickering, and they obviously don't look like real clouds. They look very cheap."
- "The distant floating arenas and mountains are obviously just an upside-down triangle (cone) with a few cubes and boxes stacked on top. You can't tell whether it is a castle or what."
- "Everything needs to be much more detailed."

## Another agent is working in parallel
- It owns src/gameplay/**, src/skills/**, src/ui/**, src/core/**, src/Game.ts and src/main.ts. Do NOT edit those files.
- You own:
  - src/arena/CloudSea.ts, src/arena/SunsetSky.ts, src/arena/DistantIslands.ts, src/arena/DistantCastleGeo.ts;
  - new files under src/arena/sky/ and src/arena/distant/;
  - src/render/AtmosphericEffects.ts, src/render/HeightFog.ts and src/data/atmosphere.json.
- You may make small, careful edits to src/arena/ArenaLevel.ts for wiring.
- Do NOT edit src/arena/destruction/**. Another task will handle that later.
- If `tsc` reports errors only in files you do not own, ignore them. Make sure your own files compile.

## Task T9b1: real-looking clouds, sky, and distant floating islands with readable castles
1. **Fix cloud flicker completely.**
   - First diagnose the cause and write it in the report. Candidates:
     - transparent sorting popping;
     - z-fighting with the cloud-sea plane;
     - noise aliasing or shimmer at distance;
     - time-based UV jumps;
     - billboards rotating and intersecting;
     - TAA-less high-frequency detail.
   - Fix the root cause.
2. **Clouds that read as real volumetric cumulus** in the stylised sunset palette of the target image:
   - sunlit side warm gold or peach;
   - shadow side lavender or purple;
   - soft, fluffy edges;
   - layered depth.
   - Suggested approach (choose what looks best within budget):
     - Soft-particle cloud clusters (impostors).
       - Each puff is a camera-facing quad with a pre-baked, lit cloud texture.
       - Generate textures procedurally at load time with canvas or WebGL from 3D-ish noise. Bake normal-based lighting from the sun direction.
       - Add depth-based soft fade where puffs intersect geometry.
       - Keep a stable sort order (sort clusters, not puffs; or use order-independent additive and alpha layers carefully).
       - Use dithered or soft alpha, and no popping.
     - The cloud sea below the islands:
       - A shader surface with a raymarched 2D heightfield (a few steps) or parallax, with lit billows.
       - Soft fade into fog at the horizon.
       - No visible repeating tiles.
     - Cloud banks that wrap the base of the main island.
     - Slow drift (≤ 0.5 m/s). Nothing may jump or flicker.
   - No texture downloads; everything is procedural.
3. **Distant floating islands that look like the target image:**
   - Rocky floating islands:
     - irregular, noise-displaced silhouettes;
     - horizontal rock strata;
     - a tapered underside with hanging rock spikes and roots;
     - a grass cap with a soft overhanging edge;
     - small waterfalls falling into the clouds.
     - No plain inverted cones.
   - Readable castle silhouettes on several islands, each with a different layout. Build from these parts:
     - round and square towers with conical or pointed roofs (dark slate blue roofs);
     - crenellated walls;
     - a keep;
     - arched bridges between islands;
     - spires;
     - red banners;
     - arched windows (emissive warm dots on some).
   - Merge geometry per island to keep draw calls low. Use vertex colours plus one shared stylised material.
   - Use atmospheric perspective: farther islands are more purple-hazed.
   - Use 3–4 depth layers, to match the target image.
4. **Sky**:
   - Keep the current sunset gradient and sun position, but refine it:
     - subtle high-altitude wispy clouds;
     - a soft sun halo;
     - no banding (add dithering to the gradient).

## Budget
- Medium quality (the whole scene): draw calls < 400 and triangles < 1.5M.
- Your additions: ≤ 60 draw calls and ≤ 500k triangles.
- Target ≥ 50 fps on a MacBook Air M1. The fill rate is limited, so cloud overdraw must be controlled. Render large soft cloud layers at reduced resolution if needed.
- The low-quality preset must be able to fall back to simpler clouds.

## Commands
- Run `npm.cmd run typecheck` and `npm.cmd run build`.
- Never run git commit or git push. Do not download anything.

## Done when
- Your files compile and the build passes. If it does not because of the other agent's files, say so.
- Write a report to assets-src/dev/agy/T9b1_report.md (in Traditional Chinese). It must include:
  - the flicker root cause;
  - what changed;
  - estimated draw calls and triangles.
- Make the last line of the report: T9B1-DONE
