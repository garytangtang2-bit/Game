You are continuing task T9d for the three.js game at E:\CV\展示\Game. Code comments for key logic in Traditional Chinese; never use `any`.

Your full brief is docs/handoff/T9d_vfx_integration.md. Read it completely and follow it exactly (ownership, budget, done-when). Also read docs/standards/VISUAL_STANDARD.md first.

IMPORTANT mapping correction: the player and the Boss must NOT share any effect. BossVfx facade uses only: telegraphs = standalone/spell-indicator-circle/-sector/-rectangle; smash = presets/magma-fissure + standalone/hellfire-pillar; sweep = standalone/thousand-slashes; rock throw = standalone/dark-gravity-sphere; core beam = standalone/dark-annihilation-beam; enrage = standalone/dark-lightning; rise = standalone/dark-pillar-burst; death = standalone/colorful-big-explosion.

Two earlier agents (a Gemini run, then a Claude run) worked on this task and were both cut off by usage limits. Their partial edits are in the working tree: inspect `git status` and `git diff HEAD -- src/skills src/vfx src/render/RenderPipeline.ts src/Game.ts` plus untracked files in those paths, and the partial logs assets-src/dev/agy/T9d_report.md and assets-src/dev/agy/T9d_opus_report.md if present. Some files may be half-written or not compile. Review what is there, keep what is good, fix what is broken, finish the rest. Do not restart from scratch.

Other agents edit other folders in parallel: never touch files outside your ownership and never revert anyone else's changes. Ignore tsc errors only in files you do not own; your files must compile (`npm.cmd run typecheck`, `npm.cmd run build`). Never git commit or push. Do not download anything.

Write the final report to assets-src/dev/agy/T9d_final_report.md in Traditional Chinese (what was already there, what you changed, numbers, what is unverified). Last line: T9D-DONE
