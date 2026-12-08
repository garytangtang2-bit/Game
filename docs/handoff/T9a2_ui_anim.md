你係資深遊戲 UI 同動畫設計師兼前端／three.js 程式員（three.js r187、TypeScript strict）。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

## New quality standard (read before anything else)
The owner chose the 00GameDevs library as THE visual standard ("it matches exactly the result I want").
- Read docs/standards/VISUAL_STANDARD.md in full and assets-src/vfx-ref/INDEX.md; before writing any visual part, open the closest reference file there and follow how it is written (lifecycle, shader-driven motion, layered composition, cel bands, opaque discard smoke, assembleObject parts + onBeforeCompile detail material).
- All magic/impact visuals come from src/vfx (VfxManager and the BossVfx facade from task T9d); do not hand-write new spell effects. The player and the Boss must NOT use the same effects: same library and style, but no effect id is used by both sides.
- Name in the report which reference files and techniques you followed.

開工前請先讀：
- docs/concept/magic-duel-keyart.png（目標圖：夕陽、金色同紫色、華麗魔幻風；HUD 外觀要配合）
- assets-src/dev/agy/T9a_report.md（上一個 agent 剛做完嘅操作系統，有 UiState 同飛行狀態介面說明）
- src/ui/**、src/ui/UiState.ts、src/gameplay/player/**、src/gameplay/character/**、src/gameplay/camera/**、src/skills/BasicAttack*（或者報告講嘅普攻檔）
- `git diff HEAD --stat`

## 現況更新（2026-12-09，開工前必讀）
- 之後已經做咗：00GameDevs 特效接入（src/vfx，普攻外觀已由特效庫負責，**第 6 項普攻外觀唔使做**）、T9g 敵人標記（src/ui/EnemyMarker.ts、準星對敵變紅、命中標記、傷害數字）、T9d2 大招儲能（SkillManager.onCastPhase 可以用嚟做施法姿勢）、人物重做（src/gameplay/character/ShaderCloth.ts 已有披風 shader 飄動）、Boss（src/gameplay/boss/**）。讀 `git log -12 --stat` 了解。
- 喺現有基礎上改進，唔好重複或者推翻：準星、命中標記、傷害數字可以美化，但保留 T9g 嘅行為；披風喺 ShaderCloth.ts 加飛行時嘅向後飄同速度感。
- 施法姿勢：用 SkillManager.onCastPhase（charge / release / recover）驅動手臂、身體前傾、法杖舉起。
- 另一個 agent（T9c_fix1）而家改緊 src/gameplay/boss/**、src/vfx/BossVfx.ts 同 src/Game.ts 嘅預熱：唔好改 Boss 檔；改 Game.ts 前重新讀檔，只改你需要嘅行。Boss 嘅 UI（血條等）唔係你做，係 T9c2。
- 唔好改 src/vfx/**、src/arena/**。

## 項目主人嘅評價
「完成度只有三成，好粗糙。」「所有嘢都要更細緻。」佢以前話唔知技能打去邊，所以準星同回饋要清楚、好睇、有手感。

## 檔案分工
- 你可以改：src/ui/**（UiState.ts 只可以加欄位，唔好改現有欄位意思）、src/gameplay/character/**、src/gameplay/camera/ThirdPersonCamera.ts（只限 FOV 同鏡頭震動等感覺）、普攻外觀檔、可以開 src/ui/ 同 src/gameplay/character/ 下面新檔。
- **唔好改**：src/arena/**、src/render/**、src/skills/ 除普攻外觀以外嘅檔、操作同物理邏輯（PlayerController 嘅移動／飛行物理、AimRaycaster、SkillManager 邏輯）。只讀佢哋匯出嘅狀態。
- 其他 agent 可能同時改 src/arena/**，typecheck 錯誤喺嗰度就唔好理。

## 任務 T9a2：UI 同動畫細節
### A. UI（全部讀 UiState）
1. **準星**：畫面正中細十字加中心圓點，細線有 1 px 暗邊令任何背景都睇得清。
   - 顏色跟所選元素；指住敵人變紅，同時輕微收縮（0.12 s ease）。
   - 普攻連發時十字向外擴散少少，停手 0.2 s 內收返。
   - 命中：hit marker 四條斜線閃 0.15 s（打中敵人白色、暴擊或弱點金色、打中建築細啲灰白）。
   - 傷害數字：喺命中位置彈出，向上飄同淡出；大數字字體大啲。
2. **技能列**（畫面底中）：5 格，每格元素圖示（用 SVG 或 CSS 程序化畫，唔好下載）、按鍵數字、能量消耗。
   - 所選一格高亮（金邊＋輕微放大），轉換有 0.12 s 動畫。
   - 冷卻：順時針掃描遮罩加剩餘秒數；冷卻完成閃一下。
   - 能量唔夠：變灰加紅色能量數字。
3. **左下元素圈**：改做「左鍵：普攻元素」同「右鍵：所選技能」兩個圈，有滑鼠圖示提示。
4. **按鍵表 overlay**（H 開關）：半透明深紫底、金色標題，列出所有操作（滑鼠鏡頭、左鍵普攻、右鍵技能、1–5／滾輪／Q E 揀技能、WASD、Space 跳／飛、C 落、Shift 加速、F 大招、H、Esc）。開局頭 6 秒自動顯示一次細版提示。
5. **暫停畫面**：Pointer Lock 離開時，畫面變暗模糊，中間「點擊畫面繼續」，配合主題風格。debug-fallback 狀態唔好顯示。
6. **標題畫面**：更新操作說明文字，跟新操作；整體風格配合目標圖（金色標題、紫色夕陽）。
7. UI 唔可以擋住準星附近；所有 UI 喺 1280×800（MacBook Air）同 1920×1080 都要啱位。

### B. 動畫細節
1. **飛行姿勢**（讀 PlayerController 匯出嘅飛行狀態）：
   - 按速度方向前傾（最多約 35°），轉彎時側傾 banking（最多約 30°），用彈簧阻尼平滑。
   - 懸停時身體輕微上下浮動，手腳放鬆；加速時身體拉直、雙手向後。
   - 用現有 KayKit 動畫做底（例如 Jump_Idle），疊程序化脊椎、手臂、腳嘅旋轉。
2. **披風**：飛行時向後飄，速度越快越平，加少少飄動噪聲。
3. **風痕拖尾**：腳底同雙手有淡白色拖尾（ribbon trail），速度越快越長，物件池，唔可以每幀 new。
4. **加速感**：Shift 加速時 FOV 平滑擴闊 8°，畫面邊緣出淡淡速度線（screen-space，唔擋中間）。
5. **起飛同降落**：起飛時腳下一圈風壓波紋同細塵；降落時輕微屈膝緩衝。
6. **普攻外觀**：魔法彈有發光核心、外層元素色光暈、平滑拖尾；出手時手掌閃光；命中時火花同細光閃，按元素變化（火：火星；冰：冰晶；雷：電弧；風：氣旋；土：碎石）。全部物件池，開局預熱 shader。

## 效能
- 中畫質 ≥ 50 fps，draw calls < 400。普攻連發 10 秒加飛行，唔可以有 > 33 ms 嘅幀。
- UI 動畫用 CSS transform／opacity，唔好每幀改 layout。

## 驗證
- `npm.cmd run typecheck`、`npm.cmd run build`。
- dev server 已喺 http://localhost:5173（`?debug` 有 `window.__game`，用 `debugAim`、`debugFire` 測試）。
- 唔准 git commit、git push；唔准下載任何嘢。
- 每次寫入或者修改唔好超過 120 行，大改動拆開幾次。

## 完成條件
- typecheck 同 build 通過（因其他 agent 檔案失敗就寫明）。
- 報告寫喺 assets-src/dev/agy/T9a2_report.md（繁體中文）：改咗咩、每項動畫嘅參數、已知限制。
- 報告最後一行寫 T9A2-DONE
