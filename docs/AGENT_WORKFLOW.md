# AI 分工同工作流程

## 角色
- **Claude（主 session）**：只做以下呢啲，唔親手寫實作。
  - 拆任務、寫任務說明（brief）、派工；
  - 逐行審查改動；
  - 喺瀏覽器獨立量度同截圖；
  - commit 同 push；
  - 向 Gary 匯報。
- **實作**：外判，按下面嘅路由揀模型。

## 模型路由（Gary 指定，最新）
| 情況 | 用乜 |
|---|---|
| 普通任務（包括全部 UI、動畫細節） | agy `gemini-4-neon-medium` |
| 困難任務（複雜系統、物理、shader、大型重做、搵 bug 根因） | agy `gemini-4-neon-high` |
| 重複性、機械性任務 | Claude Sonnet，high effort（Agent tool，`model: "sonnet"`） |
| Gemini **每 5 小時**額度用晒 | 腳本會自動等到重置；急嘅話用 Opus medium 頂住，額度返嚟就轉返 Gemini |
| Gemini **每週**額度用晒 | 普通任務 → Opus high；困難任務 → Opus xhigh（子代理或者 Claude 自己做） |

- **禁用**：Codex。agy／Gemini 唔可以用 xhigh；xhigh 只限「每週額度用晒之後 Opus 處理困難任務」呢個例外。
- **查額度**：
  - agy：`%LOCALAPPDATA%\agy\bin\agy.exe usage`，時間係 UTC。
  - Claude 自己：`mcp__ccd_session_mgmt__get_usage`，Pro 計劃，有 5 小時同每週兩個上限。開子代理之前一定要先查，以免開到一半爆額度；額度唔夠就拆細任務，或者等重置。
- **重置時間**：睇錯誤訊息（例如「Resets in 4h23m40s」）就知幾時重置，唔使隔一陣試一次。

## 派工方法
1. **寫任務說明**：放喺 `docs/handoff/<任務>.md`，T10 系列有共用開頭 [handoff/_T10_common.md](handoff/_T10_common.md)。要寫清楚以下幾樣：
   - 量到嘅問題，連數字；
   - 要做嘅嘢；
   - 檔案分工：邊啲可以改、邊啲唔好改；
   - 驗收標準；
   - 報告位置，同完成標記（例如 `T11A-DONE`）。
2. **commit 任務說明**，然後喺背景跑：
   ```
   python assets-src/dev/agy/agy_loop.py <名> <模型> assets-src/dev/agy/T4_settings.json docs/handoff/<任務>.md --marker <標記> > assets-src/dev/agy/<名>_loop.out 2>&1
   ```
   - `agy_loop.py` 遇到指令被拒或者串流中斷，會自動用 `-r` 接返落去。
   - 額度用晒會讀出重置時間，自動等到重置先繼續。
3. **並行**：幾個任務可以同時跑，但檔案唔可以重疊。`src/Game.ts`、`src/arena/ArenaLevel.ts` 只准每個任務加最少嘅接駁，而且改之前要重新讀過。

## 驗收方法（每個任務都要做）
1. **搭測試版**：測試用嘅副本喺 `E:\CV\展示\Game-stage`（port 4175，launch 名 `game-stage`，跑嘅係 build 好嘅版本，所以每次都要先 build）。
   - 只測一個任務嘅時候：先放 HEAD 嘅 `src`，再覆蓋嗰個任務嘅檔案，跟住 `npx tsc --noEmit -p .` 同 `npx vite build`。
   - 如果幾個任務嘅接駁混埋喺同一個檔案，就等埋一齊驗收。
2. **打開 Browser pane**：要確認佢顯示喺畫面上（`mcp__ccd_view__show_pane`，pane 設做 `preview`），收埋咗會降到 5 fps，量出嚟唔準。
3. **量度同截圖**：用固定機位量顏色同數字，再同目標圖比較（工具見 [DEBUG_TOOLS.md](DEBUG_TOOLS.md)）。
4. **每次都要檢查**：Boss 第一次出招、新編譯 program 數、燈數、draw calls。
5. **過咗先 commit**：可以用 `git add` 指定檔案，只 commit 嗰個任務。
6. **更新試玩版**：`E:\CV\展示\Game-play`（port 4173，launch 名 `game-play`）。
   - 做法：`git archive HEAD` 解壓過去，再 `npx vite build`。
   - 試玩版同測試版都要用 junction 連去 `node_modules`，同埋要另外複製 `public/basis` 過去（呢個資料夾冇入 git）。
7. **唔過嘅話**：寫一份修正任務說明（例如 `T10b_fix1_ground.md`），寫低量到嘅數字同懷疑原因，再派返出去。

## 注意
- 用 bash 刪資料夾時，路徑變數要寫成 `"${D:?}/${p:?}"`，防止變數係空值時刪錯地方。
- 要喺 Windows 建立 junction，用 PowerShell `New-Item -ItemType Junction`。
- 參考庫入面嘅 `.js` 係下載返嚟嘅檔：
  - 要用腳本讀佢哋，用 `python -I`，路徑用參數傳入；
  - 讀檔案要指明 `encoding='utf-8'`，因為 Windows 預設係 cp950。
