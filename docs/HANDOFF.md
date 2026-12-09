# 交接文件：魔法格鬥（three.js）

> **最新文件入口：[docs/README.md](README.md)**（規則、分工、進度、架構、除錯工具、組件參考庫）。本檔係較早期嘅交接資料。


更新：2026-12-08。由 Claude 交接畀下一個 AI。

## 1. 項目一覽
- **位置**：`E:\CV\展示\Game`
- **分支**：`claude/eager-galileo-qkrm81`（已推上 GitHub）
- **最新 commit**：`ebca979`。工作區乾淨，冇未提交改動。
- **技術棧**：TypeScript strict、Vite、three.js r187、Rapier 0.21、postprocessing（N8AO）、lil-gui。
- **用途**：星期五 **2026-12-11** 見遊戲公司用嘅 demo。要視覺衝擊強、技能華麗、可以破壞建築，喺 **MacBook Air M1 8GB** 要順暢。
- **最終目標圖**：[docs/concept/magic-duel-keyart.png](concept/magic-duel-keyart.png)。所有工作都要同呢張圖並排比較。
- **計劃**：[docs/plan/magic-duel.md](plan/magic-duel.md)
- **審查截圖**：`docs/review/img/`（`t7*_vs_keyart.jpg`、`t5*_skills.jpg` 等）

## 2. 點樣跑同測試
```powershell
npm.cmd install
npm.cmd run dev          # http://localhost:5173
npm.cmd run typecheck
npm.cmd run build
```
- Windows PowerShell 會擋 `npm.ps1`，所以要用 `npm.cmd`。
- 網址加 `?debug`：
  - 打開效能面板（FPS、draw calls、三角形、剛體）同 lil-gui 調參。
  - 會提供 `window.__game` 俾你測試用。
- 網址加 `?shot=keyart&debug&q=medium`：用同目標圖接近嘅固定構圖做截圖對比。
- 測試函式：
  - `__game.debugSkillDemo('fire'|'ice'|'lightning'|'wind'|'earth'|'ultimate')`：自動放招，回傳命中結果同傷害。
  - `__game.debugSampleColor(x,y,w,h)`：取畫面區域平均色。
  - `__game.skills.tryCast('left'|'right', true)`、`__game.skills.cycleHand('left'|'right')`
  - `__game.level.destruction.explode(Vector3, radius, force, upward)`
  - `__game.opponent.aiEnabled = false`
- 內嵌瀏覽器限制：Pointer Lock 會令遊戲暫停。測試時要每 200 ms 檢查一次，`state === 'paused'` 就 call `enterPlaying()`。

## 3. 已完成（全部已 commit）
- **場景**：
  - 浮空島競技場、雲海、夕陽天空。
  - 遠景島同古堡剪影。
  - 石板路、草地、樹。
- **色彩**：
  - 修好 LUT 雙重 gamma bug（T7c）。
  - 主光同天空太陽方向分開，令開局鏡頭睇到受光面（T7e）。
  - 實測塔身 RGB 182,121,87；目標 178,111,73。
- **破壞系統**：
  - 磚塊用 InstancedMesh 砌成塔、城牆、拱橋。
  - 受擊範圍內嘅磚轉做 Rapier 動態碎片；失去支撐嘅部分會倒塌。
  - 碎片上限 800。
- **角色**：
  - 用 KayKit Adventurers（CC0）嘅 Rogue_Hooded，主角改紅色，對手改紫藍色。
  - 披風有金邊。
- **技能**：火龍捲、冰川突刺、雷龍、風刃旋風、隕石墜落，加 F 鍵大招「天降光柱」。
  - 全部有物件池同 shader 預熱，實測冇首次施法卡頓（最長一幀 16.9 ms）。
- **其他**：1 對 1 對決（HP、傷害數字、勝負畫面）、對手 AI、HUD（照目標圖做）。
- **效能**（Windows 開發機，中畫質）：60 fps，約 150–170 draw calls，約 35 萬三角形。
  - **未喺 M1 實測。**

## 4. Gary 最新評價（12-08，最重要）
**「完成度大概只有三成，好粗糙。」** 要逐項修：
1. **操作**：
   - 唔知技能會打去邊。
   - 控制唔到鏡頭方向。
   - 想要：
     - 滑鼠移動控制方向。
     - 畫面正中有射擊遊戲式準星。
     - 左鍵普通攻擊，右鍵技能。
     - 技能向準星方向打出去，距離無限。
     - 正面打中建築就碎裂。
   - 可以參考動作 MMO／第三人稱射擊嘅操作。
2. **飛行**：要真正飛行，唔係懸空。
3. **敵人**：
   - 而家太細、移動太快，仲有穿模。
   - 想改成**一隻好大隻嘅怪獸（Boss）**。
