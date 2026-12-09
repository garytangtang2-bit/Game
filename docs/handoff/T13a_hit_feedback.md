# T13a 命中回饋（打中敵人要有份量）

先讀 [_T10_common.md](_T10_common.md)（今次例外：准改下面檔案分工列明嘅技能、Boss、UI 檔案）、[docs/ARCHITECTURE.md](../ARCHITECTURE.md)、`src/skills/CastJuice.ts`。音效已經有（`src/audio/`），命中時可以順手叫現有音效，唔好改音效配方。

## 量到嘅問題（2026-12-09 試玩，中畫質）
- 普攻打中 Boss（每下 60 HP）：Boss 完全冇反應，唔震、唔閃、唔後仰；命中點只有一粒細紅點；好似打空氣。
- 現有 `CastJuice` 只喺「出招瞬間」停頓同震屏，**命中嗰刻**反而冇嘢。
- 準星冇命中提示，玩家唔知自己打中未。

## 要做（參考動作遊戲標準：命中 = 停頓 + 閃光 + 受擊動作 + 衝擊特效 + 數字 + 鏡頭）
1. **命中停頓（hit-stop）**：按傷害分級——普攻 40 ms、技能 70–90 ms、大招／重擊 120 ms；只停動畫同物理時間，UI 照跑。連續命中要合併，唔可以累積到卡住。
2. **Boss 受擊動作**（`BossPoseDriver.ts` 疊加層，唔改 AI）：按命中方向後仰／側擺，脊柱同頭有彈簧回彈（約 0.25 秒）；被打中嘅石塊本身抖一下、彈出幾粒碎石；手臂受擊時手臂晃。重擊（≥ 150 傷害）有明顯踉蹌。
3. **受擊閃光**：Boss 被打中嘅部位短暫亮橙白 rim（0.08 秒升、0.2 秒退），用 uniform，唔加燈、唔換材質。
4. **命中特效**：命中點按元素出細型爆散（火花、冰屑、電弧、風屑），跟命中法線方向噴；用 `VfxManager` 現有物件池，玩家特效 id 唔可以同 Boss 共用。
5. **傷害數字**（`src/ui/DamageNumbers.ts`）：彈出放大再縮、按元素上色、重擊數字大啲加描邊、連續命中有輕微堆疊偏移。
6. **準星命中標記**：打中時準星出 X 形標記同輕微放大；瞄住敵人時準星變色。
7. **鏡頭**：命中時細微震（比出招細），重擊加 FOV 微收。
8. `?debug` 加 `window.__game.debugHitFeedback()`：回傳最近 10 次命中嘅停頓時長、閃光、受擊動作幅度。

## 檔案分工
- 可以改：`src/skills/CastJuice.ts`、`src/skills/BasicAttackSystem.ts`、各技能檔嘅命中位置（只加呼叫）、`src/gameplay/boss/BossPoseDriver.ts`、`src/gameplay/boss/BossMaterials.ts`（只加受擊閃光 uniform）、`src/ui/DamageNumbers.ts`、`src/ui/Hud.ts`、`src/ui/hud.css`；可以新增 `src/gameplay/combat/` 檔案。`src/Game.ts` 只加最少接駁。
- 唔准改：`src/gameplay/player/**`、`src/gameplay/character/**`、`src/gameplay/camera/ThirdPersonCamera.ts`（另一個任務改緊）、`src/vfx/lib/**`。

## 驗收
- typecheck、build 通過；中畫質 60 fps；`debugFirstUsePrograms()` 要 0；燈數唔變。
- 截圖：命中前、命中嗰幀、命中後 0.2 秒，Boss 有明顯反應。

- 報告寫喺 `assets-src/dev/agy/T13a_report.md`，最後一行寫 `T13A-DONE`。
