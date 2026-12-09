# S2 P 鍵展示模式（Gary 2026-12-09 要求）

你喺 `E:\CV\展示\Game`（three.js r187、TypeScript strict、Vite）工作。呢個遊戲係見工 demo，Gary 要喺面試時暫停畫面、自由移動鏡頭展示細節。

## 要做
- 對戰中撳 **P**：進入展示模式；再撳 P：完全回復（鏡頭回到原本第三人稱位置，遊戲繼續）。
- 展示模式下**全部凍結**：角色、Boss、物理、動畫、技能投射物，**包括特效**（注意：特效有部分用真實時間 `realTime`，`time.timeScale = 0` 凍唔到；要喺 `VfxManager.update` 同其他用 realDt 嘅系統傳 0，或者加一個全局暫停旗標）。凍結嗰刻嘅畫面要完全靜止。
- 自由鏡頭：滑鼠（pointer lock）轉視角；W/A/S/D 前後左右；Space 上升；C 下降；按住 Shift 加速 3 倍；速度要順滑（有加減速）。鏡頭唔可以穿入地面（最低離地 0.3 m），離主角最遠 60 m。
- **H** 隱藏／顯示全部 HUD（血條、技能欄、準星、傷害數字）；入展示模式時預設隱藏 HUD，畫面角落只留一行細字提示「展示模式：WASD 移動・Space／C 升降・Shift 加速・H 介面・P 返回」，H 可以連提示一齊隱藏。
- 暫停選單（Esc）唔好同展示模式衝突；展示模式入面撳 Esc 等同 P。
- 唔可以用 Ctrl／Cmd 組合鍵，唔可以靠滑鼠中鍵。

## 限制
- 只改需要嘅檔案（大概 `src/Game.ts`、`src/core/Input*.ts`、鏡頭、`src/vfx/VfxManager.ts` 加暫停參數、HUD）。**唔好改** `src/gameplay/character/*`、`src/gameplay/player/MageAvatar.ts`（另一個任務做緊）。
- 唔可以觸發新 shader 編譯；唔可以用 `any`；關鍵邏輯寫中文註解；每次寫入或修改唔好超過 120 行；唔好 git commit／push。

## 驗收（你要自己跑）
- `npx tsc --noEmit` 冇錯；`npm run build` 成功。
- 最後回覆列出：改咗邊啲檔案、點樣凍結特效、鍵位表。

完成後最後一行寫：S2-DONE
