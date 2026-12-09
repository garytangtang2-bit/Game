# 文件目錄

新 AI agent 開工，跟以下次序讀：

1. [PROJECT_RULES.md](PROJECT_RULES.md)：硬性規則、視覺標準、踩過嘅技術坑
2. [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md)：分工、模型路由、額度、派工同驗收方法
3. [STATUS.md](STATUS.md)：做到邊、最新數字、已知問題
   - [BACKLOG.md](BACKLOG.md)：缺口清單同排期
4. [standards/VISUAL_STANDARD.md](standards/VISUAL_STANDARD.md)：00GameDevs 寫法標準（組件介面、shader 動態、分層、材質技巧）
5. [standards/OBJECT_AUDIT.md](standards/OBJECT_AUDIT.md)：每件物件嘅重做狀態
6. [ARCHITECTURE.md](ARCHITECTURE.md)：`src/` 每個檔案做乜（自動生成）
7. [DEBUG_TOOLS.md](DEBUG_TOOLS.md)：`window.__game.debug*` 除錯同量度工具（自動生成）
8. [HANDOFF.md](HANDOFF.md)：較早期嘅交接文件（背景資料）

## 組件參考庫（00GameDevs，MIT）
- 位置：`assets-src/vfx-ref/`（冇入 git，只喺本機）
- 總表：`assets-src/vfx-ref/INDEX.md`，每一行都連去該組件嘅 `.md`
- 每個組件有三個檔：
  - `<id>.js`：原始碼
  - `<id>.meta.json`：原始數據
  - `<id>.md`：說明，包括效果、參數表、生命週期、用到嘅寫法技巧、uniform、shader 原文節錄、遊戲邊度用咗
- 58 個舊版特效共用一份 runtime，寫法見 `assets-src/vfx-ref/effects/_legacy-runtime.md`
- 分類：
  - effects：area、beam、burst、environment、portal、projectile、screen、shield、smoke、vortex
  - objects：building、furniture、nature、pickups、plants、sci-fi、turrets、weapons
  - shaders：material

## 其他
- `handoff/`：每個任務嘅任務說明（T9、T10、T11 系列）
- `concept/`：目標圖
- `plan/`、`review/`：早期計劃同審查記錄

## 重新生成
- 參考庫 `.md`：`python -I tools/docs/ref2md.py assets-src/vfx-ref src src/vfx/lib/presets`
- 架構地圖同除錯工具表：`python -I tools/docs/gen_docs.py .`
