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

## 任務 T10a2：島上岩石同石燈改用統一石材
### 驗收結果
- T10a 已 commit（746c40f）：塔身暗面由 #100c2a 變 #39274d，達標；白色閃點冇咗。
- 但島上嘅岩石仍然深藍紫（同一機位量 #141144 → 只係 #2b2056）。我查過：嗰啲係 `lib-angular-rock-0/1/2`（InstancedMesh，MeshStandardMaterial，顏色 8b7f92／b6a496／6d7e58），由 src/objects/ObjectLibrary.ts／IslandPropLayout.ts 用 src/objects/lib 嘅 00gamedevs 石頭建立，冇用到 T10a 嘅石材改良（暖紫灰反彈光、青苔、深啡縫、fwidth 稜線）。`stoneLanterns` 同 `craterScatteredRocks`（打窿濺出嘅石）都係咁。

### 要做
1. 讀 T10a 報告（assets-src/dev/agy/T10a_report.md）同 src/objects/IslandRockMaterial.ts、src/arena/destruction/DestructionMaterials.ts 嘅 `applyT10aStoneRefinement`，將同一套石材細節（可以抽成共用函數）套落：lib-angular-rock 三種、stoneLanterns 石部分、craterScatteredRocks。唔准改 src/objects/lib/**：喺建立 InstancedMesh 時換材質或者 onBeforeCompile 加細節。
2. 目標：同一機位（玩家 (-14,3,8)、yaw 2.4、pitch -0.1，高畫質）岩石暗面平均色同塔身暗面接近（暖紫灰，約 #3a3048–#4a3d55），唔可以係藍色主導（b 分量唔可以大過 r 嘅 1.5 倍）。朝上面有青苔同細草斑點。
3. 擴充 `debugStoneReport()` 加一個 `rockLib` 欄位（對準最近嘅 lib-angular-rock 取樣），方便我覆核。

## 檔案分工
- 可以改：src/objects/ObjectLibrary.ts、src/objects/IslandPropLayout.ts、src/objects/IslandRockMaterial.ts、src/objects/StoneLanternProp.ts、src/arena/terrain/CraterEjecta.ts（只限材質）、src/Game.ts（只改 debugStoneReport）。
- 唔好改：src/arena/ground/**、src/arena/setpieces/**、src/arena/sky/**（其他 agent 改緊）。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T10a2_report.md（繁體中文）。最後一行寫 T10A2-DONE
