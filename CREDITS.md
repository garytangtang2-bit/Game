# 素材來源與授權（CREDITS）

本專案只使用可合法商用的素材。下表列出每項素材的來源、作者與授權；新增素材時必須同步更新本檔。

## 貼圖（Poly Haven，CC0 1.0）

由 `tools/assets/fetch-polyhaven.mjs` 下載原檔，`tools/assets/build-textures.mjs` 轉成 KTX2（`public/assets/tex/`）。

| 遊戲內名稱 | 素材 | 作者 | 用途 | 來源 |
| --- | --- | --- | --- | --- |
| plaster | White Plaster 02 | Rob Tuytel | 粉牆（上半） | https://polyhaven.com/a/white_plaster_02 |
| plasterWorn | Worn Mossy Plasterwall | Amal Kumar | 粉牆牆腳雨痕苔漬 | https://polyhaven.com/a/worn_mossy_plasterwall |
| bluestone | Granite Tile | Charlotte Baglioni | 青石板街、台階、壓頂石、門框 | https://polyhaven.com/a/granite_tile |
| stoneWall | Granite Wall | Dimitrios Savva | 條石駁岸、牆腳勒腳、石橋 | https://polyhaven.com/a/granite_wall |
| woodDark | Dark Wooden Planks | Amal Kumar | 柱、樑、門板 | https://polyhaven.com/a/dark_wooden_planks |
| woodWeathered | Weathered Planks | Dario Barresi、Dimitrios Savva | 舊木板、船身 | https://polyhaven.com/a/weathered_planks |
| bark | Bark Willow | Dario Barresi、Dimitrios Savva | 柳樹樹幹 | https://polyhaven.com/a/bark_willow |

授權：[CC0 1.0](https://polyhaven.com/license)（公眾領域，可商用，毋須標註；此處仍列出以示尊重）。

## 天空 HDRI（Poly Haven，CC0 1.0）

| 素材 | 作者 | 用途 | 來源 |
| --- | --- | --- | --- |
| Belfast Sunset (Pure Sky) | Greg Zaal、Dimitrios Savva、Jarod Guest | 背景天空（4k 烘焙為 `public/assets/sky/*_bg.jpg`），執行期再由同一張圖生成環境光 | https://polyhaven.com/a/belfast_sunset_puresky |

## 程式庫

| 名稱 | 授權 | 用途 |
| --- | --- | --- |
| three.js（含 examples：CSM、KTX2Loader、HDRLoader、Basis 轉碼器） | MIT（Basis Universal：Apache-2.0） | 3D 渲染 |
| @dimforge/rapier3d-compat | Apache-2.0 | 物理 |
| postprocessing | Zlib | 後處理 |
| n8ao（N8python） | ISC | 螢幕空間環境光遮蔽 |
| howler.js | MIT | 音效 |
| lil-gui | MIT | 除錯面板 |
| ktx2-encoder（開發工具） | MIT | 離線轉 KTX2 |
| sharp（開發工具） | Apache-2.0 | 離線影像處理 |

## 概念圖

`docs/concept/` 內的角色概念圖由使用者以 ChatGPT（OpenAI）生成；依 OpenAI 使用條款，輸出內容歸使用者所有。僅作設計參考，不直接放入遊戲。

## 程序化內容

場景建築與道具的幾何、以及部分貼圖（窗格、紙窗、瓦片細節等）由本專案程式碼生成，不使用外部素材；陸續加入時於此補充說明。
