# A6 技能特效融入場景光（Gary 2026-12-09 已批准）

你喺 `E:\CV\展示\Game`（three.js r187、TypeScript strict、Vite）工作。

## 問題
技能特效（`src/vfx/lib/standalone/*.js`，00gamedevs 特效庫，共 25 個特效、約 284 個 `ShaderMaterial`，全部 GLSL1 寫 `gl_FragColor`）同場景畫風唔一樣：
- 每個特效喺 fragment shader 寫死自己嘅光源，例如 `vec3 L = normalize(vec3(0.50, 0.82, 0.42));`（由右上照落）；場景夕陽（DirectionalLight，色 `#ffb454`，強度 3.5）指向太陽方向實測係 `(-0.68, 0.54, 0.49)`（由左邊照），即係特效同場景光源方向相反。
- 場景有 `FogExp2`（色 `#b892d4`，density 0.0017），420 個特效材質得 17 個有霧。
- 特效描邊用 `uColorInk`（近黑色），場景冇黑描邊，所以似貼紙。
- 煙同火嘅暗部（`uColorSmokeDark`、`uColorInk * 0.x` 等）死黑，場景陰影係紫色調。

## 要做：一個統一嘅「特效調色修補」，喺特效建立時套落每個材質
新檔 `src/vfx/VfxSceneGrade.ts`，由 `src/vfx/VfxManager.ts` 喺每個特效 handle **建立嗰刻**（`createFreshHandle` 或者等效位置，包括預熱時建立嘅 handle）呼叫，traverse 佢嘅物件樹，對每個 `ShaderMaterial` 做一次（用 `WeakSet` 防重複）：

1. **光源統一**：用正則將 fragment shader 入面寫死嘅 `normalize(vec3(<數字>, <數字>, <數字>))` 光向量（變數名通常係 `L`，例如 `vec3 L = normalize(vec3(...))`、`L = normalize(vec3(...))`）換成共用 uniform `uVfxSunDir`（世界空間、指向太陽）。只換光向量，唔好換其他 normalize(vec3) 常數（例如流向、軸向）——先列出全部命中位置再決定規則。
2. **暖色光**：lit 面輕微乘夕陽暖色（共用 uniform `uVfxSunTint`，例如 `mix(vec3(1.0), sunColor, 0.25)`），唔可以令特效整體變暗或者變啡。
3. **遠景霧**：喺 `main()` 最尾（`gl_FragColor` 最後一次賦值之後）加入：由 `gl_FragCoord.z` 同共用 uniform（near／far）還原線性深度，用同場景一樣嘅 `FogExp2` 公式計霧系數；
   - 普通混合：`gl_FragColor.rgb = mix(rgb, uVfxFogColor, fog)`；
   - 加法混合（`material.blending === AdditiveBlending`）：`gl_FragColor.rgb *= (1.0 - fog)`（加法唔可以混霧色，會發光）。
4. **描邊改深紫**：建立時將材質 uniform `uColorInk` 嘅值同場景陰影深紫（例如 `#2a1a3a`，按場景陰影實際顏色揀）`lerp` 大約 0.7；注意 `uColorInk` 可能係幾個材質共用嘅同一個 `Color` 物件，唔好重複 lerp（用 WeakSet 記住已處理嘅 Color）。
5. **暗部提起**：喺第 3 步之前，對最終顏色嘅暗部向環境紫色（共用 uniform `uVfxShadowTint`）提起：`rgb = mix(rgb, shadowTint, (1.0 - smoothstep(0.0, 0.35, luma)) * 0.45)` 呢類柔和公式；加法混合材質唔做。
6. 共用 uniform 全部係**同一個物件引用**，由 `VfxSceneGrade` 每幀（或者場景光／霧改變時，例如大招天色變化）更新數值；**唔准**喺遊戲進行中改 shader 字串或者觸發新編譯——修補一定要喺預熱之前已經套落。
7. 加 `window.__game.debugVfxGrade(on: boolean)`（只喺 `?debug` 模式），即時開關（用 uniform 強度 0／1，唔好重新編譯），方便前後對比截圖。

## 限制
- 只可以改 `src/vfx/VfxManager.ts`、新檔 `src/vfx/VfxSceneGrade.ts`、`src/Game.ts` 入面接駁 debug 同場景光／霧數值嘅幾行。**唔好改** `src/vfx/lib/standalone/*.js`。
- 唔好改主角、Boss、場景材質。
- 唔可以用 `any`；關鍵邏輯寫中文註解。
- 每次寫入或者修改唔好超過 120 行，大改動拆開做。
- 唔好 git commit／push。

## 驗收（你要自己跑）
- `npx tsc --noEmit` 冇錯；`npm run build` 成功。
- 最後回覆列出：光向量正則命中咗幾多個 shader、有冇漏網或者誤換（列出例外）、霧公式、新 uniform 名同預設值、Ink 同暗部用咗咩顏色。

完成後最後一行寫：A6-DONE
