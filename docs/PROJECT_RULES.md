# 專案規則（所有 AI agent 開工前必讀）

專案：魔法格鬥（three.js r187 + TypeScript strict + Vite + Rapier）。
目的：2026-12-11（星期五）拎去見遊戲公司嘅視覺 demo。
負責人：Gary。回覆 Gary 一律用廣東話（繁體）。

## 視覺標準
- **唯一標準係 00GameDevs 素材庫**（Gary：「佢整出嚟嘅嘢完全符合我希望得到嘅結果」）。
- 寫任何視覺部件之前，先讀以下兩份，再打開最接近嘅參考檔，跟佢嘅寫法：
  - [standards/VISUAL_STANDARD.md](standards/VISUAL_STANDARD.md)
  - `assets-src/vfx-ref/INDEX.md`（每個參考檔都有同名 `.md` 說明）
- 每一件物件都要做到非常有細節（Gary：「而家望落去依然太粗糙」「繼續執細緻啲」）。
- 進度清單：[standards/OBJECT_AUDIT.md](standards/OBJECT_AUDIT.md)。
- **玩家同 Boss 唔可以用同一個特效**：同一個庫、同一種風格，但冇任何特效 id 兩邊共用。
- 草地用 painterly-grass。
- 目標圖：`docs/concept/magic-duel-keyart.png`。

## 硬性規則
- 所有素材必須可以合法商用（CC0、CC-BY，或者明確容許商用）；新素材要記入 `CREDITS.md`。
- 下載任何嘢之前，要講明檔名、來源同大小，等 Gary 明確批准。00gamedevs 嘅合適素材 Gary 已經全部批准咗。
- API key 只可以放喺 `.env`，絕對唔可以寫入程式碼或者 commit。
- 唔可以模仿真人或者現有作品角色嘅外貌；提示詞唔可以出現真人姓名。
- 唔可以用「示意」「簡化版」「TODO」交差。做唔到要直接講原因，再提出替代方案。
- 操作唔可以用 Cmd 組合鍵（Ctrl 都盡量避免），唔可以靠滑鼠中鍵。
- 程式碼：
  - 禁用 `any`；關鍵邏輯寫中文註解。
  - 要完全免費，唔可以用收費 API。
  - MPFB2 係 GPLv3，唔可以引用或者複製佢嘅程式碼。
- Git：
  - 唔可以 commit `assets-src/`、`.env`、`node_modules/`、`dist/`。
  - 唔可以 push `r3c-hair` 分支。
  - 每完成一個可以運行嘅步驟就 commit 同 push；commit 訊息用中文，結尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
  - 唔開 PR。
- 驗收：唔可以靠感覺宣佈完成，要同目標圖並排比較，用數字同截圖證明（工具見 [DEBUG_TOOLS.md](DEBUG_TOOLS.md)）。
- 唔可以向 00gamedevs POST 任何使用報告；唔可以喺對外請求入面放 Gary 嘅個人資料。

## 技術底線（踩過嘅坑）
- **燈數唔可以變**：場景可見燈數量一變，所有材質都要重新編譯，會卡幾百毫秒。
  - 特效自帶嘅燈經 `VfxManager` 燈池代理。
  - 唔准喺遊戲中途加或者減燈。
- **新材質要喺開局預熱**：參考 `VfxManager.prewarm`、`BossVfx.prewarm`、`DestructionSystem.prewarm`、`ArenaGround.prewarm`、`ArenaSetpieces.prewarm`。
  - 驗收標準：`debugFirstUsePrograms()` 要係 0。
- `fwidth` 只可以喺 fragment shader 用；放咗喺 vertex shader，之前令雲海完全唔顯示。
- 效能上限：
  - 中畫質 draw calls < 400，高畫質 < 800；
  - 唔可以每幀 `new` 物件；
  - 新嘢要按 Quality 分級。
- `src/vfx/lib/**`、`src/objects/lib/**` 係第三方原始碼，唔好改：
  - 要改外觀，用 `onBeforeCompile` 或者包裝層；
  - 要改光照，經燈池。
