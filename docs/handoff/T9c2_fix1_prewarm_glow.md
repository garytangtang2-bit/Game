你係資深 three.js（r187、TypeScript strict）工程師。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

開工前讀：docs/standards/VISUAL_STANDARD.md、assets-src/dev/agy/T9c2_report.md、T9c_fix1_report.md、src/gameplay/boss/**、src/vfx/BossVfx.ts、src/vfx/VfxManager.ts、`git log --oneline -5`。

## 任務 T9c2_fix1：兩個驗收問題

### 問題 1：第一次砸地仍然卡一幀 200 ms
驗收時（60 fps、中畫質），`window.__game.debugBossFirstUse()` 結果：sweep／throw／beam 第一次出招最慢一幀都係 16.9 ms，但 smash 第一次有一幀 200.2 ms；第二次跑全部 16.8 ms。即係有嘢未預熱。

我用 `renderer.info.programs` 對比，第一次 smash 期間新編譯咗 13 個 program，屬於以下物件：
- `destructionSystem > archParts > arch_roofCone`（MeshStandardMaterial）
- `destructionSystem > fractureShards > woodShard_1`（MeshStandardMaterial）
- `vfxManager > magma-fissure > utility-body` 同 `utility-detail-particles`（ShaderMaterial）
- `spine > chest > corePivot > bossCoreCrystal`（MeshStandardMaterial，T9c2 新加）
- `bossDebrisPool > bossEffectsPool > Mesh`（MeshStandardMaterial，T9c2 新加）
- 仲有對應嘅 depth（陰影）program 4 個

要做：
1. 建築破壞系統嘅全部碎片／部件材質（包括 archParts、fractureShards 所有種類）喺開局預熱，連陰影 depth material 一齊（例如喺預熱時暫時令佢哋可見、`castShadow` 照舊，用 `renderer.compileAsync(scene, camera)` 或者真實渲染一幀到 16×16 render target，之後還原）。src/arena/** 入面破壞系統只可以加一個 `prewarm` 方法同喺 Game.init 呼叫，唔好改破壞邏輯。
2. `magma-fissure` 加入 `BossVfx.prewarm`（檢查 BOSS_VFX_IDS 有冇漏其他 Boss 用到嘅 id：喺 src/gameplay/boss/** 同 BossVfx.ts 搜尋所有 spawn 嘅 id，逐個對）。
3. `bossCoreCrystal`（胸口打開先見到）同 `bossEffectsPool` 嘅材質喺預熱時強制可見再渲染一次。
4. 做完之後：重新載入頁面，跑 `debugBossFirstUse()`，四招第一次最慢一幀都要 ≤ 33 ms（60 fps 下）。另外寫一個 `window.__game.debugFirstUsePrograms()`：回傳上一次 debugBossFirstUse 期間新編譯嘅 program 數同對應物件路徑（用 renderer.info.programs 前後對比，再 traverse scene 用 `renderer.properties.get(material).currentProgram` 對返物件）。目標係 0 個新 program。

### 問題 2：關節發光帶太闊太白
而家 Boss 身上每個關節有一條闊、近乎白色嘅發光橫帶（`jointCore`），遠睇好似成隻間咗白色橫紋，違反「發光最多佔表面 8%、只喺石縫入面」嘅要求。
要做：
- 關節位改成深色石縫（暗啡近黑）入面一條幼嘅橙金符文光（寬度約而家 1/4），顏色係暖橙金（約 #ffb24a），唔好接近白色；HDR 強度降到 bloom 只係輕輕起光。
- 石縫邊緣用石材顏色過渡，唔好有實心光帶。
- 狂暴時轉紅同脈動維持；受擊閃白維持。
- 寫一個 `window.__game.debugBossGlowRatio()`：用 Boss 單獨渲染到細 render target，計算發光像素（emissive 貢獻 > 某閾值）佔 Boss 可見像素嘅百分比，回傳數字。目標 ≤ 8%。

## 檔案分工
- 可以改：src/gameplay/boss/**、src/vfx/BossVfx.ts、src/vfx/VfxManager.ts（只加預熱相關）、src/Game.ts（只加接駁同 debug 函數；改之前重新讀）、src/arena/** 破壞系統（只加 prewarm 方法）。
- 唔好改：招式時間、傷害、AI、碰撞、UI、玩家技能。

## 驗證
- `npm.cmd run typecheck`、`npm.cmd run build` 必須通過。
- 唔准 git commit、git push；唔准下載任何嘢。每次寫入或修改唔好超過 120 行。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T9c2_fix1_report.md（繁體中文）：改咗乜、點樣預熱、兩個 debug 函數點用、已知限制。
- 報告最後一行寫 T9C2F1-DONE
