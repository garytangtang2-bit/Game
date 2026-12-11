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

## 道具模型（Poly Haven，CC0 1.0）

由 `tools/assets/fetch-polyhaven.mjs` 下載 glTF 原檔，`tools/assets/build-models.mjs` 簡化面數、貼圖轉 KTX2、以 meshopt 壓縮成 GLB（`public/assets/models/`）。

| 遊戲內名稱 | 素材 | 作者 | 用途 | 來源 |
| --- | --- | --- | --- | --- |
| teaTable | Chinese Tea Table | Kirill Sannikov | 茶館門外茶桌 | https://polyhaven.com/a/chinese_tea_table |
| stool | Chinese Stool | Kirill Sannikov | 茶館矮凳 | https://polyhaven.com/a/chinese_stool |
| teaSet | Tea Set 01 | James Ray Cock、Rico Cilliers、Jurita Burger | 茶具 | https://polyhaven.com/a/tea_set_01 |
| armchair | Chinese Armchair | Kirill Sannikov | 店內太師椅 | https://polyhaven.com/a/chinese_armchair |
| cabinet | Chinese Cabinet | Kirill Sannikov | 店內櫃 | https://polyhaven.com/a/chinese_cabinet |
| commode | Chinese Commode | Kirill Sannikov | 店內斗櫃 | https://polyhaven.com/a/chinese_commode |
| consoleTable | Chinese Console Table | Kirill Sannikov | 店內條案 | https://polyhaven.com/a/chinese_console_table |
| screen | Chinese Screen Panels | Kirill Sannikov | 屏風 | https://polyhaven.com/a/chinese_screen_panels |
| vase1 | Ceramic Vase 01 | James Ray Cock | 陶瓶 | https://polyhaven.com/a/ceramic_vase_01 |
| vase2 | Ceramic Vase 02 | James Ray Cock | 陶瓶 | https://polyhaven.com/a/ceramic_vase_02 |
| vase3 | Ceramic Vase 03 | James Ray Cock | 陶瓶 | https://polyhaven.com/a/ceramic_vase_03 |
| vase4 | Ceramic Vase 04 | James Ray Cock | 陶瓶 | https://polyhaven.com/a/ceramic_vase_04 |
| vaseAntique | Antique Ceramic Vase 01 | James Ray Cock | 古瓷瓶 | https://polyhaven.com/a/antique_ceramic_vase_01 |
| pot | Ceramic Pot | Aron Łyczek | 陶罐（酒罈） | https://polyhaven.com/a/ceramic_pot |
| clayPot | Planter Pot Clay | Amal Kumar | 瓦盆 | https://polyhaven.com/a/planter_pot_clay |
| displayShelf | Wooden Display Shelves 01 | James Ray Cock | 貨架 | https://polyhaven.com/a/wooden_display_shelves_01 |
| stallTable | Small Wooden Table 01 | Ulan Cabanilla | 攤檔木桌 | https://polyhaven.com/a/small_wooden_table_01 |
| basket1 | Wicker Basket 01 | Kuutti Siitonen | 竹籃 | https://polyhaven.com/a/wicker_basket_01 |
| basket2 | Wicker Basket 02 | Kuutti Siitonen | 竹籃 | https://polyhaven.com/a/wicker_basket_02 |
| crate1 | Wooden Crate 01 | James Ray Cock | 木箱 | https://polyhaven.com/a/wooden_crate_01 |
| crate2 | Wooden Crate 02 | James Ray Cock、Jurita Burger | 木箱 | https://polyhaven.com/a/wooden_crate_02 |
| pear | Pears Asian 01 | Amal Kumar | 雪梨 | https://polyhaven.com/a/food_pears_asian_01 |
| lychee | Food Lychee 01 | Oliver Harries | 荔枝 | https://polyhaven.com/a/food_lychee_01 |
| pomegranate | Food Pomegranate 01 | Oliver Harries | 石榴 | https://polyhaven.com/a/food_pomegranate_01 |
| sweetPotato | Sweet Potato | Jan Martens | 番薯 | https://polyhaven.com/a/sweet_potato |
| onion | Yellow Onion | Kuutti Siitonen | 洋蔥（菜檔） | https://polyhaven.com/a/yellow_onion |
| bowl | Wooden Bowl 02 | Kuutti Siitonen | 木碗 | https://polyhaven.com/a/wooden_bowl_02 |
| bucket1 | Wooden Bucket 01 | James Ray Cock | 木桶 | https://polyhaven.com/a/wooden_bucket_01 |
| bucket2 | Wooden Bucket 02 | James Ray Cock | 木桶 | https://polyhaven.com/a/wooden_bucket_02 |
| broom | Wooden Broom | Balen | 掃帚 | https://polyhaven.com/a/wooden_broom |
| ladder | Wooden Ladder | Miroslav Turura | 木梯 | https://polyhaven.com/a/wooden_ladder |
| stoolWood | Wooden Stool 02 | Kuutti Siitonen | 木凳 | https://polyhaven.com/a/wooden_stool_02 |
| fern | Fern 02 | Rob Tuytel、Rico Cilliers | 牆腳蕨叢（取原檔四叢之一） | https://polyhaven.com/a/fern_02 |
| fernSmall | Fern 02 | Rob Tuytel、Rico Cilliers | 盆栽蕨（取原檔四叢之一） | https://polyhaven.com/a/fern_02 |

