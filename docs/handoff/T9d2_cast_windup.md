You are a senior gameplay VFX artist-programmer (three.js r187, GLSL, TypeScript strict). Project: E:\CV\展示\Game. Code comments for key logic in Chinese (Traditional). Never use `any`.

## Owner feedback (most important)
- "When a big spell is being cast, the wind-up does not look like a gorgeous charge at all. Everything the 00GameDevs library makes looks gorgeous. Redo it globally, and push the detail further — it still looks too rough."
- Read docs/standards/VISUAL_STANDARD.md in full and assets-src/vfx-ref/INDEX.md. Study how the library stages its charge phases and copy the techniques:
  - effects/area/meteor-strike.js — stage 1 rune lock-on and stage 2 inward suction before impact (`_evaluate`, `envDarkness`, rune outer/inner rings with `uPulse`);
  - effects/area/darkchain-detonation.js — two-tier sigils drawn in the fragment shader (`sigilFragment`, glyph strokes, rotating inscription rings), inward ink ribbons (`inkTrail`), heartbeat pulse beats (`DARKCHAIN_BEATS`), core orb growing;
  - effects/area/sacred-relic-descent.js — layered sigil with badges, web and staged reveal;
  - effects/burst/astral-convergence.js — starlight converging and compressing before the burst;
  - effects/beam/charged-beam.js and standalone starblade-cataclysm.js — energy gathering before release;
  - effects/area/arcane-matrix.js, effects/vortex/energy-vortex.js, effects/area/frost-field.js, quicksand-seal.js, burning-ground.js — element-flavoured sigils.
- Prerequisite: task T9d already wired the library through src/vfx (VfxManager, VfxLibrary, BossVfx). Read assets-src/dev/agy/T9d_report.md.

## Task T9d2: gorgeous charge / wind-up for every player spell, scaled by spell size
1. Build `src/vfx/CastCharge.ts`: a charge sequence played at the caster (plus a telegraph at the target point for ground-targeted spells), driven by a normalised progress 0→1 and written to the standard (shader-driven, layered, seeded, prewarmed). Layers:
   - ground sigil under the caster: 2–3 counter-rotating rings, runes revealed stroke by stroke, element glyph in the centre, pulses on beats (darkchain technique), recoloured per element;
   - vertical rune rings rising around the body; hand/staff focus orb growing with a corona;
   - inward-converging particles and ribbons from 4–8 m away (astral-convergence / darkchain ink-trail technique);
   - element flavour: fire = curling flame tongues and embers; ice = frost crystals growing on the sigil and cold mist; lightning = arcs jumping between rings (fracture technique from electric-magic-arrow-strike); wind = spiralling leaves and dust; earth = rocks lifted from the ground and glowing cracks; ultimate = golden stars gathering into the blade;
   - world response: the environment darkens slightly (like `envDarkness`), light flickers in the element colour, a subtle camera push-in and FOV squeeze at the end, a release flash and shockwave ring on cast;
   - target telegraph for ground spells (earth meteor, ultimate): a large sigil at the aim point that locks on during the charge.
2. Timing per spell (all values in a JSON tuning file and the lil-gui 技能與打擊感 panel):
   - basic attack: no charge (0.08 s hand flash only);
   - fire / ice / lightning / wind skills: 0.35–0.5 s quick charge (smaller sigil);
   - earth meteor: 1.0 s; F ultimate: 1.4 s full-size charge with every layer.
   Damage and projectile launch happen at release. Moving during a charge is allowed at 40% speed; flying is allowed.
3. Character hook: export `onCastPhase(kind, phase: 'charge'|'release'|'recover', progress)` from SkillManager so the character task can pose the body. Do not edit character files yourself.
4. Boss: do NOT reuse these sigils for the Boss (owner rule: player and Boss must not share effects).
5. Performance: full ultimate charge ≤ 25 draw calls and ≤ 4 ms GPU on M1 medium; quick charges ≤ 10 draw calls.

## Ownership
- Another agent (T9h, terrain deformation) is editing src/arena/** in parallel; do not touch it.
- You own: src/skills/**, src/vfx/** (except src/vfx/lib/**, vendor code — never edit it), skill tuning JSON in src/data/. Small wiring in src/Game.ts.
- Do NOT edit: src/gameplay/**, src/arena/**, src/ui/**, src/render/**, assets-src/**.
- Ignore tsc errors only in files you do not own; your files must compile.

## Commands
`npm.cmd run typecheck`, `npm.cmd run build`. Never git commit or push. Do not download anything.

## Done when
Write assets-src/dev/agy/T9d2_report.md (Traditional Chinese): reference files/techniques followed per layer, timings, draw calls, and `window.__game.debugCharge(kind)` (add it under ?debug: plays the charge in place without firing). Last line: T9D2-DONE
