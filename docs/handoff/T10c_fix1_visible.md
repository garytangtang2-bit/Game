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

## 任務 T10c_fix1：瀑布同石橋要睇得到
T10c 已做完（報告 assets-src/dev/agy/T10c_report.md），我喺瀏覽器（高畫質）驗收：

1. **大部分埋咗喺雲海入面**：瀑布 target 高度約 y = -6.5 至 -9.5，石橋約 y = -3.2；由島外高空、島邊、同玩家喺島上望出去，瀑布同橋差唔多全部被雲海遮住，只露出橋頂一小截。目標圖嘅效果係：瀑布由島頂邊緣（草地高度）開始流落，至少 8–12 m 清楚可見先沒入雲海；拱橋成座喺雲海上面，見到拱洞同橋墩落入雲。
   - 要做：先量雲海頂面高度（CloudSea／sky 入面嘅雲面高度同雲團最高點），將橋面提升到同主島草地差唔多高（橋由主島邊緣直接延伸出去，玩家可以見到橋口），橋墩向下伸入雲海；瀑布嘅起點放喺島頂崖唇，水簾喺雲海以上嘅可見長度 ≥ 8 m。
   - 揀位置時要由玩家視角檢查：玩家企喺主島中心附近 (0, 1, 0)、望向北／西北／東，最少見到 2 條瀑布同 1 座橋。
2. **水簾質感**：而家水簾近睇似一塊白色石膏布、頂部一團白色棉花，冇水感。要：半透明藍白漸變（頂部較透、中段流紋明顯）、多條快速向下嘅細流紋、邊緣破碎水絲、水簾背後隱約見到崖壁；頂部水唇係細長翻白浪花，唔好係一大團。
3. **有一條瀑布由城牆頂流落**：其中一條細瀑（可能係橋面溢流）貼住城堡牆面由牆頂流落，好怪。檢查所有瀑布起點要喺崖唇或者橋槽，唔可以喺建築上。
4. **debugSetpieces 鏡頭**：而家每個停留點都貼得太近（鏡頭貼住水簾或者橋面石板），改為每個停留點喺 25–40 m 外、略高、能夠見到整條瀑布或整座橋同周圍島嶼。另外加一個停留點：玩家視角由主島中心望出去。
5. 效能同預熱照舊（draw calls 唔可以再增加）。

## 檔案分工
- 可以改：src/arena/setpieces/**、src/Game.ts（只改 debugSetpieces）。
- 唔好改：src/arena/ground/**（另一個 agent 改緊）、src/arena/sky/**（只可以讀雲海高度）。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T10c_fix1_report.md（繁體中文）：雲海高度、每條瀑布／橋嘅新位置同可見長度。最後一行寫 T10CF1-DONE
