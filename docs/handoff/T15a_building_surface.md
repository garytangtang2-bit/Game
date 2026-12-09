# T15a 建築石面細節（城牆、塔樓、城垛）

先讀 [_T10_common.md](_T10_common.md)、[docs/ARCHITECTURE.md](../ARCHITECTURE.md)、[docs/PROJECT_RULES.md](../PROJECT_RULES.md)。視覺標準係 00gamedevs（參考 `assets-src/vfx-ref`）。

## 量到嘅問題（2026-12-09 高畫質截圖）
- 遠睇塔樓 OK，但行近城牆（2–6 m）：每塊石磚係平面單色灰紫，冇石紋、冇灰縫明暗，磚與磚之間冇陰影線。
- 大塊平面牆身（例如城牆內側）係一大片模糊色斑，好似低解像度貼圖拉闊。
- 冇風化：石邊冇崩角高光、牆腳冇苔蘚同濕色、冇泥漬；所有磚一樣新。
- 牆腳同地面交界冇接觸陰影（AO），建築好似浮喺地上。

## 要做
1. 石磚表面：程序化石紋（多層噪聲）、逐塊色差（暖灰／冷灰／啡灰）、邊緣崩角高光同灰縫凹位暗線；近睇有細節，遠睇唔閃（mip／距離淡出）。
2. 風化：牆腳 0–1.2 m 漸變濕色同苔蘚（朝上面多啲）、垂直雨水漬、隨機裂紋。
3. 大平面牆身：用世界座標三向投影（triplanar）或者磚塊格紋，唔好再見到拉闊色斑。
4. 牆腳接觸 AO：shader 按離地高度壓暗底部約 0.6 m。
5. 破壞碎片（fractureShards／archParts）同完整牆用同一套石面，碎裂斷面要比外表淺色、粗糙。
6. `?debug` 加 `window.__game.debugBuildingSurface()`：回傳用咗嘅材質數、program 數、近距截圖位置建議。

## 檔案分工
- 可以改：`src/arena/destruction/DestructionMaterials.ts`、`StoneSurfacePatch.ts`、`CastleDecor.ts`、`arenaBuildings.ts`、`src/arena/ProceduralStoneTex.ts`、`src/arena/DistantCastleGeo.ts`；可以新增 `src/arena/destruction/` 入面嘅 shader 檔。`src/Game.ts` 只加 debug 接駁。
- 唔准改：`src/arena/ground/**`、`src/arena/PlazaSlabs.ts`（另一個任務改緊）、`src/gameplay/**`、`src/skills/**`、`src/vfx/lib/**`。

## 驗收
- typecheck、build 通過；中畫質 60 fps、高畫質唔低過而家；`debugFirstUsePrograms().newProgramCount` 要 0（新材質要預熱）；燈數唔變；破壞系統照常（打爛牆冇錯誤、碎片有新石面）。
- 報告寫喺 `assets-src/dev/agy/T15a_report.md`，最後一行寫 `T15A-DONE`。
