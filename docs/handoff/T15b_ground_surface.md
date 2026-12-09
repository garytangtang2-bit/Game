# T15b 地面石板路同泥地細節

先讀 [_T10_common.md](_T10_common.md)、[docs/ARCHITECTURE.md](../ARCHITECTURE.md)、[docs/PROJECT_RULES.md](../PROJECT_RULES.md)。視覺標準係 00gamedevs（參考 `assets-src/vfx-ref`）。草地密度同花（T12c）已經做好，唔好改草同花。

## 量到嘅問題（2026-12-09 高畫質截圖）
- 石板路：每塊石係大塊扁平淺紫灰色，顏色一模一樣，冇石紋、冇磨損，石縫之間冇泥土同陰影，好似膠片。
- 石板路同草地交界一刀切，冇碎石、泥邊、散落小石過渡。
- 草地底下嘅泥地係一片平均黃綠色，冇泥色斑、冇腳印路徑、冇細石。
- 廣場石板（PlazaSlabs）都係同樣問題。

## 要做
1. 石板：逐塊色差（暖灰、冷灰、帶啡）、程序化石紋同細坑、邊緣磨圓高光、行得多嘅中間位磨亮少少；石縫填泥色同暗線，縫入面有零星小草（用現有草系統唔好加 draw call 太多）。
2. 交界過渡：路邊加泥邊帶、散落碎石（instanced，每格少量）、石板邊緣唔規則。
3. 泥地：草下面加泥色斑、細碎石點、低窪位深色；遠處淡出避免閃爍。
4. 廣場石板同石板路用同一套石面。
5. `?debug` 加 `window.__game.debugGroundSurface()`：回傳 draw calls、instance 數、program 數。

## 檔案分工
- 可以改：`src/arena/ground/**`（草同花嘅密度、外形唔好改）、`src/arena/PlazaSlabs.ts`；可以新增 `src/arena/ground/` 入面嘅檔。`src/Game.ts` 只加 debug 接駁。
- 唔准改：`src/arena/destruction/**`、`src/arena/ProceduralStoneTex.ts`（另一個任務改緊）、`src/gameplay/**`、`src/skills/**`、`src/vfx/lib/**`。

## 驗收
- typecheck、build 通過；中畫質 60 fps；draw calls 唔多過而家 +15；`debugFirstUsePrograms().newProgramCount` 要 0；燈數唔變；地形變形（隕石坑、裂地）照常顯示喺新地面上。
- 報告寫喺 `assets-src/dev/agy/T15b_report.md`，最後一行寫 `T15B-DONE`。
