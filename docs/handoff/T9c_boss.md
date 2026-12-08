你係資深動作遊戲程式員兼技術美術（three.js r187、Rapier 0.21、TypeScript strict）。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

## New quality standard (read before anything else)
The owner chose the 00GameDevs library as THE visual standard ("it matches exactly the result I want").
- Read docs/standards/VISUAL_STANDARD.md in full and assets-src/vfx-ref/INDEX.md; before writing any visual part, open the closest reference file there and follow how it is written (lifecycle, shader-driven motion, layered composition, cel bands, opaque discard smoke, assembleObject parts + onBeforeCompile detail material).
- All magic/impact visuals come from src/vfx (VfxManager and the BossVfx facade from task T9d); do not hand-write new spell effects. The player and the Boss must NOT use the same effects: same library and style, but no effect id is used by both sides.
- Boss effect set (player never uses these). Update src/vfx/BossVfx.ts from task T9d to exactly this mapping:
  - telegraphs: standalone/spell-indicator-circle / -sector / -rectangle (`progressMode:'manual'`);
  - ground smash: presets/magma-fissure + standalone/hellfire-pillar (small);
  - arm sweep: standalone/thousand-slashes along the arc;
  - rock throw: standalone/dark-gravity-sphere (purple-black orb slam) — NOT meteor-strike (that is the player's earth skill);
  - core beam: standalone/dark-annihilation-beam — NOT charged-beam;
  - enrage: standalone/dark-lightning;
  - rise from the ground: standalone/dark-pillar-burst;
  - death: standalone/colorful-big-explosion.

- Name in the report which reference files and techniques you followed.

開工前請先讀：
- docs/plan/magic-duel.md、docs/concept/magic-duel-keyart.png（目標圖，已附上：要同佢嘅夕陽浮空島古堡風格一致）
- src/Game.ts、src/gameplay/opponent/**、src/gameplay/combat/types.ts、src/skills/SkillManager.ts、src/skills/types.ts、src/skills/AimRaycaster.ts、src/ui/**
- assets-src/dev/agy/T9a_report.md（最新操作系統：滑鼠鏡頭、準星射線、左鍵普攻、右鍵技能、飛行）
- `git log -5 --stat`

## 項目主人嘅評價
- 「敵人太細、移動太快，仲有穿模。」
- 想改成**一隻好大隻嘅怪獸（Boss）**。

## 決定：程序化古代石魔像（唔使下載任何模型）
用浮空島同古堡嘅石材做成嘅巨型守護者魔像，身上有發光符文裂紋。

## 任務 T9c：巨型石魔像 Boss，取代現有對手
1. **外形**（企直約 14–16 m 高，主角約 1.8 m）：
   - 身體由大塊不規則岩石組成（噪聲置換嘅多面體，唔可以係正方塊或者球）：頭、胸、盆骨、上臂、前臂、拳、大腿、小腿、腳，每部分 1–3 塊岩石。
   - 岩石之間有縫隙，縫入面透出發光符文線（顏色：熔金橙，同目標圖夕陽配合；受傷時閃白）。
   - 胸口一個發光核心（弱點，受傷 ×2），頭部兩粒發光眼。
   - 肩膀、背脊有青苔、細草、細樹根同斷咗嘅古堡石柱碎件，表示佢係由浮空島甦醒。
   - 材質：沿用 src/arena/ProceduralStoneTex.ts 嘅程序化石紋（只讀，唔好改呢個檔），加自發光符文 shader。
   - 全部合併成少量 draw call（≤ 25）；三角形 ≤ 150k。
2. **骨架同基本動作**（程序化，唔使外部動畫檔）：
   - 每塊岩石掛喺分層 Object3D 骨架（盆骨→脊椎→胸→頭／肩→上臂→前臂→拳；盆骨→大腿→小腿→腳）。
   - **動畫細節唔係你做**，之後由動畫 agent 打磨。你只做：
     - 一個清楚嘅姿勢驅動介面：`BossPoseDriver`（或同等），由 AI 狀態（idle / walk / turn / smash / sweep / throw / beam / hitReact / enraged / death / rise）同正規化進度 0–1 驅動每個關節。
     - 每個狀態一個可用但簡單嘅基本姿勢曲線（用 lerp 就得），令招式時間同命中判定啱。
     - 事件：`onStomp(footPos)`、`onImpact(kind, pos, radius)`、`onStateChange(from, to)`，畀動畫 agent 之後接塵土同鏡頭震動。
   - 移動慢而重：步行約 2.2 m/s，轉身有慣性；唔可以閃避。
3. **攻擊招式**（每招有清晰預警，玩家睇得出要閃）：
   - **重拳砸地**：舉拳 1.0 s（拳頭符文越來越光＋地面紅色預警圈），砸落半徑 6 m 衝擊波＋破壞附近建築（用 `level.destruction.explode`）＋真實地形裂縫：呼叫 `level.terrain.deformer.stamp('fissure', …)`（T9h 已做好，見 src/arena/terrain/TerrainDeformer.ts，只呼叫唔好改）。
   - **掃擊**：手臂水平掃 120°，預警 0.8 s。
   - **岩石投擲**：由地面撬起一大塊岩石掟向玩家（預警：岩石發光＋落點預警圈），落地爆碎。對付喺空中飛嘅玩家。
   - **核心光束**：胸口核心蓄力 1.5 s 後射出光束（特效用 `BossVfx.coreBeam` 即 standalone/dark-annihilation-beam），慢慢追蹤玩家 2 s，掃過嘅建築會碎。
   - 招式按距離同玩家高度揀；同一招最少隔 6 s。
4. **部位破壞**：
   - 每個手臂有獨立耐久；打爆一隻手臂，嗰隻手臂嘅岩石變 Rapier 動態碎片跌落（用 destruction 系統類似嘅物件池或者自己嘅池），Boss 失去相關招式。
   - Boss 總 HP 3000（主角普攻 60、技能保留現有傷害）。HP 30% 以下進入狂暴：符文變紅、速度 +25%。
   - 死亡：全身符文熄滅，岩石逐塊崩塌成碎片同塵雲。
5. **碰撞同命中**：
   - 用多個膠囊或盒狀碰撞體對應身體部位，令準星射線、投射物同玩家都正確撞到佢（唔可以穿模）。
   - 準星指住 Boss 任何部位都要變紅；打中核心顯示「弱點」暴擊數字。
   - Boss 唔可以穿牆：遇到建築就直接撞爛佢（用 explode）。
6. **整合**：
   - 取代現有 Opponent（`src/gameplay/opponent/**`）。保留 Game.ts 用到嘅公開介面，或者同步修改 Game.ts；勝負畫面、傷害數字要繼續正常。
   - **Boss 血條 UI 由 UI agent 做**：你喺 src/ui/UiState.ts 加 Boss 狀態欄位（名「古岩守衛」、HP／最大 HP、狂暴、各手臂耐久、目前招式同預警進度），現有 HUD 唔壞就得。
   - 開局 Boss 喺約 35 m 外由地面升起（岩石由碎塊組合成形，2–3 秒），鏡頭可以俾玩家睇到。
   - 更新 `window.__game.debugSkillDemo` 同新增 `window.__game.debugBoss(action: 'smash'|'sweep'|'throw'|'beam'|'idle')` 測試招式。

## 效能
- 中畫質全場景 ≥ 50 fps（MacBook Air M1）；而家場景約 78 萬三角形、173 draw calls，Boss 加埋之後要 < 90 萬三角形、< 250 draw calls。用 `window.__game.debugPerf()` 量度。
- 所有特效用物件池、開局預熱 shader；招式同死亡崩塌期間唔可以有 > 33 ms 嘅幀。

## 檔案分工
- 你可以改：src/gameplay/**（新開 src/gameplay/boss/）、src/Game.ts（另一個 agent 可能都改緊少少接駁：每次改之前重新讀檔，只改你需要嘅行）、src/ui/UiState.ts（只加欄位）、src/ui/EnemyMarker.ts（令頭頂標記、腳下光圈、畫面外箭咀跟 Boss，按 Boss 體型放大）、src/vfx/BossVfx.ts。
- **唔好改**：src/skills/**、src/vfx/**（BossVfx.ts 除外）、src/arena/**、src/render/**。另一個 agent（T9d2 大招儲能）而家改緊 src/skills 同 src/vfx。Boss 要實作現有對手俾技能同普攻用嘅受擊介面（位置、碰撞半徑／部位、受傷），令技能唔使改都打得中佢。

## 規則
- 唔准 git commit、git push；唔准下載任何嘢；所有貼圖程序化生成。
- 每次寫入或者修改唔好超過 120 行，大改動拆開幾次。
- 指令：`npm.cmd run typecheck`、`npm.cmd run build`。dev server 已喺 http://localhost:5173（`?debug` 有 `window.__game`）。

## 完成條件
- typecheck 同 build 通過。
- 報告寫喺 assets-src/dev/agy/T9c_report.md（繁體中文）：外形做法、每招預警同數值、draw call／三角形、已知限制。
- 報告最後一行寫 T9C-DONE
