You are continuing task T9b2r for the three.js game at E:\CV\展示\Game. Code comments for key logic in Traditional Chinese; never use `any`.

Your full brief is docs/handoff/T9b2r_buildings_standard.md. Read it completely and follow it exactly (ownership, budget, done-when). Also read docs/standards/VISUAL_STANDARD.md first.

When the new floor and grass replace src/arena/PlazaSlabs.ts and src/arena/GrassField.ts, unhook the old ones in src/arena/ArenaTerrain.ts with the smallest possible edit (another agent owns the rest of that file; re-read it right before editing) and delete the old files.

Two earlier agents (a Gemini run, then a Claude run) worked on this task and were both cut off by usage limits. Their partial edits are in the working tree: inspect `git status` and `git diff HEAD -- src/arena/destruction src/arena/ProceduralStoneTex.ts src/arena/ground src/arena/ArenaLevel.ts` plus untracked files in those paths, and the partial logs assets-src/dev/agy/T9b2r_report.md and assets-src/dev/agy/T9b2r_opus_report.md if present. Some files may be half-written or not compile. Review what is there, keep what is good, fix what is broken, finish the rest. Do not restart from scratch.

Other agents edit other folders in parallel: never touch files outside your ownership and never revert anyone else's changes. Ignore tsc errors only in files you do not own; your files must compile (`npm.cmd run typecheck`, `npm.cmd run build`). Never git commit or push. Do not download anything.

Write the final report to assets-src/dev/agy/T9b2r_final_report.md in Traditional Chinese (what was already there, what you changed, numbers, what is unverified). Last line: T9B2R-DONE
