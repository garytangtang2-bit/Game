You are a graphics programmer (three.js r187, pmndrs postprocessing, TypeScript strict). Project: E:\CV\展示\Game. Key-logic comments in Traditional Chinese; never use `any`.

## Bug (game fails to load)
After task T9d the game shows "載入失敗" at startup:
```
Error: ImpactFramePass: distantCore_rock needs an external subject mask. Custom vertex shaders, blended transparency,
displacement, stencil-writing and alpha-hash are not supported by setSubjects(). Use setSubjectMask(texture).
```
Cause: src/vfx/lib/standalone/impact-frame.js `setSubjects(scene, camera, subjects)` renders the WHOLE scene with mask materials and throws on any ShaderMaterial / onBeforeCompile material. Our visual standard uses custom shaders almost everywhere (sky, distant islands, buildings, characters), so `setSubjects` can never work here.
Code: src/vfx/ImpactFramePass.ts, src/render/RenderPipeline.ts (setImpactFrameSubjects / triggerImpactFrame / prewarmImpactFrame), src/Game.ts line ~261.

## Fix
1. Stop using `setSubjects`. Build our own subject mask and pass it with `setSubjectMask(texture)` (read the vendor file to see the exact expected format: size, channels, when to update). Render only the subject roots (player avatar + opponent; later the Boss) into a reduced-size render target with a white unlit override material (it must work with skinned meshes; MeshBasicMaterial supports skinning) on a black background. Occlusion by scenery is not required. Update the mask only while the impact frame is active (and once in prewarm).
2. Make the impact frame non-fatal: any error while creating, prewarming or rendering it must be caught, logged once with console.warn, and the pass disabled — the game must always load and run.
3. Keep `triggerImpactFrame` behaviour and the ultimate's timing unchanged.

## Ownership
Only edit src/vfx/ImpactFramePass.ts, src/render/RenderPipeline.ts, and the impact-frame lines in src/Game.ts. Never edit src/vfx/lib/**. Other agents edit other folders in parallel; never touch or revert their files. Ignore tsc errors only in files you do not own; yours must compile (`npm.cmd run typecheck`, `npm.cmd run build`). Never git commit or push. Do not download anything.

## Done when
Report in Traditional Chinese to assets-src/dev/agy/T9d_fix1_report.md. Last line: T9DF1-DONE
