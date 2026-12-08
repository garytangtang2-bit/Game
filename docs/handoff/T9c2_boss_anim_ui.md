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

## 現況更新（2026-12-09，開工前必讀）
- 最新 commit：a531049（T9a2 UI 同動作）、acd0a34（T9c_fix1 Boss 石材外形＋特效預熱）。開工前讀 assets-src/dev/agy/T9c_fix1_report.md 同 T9a2_report.md。
- T9a2 已經做咗：新準星、命中標記、弱點暴擊（`emitHit(..., isWeakPoint)`）、技能欄、H 按鍵表、速度線、深紫夕陽金 UI 風格（src/ui/hud.css、styles.css）。Boss UI 要跟呢套風格，唔好另起一套；已有嘅頂部「古岩守衛」血條喺 Hud.ts，喺佢上面加強，唔好整第二條。
- 已量度：`debugBossFirstUse()` 四招第一次出招最慢一幀 50 ms（瀏覽器 30 fps 節奏），做完你嘅改動之後要再跑，唔可以變差。新增嘅塵土／碎石／特效一律加入 `BossVfx.prewarm` 或開局預熱。
- **外形仍然唔夠好（今次一齊做）**：而家 Boss 睇落似一堆圓碌碌嘅薯仔疊埋一齊，手腳係一粒粒分開嘅石。要改成：
  1. 每個部位係一大塊有稜角嘅主岩（硬劈平面、明顯斜切面），小石只做點綴，唔好用多粒圓石砌成一條手臂；
  2. 肩、胸、盆骨要寬厚，頭細，手臂比腳粗長（大猩猩比例），剪影一眼睇得出係巨人；
  3. 關節位用石縫＋符文光連接，唔好露出空隙；
  4. 肩背嘅斷柱、樹根、青苔要喺 20 米外都睇得到（而家睇唔到）。
  - 呢部分可以改 BossRockBuilder.ts、BossDecorBuilder.ts、BossMaterials.ts；預算維持 ≤ 25 draw calls、≤ 80k 三角形。
- **開局問題**：Boss 升起期間玩家已經喺 40 米外連續食咗 3 下 110 傷害。可以喺 BossAI 加「升起完成後 2.5 秒先開始出招」嘅開局寬限（只改呢一點，其他 AI 決策唔好掂）。
- Game.ts 會有其他人改，改之前重新讀；只加你需要嘅接駁。

## 項目主人嘅要求
想要「一隻好大隻嘅怪獸」，同「所有嘢都要更細緻」。Boss 要有重量感同壓迫感，每招預警清楚。

## 檔案分工
- 你可以改：Boss 嘅姿勢／動畫檔（BossPoseDriver 嘅姿勢曲線同新增動畫檔）、Boss 外觀特效（塵土、符文發光動態）、src/ui/**（UiState.ts 只可以加欄位）、ThirdPersonCamera.ts（只限鏡頭震動）。
- **唔好改**：Boss AI 決策（開局寬限除外）、招式時間同傷害、碰撞體、src/arena/**、src/render/**、src/skills/**。如果動畫需要招式時間改變，寫入報告，唔好自己改。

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
