# T13c 主角寫實身形 + 每招專屬施法動作

先讀 [_T10_common.md](_T10_common.md)、[docs/ARCHITECTURE.md](../ARCHITECTURE.md)。今次例外：**准改玩家角色、角色動畫、玩家碰撞同鏡頭偏移**（見檔案分工）。

## Gary 要求（2026-12-09）
> 「有冇得令主角身形似返真人少少？依家太細隻，同埋我想喺唔同普攻、技能發動時主角會有各自對應嘅動作用於施法」

## 現狀
- 主角係 KayKit 法師（`public/assets/models/mage_player.glb`），Q 版比例：大頭、約 3 頭身，`TARGET_CHAR_HEIGHT = 1.22` m（`AnimConfig.ts`），碰撞膠囊約 1.2 m。
- 施法只有 4 個 KayKit 動畫（`CAST_CLIP_NAME`），5 招共用：火同風都係 `shoot`，冰同地都係 `raise`（`src/skills/types.ts` 嘅 `castKind`）。普攻冇自己嘅動作。

## 要做
### 1. 身形（保留現有模型、材質、披風、法杖、兜帽等全部配件）
- 用骨骼比例重塑成風格化寫實比例，約 **6.5 頭身**，站高約 **1.75 m**：
  - 頭骨縮到約 0.6 倍；頸稍長；
  - 軀幹、上臂、前臂、大腿、小腿拉長；肩寬同胸要成年人比例；
  - 手掌同腳掌按比例縮。
- 用 bone scale 加 bone position 偏移，喺載入時一次過套用（唔好每幀計）。
- 子骨要抵消父骨嘅縮放，唔好令頭部配件變形。可以喺頭骨用反向縮放，或者將配件掛喺唔受縮放嘅節點。
- 跟住新身高同步更新以下各項：
  - 碰撞膠囊高度同半徑（`CharacterPhysics.ts`、`src/data/player.json`）；
  - 腳底貼地 IK（`FootGroundIK.ts`）；
  - 手心、法杖頂嘅發光位置（`CastVfxRig.ts`）；
  - 瞄準起點、鏡頭跟隨高度同距離（`src/data/camera.json`）：角色要佔畫面高度約 25–30%，唔好擋住前面敵人；
  - 長袍、披風、腰帶飄尾嘅 shader 長度參數。
- 驗收：正面、側面、背面三張截圖，頭身比要約 6–7，手腳唔可以穿出長袍，所有配件都要喺正確位置。

### 2. 每招專屬施法動作
- 用程式寫關鍵幀（`AnimationClip` + `QuaternionKeyframeTrack`，用 KayKit 骨骼名），每段都要有「預備 → 蓄力 → 出手 → 收招」四個階段，同埋重心轉移、手腕跟隨、法杖揮動弧線。
- 每招動作：
  - **普攻 3 段連招**（0.8 秒內再撳就接下一段，否則重頭）：
    - ① 右手法杖斜揮，杖頭射出；
    - ② 左手推掌；
    - ③ 轉身，雙手前推。
    - 每段出手時機唔同，杖頭或者掌心要對準發射點。
  - **火龍捲（火）**：法杖喺身前畫一個大圈，轉身半周，再向前戳出。
  - **冰刺（冰）**：單膝跪低，掌心拍地，冰由地面向前突出。
  - **雷龍（雷）**：法杖高舉指天，引雷落嚟；另一隻手指向目標，雷順住手指方向出。
  - **風刃／旋風（風）**：雙手喺胸前交叉，然後橫向大幅揮開，身體跟住扭轉。
  - **隕石（地）**：雙手由下向上托起，然後猛力向下壓，配下蹲。
  - **大招光柱**：浮空，雙臂張開仰天，最後合掌向下。要配合現有 `setUltFloat`。
- 上半身同下半身分層：跑緊、飛緊都可以施法。上半身播施法，下半身繼續跑或者飛；企定嘅時候用全身版本，下蹲、跪低先出得嚟。
- **出手幀要同技能實際發射時間對準**：可以按每招調整 `CAST_RELEASE_RATIO`，或者改成每招自己嘅時間表。但唔可以改傷害、冷卻同能量。
- `castKind` 擴充成每招一個 id，唔再共用。
- `?debug` 加 `window.__game.debugCastPoses()`：逐招播一次，回傳每招出手幀時，杖頭或掌心同發射點嘅距離（要 < 0.15 m）。

## 檔案分工
- 可以改：
  - `src/gameplay/player/**`、`src/gameplay/character/**`；
  - `src/data/player.json`、`src/data/camera.json`、`src/gameplay/camera/**`；
  - `src/skills/types.ts`（只改 `castKind`）；
  - `src/skills/SkillManager.ts`、`src/skills/BasicAttackSystem.ts`（只改觸發施法動作嘅呼叫同發射點）。
  - 可以新增檔案，例如 `src/gameplay/character/castClips/`。
- 唔准改：
  - `src/gameplay/boss/**`、`src/arena/**`、`src/audio/**`、`src/ui/**`（其他任務同時改緊）；
  - `src/vfx/lib/**`、`src/objects/lib/**`；
  - 對手模型 `mage_opponent.glb`。

## 驗收
- `npm.cmd run typecheck`、`npm.cmd run build` 通過。
- 中畫質 60 fps；`debugFirstUsePrograms()` 要 0；燈數唔變。
- `debugClipTest()` 穿透要 < 0.03 m，即係碰撞膠囊改高之後都唔可以穿牆。
- 報告寫喺 `assets-src/dev/agy/T13c_report.md`，內容要有：
  - 新比例數字，包括頭身比、身高、膠囊尺寸；
  - 每招動作描述同出手幀時間；
  - `debugCastPoses()` 嘅結果。
- 報告最後一行寫 `T13C-DONE`。
