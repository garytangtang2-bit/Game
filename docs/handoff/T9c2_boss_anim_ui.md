你係資深遊戲動畫師兼 UI 設計師（three.js r187、TypeScript strict）。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

## New quality standard (read before anything else)
The owner chose the 00GameDevs library as THE visual standard ("it matches exactly the result I want").
- Read docs/standards/VISUAL_STANDARD.md in full and assets-src/vfx-ref/INDEX.md; before writing any visual part, open the closest reference file there and follow how it is written (lifecycle, shader-driven motion, layered composition, cel bands, opaque discard smoke, assembleObject parts + onBeforeCompile detail material).
- All magic/impact visuals come from src/vfx (VfxManager and the BossVfx facade from task T9d); do not hand-write new spell effects. The player and the Boss must NOT use the same effects: same library and style, but no effect id is used by both sides.
- Name in the report which reference files and techniques you followed.

開工前請先讀：
- docs/concept/magic-duel-keyart.png（目標圖）
- assets-src/dev/agy/T9c_report.md（上一個 agent 剛做好嘅巨型石魔像 Boss：骨架、BossPoseDriver、事件、UiState 欄位）
- src/gameplay/boss/**（或報告講嘅位置）、src/ui/**、src/gameplay/camera/ThirdPersonCamera.ts
- `git diff HEAD --stat`

## 項目主人嘅要求
想要「一隻好大隻嘅怪獸」，同「所有嘢都要更細緻」。Boss 要有重量感同壓迫感，每招預警清楚。

## 檔案分工
- 你可以改：Boss 嘅姿勢／動畫檔（BossPoseDriver 嘅姿勢曲線同新增動畫檔）、Boss 外觀特效（塵土、符文發光動態）、src/ui/**（UiState.ts 只可以加欄位）、ThirdPersonCamera.ts（只限鏡頭震動）。
- **唔好改**：Boss AI 決策、招式時間同傷害、碰撞體、src/arena/**、src/render/**、src/skills/**。如果動畫需要招式時間改變，寫入報告，唔好自己改。

## 任務 T9c2：Boss 動畫細節同 Boss UI
### A. 動畫（全部程序化，唔下載動畫檔）
1. **待機**：慢呼吸（胸口起伏，週期約 3.5 s），岩石塊之間輕微浮動錯開，頭部偶然轉向玩家。
2. **步行**：沉重、有重心轉移；盆骨左右擺、上下沉，雙臂反向擺動；腳落地前減速、落地有 0.1 s 停頓。
   - 每步 `onStomp`：腳底塵土圈＋細碎石彈起＋鏡頭震動（距離越近越大，最大約 0.25 m，0.25 s 衰減）。
3. **轉身**：先轉頭同胸，再帶盆骨同腳（跟隨延遲 0.15–0.3 s）。
4. **招式**（保持現有時間點，只改姿勢同預警動態）：
   - 重拳砸地：蓄力時身體後仰、拳頭舉過頭、符文越來越光；砸落有加速（ease-in），落地瞬間定格 2–3 幀感覺（hit-stop 0.06 s）、衝擊塵環、大鏡頭震動。
   - 掃擊：先向反方向扭身蓄力，掃擊時腰部帶動手臂，末段有慣性 overshoot。
   - 岩石投擲：彎身撬起岩石、雙手舉起、向前跨一步擲出。
   - 核心光束：雙臂張開、胸口岩石向外打開露出核心，光束期間身體微震。
5. **受擊**：細傷害只係局部岩石抖動；大傷害（技能）上半身後仰。弱點被擊中：核心閃白、身體退半步。
6. **狂暴**：符文由橙金轉紅，脈動加快，岩石縫噴出火星。
7. **升起**（開局）：岩塊由地面升起、喺空中旋轉合體、雙眼亮起、仰天咆哮姿勢；配合塵土同碎石。
8. **死亡**：跪低、雙手撐地、符文由腳向頭逐段熄滅、然後岩石逐塊鬆脫跌落成塵雲。
9. 所有塵土同碎石粒子用物件池、開局預熱 shader。

### B. Boss UI（讀 UiState）
1. 畫面頂部中間大血條：名「古岩守衛」（金色有襯線字體感覺，用系統字體組合）、HP 條（橙金漸變，受傷時白色延遲條追落）、狂暴時血條邊框變紅脈動。
2. 血條下面兩個細圖示顯示左右手臂耐久；手臂被打爆就變灰加裂紋。
3. Boss 招式預警：螢幕邊緣喺 Boss 喺畫面外時出方向箭咀；預警期間箭咀閃紅。
4. 弱點暴擊數字：金色、大啲、有「弱點」細字。
5. 勝利畫面：「古岩守衛 已被擊敗」，配合主題。

## 效能
- 中畫質 ≥ 50 fps，draw calls < 400；招式同死亡崩塌期間唔可以有 > 33 ms 嘅幀。

## 驗證
- `npm.cmd run typecheck`、`npm.cmd run build`；dev server 喺 http://localhost:5173（`?debug`，用 `window.__game.debugBoss(...)`）。
- 唔准 git commit、git push；唔准下載任何嘢。每次寫入或修改唔好超過 120 行。

## 完成條件
- typecheck 同 build 通過。
- 報告寫喺 assets-src/dev/agy/T9c2_report.md（繁體中文）：每個動作嘅參數、UI 做法、已知限制。
- 報告最後一行寫 T9C2-DONE
