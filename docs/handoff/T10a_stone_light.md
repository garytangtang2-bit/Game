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

## 任務 T10a：石材同光照（塔、牆、城堡、岩石）
### 驗收時量到嘅問題（高畫質，近景）
- 塔身暗面平均色 #100c2a（近黑深藍），岩石 #141144（深藍色），睇落唔似石，似深藍膠。目標圖嘅石：亮面暖灰帶淡紫（約 #a8949a），暗面約 #4a3d55，石縫深啡，頂面同縫有青苔。
- 塔身磚面有好多白色細閃點（高光走樣／噪聲），好污糟。
- 石塊太規則，似積木。

### 要做
1. 光照：暗面加暖色反射光同天空補光（調現有 hemisphere／環境光強度同顏色，或者喺石材 shader 加 wrap／bounce 項），唔准加新燈。目標：塔身暗面平均色亮度提升到約 #3a3048–#4a3d55 範圍，亮面唔可以過曝。
2. 石材（src/arena/destruction/DestructionMaterials.ts、CastleDecor.ts、src/objects/IslandRockMaterial.ts，以及遠景用同一套石材嘅地方）：
   - 暖灰淡紫底色，每塊磚有輕微色差（頂點色或者 hash），磚縫深啡；
   - 朝上面同磚縫有青苔（世界法線 y + 噪聲遮罩），塔底同牆腳青苔多啲；
   - 磚邊磨損：fwidth 稜線高光（只限 fragment shader）；
   - 消除白色閃點：搵出成因（specular、法線貼圖走樣、noise 頻率太高）並修正。
3. 岩石：改成跟上面一致嘅石色，唔好再係深藍；朝上面有青苔同細草。
4. 加 `window.__game.debugStoneReport()`：將鏡頭擺去固定位置（玩家 (-14,3,8)、camera yaw 2.4、pitch -0.1），回傳塔身暗面、岩石、地面三個區域嘅 debugSampleColor 結果，方便我覆核。

## 檔案分工
- 可以改：src/arena/destruction/DestructionMaterials.ts、CastleDecor.ts、src/objects/IslandRockMaterial.ts、src/render/Atmosphere.ts（只限環境光／hemisphere 數值）、src/arena/distant/DistantDetailMaterial.ts（只限石色一致）、src/Game.ts（只加 debug 函數）。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T10a_report.md（繁體中文）：前後顏色數字、改咗乜、參考咗邊個檔。最後一行寫 T10A-DONE
