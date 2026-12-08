你係資深技術美術兼物理程式員（three.js r187、Rapier 0.21、TypeScript strict）。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

開工前請先讀：
- docs/plan/magic-duel.md、docs/concept/magic-duel-keyart.png（目標圖，已附上）
- src/arena/destruction/**（全部）、src/arena/ProceduralStoneTex.ts、src/arena/ArenaLevel.ts
- 用 `git log -5 --stat` 同 `git diff HEAD~3 -- src/skills src/gameplay` 睇其他 agent 最近點樣用破壞系統（例如瞄準射線可能會查磚塊）

## 項目主人嘅評價
- 「建築太粗糙。」
- 「破壞時只係跌出一堆方塊，唔似真實物理碎裂。」想要：不規則碎片、塵土、結構倒塌。
- 「所有嘢都要更細緻。」

## 檔案分工（有其他 agent 平行工作）
- 你**只可以改** src/arena/destruction/** 同 src/arena/ProceduralStoneTex.ts，可以喺 src/arena/destruction/ 開新檔。
- **唔好改** src/gameplay/**、src/skills/**、src/ui/**、src/core/**、src/Game.ts、src/arena/（除咗上面兩樣）、src/render/**。
- typecheck 錯誤如果只喺你唔負責嘅檔案，唔好理，但你自己嘅檔案一定要冇錯。

## 公開 API 一定要保持不變
`DestructionSystem` 現有嘅所有 public 成員（`group`、`explode`、`slice`、`reset`、`update`、`dispose`、`swirlDebris`、`pushDebris`、`findNearbyBricks`，同任何其他 agent 已經用緊嘅成員）：名、參數、回傳值意義都唔可以變。`explode`／`slice` 回傳值仍然係「今次打碎咗幾多件」。ArenaLevel 嘅 `buildingSlots` 同 `arenaBuildings.ts` 嘅匯出（`SATELLITE_ISLANDS`、`BuildingFootprint` 等）亦唔可以變。

## 任務 T9b2：建築細節同真實碎裂
1. **建築細節**（對照目標圖嘅古堡）：
   - 圓塔、鐘樓：深石板藍尖頂（圓錐或八角錐），頂有尖刺；屋簷有一圈突出壓頂。
   - 拱窗：真正凹入牆身嘅半圓拱窗（窗框石、窗台），部分窗內暖色發光。
   - 城牆頂有雉堞（齒狀垛口），城門有木門（木板紋、鐵釘、鐵條）。
   - 牆腳有扶壁同較大嘅基石；轉角石比牆身石大少少、顏色淺少少。
   - 石塊唔好全部一樣大：每層高度、長度要有變化，錯縫砌法；邊角有輕微倒角（用 RoundedBox 或者自訂幾何），唔好再係尖銳正方塊。
   - 青苔同污漬集中喺牆腳同背光面。
   - 所有屋頂、窗框、木門都要屬於可破壞結構：支撐冇咗就跟住倒塌。
2. **真實碎裂**：
   - 用 Voronoi（或者等效嘅凸多面體切割）**喺載入時預切割**：每款石塊預先切成 4–8 件不規則凸碎片，存成幾款共用幾何（例如 6–10 款變體），碎片用 InstancedMesh。唔可以每次爆炸先即時切。
   - 兩段式：受擊範圍外圍嘅石塊整件或者大塊鬆脫、跌落撞地先再碎；爆心附近嘅石塊直接爆成小碎片。
   - 碎片要有內部斷面材質（顏色淺啲、粗糙啲），唔好同外牆一樣。
   - Rapier 碰撞體用凸包（convexHull），或者細碎片用簡化 cuboid；性能優先。
   - 碎片上限仍然 800，超過就淡出最舊嗰批。
3. **塵土同煙**：
   - 爆炸同倒塌時出塵雲（軟粒子，暖灰色，跟夕陽光着色），持續 2–4 秒慢慢擴散淡出。
   - 大件石落地時揚起細塵。
   - 細石屑（細三角或細方塊粒子）飛濺。
   - 所有粒子用物件池，唔可以喺遊戲中 new 物件或者編譯 shader（開局預熱）。
4. **結構倒塌**：
   - 失去支撐嘅上層唔好逐塊即刻跌：成段先傾斜，帶住慣性倒落，再撞碎。
   - 塔頂失去支撐時，尖頂成件掉落再碎。
   - 倒塌嘅時候出塵雲同低頻震動事件（只需提供 `onCollapse` 回呼或者事件，畀其他 agent 之後接鏡頭震動，唔好自己改鏡頭）。

## 效能預算
- 中畫質全場景：draw calls < 400，三角形 < 1.5M。
- 靜止建築盡量合併（每種材質一個 InstancedMesh）；你嘅新增 ≤ 40 draw calls。
- 大爆炸（ultimate）+ 塔倒塌嗰幾秒，唔可以有 > 33 ms 嘅幀；喺 MacBook Air M1 要順。
- 低畫質可以減少預切割碎片數同塵粒子。

## 驗證
- `npm.cmd run typecheck`、`npm.cmd run build`。
- dev server 已經喺 http://localhost:5173 跑緊。用 `?debug` 可以 call `window.__game.level.destruction.explode(new THREE.Vector3(x,y,z), 4, 10.5, 0.38)` 測試（`__game` 定義見 src/Game.ts）。
- 唔准 git commit、git push；唔准下載任何嘢；所有貼圖程序化生成。
- 每次寫入或者修改唔好超過 120 行，大改動拆開幾次。

## 完成條件
- 你嘅檔案 typecheck 冇錯，build 通過（因其他 agent 檔案失敗就寫明）。
- 報告寫喺 assets-src/dev/agy/T9b2_report.md（繁體中文），包括：改咗咩、預切割做法、碎片數同 draw call／三角形估算、塵粒子做法、已知限制。
- 報告最後一行寫 T9B2-DONE
