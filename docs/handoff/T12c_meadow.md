# T12c 草地密度、花、地面層次

先讀 [_T10_common.md](_T10_common.md)（標準、共同規則、效能、預熱、燈數）。

## 量到嘅問題（2026-12-09，高畫質）
- 草太疏：大片平坦黃綠色地面，只有零星一叢叢草，好似禿咗；同參考庫 painterly-grass／`objects/plants/grass-clump` 嘅濃密效果差好遠。
- 前景嘅粉紅花太大（每朵約半個角色咁大）、花瓣係平面紙片，冇深淺、冇花心細節。
- 地面本身冇層次：冇深淺色塊、冇三葉草／苔蘚斑、冇草根陰影。

## 要做
1. 草地覆蓋：參考 `objects/plants/grass-clump`、現有 `PainterlyGrassField.ts`。
   - 有草嘅地方要密到睇唔到大片光地（石板路、建築底、打窿位除外）；高低、深淺要有變化，近地暗、尖端亮帶暖色。
   - 草要繼續跟風擺、跟角色推開（保留現有互動）。
   - 用實例化同按距離淡出控制成本；中畫質 draw calls < 400，高畫質 < 800。
2. 花：參考 `objects/plants/flower-clump`。
   - 尺寸改返正常（約 10–20 cm），一叢叢出現；多幾種顏色（白、淡紫、黃、粉），每朵花瓣有漸變、花心、少少透光。
3. 地面層次（`GroundSurfaceTint.ts`）：大尺度深淺色斑、三葉草／苔蘚斑塊、草叢底部陰影，唔好均一。

## 檔案分工
- 可以改：`src/arena/ground/` 入面嘅檔案（`FlagstoneFloor.ts`、`ChippedSlabGeo.ts` 除外）。
- 唔准改：`src/audio/**`、`src/gameplay/boss/**`（另外兩個任務同時改緊）。

## 驗收
- `npm.cmd run typecheck`、`npm.cmd run build` 通過。
- `debugGroundReport()`：地面顏色同之前接近（而家 #806c2f），草最高唔超過 0.6 m。
- 中畫質 draw calls < 400、JS 記憶體唔超過 260 MB；`debugFirstUsePrograms()` 要 0。
- 報告寫喺 `assets-src/dev/agy/T12c_report.md`：參考咗邊個檔、草數量、draw calls；最後一行寫 `T12C-DONE`。
