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

## 任務 T10d：雲海柔化
### 驗收時量到嘅問題
- 雲海同積雲邊緣好硬，大塊淡紫色似膠或者黏土，冇空氣感。目標圖：雲係軟身、蓬鬆，向陽面有粉金色輪廓光，暗面淡紫，邊緣散開融入霧氣，近島處有薄霧。
- 雲面 cel 分層太大塊、太平。

### 要做（src/arena/sky/**、src/arena/CloudSea.ts）
1. 邊緣柔化：雲團邊緣用噪聲 discard／dither 侵蝕加一圈半透明外殼（或者 depth-fade 同 fresnel 淡出），令輪廓散開；同地形、島嶼交界用 soft-particle depth fade，唔好有硬交線。
2. 光照：向陽面粉金輪廓光（rim，方向用 sunDiscDirection）、中間調暖白、暗面淡紫；cel 分層改細碎（多一層、邊界用噪聲擾動），唔好大塊平色。
3. 細節：雲面加細小嘅凸起同捲邊（頂點噪聲位移或者多細團），遠處雲層有層次（近、中、遠三層，越遠越淡越融入天色）。
4. 輕微流動：雲面噪聲慢慢流動，唔好成團郁。
5. 保持效能：中畫質雲海 draw calls 唔可以增加多過 5，fwidth 只可以喺 fragment shader 用（之前試過放喺 vertex shader 令雲海唔顯示，記住用 ShaderCheck 驗證）。
6. 加 `window.__game.debugCloudReport()`：固定鏡頭（俯瞰主島同雲海）回傳雲區域平均色同 draw calls。

## 檔案分工
- 可以改：src/arena/sky/**、src/arena/CloudSea.ts、src/Game.ts（只加 debug 函數）。
- 唔好改：其他所有檔案。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T10d_report.md（繁體中文）。最後一行寫 T10D-DONE
