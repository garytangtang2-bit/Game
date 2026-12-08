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

## 任務 T10b_fix1：地面驗收問題（嚴重，必須全部修好）
T10b 已經做完（報告 assets-src/dev/agy/T10b_report.md），但我喺瀏覽器（高畫質、60 fps）驗收見到：

1. **巨型草葉**：近景有幾條闊過半個畫面、高過鏡頭嘅深色草葉橫過畫面，遮住主角；鏡頭向上望，天空度有巨大草葉三角形浮喺半空。即係有頂點被推到幾米甚至十幾米外。懷疑係 GroundMeadowField（MeshStandardMaterial + 風擺 onBeforeCompile）或者 PainterlyGrassField 嘅風擺位移用錯單位／錯座標（例如用世界座標做位移幅度、instanceMatrix 被乘兩次、高度用 0–1 以外嘅屬性）。逐個 field 關閉嚟搵兇手，修正根因。
2. **草太高**：我量到 groundMeadow 草叢模型高 0.75 m，instance 放大最高 2.1 倍 → 1.6 m，同主角差唔多高。要求：草最高唔超過主角膝頭到大髀（約 0.35–0.6 m），路邊／島邊高一圈都唔可以超過 0.8 m；花叢最高 0.4 m。
3. **太暗**：同一機位（玩家 (-14,3,8)、yaw 2.4、pitch -0.1），地面區域平均色由 #6b4816 變咗 #242613（近黑）。目標圖嘅草係陽光照到嘅黃綠（亮面約 #9bb04a、暗面約 #4f6b2e）。草要受陽光、背光時有透光（translucency）暖黃邊，唔可以成片深色。
4. **鏡頭近處**：距離鏡頭 2.5 m 內嘅草同花要淡出或者縮細（shader 入面按 view distance），唔可以遮住主角同準星。
5. **記憶體**：JS 記憶體由 163 MB 升到 406 MB。搵出邊個 field 用咗咁多（例如每個 instance 一份 JS 物件、巨大 Float32Array 冇釋放、重複建立 geometry），減到最多比 T10b 之前多 60 MB。
6. 修正後跑 `window.__game.debugGroundReport()`、截近景同俯瞰，報告寫：地面平均色、草最高高度（實際世界單位）、記憶體、draw calls。

## 檔案分工
- 可以改：src/arena/ground/**、src/Game.ts（只改 debugGroundReport）。
- 唔好改：其他檔案（其他 agent 改緊 src/objects/**、src/arena/setpieces/**）。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T10b_fix1_report.md（繁體中文）。最後一行寫 T10BF1-DONE
