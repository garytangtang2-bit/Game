# B1 主角光暗：長袍背後橙色光邊太搶、塊面得一個平色

你喺 `E:\CV\展示\Game`（three.js r187、TypeScript strict、Vite）工作。只改主角材質相關檔案，唔好郁其他系統。

## 問題（Gary 2026-12-09）
1. 第三人稱鏡頭喺主角背後，成個長袍／披風輪廓有一圈好搶眼嘅橙色光邊，似貼咗發光膠紙。
2. 主角每一塊（面、長袍、袖、兜帽）都係一個平色，冇層次，同場景嘅柔和漸變光暗唔夾。

## 已知事實（自己再讀程式碼確認）
- `src/gameplay/character/CharacterMaterials.ts`：角色風格 `rimHex '#ffaa62'`、`rimStrength 0.34`、`rimPower 3.1`；`CHARACTER_SUN_DIR = (-0.541, 0.250, -0.803)`。
- `src/gameplay/character/KayKitRig.ts` `attachCharacterFillAndRim()`：Fresnel 輪廓光直接加落 `totalEmissiveRadiance`，**冇方向性**，所以背光時成個輪廓都發光。
- 場景 DirectionalLight（夕陽，顏色 `#ffb454`、強度 3.5）指向太陽嘅方向實測係 `(-0.68, 0.54, 0.49)`，同 `CHARACTER_SUN_DIR` 唔一致。先查清楚邊個先啱、點解唔同，然後統一用場景太陽方向（可以由 Game／Level 傳入，或者共用一個常數）。
- 披風／長袍布料：`src/gameplay/character/ShaderCloth.ts`、`CapeTexture.ts`。

## 要做
1. **輪廓光要有方向**：只喺向住太陽嗰邊嘅輪廓出現（例如乘 `smoothstep` 咗嘅 `dot(N, sunDir)`，再乘少少背光項），強度上限大約而家嘅 40%；由背後望，光邊只可以係一條幼線，唔可以成圈發光。
2. **面部層次**：兜帽陰影令額頭／眼位置偏暗；臉頰微暖色；下巴、頸位接觸陰影（AO 感）。要柔和漸變，唔好硬色塊。
3. **長袍、袖、兜帽層次**：由上至下輕微變暗（下擺最暗），加低頻布紋褶皺明暗（噪聲即可），金邊保持清楚。
4. 全部用現有 `onBeforeCompile` 修補或者 uniform，**唔可以喺遊戲進行中觸發新 shader 編譯**：材質改動要喺載入／預熱之前完成；`customProgramCacheKey` 要穩定。
5. 唔可以加新貼圖下載；唔可以用 `any`；關鍵邏輯寫中文註解。

## 驗收（你要自己跑）
- `npx tsc --noEmit` 冇錯。
- `npm run build` 成功。
- 喺最後回覆列出：改咗邊啲檔案、每個改動做咩、新嘅輪廓光參數、太陽方向用咗邊個值同點解。

## 唔好做
- 唔好 git commit／push。
- 唔好改 Boss、場景、特效、UI。
- 每次寫入或者修改唔好超過 120 行，大改動拆開做。

完成後最後一行寫：B1-DONE