4. **魔法**：唔夠華麗、唔夠細緻。
5. **建築**：
   - 太粗糙。
   - 破壞時只係跌出一堆方塊，唔似真實物理碎裂（要不規則碎片、塵土、結構倒塌）。
6. **背景**：
   - 雲層閃嚟閃去，一睇就知唔係真雲，好 cheap。
   - 遠處浮島只係倒轉三角錐加幾個方塊，睇唔出係城堡。
7. **整體**：所有嘢都要更細緻。

## 5. 下一步（已寫好任務說明，未開始）
- **T9a 操作重做**：完整說明喺 [docs/handoff/T9a_controls.md](handoff/T9a_controls.md)。
  - 涵蓋：滑鼠鏡頭（Pointer Lock）、準星、射線瞄準、左鍵普攻、右鍵技能、1–5／滾輪揀技能、真飛行、鏡頭碰撞、穿模、刪除瞄準吸附。
- **T9b1 雲、天空、遠景浮島**：完整說明喺 [docs/handoff/T9b1_sky.md](handoff/T9b1_sky.md)。
  - 涵蓋：修雲層閃爍、體積感雲、不規則岩石浮島、認得出嘅城堡剪影。
- **T9b2 建築細節同真實碎裂**（未寫說明）：
  - 建築要有尖頂、拱窗、雉堞、木門、扶壁等細節。
  - 碎裂改做 Voronoi 預切割嘅不規則碎片，大塊先斷再碎。
  - 加塵土同煙、結構性倒塌。
  - 要保持 `explode/slice/reset/buildingSlots` 呢組 API 唔變。
- **T9c 巨型 Boss**（未寫說明，未決定）：
  - 方案 A：程序化石魔像。用岩塊組成，可以逐塊轟落，配發光符文裂紋，唔使下載。
  - 方案 B：下載 CC0 怪獸模型。**下載前要 Gary 批准。**
- **T9d 魔法細緻度**：
  - 每招加動態光源照亮場景。
  - 加程序化 flipbook 貼圖、軟粒子、拖尾、熱扭曲。
- **T8 音效、標題、完整一局流程**：說明喺 `assets-src/dev/agy/T8_audio_flow.md`。
  - 已暫停，因為 Gary 嘅新回饋更重要。
  - 音效用 Web Audio 程序化合成，唔使下載。
- **M1 實機效能測試**：要 Gary 喺佢部 Mac 試。

## 6. 硬規則（Gary 定，一定要遵守）
- 所有素材必須可合法商用（CC0、CC-BY，或明確允許商用），新素材要記入 `CREDITS.md`。
- **下載任何嘢之前，要講明檔名、來源、大小，等 Gary 明確批准。**
- API key 只可以放 `.env`（已加入 .gitignore），絕對唔可以寫入程式碼或者提交。
- 唔可以模仿真人或者現有作品角色嘅外貌；提示詞唔可以出現真人姓名。
- 唔可以用「示意」「簡化版」「TODO」交差。做唔到要直接講原因，同埋提出替代方案。
- 唔可以用 Cmd 組合鍵（Ctrl 都避免，例如 Ctrl+W 會關分頁），唔可以靠滑鼠中鍵。
- 禁用 `any`；關鍵邏輯寫中文註解。
- 要完全免費，唔可以用收費 API。
- MPFB2 係 GPLv3，唔可以引用或者複製佢嘅程式碼。
- 唔可以 commit 以下嘢：`assets-src/`、`.env`、`node_modules/`、`dist/`。唔可以 push `r3c-hair` 分支。
- 每完成一個可以運行嘅步驟就 commit 同 push。commit 訊息用中文；唔開 PR。
- 唔可以靠自己感覺宣佈完成：要同目標圖並排比較，用數字同截圖證明。
- 回覆 Gary 用廣東話（繁體）。

## 7. 已知問題
- **瞄準吸附（T5a3）**：準星附近 12° 內有敵人就自動吸附落點。Gary 唔鍾意，T9a 要刪。
- **對手被擊飛**：可能飛到 30 m 以外，AI 關咗嘅話唔會自己行返嚟。
- **Debug GUI**：`gui.add failed: sunElevationDeg` 曾經喺 T7e 期間出現，請檢查 `src/arena/debugGui.ts`。
- **遠景**：雲同遠景島嘅質素未達標（見第 4 節第 6 點）。
- **工具**：`assets-src/dev/agy/agy_loop.py` 係 Gemini CLI（agy）嘅包裝腳本，可以參考；所有任務說明同報告（T1–T9）都喺 `assets-src/dev/agy/`。
