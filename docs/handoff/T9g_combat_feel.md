You are a senior combat designer / gameplay programmer (three.js r187, Rapier 0.21, TypeScript strict). Project: E:\CV\展示\Game. Code comments for key logic in Chinese (Traditional). Never use `any`.

## Owner feedback (most important)
- "It is very hard to hit the enemy when attacking."
- "The enemy moves far too fast."
- "There is no marker telling the player where the enemy is."
Read docs/standards/VISUAL_STANDARD.md (all visuals must follow it; any new marker/ring effect is written the 00GameDevs way — see assets-src/vfx-ref/effects/area/spell-indicator-circle.js and sacred-relic-descent.js for shader-drawn rings).
Read first: src/gameplay/opponent/OpponentAI.ts, OpponentMover.ts, Opponent.ts, src/skills/BasicAttackSystem.ts, src/skills/SkillManager.ts, src/skills/AimRaycaster.ts, src/ui/UiState.ts, src/ui/Hud.ts, src/data/*.json (AI tuning).

## Known causes (verify and measure)
- The AI dodge chance goes up to 0.92 (`aiTuning.dodgeChance + 0.1` at low HP): it side-steps almost every shot.
- Basic bolt hit test uses the opponent cylinder radius + 0.16 m only.
- Opponent speed is base × OPPONENT_SPEED_SCALE (0.6) but it still feels fast; hover/dash too.

## Task T9g: make hitting feel fair and the enemy easy to find (no aim snapping — the owner wants shots to go where the crosshair points)
1. **Enemy pace**: lower opponent run/dash/hover speed so the player can track it (target: average lateral speed ≤ 3.5 m/s, dash ≤ 7 m/s); the AI should stand, cast and reposition in readable beats (strafe 1–2 s, pause to cast with a 0.4–0.6 s wind-up the player can see). Expose all values in the AI tuning JSON and the lil-gui 對手 AI panel.
2. **Dodging**: dodge chance ≤ 0.35, only against slow projectiles it can see coming, at most once per 3 s, never against the basic attack; show a short tell (crouch/flash) before a dodge.
3. **Hit forgiveness without snapping**: projectiles keep flying straight to the crosshair, but their hit test against characters is a sphere sweep with a generous radius (basic bolt 0.55 m extra, skills 0.8–1.5 m by size); area skills damage everything inside their visual radius. Also show a "near miss" spark when a shot passes within 1.5 m.
4. **Where is the enemy** (UI, in src/ui/ and a small world marker):
   - a world-space marker over the enemy head: name + HP bar + a downward chevron, scaled to stay readable at distance, always visible (render on top), fades when very close;
   - a soft ring on the ground under the enemy (shader-drawn, enemy colour);
   - an off-screen arrow at the screen edge pointing to the enemy with its distance in metres;
   - the crosshair turns red and slightly expands when the aim ray is over the enemy (use `uiState.aimTarget === 'enemy'`);
   - a hit marker + damage number on every hit (UiState `onHit`).
   Keep the HUD DOM/CSS style consistent with the existing hud.css.
5. Add `window.__game.debugHitTest()` under `?debug`: fires 20 basic bolts at the opponent from 15 m while it moves with its normal AI, and logs the hit rate (target ≥ 60%), plus the opponent's average and peak speed.

## Ownership
- You own: src/gameplay/opponent/**, src/skills/BasicAttackSystem.ts, src/skills/AimRaycaster.ts, the hit-test parts of src/skills/SkillManager.ts, src/ui/**, src/data/ AI tuning JSON. Small wiring in src/Game.ts.
- Do NOT edit: src/vfx/**, src/arena/**, src/gameplay/player/**, src/gameplay/character/**, src/render/**, assets-src/**.
- Ignore tsc errors only in files you do not own; your files must compile.

## Commands
`npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
Write assets-src/dev/agy/T9g_report.md (Traditional Chinese): causes confirmed, new numbers (speeds, dodge, hit radii), debugHitTest result if you could run it (otherwise say not run), UI added. Last line: T9G-DONE
