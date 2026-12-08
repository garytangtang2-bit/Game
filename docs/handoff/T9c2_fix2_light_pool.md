你係資深 three.js（r187、TypeScript strict）工程師。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

開工前讀：assets-src/dev/agy/T9c2_fix1_report.md、src/vfx/VfxManager.ts、src/vfx/BossVfx.ts、src/vfx/CastCharge.ts、src/gameplay/boss/BossFirstUseDebug.ts、node_modules/three/src/renderers/webgl/WebGLPrograms.js（getProgramCacheKeyParameters）、`git log --oneline -5`。

## 任務 T9c2_fix2：固定燈數，杜絕出招時重新編譯 shader

### 已確認嘅根因（我喺瀏覽器量過）
- 重新載入後第一次 `debugBossFirstUse()`：smash 第一次最慢一幀 417 ms；`debugFirstUsePrograms()` 列出 20 個新 program（magma-fissure、thousand-slashes、spell-indicator-sector 同多個 depth program）。
- 我比對咗 magma-fissure `utility-body` 而家用緊嘅 program 同預熱時編譯嗰個嘅 cache key：**只差第 44 項，即 `numPointLights`，由 1 變 4**。
- 原因：`standalone/hellfire-pillar`（Boss 砸地用）建構時 `options.useLights` 為真就會向自己 group 加 3 盞 PointLight。佢一入場景，場景可見 PointLight 數量變咗，three.js 會令**所有受光照影響嘅材質**（包括 lights:true 嘅 ShaderMaterial、全部 MeshStandardMaterial）重新編譯。所以之前點樣預熱都冇用。
- 任何時候場景入面可見燈（PointLight／SpotLight／DirectionalLight）數量一變，都會觸發同樣問題。

### 要做（固定燈池）
1. 喺 VfxManager 加一個**固定特效燈池**：開局就建立 N 盞 PointLight（中畫質 N=3、高畫質 N=4、低畫質 N=2；`castShadow = false`），永遠喺場景、永遠 `visible = true`，唔用時 `intensity = 0`。
2. 所有特效庫實例建立後，traverse 佢嘅 group，搵出所有 Light：將佢哋 `layers.set(31)`（主鏡頭同陰影鏡頭唔會見到，three.js 收集燈光時會跳過，但 matrixWorld 照常更新），記入「代理燈」清單，唔好改 src/vfx/lib/** 原始碼。
3. 每幀（VfxManager.update 尾）：揀出所有活躍特效入面 intensity 最大嘅 N 盞代理燈，將世界位置、顏色、intensity、distance、decay 抄落燈池；剩低嘅燈池燈 intensity 設 0。
4. CastCharge 自己嗰盞 PointLight：檢查佢會唔會因為 group 隱藏／移除而令燈數變化；如果會，改為同樣經燈池（或者保證佢永遠可見、只改 intensity）。
5. 其他會令燈數變化嘅地方（全 src 搜尋 `Light(`，排除 src/vfx/lib/**）一併處理，確保整局遊戲可見燈數量不變。
6. 燈池要喺所有預熱（`vfx.prewarm`、`bossVfx.prewarm`、`skills.prewarmCharge`、destruction prewarm）**之前**加入場景，咁預熱編譯出嚟嘅 program 就同實戰一致。
7. 加 `window.__game.debugLightCount()`：回傳而家場景可見燈數（按類型），同自從載入以來燈數有冇變過（喺每幀記錄，變過就記低時間同數字）。

### 驗收標準（我會喺 60 fps 瀏覽器重新量）
- 重新載入後第一次 `debugBossFirstUse()`：四招第一次最慢一幀都 ≤ 33 ms。
- `debugFirstUsePrograms()`：新 program 數 = 0（depth program 都計）。如果仍然有，用同樣方法比對 cache key 搵出邊一項唔同，寫入報告並修正。
- `debugLightCount()`：整個測試期間燈數冇變過。
- 玩家技能（尤其大招、debugCharge('ultimate')）同 Boss 特效嘅光照效果肉眼上同之前差唔多（hellfire-pillar 火柱仍然照亮地面）。

## 檔案分工
- 可以改：src/vfx/VfxManager.ts、src/vfx/BossVfx.ts、src/vfx/CastCharge*.ts、src/gameplay/boss/BossFirstUseDebug.ts、src/Game.ts（只加接駁同 debug 函數；改之前重新讀）。
- 唔好改：src/vfx/lib/**（第三方原始碼）、招式時間、傷害、AI、UI。

## 驗證
- `npm.cmd run typecheck`、`npm.cmd run build` 必須通過。
- 唔准 git commit、git push；唔准下載任何嘢。每次寫入或修改唔好超過 120 行。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T9c2_fix2_report.md（繁體中文）：燈池設計、改咗邊啲檔、debug 函數點用、已知限制。
- 報告最後一行寫 T9C2F2-DONE
