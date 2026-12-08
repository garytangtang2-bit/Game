你係資深遊戲美術技術員（three.js r187、TypeScript strict）。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

## 標準（開工前必讀）
- docs/standards/VISUAL_STANDARD.md 全文、assets-src/vfx-ref/INDEX.md；寫任何視覺部件之前，打開參考庫入面最接近嘅檔案，跟佢嘅寫法（assembleObject 多部件、onBeforeCompile 細節材質、shader 驅動動態、cel 分層、不透明 discard 煙）。報告要寫明參考咗邊個檔、邊種技巧。
- 目標圖：docs/concept/magic-duel-keyart.png。項目主人要求：「每一個物件都要整得非常有細節，而家望落去依然太粗糙」「繼續執細緻啲」。
- 星期五（2026-12-11）要拎去見遊戲公司，所以要穩定、唔好整爛其他嘢。

## 共同規則
- 只可以改「檔案分工」列明嘅檔案；src/Game.ts 同 src/arena/ArenaLevel.ts 只可以加最少嘅接駁（改之前重新讀，因為同時有另一個 agent 喺度改其他部分）。
- 唔准改：src/vfx/lib/**、src/objects/lib/**（第三方原始碼）、玩法、技能、Boss、UI。
- 效能：中畫質（?q=medium）draw calls < 400、高畫質 < 800；新增嘅嘢要按 Quality 分級（低畫質可以關）。唔可以每幀 new 物件。新材質要喺開局預熱（跟 VfxManager／DestructionSystem 嘅 prewarm 做法），唔可以喺遊戲中途先編譯。
- 唔可以新增或移除場景入面嘅燈（會令全部材質重新編譯）；要打光效果用材質或者現有燈。
- `npm.cmd run typecheck`、`npm.cmd run build` 必須通過。唔准 git commit、git push、唔准下載任何嘢。每次寫入或修改唔好超過 120 行。
- 量度工具：`?debug` 下 `window.__game.debugSampleColor(x, y, w, h)` 取畫面區域平均色；`window.__game.debugPerf()`。

## 任務 T11a：收尾調整（瀑布同石橋露出嚟、石色、雲面顆粒）
最新 commit ba2c153（T10a–T10d 全部做完）。開工前讀 assets-src/dev/agy/T10c_fix1_report.md、T10d_report.md、T10a2_report.md。

### 我喺瀏覽器量到嘅問題
1. **島邊積雲擋住瀑布同石橋**：石橋而家喺雲海上面，但主島邊緣有幾團好高嘅積雲（CloudClusters／CloudIslandMist 嘅雲團，頂部高過主島草地），由 `debugSetpieces()` 嘅停留點望過去，大半座橋同大部分瀑布都被呢啲雲團遮住；「玩家視角（主島中心望北／西北）」嗰個停留點更加完全見唔到瀑布（被 Boss 同城牆擋住）。
   - 要做：瀑布同石橋所在方位嘅扇區（每條瀑布 ±12°、每座橋 ±15°）入面，雲團頂部壓低到主島崖唇以下最少 6 m，或者將嗰幾團雲移開；其他方位保留而家嘅雲量。唔好整到島邊光禿禿，雲海仍然要包住島底。
   - 揀一個玩家喺戰鬥範圍內好容易望到嘅方位（例如由出生點望出去嘅左前方），確保最少 1 條大瀑布同 1 座橋喺玩家視角清楚見到；更新 `player-center-view` 停留點對準嗰度。
2. **石頭太紫**：島上岩石（lib-angular-rock，經 applyUnifiedStoneRefinement）同一機位量到 #5f457c，偏飽和紫色。目標係暖灰帶少少淡紫（暗面約 #4a3d55，飽和度要低過而家一半）。塔身 #39274d 可以保持，但岩石同塔要睇落係同一種石。
3. **雲面網點顆粒**：T10d 嘅柔邊用咗螢幕抖色（dither），近睇雲面有明顯網點顆粒。改用時間穩定、較細嘅藍噪聲或者改成真半透明柔邊，令近睇都順滑；唔可以增加多過 2 個 draw calls。

### 驗收
- 跑 `debugSetpieces()`，每個停留點截圖（報告寫低每個停留點瀑布／橋嘅可見比例估計）。
- `debugStoneReport()` 岩石同塔身數字。
- `debugBossFirstUse()` 四招最慢一幀仍然 ≤ 33 ms、`debugFirstUsePrograms()` = 0。
- 中畫質 draw calls < 400。

## 檔案分工
- 可以改：src/arena/sky/**、src/arena/CloudSea.ts、src/arena/setpieces/**（只限位置同停留點）、src/objects/IslandRockMaterial.ts、src/Game.ts（只限 debug 函數）。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T11a_report.md（繁體中文）。最後一行寫 T11A-DONE
