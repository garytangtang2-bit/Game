# T13b 玩家受擊、閃避、移動手感

> 喺 T13c（主角寫實身形同每招施法動作）之後先做：角色已經改高到約 1.75 m，鏡頭已經按新身高調整過；本任務只微調鏡頭，唔好將角色改返細。

先讀 [_T10_common.md](_T10_common.md)、[docs/ARCHITECTURE.md](../ARCHITECTURE.md)。今次例外：**准改玩家角色同鏡頭**（見檔案分工）。

## 量到嘅問題（2026-12-09 試玩，中畫質）
- 玩家被 Boss 打中（-110）：角色企定定，冇受擊動作、冇擊退、畫面冇紅邊，只係跳個數字。
- 冇無敵幀：可以連續被同一招打幾次。
- Shift 衝刺冇殘影、冇起步塵、冇無敵，唔似閃避。
- 落地、起跳、轉向冇重量感（冇塵、冇擠壓伸展）。

## 要做
1. **玩家受擊**：按方向後仰／側閃嘅受擊動作（0.3 秒）；按傷害擊退 1–4 m；重擊（≥ 150）會倒地再起身（約 1 秒，可以按方向鍵提早翻身）；畫面邊緣紅色暈光按傷害強弱；受擊後 0.6 秒無敵（角色半透明閃）。
2. **閃避**：Shift（地面）改成翻滾／瞬步閃避：0.35 秒、有無敵幀（前 0.25 秒）、殘影 3–4 個、起步塵；冷卻 0.8 秒，HUD 顯示。飛行中嘅 Shift 加速保持唔變。
3. **出手閃光**：施法動作已經由 T13c 做好（每招專屬動作、普攻 3 段連招），唔好改動作本身；只喺出手幀加法杖頂閃光同細衝擊波（用 CastVfxRig／VfxManager 物件池）。
4. **移動重量**：起跳擠壓、落地伸展加塵（落差越大越明顯，大落差有短暫硬直 0.15 秒）、急轉身傾斜、跑步揚起細塵。
5. **鏡頭**：衝刺同閃避時 FOV 微微拉闊；受擊時鏡頭輕微後彈。
6. `?debug` 加 `window.__game.debugPlayerFeel()`：回傳無敵狀態、最近受擊動作、閃避冷卻、鏡頭距離。

## 檔案分工
- 可以改：`src/gameplay/player/**`、`src/gameplay/character/**`、`src/gameplay/camera/**`、`src/data/player.json`、`src/data/camera.json`；可以新增檔案。`src/Game.ts` 只加最少接駁（玩家受傷處理）。
- 唔准改：`src/skills/**`、`src/gameplay/boss/**`、`src/ui/DamageNumbers.ts`、`src/ui/Hud.ts`、`src/audio/**`（其他任務改緊）、`src/vfx/lib/**`。HUD 閃避冷卻用新檔案（例如 `src/ui/DodgeIndicator.ts`）。

## 驗收
- typecheck、build 通過；中畫質 60 fps；`debugFirstUsePrograms()` 要 0；燈數唔變。
- `debugClipTest()` 穿透仍然 < 0.03 m。
- 報告寫喺 `assets-src/dev/agy/T13b_report.md`，最後一行寫 `T13B-DONE`。
