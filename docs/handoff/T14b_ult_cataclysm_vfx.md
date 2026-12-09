# T14b 大招「星劍焚界」毀天滅地特效

先讀 [_T10_common.md](_T10_common.md)。今次例外：**准改大招技能同天空、大氣**（見檔案分工）。

## Gary 要求（2026-12-09）
> 「我希望大技可以有毀天滅地嘅威能（施法前搖時令天地變色，除主角外其他嘢慢動作，目的係 show 主角施法動作／魔法陣／儲能，而畫面會短暫不受用戶控制，會 show 我哋預設嘅運鏡）」

## 分工
- **慢動作、鎖控制、預設運鏡**：由 Claude 另外做（`src/Game.ts`、`src/gameplay/camera/**`、`src/skills/CastJuice.ts`）。
- **本任務只做特效**，要提供下面嘅 API，等 Claude 嘅運鏡時間線可以驅動。

## 現狀
- 蓄力 1.4 秒（`CastCharge`），主角浮空，畫面微暗。
- 光束掃 8 m，打 8 下傷害，3.3 秒地面連爆，總共 3.9 秒。
- 天空、雲、光線都冇變化，破壞範圍細，唔夠「毀天滅地」。

## 要做
### 1. 天地變色
新增 `src/render/UltSkyShift.ts`，提供 `setWeight(w: number)`（0..1），由 Claude 每幀設定：
- 夕陽天空轉做暗紫紅、天頂近黑、出現旋轉雲渦（以主角上空做中心，雲向內捲）；
- 太陽同主光變暗變冷，環境光帶紫；
- 雲海同島邊霧轉暗紫，雲隙有電光閃爍；
- 遠景浮島剪影變深。
- 只改現有 uniform 同顏色，用 lerp 做。**唔准新增或者移除燈**，唔可以重新編譯材質。
- `w` 回到 0 就要完全還原。

### 2. 儲能魔法陣同能量匯聚
新增 `src/vfx/UltChargeShow.ts`，提供：
- `start(casterPos: Vector3)`
- `setProgress(p: number)`（0..1）
- `stop()`

內容（參考庫入面最接近嘅特效，例如 `area/arcane-matrix`、`portal/*`、`burst/astral-convergence`）：
- 主角腳下巨型多層魔法陣（半徑 6–9 m），一層層亮起，逆向旋轉，有符文環；
- 天上對應嘅倒轉魔法陣（20–30 m 高）；
- 四周能量粒子、光帶向主角匯聚，地面碎石浮起；
- 進度去到 1 嗰陣一下強光收縮。
- **呢個特效要用真實時間更新**：`update(realDt)` 由 Claude 喺慢動作期間用真實 dt 呼叫，因為其他嘢會慢落嚟，只有主角同儲能特效照常速度。

### 3. 釋放威力加大（`UltimatePillarSkill`）
- 光束落點加巨型衝擊波環、地面大範圍裂開發光、大量碎石同火柱。
- 破壞範圍加大：用現有 `DestructionSystem` 同地形打窿 API，半徑 10–14 m 內嘅建築崩塌。
- 最後大爆加白閃同長餘韻，例如塵雲同緩慢落下嘅碎屑。
- 傷害同能量消耗唔變。

## 檔案分工
- 可以改：
  - `src/skills/UltimatePillarSkill.ts`
  - `src/render/Atmosphere.ts`、`src/arena/SunsetSky.ts`、`src/arena/sky/**`、`src/arena/CloudSea.ts`（只加 uniform 同 lerp 入口）
  - 新增 `src/render/UltSkyShift.ts`、`src/vfx/UltChargeShow.ts`
- 唔准改：
  - `src/Game.ts`（Claude 會負責接駁），`src/gameplay/**`、`src/skills/CastJuice.ts`、`src/skills/SkillManager.ts`、`src/skills/BasicAttackSystem.ts`、`src/ui/**`、`src/audio/**`
  - `src/vfx/lib/**`
  - `src/arena/ground/**`（T12c 同時改緊）

## 驗收
- `npm.cmd run typecheck`、`npm.cmd run build` 通過；中畫質 60 fps；`debugFirstUsePrograms()` 要 0；燈數唔變。
- 新材質要喺開局預熱。
- `?debug` 加 `window.__game.debugUltShow(seconds)`：自動播一次天地變色加儲能魔法陣，方便截圖。呢個係唯一准加喺 `Game.ts` 嘅接駁，只加一個方法。
- 報告寫喺 `assets-src/dev/agy/T14b_report.md`，要寫清楚 API 用法同參考咗邊個檔；最後一行寫 `T14B-DONE`。
