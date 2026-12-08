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

## 任務 T10c：場景佈置（瀑布、石拱橋、水道、島邊霧）
### 目標圖有、我哋冇嘅嘢
- 浮島邊流落雲海嘅瀑布（主島同遠景浮島都有），白色水流、底部有水霧。
- 連接主島同外圍浮島嘅石拱橋／水道（多拱、有欄杆、橋面有青苔同斷口）。
- 島邊同雲海交界有淡霧。

### 要做（全部放喺新資料夾 src/arena/setpieces/**）
1. **瀑布** `Waterfall.ts`：跟參考庫寫法自己寫（參考庫冇瀑布，用 shader 驅動）：
   - 水簾：彎曲帶狀網格沿崖邊落下，shader 內 UV 向下流動、多層噪聲條紋、邊緣 discard 侵蝕、頂部清晰底部散開；cel 分 3 層光（白／淡藍／淡紫陰影）。
   - 頂部水唇高光同小水花；底部水霧用不透明 discard 煙（參考 assets-src/vfx-ref/effects/smoke 同 environment/ground-fog）緩慢翻捲。
   - 主島至少 3 條（唔好擋住戰鬥範圍同主要視線），遠景浮島每個 1–2 條細嘅。位置要跟 islandGeo 崖邊高度，貼住崖面。
2. **石拱橋／水道** `StoneBridge.ts`：參考 assets-src/vfx-ref/objects/building 入面 stone-arch 嘅寫法（assembleObject 多部件、每部件色調寫入頂點色、按材質合併）：
   - 由主島邊延伸去 1–2 個外圍浮島（或者斷橋懸空），3–5 個拱、橋墩、橋面石板、矮欄杆、部分斷口同跌落嘅石；
   - 石色同 T10a 一致（暖灰淡紫、青苔），可以直接用現有石材函數；水道橋面可以有細水流落拱位形成細瀑布。
3. **島邊霧** `EdgeMist.ts`：沿主島外圍一圈貼住雲海嘅淡霧帶，慢慢流動，唔好遮住玩家。
4. 全部加入開局預熱；中畫質可以減少瀑布數量同霧層數，低畫質關霧。
5. 加 `window.__game.debugSetpieces()`：鏡頭依次對準每條瀑布同橋，每個停 1 秒，回傳數量、draw calls、三角形數。

## 檔案分工
- 可以改：新增 src/arena/setpieces/**；src/arena/ArenaLevel.ts（只加建立同 update 接駁）；src/Game.ts（只加 debug 函數）。
- 唔好改：src/arena/destruction/**、src/arena/ground/**、src/arena/sky/**、材質檔（另一個 agent 改緊石材）。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T10c_report.md（繁體中文）：每件物件嘅位置、做法、預算、參考咗邊個檔。最後一行寫 T10C-DONE
