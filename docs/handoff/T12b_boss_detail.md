# T12b Boss 古岩守衛外觀細節

先讀 [_T10_common.md](_T10_common.md)（標準、共同規則、效能、預熱、燈數）。今次例外：**呢個任務准改 Boss 外觀檔案**（下面「檔案分工」），但唔准改 Boss 玩法、AI、招式、碰撞。

## 量到嘅問題（2026-12-09，高畫質，玩家喺 (-14,3,8) 望 Boss）
- 胸口核心係一團平白色（過曝），冇層次，睇落似貼咗張白紙。
- 石塊係一舊舊平面啡色多面體，冇裂紋、冇石層、冇崩角、冇苔蘚深淺，同主島石材（T10a）比明顯粗糙。
- 金色線條係幾條直線，似膠帶，唔似刻入石嘅符文。

## 要做
1. 胸口核心：分層發光，參考庫 `effects/` 入面嘅核心／能量球寫法（例如 `burst/energy-burst`、`portal/*`）：
   - 熱白內核細細粒 → 橙金中層 → 外圈旋轉符文環；fresnel 邊光；緩慢呼吸脈動。
   - 核心要嵌入胸口石入面（石邊有被燒熱嘅橙色邊緣），唔可以似浮喺面前嘅白色平面。
   - 整體亮度要控制，`debugBossGlowRatio()` 唔可以超過 7%。
2. 石面細節（跟 `objects/nature/angular-rock` 同 `src/objects/IslandRockMaterial.ts` 嘅 `applyUnifiedStoneRefinement`）：
   - onBeforeCompile 加石層紋、細裂紋、崩角高光（fwidth 稜線，只喺 fragment）、底部偏暗頂部偏亮、cel 分層光。
   - 每塊石嘅色調有少少唔同（實例屬性或者頂點色），唔好全部一樣啡。
   - 頂部同肩膊加苔蘚同細草（已有嘅綠色要有深淺同邊緣碎）。
3. 符文：金線改成刻入石面嘅凹槽發光符文（shader 畫喺石面，或者跟住石面嘅細幾何），有斷續、有分叉，受擊時閃一下（用現有受擊事件）。
4. 加少少碎石、鎖鏈或者古代金屬護片等裝飾，令剪影更豐富（BossDecorBuilder）。

## 檔案分工
- 可以改：`src/gameplay/boss/BossMaterials.ts`、`BossRockBuilder.ts`、`BossDecorBuilder.ts`、`BossGlowDebug.ts`，可以喺 `src/gameplay/boss/` 新增檔案。
- 唔准改：`BossAI.ts`、`BossAttacks.ts`、`BossEffects.ts`、`BossColliders.ts`、`BossPoseDriver.ts`、`src/audio/**`（另一個任務同時改緊）。

## 驗收
- `npm.cmd run typecheck`、`npm.cmd run build` 通過。
- `debugBossFirstUse()` 四招最慢一幀唔可以比而家差（而家 16.8–16.9 ms）；`debugFirstUsePrograms()` 要 0；`debugLightCount().changed` 要 false。
- Boss draw calls 增加唔超過 6。
- 報告寫喺 `assets-src/dev/agy/T12b_report.md`：參考咗邊個檔、用咗邊啲技巧、glow 比例；最後一行寫 `T12B-DONE`。
