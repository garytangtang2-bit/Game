You are doing task T9b1r2 for the three.js game at E:\CV\展示\Game. Code comments for key logic in Traditional Chinese; never use `any`.

## Problem (from the lead's browser review)
The sky redo (commit e219912) compiles and no longer flickers, but the clouds read as smooth, flat, pale fog mounds / snow heaps with almost no internal form. Compare with the target key art docs/concept/magic-duel-keyart.png. The owner wants the quality of the 00GameDevs library. Read docs/standards/VISUAL_STANDARD.md, then study assets-src/vfx-ref/effects/area/meteor-strike.js (`toonCloudVert`/`toonCloudFrag`, how the mushroom-cloud lobes are seeded and scaled), effects/burst/billowing-airburst.js (lobes + `billow` + light wrap) and effects/smoke/smoke-column.js. A Claude run may have started this; check `git diff HEAD -- src/arena/sky src/arena/CloudSea.ts src/arena/SunsetSky.ts` and continue from it.

## Goal
Sunset cumulus like the key art: clearly separated rounded lobes stacked into towers and flat-bottomed banks; strong form shading — warm peach/gold lit tops facing the sun, lavender/violet mid-tones, deep purple-blue undersides and crevices between lobes, a thin bright rim where the sun grazes; crisp cel band edges (soft `fwidth` in fragment shaders only — never in vertex shaders); distant clouds take aerial perspective toward the sky colour but keep their silhouettes. The cloud sea below the island must read as a rolling field of billows, not a white sheet.
Techniques: per-lobe instance scale variation and clustering (big base lobes, smaller top lobes), flattened bottoms, stronger low-frequency ridge-noise displacement plus a fine layer, lighting from the actual sun direction used by src/arena/SunsetSky.ts, fake occlusion darkening toward the cluster centre and bottom, colour from a sunset palette ramp (not grey-white), dither fade only at the far edge. Stay opaque with depthWrite; keep the low preset path and src/arena/sky/ShaderCheck.ts.

## Ownership / rules
Only edit src/arena/sky/**, src/arena/CloudSea.ts, src/arena/SunsetSky.ts. Other agents edit other folders in parallel; never touch or revert their files. Ignore tsc errors only in files you do not own; yours must compile (`npm.cmd run typecheck`, `npm.cmd run build`). Clouds stay ≤ 3 draw calls; vertex count may rise at most 30% on medium. Never git commit or push. Do not download anything.

Report in Traditional Chinese to assets-src/dev/agy/T9b1r2_report_final.md. Last line: T9B1R2-DONE