授權：[CC0 1.0](https://polyhaven.com/license)（公眾領域，可商用，毋須標註；此處仍列出以示尊重）。

## 字型（SIL Open Font License 1.1）

只在離線烘焙招牌、對聯、布旗貼圖時使用（`tools/assets/build-signs.mjs`），字型檔本身不隨遊戲發佈；遊戲內只有烘焙後的貼圖。OFL 允許商用，烘焙出的圖像不受字型授權限制。

| 字型 | 版權 | 用途 | 來源 |
| --- | --- | --- | --- |
| LXGW WenKai TC（霞鶩文楷 TC）Bold | Copyright 2024 The LXGW WenKai Project Authors | 匾額、豎招、對聯、福字 | https://github.com/google/fonts/tree/main/ofl/lxgwwenkaitc |
| Ma Shan Zheng（馬善政楷書）Regular | Copyright 2018 The Ma Shan Zheng Project Authors | 酒旗、茶幌、米幌的大字 | https://github.com/google/fonts/tree/main/ofl/mashanzheng |

授權全文：[SIL OFL 1.1](https://openfontlicense.org)（`npm run assets:fetch` 會一併下載到 `assets-src/fonts/*/OFL.txt`）。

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
| glTF Transform（開發工具） | MIT | 離線處理道具模型 |
| meshoptimizer | MIT | 模型簡化與壓縮（執行期解碼器隨 three.js 附帶） |
| sharp（開發工具） | Apache-2.0 | 離線影像處理 |
| @napi-rs/canvas（開發工具） | MIT | 離線繪製招牌與布料貼圖 |
| Blender（bpy 5.3.0，PyPI；開發工具） | GPL-3.0-or-later | 無頭模式建高模、烘焙法線／AO／底色／粗糙度。GPL 只約束 Blender 程式本身，用它產出的模型與貼圖不受其授權限制；遊戲不包含任何 Blender 程式碼 |
| NumPy、SciPy、Shapely、Pillow（開發工具） | BSD-3-Clause、BSD-3-Clause、BSD-3-Clause、MIT-CMU | 離線產生輪廓、浮雕高度圖 |

## 主角：人體底模、骨架與動畫（CC0 1.0）

由 `tools/blender/hero.py` 讀取原始資料（不隨 repo 散布，放在 `assets-src/` 或本機另一路徑），變形、加骨架、轉接動畫後輸出 `public/assets/models/hero.glb`。

| 素材 | 作者 | 用途 | 授權 | 來源 |
| --- | --- | --- | --- | --- |
| MakeHuman／MPFB2 資料檔（`src/mpfb/data`：base.obj 基礎網格、targets 變形目標、rigs 骨架與權重、textures 內的 UV 遮罩） | MakeHuman Community | 主角身體、臉形變形、骨架、蒙皮權重、睫毛／眼球輔助網格位置、唇／眼瞼等 UV 遮罩 | CC0 1.0（MPFB2 `LICENSE.md` 第 C 節：資料資產以 CC0 釋出；權重檔頭亦標 `"license": "CC0"`） | https://github.com/makehumancommunity/mpfb2 |
| Universal Animation Library（`UAL1_Standard.glb`） | Quaternius | 主角待機、走、跑、翻滾、劍擊、受擊、跳躍等動畫（轉接到 MakeHuman 骨架） | CC0 1.0（隨附 `License.txt`） | https://quaternius.com |

注意：MPFB2 的**程式碼**是 GPL-3.0，本專案沒有 import 或複製其任何程式碼；只以自己寫的讀取器（`tools/blender/mhdata.py`）讀取上列 CC0 資料檔。

## 角色模型與動畫（KayKit Adventurers，CC0 1.0）

2026-12-08 經 Gary 批准下載原檔到 `assets-src/kaykit/`（不提交），處理後放 `public/assets/models/`。

| 遊戲內名稱 | 素材 | 作者 | 用途 | 來源 |
| --- | --- | --- | --- | --- |
| 主角法師 | KayKit Character Pack: Adventurers 1.0 — Mage.glb、mage_texture.png（含 76 段動畫） | Kay Lousberg | 玩家角色 | https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0 |
| 對手 | 同上 — Rogue_Hooded.glb、rogue_texture.png | Kay Lousberg | AI 對手 | 同上 |

授權：[CC0 1.0](http://creativecommons.org/publicdomain/zero/1.0/)（可商用，毋須標註；此處仍列出作者以示尊重，www.kaylousberg.com）。

## 概念圖

`docs/concept/` 內的角色概念圖由使用者以 ChatGPT（OpenAI）生成；依 OpenAI 使用條款，輸出內容歸使用者所有。僅作設計參考，不直接放入遊戲。

## 程序化內容

場景建築與道具的幾何、以及部分貼圖（窗格、紙窗、瓦片細節等）由本專案程式碼生成，不使用外部素材；陸續加入時於此補充說明。

- 雕花木構件模型（`public/assets/models/corbel.glb` 牛腿、`queti.glb` 雀替）：`tools/blender/ornaments.py` 以程序生成輪廓與卷草紋浮雕（`tools/blender/carving.py`），在 Blender 中建高模（約 30–55 萬面），烘焙到 200–260 三角形的低模；木紋、積塵、磨損由程序材質產生，不使用外部素材。
- 青石板路面（`public/assets/tex/paving_*.ktx2`）：`tools/assets/build-paving.mjs` 以程序生成錯縫石板、接縫苔蘚與積水，石材顆粒取自上列 Poly Haven `granite_tile`（CC0）單塊石板內部。
- 招牌與布料圖集（`public/assets/tex/signs_*.ktx2`、`cloth_albedo.ktx2`）：`tools/assets/build-signs.mjs` 依 `src/data/signage.json` 以程序生成木紋、漆面龜裂、金箔剝落、石材、布紋、藍印花布等質感，文字以上列 OFL 字型書寫。店號、對聯均為虛構或傳統吉祥語，不指涉任何真實商號。
- T1 魔法格鬥原型（浮空島競技場、遠景浮空島、建築位置佔位、程序化夕陽天空、雙層 FBM 雲海、Q 版兜帽法師佔位模型）：全由 `src/arena/*` 與 `src/gameplay/player/MageAvatar.ts` 以程序幾何與 GLSL Shader 即時生成，不使用外部素材。

## 00GameDevs 特效（MIT）

- 來源：https://00gamedevs.com（Copyright (c) 2026 00GameDevs (@00vchannel)，MIT License；依賴 three.js，MIT）。2026-12-08 經使用者批准下載，每個檔案均以官方目錄的 SHA-256 核對。
- `src/vfx/lib/legacyRuntime.js`：由 58 個特效檔逐字相同的共用 runtime 抽出，內容未改；`src/vfx/lib/presets/*.js` 為各特效的設定部分，改為 import 共用 runtime。
- `src/vfx/lib/standalone/*.js`：獨立 runtime 的特效，原檔照搬。
- 每個檔案頂部保留原授權文字。完整原始檔（141 個，含物件與 shader）只作開發參考，存於 `assets-src/vfx-ref/`，不隨遊戲發佈。
- `src/objects/lib/*.js`（angular-rock、flower-clump、grass-clump、round-tree、wooden-barrel、wooden-crate、wooden-fence）：00GameDevs 物件原檔照搬（MIT），用於主浮島道具。

## 音效錄音（CC0 1.0）

由本機 CC0 音效庫（sound-effects skill 附帶，每個 Freesound 音效已逐個核實頁面標示 CC0；Kenney 各包 License.txt 標明 CC0）複製到 `public/assets/sfx/`，疊喺程序合成音效上面（`src/audio/SampleLayer.ts`）。原檔已切走頭尾靜音、峰值標準化到 −3 dBFS、轉 OGG Vorbis。

| 遊戲內檔名 | 原素材 | 作者 | 用途 | 來源 |
| --- | --- | --- | --- | --- |
| whoosh_short.ogg | Freesound 393811 | deleted_user_6479820 | 普攻齊射、雷出手破風 | https://freesound.org/people/deleted_user_6479820/sounds/393811/ |
| whoosh_chop.ogg | fast simple chop 5 | dave.des | 右鍵能量刃／風刃 | https://freesound.org/people/dave.des/sounds/127197/ |
| whoosh_quick.ogg | quick woosh | florianreichelt | 火出手、Boss 橫掃 | https://freesound.org/people/florianreichelt/sounds/683101/ |
| whoosh_mid.ogg | Freesound 810485 | CVLTIV8R | 冰／風出手 | https://freesound.org/people/CVLTIV8R/sounds/810485/ |
| hit_cinematic.ogg | cinematic impact | deleted_user_3277771 | 隕石／大招巨劍落地 | https://freesound.org/people/deleted_user_3277771/sounds/177242/ |
| hit_dramatic.ogg | dramatic hit | qubodup | 雷劈 | https://freesound.org/people/qubodup/sounds/222517/ |
| hit_bay.ogg | micheal bay hit | Kinoton | 大招終結、Boss 倒下 | https://freesound.org/people/Kinoton/sounds/347561/ |
| riser_long.ogg | scary hits risers 001 | Xinematix | 大招放招蓄勢 | https://freesound.org/people/Xinematix/sounds/396161/ |
| riser_short.ogg | riser sound effect short | syntheffects | 天降攻擊落地前升調 | https://freesound.org/people/syntheffects/sounds/685256/ |
| hit_punch0.ogg、hit_punch1.ogg | Impact Sounds：impactPunch_heavy_000／001 | Kenney | 技能命中、Boss 受擊、主角受傷 | https://kenney.nl/assets/impact-sounds |
| hit_soft0.ogg | Impact Sounds：impactSoft_heavy_000 | Kenney | 普攻命中、擲石落地、建築破壞 | https://kenney.nl/assets/impact-sounds |
| boom_low0.ogg、boom_low1.ogg | Sci-fi Sounds：lowFrequency_explosion_000／001 | Kenney | 爆炸、雷、Boss 砸地、崩塌低頻 | https://kenney.nl/assets/sci-fi-sounds |