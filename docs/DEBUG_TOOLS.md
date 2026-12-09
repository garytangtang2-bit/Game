# 除錯工具（`?debug` 模式）

開遊戲網址加 `?debug`（例如 `http://localhost:5173/?debug&q=medium`），喺 Console 用 `window.__game.<函數>()`。
本檔由 `src/Game.ts` 嘅註解自動生成；改咗函數之後要重新生成。

| 函數 | 參數 | 用途 |
|---|---|---|
| `debugClipTest` | `stepsPerCase = 120` | 除錯防穿模測試（window.__game.debugClipTest）：將主角推向各主島建築面與對手，回報最大穿透深度（須 < 0.03 m） |
| `debugAim` | `yawRad: number, pitchRad: number` | 除錯瞄準函式（window.__game.debugAim）： 直接設定鏡頭 yaw 與 pitch（弧度，套用 -60° 至 +70° 限制）並更新角色朝向與準星取樣。 |
| `debugFire` | `mode: 'basic' \| 'skill'` | 除錯開火函式（window.__game.debugFire）： 以目前鏡頭方向（無吸附）發射普攻或所選技能，並回傳命中與傷害／破磚結果。 |
| `debugSkillDemo` | `skill: CombatSkillKind` | 除錯驗證函式（window.__game.debugSkillDemo）： 先透過 debugAim 精準將過肩鏡頭準星對準對手胸口（完全不用吸附），再開火並回傳命中結果。 |
| `debugHitTest` | `shots = 20` | 除錯命中率實測（?debug 下 window.__game.debugHitTest()）： 在相距 15 m 開闊處啟動對手正常 AI，朝對手當前胸口位置（純瞄準、無預判吸附）連射 20 發普攻， 並回報命中率（目標 ≥ 60%）與對手平均／峰值水平移動速度。 |
| `debugSampleColor` | `x: number, y: number, w: number, h: number` | 除錯量度函式（window.__game.debugSampleColor）： 以畫布左上角為原點（CSS 像素座標，自動依 DPR 映射至繪圖緩衝區），取 [x, y, w, h] 區域平均 sRGB。 優先同步補繪一幀並以 WebGL readPixels 讀取後處理最終畫面；若失敗則改用 2D canvas + toDataURL 備援。 |
| `debugVfx` | `id: string, x?: number, z?: number` | 除錯特效預覽（?debug 下透過 window.__game.debugVfx(id, x?, z?) 於鏡頭前方生成任意 00GameDevs 特效）。 支援完整 ID（如 presets/shockwave）、短名稱（如 shockwave）與 impact-frame。 |
| `debugCharge` | `kind: CastChargeKind = 'ultimate'` | 除錯蓄力預覽（?debug 下呼叫 window.__game.debugCharge(kind)）： 原地完整播放指定法術的蓄力法陣、元素特效與釋放閃光，但不發射彈體與傷害。 |
| `debugAudio` | `—` | 音訊除錯（window.__game.debugAudio()）：AudioContext 狀態、播放中聲音數（上限 24）、循環聲數、 限幅後峰值電平（dBFS）、限流／順延統計、音樂對戰強度、飛行風聲強度、音量設定。 |
| `debugPerf` | `—` | 除錯效能分析（?debug 下呼叫 window.__game.debugPerf()）： 遍歷場景統計各頂層群組之 Draw Calls、三角形數與陰影投射量，並輸出 renderer.info。 |
| `debugBoss` | `action: BossDebugAction = 'smash'` | 除錯 Boss 招式觸發（?debug 下呼叫 window.__game.debugBoss('smash'／'sweep'／'throw'／'beam'／'idle')）： 立即令巨型石魔像對準玩家並施放指定招式（含完整預警、特效、建築破壞與地形裂縫），或切回待機。 |
| `debugBossFirstUse` | `—` | 除錯 Boss 首次出招卡頓檢測（?debug 下呼叫 window.__game.debugBossFirstUse()）： 依序施放重拳砸地、掃擊、投石、核心光束各一次並量測最慢單幀耗時（目標 ≤ 33 ms）與新編譯 program 數。 |
| `debugFirstUsePrograms` | `—` | 除錯首次出招新編譯 shader program 報告（window.__game.debugFirstUsePrograms()）： 回傳上一次 debugBossFirstUse 期間新編譯的 program 數與對應場景物件路徑（目標 0 個）。 |
| `debugBossGlowRatio` | `—` | 除錯 Boss 發光面積佔比量度（window.__game.debugBossGlowRatio()）： 將 Boss 單獨渲染至 256×256 RenderTarget，計算自發光像素佔 Boss 可見像素百分比（目標 ≤ 8%）。 |
| `debugLightCount` | `—` | 除錯場景可見燈數監控（window.__game.debugLightCount()）： 回傳目前場景對主鏡頭的可見燈數（按類型）及自載入以來是否曾變動與變動紀錄。 |
| `debugStoneReport` | `—` | T10a 石材與光照固定機位驗收（?debug 下呼叫 window.__game.debugStoneReport()）： 將玩家移至 (-14, 3, 8)、鏡頭設為 yaw 2.4 / pitch -0.1，同步渲染並回傳塔身暗面、岩石與地面三區平均色。 |
| `debugCloudReport` | `—` | T10d 雲海柔化固定機位驗收（?debug 下呼叫 window.__game.debugCloudReport()）： 固定俯瞰主島與雲海鏡頭，同步渲染並回傳雲區域平均色、分區色樣、雲海與全場景 draw calls。 |
| `debugGroundReport` | `—` | 除錯地面細節報告（window.__game.debugGroundReport()）： 切換至固定近景與俯瞰鏡頭取樣地面／草地／石路平均色，並回傳草、花、細節實例數與 draw calls。 |
| `debugSetpieces` | `holdMs = 1000` | 除錯場景佈置巡覽（window.__game.debugSetpieces()）： 鏡頭依次由主島中心玩家視角出發，並於 25–40 m 遠觀各條瀑布與石拱橋，回傳數量、Draw Calls 與三角形數。 |

## 驗收常用流程

1. **顏色基準**：玩家 (-14, 3, 8)、`camera.yaw = 2.4`、`camera.pitch = -0.1`，`debugSampleColor(160,380,150,120)` 塔身暗面、`(340,600,80,60)` 岩石、`(400,700,200,60)` 地面、`(480,300,200,100)` 雲（畫布 846×889 CSS 像素）。
2. **Boss 首次出招**：重新載入後即刻 `await debugBossFirstUse()`，再 `debugFirstUsePrograms()`（要 0）同 `debugLightCount()`（`changed` 要 false）。
3. **效能**：`debugPerf()`；中畫質 draw calls < 400、高畫質 < 800。
4. Browser pane 要顯示喺畫面先量得準（收埋會降到 5 fps）。
