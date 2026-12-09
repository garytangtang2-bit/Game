# A7 主角重新造型（Gary 2026-12-09 已批准四點）

你喺 `E:\CV\展示\Game`（three.js r187、TypeScript strict、Vite）工作。主角係 KayKit「Rogue」Q 版模型（`Rogue_Body`、`Rogue_Head_Hooded`、`Rogue_ArmLeft/Right`、`Rogue_LegLeft/Right`），再加程序生成部件：`charHoodTrim`、`charBodyAccessories`、`charArcaneFocus`、`shaderCloth`（披風）、`HeroRobeSkirt`（長袍下擺）、`charCastVfxRig`。相關檔案：`src/gameplay/character/*.ts`、`src/gameplay/player/MageAvatar.ts`。

## 問題（Gary：「正面睇嘅全部嘢都好醜」）
正面睇：成件衫得一隻紅，似紅色紙盒；長袍下擺係硬梯形筒，啡色靴喺下面突出；所有金邊有密密閃點（`chGoldSparkle`），似廉價閃粉，而且金邊太多太粗；肩甲四方；個頭係玩具大圓頭加皺眉玩具面。

## 要做（四點全部做）
1. **個頭**：兜帽內部成塊面喺深陰影入面（面部膚色同五官貼圖幾乎睇唔到，接近 `#0c0812` 嘅深色，帶少少紫），只見兩點細小發光眼（細小橢圓自發光網格，跟頭骨郁，會被 bloom 點亮，但唔好大到似車頭燈）。眼色跟目前元素：`MageAvatar.setHandElementColors(leftHex, rightHex)` 已經喺揀元素時被 `SkillManager` 呼叫，喺呢度順便更新眼色（用 uniform 或者材質 color 值，唔好換材質）。
2. **分色**：
   - 內袍（上身、袖、長袍下擺內層）改深靛藍（約 `#1f2440`）或者炭黑（約 `#1c1a20`），揀一個同深紅最夾嘅；
   - 外披風同兜帽保留深紅（比而家略深、偏酒紅）；
   - 腰帶、綁帶、手套、靴改皮革啡（約 `#4a3122`，有少少粗糙度差異）；
   - 金色只留領口、腰帶扣同披風邊各一條**幼**邊；其他金邊全部取消或者改同底色相近嘅暗色縫線；
   - **完全取消閃點**（`chGoldSparkle` 唔再用喺主角）。
3. **長袍**：前面中間開衩；分兩至三層布（例如內層靛藍長袍、外層深紅前襟片），下擺長到遮住對靴（企定時見唔到靴身，最多見鞋尖）；走路、跑、飛行時下擺要擺動（可以沿用 `HeroRobeSkirt` 嘅現有擺動，或者用 `ShaderCloth` 嘅方法），唔可以穿過大腿或者被腳踢穿出嚟太誇張。
4. **肩部**：去掉四方肩甲（如果係 `Rogue_Body` 網格一部分，就用頂點範圍隱藏／壓扁，或者用披肩完全蓋住），換成垂落嘅布披肩（短斗篷，蓋住膊頭到上臂一半，邊緣柔和下垂），輪廓變柔。

## 硬性限制
- **唔可以喺遊戲進行中觸發新 shader 編譯**：所有材質改動喺載入／預熱之前完成；`customProgramCacheKey` 要穩定並且更新版本號。
- 保留骨架、全部動畫、施法動作（`castClips/*`）、腳底貼地 IK、碰撞膠囊唔變。
- 唔可以改 `src/Game.ts`、`src/vfx/*`、Boss、場景（另一個任務做緊）。
- 唔可以下載任何新素材；全部用程序生成幾何同 shader。
- 唔可以用 `any`；關鍵邏輯寫中文註解。
- 每次寫入或者修改唔好超過 120 行，大改動拆開做。
- 唔好 git commit／push。

## 驗收（你要自己跑）
- `npx tsc --noEmit` 冇錯；`npm run build` 成功。
- 最後回覆列出：每點改咗邊個檔案、用咗咩顏色、長袍層數同長度、肩部做法、發光眼點樣跟元素變色。

完成後最後一行寫：A7-DONE
