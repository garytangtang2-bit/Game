# 程式架構地圖

本檔由各檔案開頭註解自動生成（`src/vfx/lib/**`、`src/objects/lib/**` 係第三方原始碼，唔列細項）。

## `src/`

| 檔案 | 說明 |
|---|---|
| `Game.ts` |  |
| `main.ts` | 進入點： 1. 安裝全域 shader chunk（霧）—— 必須在任何材質編譯前 2. 初始化 Rapier（WASM） 3. 建立遊戲、建置場景、預編譯 shader 4. 顯示開始按鈕；?bench 則直接進入基準測試 |

## `src/arena/`

| 檔案 | 說明 |
|---|---|
| `ArenaLevel.ts` | 各類地形印記於 debugCrater 省略半徑／深度時之預設規格 |
| `ArenaTerrain.ts` | T2 建築位置預留規格（塔／城牆） |
| `CloudSea.ts` | 3D 柔化夕陽雲海與積雲系統（低畫質 5 draw calls；中／高畫質 8 draw calls，只增 3 個柔化層）： 1) 3D 實體翻湧雲海波枕叢集＋蓬鬆半透明外殼（噪聲邊緣侵蝕＋五階細碎夕陽色盤＋粉金輪廓光） 2) 3D 實體雲海深底層（極座標起伏雲浪＋片元斜率微雕＋近中遠三層大氣融入） 3) 3D 實體積 |
| `debugGui.ts` | 建立 ?debug 專用的 lil-gui 調參面板： 包含移動參數、光線、霧、bloom、雲海顏色，以及「匯出 JSON」按鈕。 |
| `DistantCastleGeo.ts` | 5 種差異化遠景古堡配置，避免相鄰浮空島重複剪影 |
| `DistantIslands.ts` | 供 ArenaLevel 同步切換遠景浮空島、松樹與瀑布畫質（低畫質隱藏最遠層並減少樹與瀑布實例） |
| `islandGeo.ts` | 主浮空島基準半徑（直徑約 72 m，令邊緣懸崖與下方雲海自然入鏡） |
| `IslandProps.ts` | 彈坑內木箱／木桶／柵欄碎裂為物理木片之回呼 |
| `PlazaSlabs.ts` | 3 種不規則石板尺寸型態（0.35–0.60 m，混合錯落取代整齊大瓷磚） |
| `ProceduralStoneTex.ts` | 程序化生成古堡與廣場共用石材貼圖（Albedo + Normal + Roughness）： 含石粒粗糙紋理、四邊倒角磨損高光與微裂紋，無需任何外部下載素材。 |
| `SunsetSky.ts` | 程序化夕陽天空球： 地平線金黃 → 粉橙 → 淡紫 → 藍紫天頂，配柔和太陽圓盤與暖粉金散射。 |
| `tuning.ts` | 競技場與移動調參預設值（?debug 面板即時修改並可匯出 JSON）。 |

## `src/arena/destruction/`

| 檔案 | 說明 |
|---|---|
| `ArchGeometries.ts` | 00GameDevs assembleObject 風格：單一子件烘焙頂點色調（RGB，預設約 0.88–1.08） |
| `ArchPartManager.ts` | 0 = 靜止，1 = 獨立動態剛體（含掉落尖頂），2 = 已碎裂回收，3 = 隨倒塌整段傾斜中 |
| `arenaBuildings.ts` | 建築排除半徑（供草叢與環境道具避讓用） |
| `CastleDecor.ts` | 0 = 掛於建築上，1 = 失支撐自由落體，2 = 已淡出隱藏 |
| `DebrisParticles.ts` | 碎石落地高度：主島用地形函數（石板路加石板厚度），衛星島用島頂高度， 島外回傳 null（碎石直接跌落雲海）。 |
| `DestructionMaterials.ts` | 開啟法線／粗糙度貼圖 mipmap 與三線性過濾，徹底消除磚面高光走樣白色細閃點 |
| `DestructionSystem.ts` | 0 = 靜止，1 = 獨立動態整磚，2 = 已碎裂或淡出回收，3 = 隨倒塌整段傾斜中 |
| `FractureShardPool.ts` | 預切割 Voronoi 凸碎片物件池與 InstancedMesh 渲染管理： - 共 14 個 InstancedMesh（10 款石塊＋2 款石板藍屋頂＋2 款橡木板），遊戲中零 new 幾何／材質 - 大塊碎片使用 Rapier convexHull 凸包碰撞體，細小碎片自動退回簡化 cuboid 以確保 M1  |
| `generators.ts` | 固定種子 RNG，確保每次生成建築外觀一致 |
| `generatorsExtra.ts` | 城牆生成器（含半圓石拱城門、雙扇重型木門、齒狀雉堞、扶壁、基石與轉角石）： 局部座標：沿 X 軸延伸長度 length，厚度為 Z 軸。 |
| `GroundCracks.ts` | 建立 00GameDevs golden-chain-rain.js 風格分岔地裂幾何（8 條鋸齒主裂紋＋兩級側枝分岔）： UV.x ∈ [-1, 1] 代表裂縫寬度橫向位置，UV.y ∈ [0, 1] 代表由中心往外延伸進度。 |
| `StoneSurfacePatch.ts` | 依仰角／方位角（度；0° = +Z、90° = +X）計算方向，公式同 render/Atmosphere.ts |
| `types.ts` | 磚塊材質種類：灰紫主磚、帶青苔石磚、深色壓頂／雉堞磚（每種一個 InstancedMesh） |
| `VoronoiFracture.ts` | 單款預切割凸碎片變體資料（幾何與 Rapier 凸包皆以碎片質心為原點） |

## `src/arena/distant/`

| 檔案 | 說明 |
|---|---|
| `CastlePartsGeo.ts` | 遠景城堡風格化色板（呼應概念圖：暖灰紫砌石、深青藍尖頂、鮮紅金徽旗幟、暖金拱窗） |
| `DistantDetailMaterial.ts` | 遠景組裝物件的 6 種材質分層（每材質分層合併為單一 draw call，承襲 assembleObject） |
| `DistantFoliage.ts` | 單棵遠景松樹放置規格（綁定所屬浮空島浮沉參數，零漂移脫離） |
| `DistantIslandLayout.ts` | 相對於主島中心的世界偏移（公尺） |
| `FloatingIslandGeo.ts` | 島頂水平半徑（公尺） |
| `ObjectAssembler.ts` | 承襲 stone-arch.js 與 angular-rock.js 的 assembleObject + createGeometryTools： - 以大量細部零件（倒角石塊、拱券楔石、稜角岩塊、曲線垂根、尖塔、雉堞、星徽）拼砌遠景島與古堡 - 每個零件自動賦予獨立明暗 tone 寫入頂點色，消除平面單調感 - 最 |

## `src/arena/ground/`

| 檔案 | 說明 |
|---|---|
| `ArenaGround.ts` | 00GameDevs 標準競技場地面： - 重刷主島頂面綠草地底色與石路泥土過渡（applyGroundBaseTint，0 額外 draw call） - 自然彎曲缺角倒角石板、路緣殘石與石縫青苔（FlagstoneFloor，6 draw calls） - 手繪風拂草地英雄叢（PainterlyGrassField |
| `ChippedSlabGeo.ts` | 建立帶不規則缺角與 45° 上緣倒角的古堡石板幾何（每塊 32 三角形）： - 將四角做非對稱斜切（其中兩角明顯崩缺內縮），配合每塊隨機 90°/180°/270° 旋轉與微傾斜， 消除整齊矩形磚塊感，呈現目標圖中古堡殘道的磨損石板輪廓。 - 頂點色寫入倒角磨白邊緣與石側底部 AO，配合 applyStandardSt |
| `FlagstoneFloor.ts` | 破裂地磚轉為物理碎塊的回呼（由 DestructionSystem 承接，重用既有 Voronoi 碎片池，零額外 draw call） |
| `GroundDebugReport.ts` | 驗收基準機位（玩家 (-14, 3, 8)、yaw 2.4、pitch -0.1）地面取樣 |
| `GroundDetailsField.ts` | 每個細節實例於 Float32Array 之步幅：[x, z, yOffset, sx, sy, sz, yaw] |
| `GroundDetailsGeo.ts` | 單簇花叢模型局部最高高度（公尺），配合實例縮放確保全場花叢 ≤ 0.40 m |
| `GroundMeadowField.ts` | 每個草叢實例在 Float32Array 中的步幅：[x, z, sx, sy, sz, yaw] |
| `GroundMeadowGeo.ts` | 單簇草叢模型局部最高高度（公尺），供實例縮放與 debugGroundReport 精確換算實際世界高度 |
| `GroundPathField.ts` | 單條彎曲石路控制點（x, z, 半寬） |
| `GroundSurfaceTint.ts` | 重刷主浮空島頂面（islandTop）頂點色： - 不修改 src/arena/terrain/** 與材質檔，零額外 draw call，完全保留彈坑變形與熔岩餘熱著色器 - 草地底色改為有自然色斑變化的深淺綠＋微暖黃綠（消除原本偏泥啡 #6b4816 的問題） - 石路改對齊 curvedStonePathFact |
| `painterlyGrass.d.ts` |  |
| `PainterlyGrassField.ts` | 擺放類型：石板路緣、建築牆腳、浮島外緣 |

## `src/arena/setpieces/`

| 檔案 | 說明 |
|---|---|
| `AqueductWaterShader.ts` | 石拱水道橋面流水著色器（與瀑布水簾同一套 Cel 水色寫法，參考 WaterfallCurtainShader 嘅條紋 + styleStep）： - uv.x = 沿水道前進距離（米，0 = 島側源頭）；uv.y = 橫跨水道 0..1（1 = 側槽溢流嗰邊） - aChan.x = 距斷口出水口（米）；aChan. |
| `ArenaSetpieces.ts` | T10c 場景佈置總管：整合多拱石橋／水道、彎曲水簾瀑布群與環島淡霧。 - 自動隱藏 DistantIslands 舊版平面瀑布（distantWaterfalls），避免重疊並節省 1 Draw Call； - 提供開局 prewarm() 預熱全部著色器與實例緩衝（跟隨 DestructionSystem 做法）。 |
| `BridgeAssembler.ts` | 參考 assets-src/vfx-ref/objects/building/stone-arch.js 的 assembleObject + createGeometryTools： - 以多部件（倒角石塊、擠出楔石拱圈、曲線石肋、稜角碎石）精細拼砌石拱橋與水道 - 每件零件寫入獨立確定性色調 tone 到頂點色，並 |
| `BridgeConfig.ts` | 主島懸崖起點方位角（rad） |
| `BridgeDeckBuilder.ts` | 側槽溢流缺口所在側（與橋側細瀑布嚴格對齊，杜絕穿牆流落） |
| `BridgeParts.ts` | 與 T10a 一致之暖灰淡紫石色板＋青苔＋紅金古堡旗色 |
| `EdgeMist.ts` | 建立 2 層貼合 islandEdgeRadius(angle) 輪廓之環島霧帶幾何體（貼合雲海面 y <= -8.4，不遮擋拱洞與 8–12 m 瀑布） |
| `EdgeMistShaders.ts` | 島邊淡霧著色器（沿主島懸崖外緣貼合雲海緩慢流動，絕不遮擋玩家視線）： - 參考 assets-src/vfx-ref/effects/smoke/ground-fog.js（貼地薄霧流動與受光） - 參考 assets-src/vfx-ref/effects/smoke/interactive-ground-fog.j |
| `StoneBridge.ts` | 場景佈置石拱橋／水道系統（承襲 stone-arch.js assembleObject，合併後僅 4 個 Draw Calls）： - stone / mossTrim / banner 共 3 個合併靜態網格，套用與 T10a 一致之石材 onBeforeCompile - 1 個合併橋面流動水道網格（Shader |
| `types.ts` | 單一場景佈置檢視鏡頭點位（供 window.__game.debugSetpieces() 巡覽用） |
| `Waterfall.ts` | 浮空島瀑布系統（共 2 個 Draw Calls，零每幀配置）： 1) 彎曲帶狀半透明水簾（InstancedMesh，forceSinglePass）：多層快速細流紋、藍白漸變透崖、破碎水絲； 2) 頂部細長翻白浪花冠 + 底部翻捲水霧（InstancedMesh）：不透明 discard 實體飛沫與水霧。 |
| `WaterfallCurtainShader.ts` | 瀑布水簾著色器（Shader 驅動、3 階 Cel 光照、邊緣與底部 discard 侵蝕）： - 參考 assets-src/vfx-ref/effects/area/meteor-strike.js（fireRibbonFrag / machConeFrag 條紋與 discard 侵蝕） - 參考 assets- |
| `WaterfallData.ts` | 主浮空島 5 條崖邊瀑布（精準設於各建築與拱橋之間的乾淨崖唇，從島中心 (0, 1, 0) 望北／西北／東可見多條）： 參考島內草坡高度使起點貼齊島頂崖唇（y ≈ +0.35..+0.85 m），雲海以上清晰可見長度達 9–12 m。 |
| `WaterfallGeo.ts` | 建立彎曲帶狀瀑布水簾幾何體（單位寬 1、單位落差 1，頂部在 y = 0、底部在 y = -1）： - 頂端 0..0.14 段貼崖頂微向內延伸再平滑拋物線翻越崖唇（+Z 外拋） - 中段沿崖面略向前拱起形成立體水柱弧度（X 軸中間鼓起、兩側後收） - 底部隨霧化散開輕微擴寬 28%，使視覺上由實聚水簾自然過渡為飛濺水 |
| `WaterfallSprayShader.ts` | 瀑布頂部水唇小水花與底部翻捲水霧著色器（皆採不透明 depthWrite = true + noise discard）： - 參考 assets-src/vfx-ref/effects/area/meteor-strike.js（toonCloudVert / toonCloudFrag 實體煙球） - 參考 ass |

## `src/arena/sky/`

| 檔案 | 說明 |
|---|---|
| `CloudClusterData.ts` | 單顆 3D 實體雲球實例參數（全數為開局靜態種子，絕不隨移動位置重算） |
| `CloudClusters.ts` | 積雲瓣體按距離分級細分：近景 detail 2/3，遠地平線 detail 1（80 三角形，省 75%） |
| `CloudGeometry.ts` | 參考 assets-src/vfx-ref/effects/area/meteor-strike.js 的 weldVertices： 將二十面體細分球共用頂點焊接，確保頂點位移連續無裂縫並產生平滑球面法線。 |
| `CloudIslandMist.ts` | 建立合併多層近島薄霧環幾何（單一 draw call，貼合主島懸崖外緣並於瀑布／石橋扇區下壓） |
| `CloudSeaSurface.ts` | 雲海波枕按距離分級細分：近景 detail 2（92 頂點），遠海與低畫質 detail 1（42 頂點） |
| `CloudShaders.ts` | 3D 實體體積雲共用 GLSL 著色器： - 頂點位移與不透明侵蝕法承襲 meteor-strike.js（toonCloudVert / toonCloudFrag） - 切線差分重算法線與防過曝壓縮承襲 billowing-airburst.js（billow / volumeVertex / volumeFrag |
| `CloudSoftShaders.ts` | 雲海與積雲半透明蓬鬆外殼（Soft Halo Shell）及近島薄霧（Island Mist）著色器： - 外殼參考 billowing-airburst.js 的柔邊光暈與 smoke-column.js 的 Fresnel 邊緣散開 - 近島薄霧參考 ground-fog.js / interactive-grou |
| `ShaderCheck.ts` | ?debug 專用著色器編譯檢查： 競技場首次繪製後呼叫 renderer.compile(scene, camera)，再逐一讀取 renderer.info.programs 之 diagnostics（需 renderer.debug.checkShaderErrors = true），以 console.err |

## `src/arena/terrain/`

| 檔案 | 說明 |
|---|---|
| `CraterEjecta.ts` | 固定種子 LCG 單步推進（無閉包配置，確保同落點產生穩定可重現佈局） |
| `DeformableTerrainMaterial.ts` | 結合原始地形法線與變形場中央有限差分梯度，令坑壁受光與陰影立體可讀 |
| `TerrainDeformer.ts` | 浮空島持久物理地形變形總管（T9h）： - 持有 224×224 高度偏移場與 GPU 雙 DataTexture（變形＋6 秒餘熱冷卻）； - 註冊全域 sampleIslandHeight 偏移取樣器，令角色、AI、道具與瞄準自動貼合彈坑； - 同步局部重建 8×8 分塊 Rapier 碰撞體（≤ 4 ms）； - |
| `TerrainField.ts` | 變形網格解析度：224×224 涵蓋 80×80 m，每格約 0.357 m |
| `TiledTerrainCollider.ts` | 主島頂面分塊碰撞網格：8×8 塊覆蓋 [-42, +42] m（每塊 10.5 m，14×14 格 = 0.75 m 精度） |
| `types.ts` | 地形變形印記種類：隕石坑、焦灼淺坑、旋風溝槽、熔脈地裂 |

## `src/audio/`

| 檔案 | 說明 |
|---|---|
| `AudioBuffers.ts` | 開局（第一次撳「開始遊戲」解鎖音訊時）一次過預生成全部噪聲 buffer、殘響 impulse 同失真曲線， 之後每次播放只係重用，絕不即場生成（避免 Boss 首次出招卡頓）。 |
| `AudioDebug.ts` | 音訊除錯報告：window.__game.debugAudio() 回傳 AudioContext 狀態、聲道數、峰值電平與限流統計。 |
| `AudioEngine.ts` | 音訊引擎：AudioContext、SFX／音樂／殘響送出匯流排、主音量 → DynamicsCompressor 限幅 → Analyser 峰值量度，聽者跟鏡頭。 |
| `AudioHooks.ts` | 經現有事件接駁音效：玩家施法階段（蓄力／釋放）、地形變形印記、全部按鈕 hover／click。 |
| `FlightWind.ts` | 飛行風聲（常駐循環，開局建立一次，唔佔聲音池）： - 粉紅噪 → 帶通（中心頻率隨速度 350 → 1500 Hz）＝ 主風壓； - 白噪 → 高 Q 帶通口哨（隨速度升高）＝ 高速尖嘯； - 啡噪 → 低通 = 低頻風壓轟； 三層經慢速 LFO 調幅模擬陣風，總音量 = 速度歸一化平方（越快越大聲）。 |
| `GameAudio.ts` | 全遊戲音訊入口（模組單例 gameAudio）：play／startLoop／moveLoop／stopLoop、限流、距離剔除、每幀節點建立額度。 |
| `index.ts` | 程序化音效同背景音樂（全部 Web Audio 即時合成，冇任何音效檔）。 遊戲各系統只需 `import { gameAudio } from '../audio'` 再喺出招／命中位置呼叫 play / startLoop。 |
| `Music.ts` | 程序化夕陽史詩背景音樂：常駐 drone、D 小調和弦 pad、慢鼓、五聲音階笛聲；對戰中淡入戰鬥節奏層。 |
| `MusicBase.ts` | 背景音樂樂器共用底層：振盪器、噪聲音源、包絡同自動清理。 每個音符建立少量節點，最後一個音源 ended 時全部 disconnect，冇洩漏； 只喺排程音符時建立（每 0.39 秒最多幾個），唔會每幀 new 物件。 |
| `MusicDrums.ts` | 背景音樂鼓組：太鼓（慢鼓地基）、高音鼓、沙鈴（戰鬥節奏） |
| `MusicVoices.ts` | 背景音樂旋律樂器：和弦 pad、低音、戰鬥頑固低音、笛聲 |
| `PlayerAudioTracker.ts` | 玩家音效狀態追蹤：施法儲能循環音、飛行風聲、起飛／降落、衝刺風切。 |
| `SfxQueue.ts` | 一次性音效順延佇列：每幀 Web Audio 節點建立額度用完就排到下一幀，避免大爆炸同一幀卡頓。 |
| `SfxRegistry.ts` | 全部音效登記表（玩家技能、施法、Boss、世界、UI）。 玩家同 Boss 各自一套配方，冇任何音效 id 兩邊共用。 |
| `SynthKit.ts` | 合成積木（組合音色）：轟、濾波噪聲爆發、滑音、碎粒、鐘聲；輸出預設接 v.input。 |
| `SynthKitBase.ts` | 合成積木底層：增益、濾波、失真、振盪器、噪聲、LFO、打擊／漸強包絡、滑音、串接。 |
| `types.ts` | 程序化音效系統共用型別： - VoiceSlot：聲音池中一個「聲道槽」，開局一次過建立 input → panner → SFX 匯流排＋殘響送出， 每次播放只係將臨時節點（振盪器、噪聲、濾波）接入 input，播完全部 disconnect； - SfxRecipe：音色配方（純函數，喺指定時間排程節點，回傳總長度 |
| `VoicePool.ts` | 聲音池：32 個預建槽位（最多 24 個可聽見）、HRTF 3D 定位、殘響送出、播完 disconnect、超額淡出最舊。 |

## `src/audio/recipes/`

| 檔案 | 說明 |
|---|---|
| `BossAttackSfx.ts` | 古岩守衛四招音色（全部同玩家技能分開，唔共用任何配方）。 共通語彙：岩石研磨（啡噪窄帶＋鋸齒波顆粒調幅）、低沉呻吟（38–62 Hz 鋸齒）、熔岩嘶聲。 |
| `BossBodySfx.ts` | 古岩守衛身體音色：核心光束蓄力／持續、腳步重擊、受擊石裂、斷臂、狂暴咆哮。 |
| `BossFateSfx.ts` | 古岩守衛命運音色：破土登場地鳴、死亡崩塌（三下大轟＋石塊滾落＋符文熄滅）。 |
| `CastSfx.ts` | 玩家施法音色：元素儲能循環音（跟蓄力進度升調）、釋放 whoomp、普攻魔法彈與命中、能量不足提示。 |
| `common.ts` | 音效配方共用工具：元素索引、定義工廠、淡入、兩段掃頻、調幅級、失真輸出級、隨機音高。 |
| `PlayerFireIceSfx.ts` | 玩家火／冰音色：火龍捲循環（轟鳴＋呼嘯＋噼啪）、火爆、冰矢射出、冰晶碎裂 shimmer。 |
| `PlayerSkySfx.ts` | 玩家隕石／大招音色：隕石下落呼嘯與撞地、大招蓄力 D 大三和弦 pad、光柱轟鳴、連爆、終結大爆。 |
| `PlayerStormSfx.ts` | 玩家雷／風音色：雷矢電流嗡嗡、落雷滾雷、風刃帶通掃頻、旋風循環、風刃連擊。 |
| `UiSfx.ts` | UI 音色：按鈕 hover、click、勝利 jingle（銅管琶音＋D 大和弦）、敗北 jingle（下行旋律＋D 小和弦）。 |
| `WorldSfx.ts` | 世界音色：玩家受擊／倒下、建築破壞、碎片落地（限流 50 ms）、整段倒塌、地形打窿、起飛、降落、衝刺。 |

## `src/core/`

| 檔案 | 說明 |
|---|---|
| `Bench.ts` | 量測秒數（不含暖機） |
| `EventBus.ts` | 型別安全的事件匯流排。 系統之間只透過事件溝通（例如：輸入 → 暫停選單、品質變更 → 渲染器）， 避免模組互相 import 造成耦合。 |
| `Events.ts` | 全域事件表：新增事件時在此登記型別 |
| `Input.ts` | 遊戲動作（與實體按鍵解耦，禁用 Cmd／Ctrl 組合鍵與滑鼠中鍵） |
| `KeyartShot.ts` | 除錯截圖鏡頭預設（網址加上 ?shot=keyart，可搭配 ?debug&q=medium）： 對標目標圖構圖：主角左下（紫電弧＋火龍捲＋雷龍盤旋於畫面中央）、對手右上（冰刺止於主角前 3–4 m 不擋鏡）。 |
| `MathUtil.ts` | 常用數學工具（遊戲手感相關的平滑函數） |
| `ObjectPool.ts` | 泛用物件池：避免戰鬥中頻繁 new / GC 造成掉幀。 粒子、碎片、傷害數字等短命物件都經由物件池取得。 |
| `PerfDebug.ts` | 判斷物件於場景階層中屬於哪一個效能分類群組 |
| `Platform.ts` | 瀏覽器偵測：只用於溫和提示，不改變遊戲行為 |
| `Settings.ts` | 玩家可調整的設定（localStorage 保存，非遊戲存檔） |
| `Time.ts` | 遊戲時間：固定步長（物理與遊戲邏輯）＋可變步長（渲染與插值）。  原理（Fix Your Timestep）： - 每幀把真實經過時間累加到 accumulator - 只要累積量 ≥ 固定步長 1/60，就執行一次 fixedUpdate 並扣除 - 每幀最多追趕 MAX_STEPS 步，避免卡頓後出現「死亡螺旋」  |

## `src/data/`

| 檔案 | 說明 |
|---|---|
| `atmosphere.json` |  |
| `camera.json` |  |
| `opponentAi.json` |  |
| `player.json` |  |
| `quality.json` |  |
| `skillCharge.json` |  |
| `sky.json` |  |

## `src/gameplay/boss/`

| 檔案 | 說明 |
|---|---|
| `BossAI.ts` | 期望水平移動方向（單位向量或零向量） |
| `BossAnimCurves.ts` | 加速砸落曲線（ease-in cubic），配合落地 0.06 s 定格（hit-stop 2–3 幀感覺） |
| `BossAttacks.ts` | 巨型石魔像四大攻擊招式執行器（全數經由 `BossVfx` 呼叫 00GameDevs Boss 專用特效）： 1) 重拳砸地（telegraphCircle + magma-fissure + hellfire-pillar + explode + TerrainDeformer.stamp('fissure')）  |
| `BossColliders.ts` | 巨型石魔像多部位 Rapier 碰撞體群組： - 每個部位（核心、頭、胸、盆骨、左右上臂與前臂拳、左右腿）獨立掛載運動學剛體與膠囊／球體碰撞體； - 全部使用 `CollisionGroups.boss`，令準星射線指到任何部位即變紅、普攻與技能準確命中、主角不會穿模； - 支援依命中世界座標辨識弱點核心（傷害 ×2） |
| `BossDebrisPool.ts` | Boss 專屬動態岩石碎片物件池（1 個 InstancedMesh + 預建 Rapier 動態剛體）： - 用於手臂部位破壞碎落、死亡全身岩石崩塌與投石飛岩演出； - 開局一次建立全部剛體並設為休眠（enabled=false），戰鬥與死亡期間零記憶體配置，避免 > 33 ms 掉幀。 |
| `BossDecorBuilder.ts` | 建構肩背遺跡與植被裝飾合併幾何（1 draw call）： 1) 斷裂古堡石柱碎件（含八角柱身、柱頭凸緣與拱石塊，參考 stone-arch.js） 2) 半埋於肩背的古堡巨型雕石環（stone ring on shoulders） 3) 垂掛樹根與藤蔓（CatmullRom 曲線管體，隨風輕擺） 4) 肩背小灌木叢、 |
| `BossEffects.ts` | 00GameDevs 不透明實體煙著色器（參考 meteor-strike.js toonCloudFrag：3 級色階＋噪聲 discard 侵蝕） |
| `BossFirstUseDebug.ts` | 連續量測 durationMs 期間每一動畫幀的實際耗時（ms），回傳最慢單幀與平均幀時 |
| `BossGlowDebug.ts` | 單獨將 Boss 渲染至 256×256 離屏 RenderTarget，量度發光像素（emissive 貢獻 > 閾值） 佔 Boss 可見像素的百分比（目標 ≤ 8%）。  步驟： 1) 暫時隱藏場景內除 bossRoot 與燈光外的頂層物件，於透明背景渲染一次取得 Boss 可見像素遮罩； 2) 暫時關閉場景全部 |
| `BossMaterials.ts` | Boss 材質共用著色器 uniforms（供 AI／受擊／狂暴／蓄力每幀 O(1) 驅動） |
| `BossPoseDriver.ts` | 待機呼吸週期 3.5 秒（rad/s） |
| `BossRig.ts` | 單一骨骼岩石片段紀錄（支援開局破土組裝位移與斷臂／死亡碎片位置查詢） |
| `BossRockBuilder.ts` | 固定種子偽隨機數（mulberry32，確保每次載入石魔像輪廓與裂面一致） |
| `index.ts` |  |
| `StoneGolemBoss.ts` | 巨型程序化古代石魔像 Boss（「古岩守衛」，企直約 15 m 高）： - 全程序化多面體巨岩骨架＋古堡石紋與自發光熔金符文著色器（無任何外部下載模型）； - 支援胸口核心弱點（傷害 ×2）、左右手臂獨立耐久破壞、30% 血量狂暴與全身崩塌死亡； - 全部魔法／衝擊特效嚴格經由 `BossVfx`（00GameDevs |
| `types.ts` | Boss AI 與姿勢系統共用的 11 種狀態 |

## `src/gameplay/camera/`

| 檔案 | 說明 |
|---|---|
| `IntroCamera.ts` | 開局過場控制： 1) 首 2 秒由高空俯瞰掃過競技場並平滑滑落至主角身後過肩視角 2) 緊接顯示「3」「2」「1」，結束後交由主迴圈顯示「開戰！」並解鎖操作 |
| `ThirdPersonCamera.ts` | 第三人稱鏡頭。 - 軌道控制：滑鼠／觸控板調整 yaw、pitch（靈敏度、反轉 Y 可調） - 阻尼跟隨：水平跟得緊（避免角色在畫面中漂移），垂直較鬆（上下台階時鏡頭不抖） - 碰撞：從樞軸向鏡頭位置做球體掃掠（shape cast），被牆或建築擋住時拉近； 拉近要快（不可穿牆），恢復要慢（避免來回抽動） - 震動： |

## `src/gameplay/character/`

| 檔案 | 說明 |
|---|---|
| `AnimConfig.ts` | 施法種類 |
| `CapeTexture.ts` | 程序化生成披風貼圖（布料垂直褶皺明暗＋兩側與下擺金／銀鑲邊＋簡易法線貼圖）： 讓角色背影不再是一塊死平紅板，擁有布料垂墜感與精緻滾邊。 |
| `CastVfxRig.ts` | 單一 InstancedMesh 內的實例配置：2 手心輝光 + 2 掌心符文環 + 1 腳底懸浮法陣 + 36 蓄力粒子 = 41 實例（1 draw call） |
| `CharacterAnimController.ts` | 參照 00GameDevs meteor-strike.js getStageInfo 的施法四段時序狀態 |
| `CharacterMaterials.ts` | 夕陽方向（對齊 atmosphere.json sunDiscDir: elevation 14.5°, azimuth 214°） |
| `CharacterParts.ts` | 配件材質角色：0=布料、1=金銀飾、2=皮革、3=發光魔晶 |
| `CharacterPhysics.ts` | 角色碰撞膠囊尺寸（半徑 0.46 m、半柱高 0.24 m、總高 1.40 m），完整包覆兜帽、肩披、腰袋與法杖 |
| `FlightTrailPool.ts` | 飛行風痕拖尾物件池（雙手＋雙腳共 4 條 ribbon，合併為單一 Mesh 1 draw call，零每幀配置）。 依飛行速度動態調整尾跡長度與淡白色強度，停止飛行或重置時平滑收斂。 |
| `FootGroundIK.ts` | 腳底射線起點高於剛體原點的距離（m）與最大向下長度 |
| `HitFlash.ts` | 角色受擊閃白（0.1 秒）與凍結冰藍著色控制（零額外 draw call）。 |
| `KayKitRig.ts` | 統計角色階層下所有 Mesh（含 InstancedMesh）的 draw call 與三角形數量，驗證預算（≤12 DC、≤40k tris） |
| `ProceduralPoseRig.ts` | 二階彈簧阻尼步進（平滑且帶自然慣性，不突跳） |
| `ShaderCloth.ts` | 建立可匯入單一 BufferGeometry 的分片布網格（披風／飄帶／分層袍擺共用） |

## `src/gameplay/combat/`

| 檔案 | 說明 |
|---|---|
| `types.ts` | 戰鬥參與者識別（用以區分施法者，避免技能命中自身） |

## `src/gameplay/opponent/`

| 檔案 | 說明 |
|---|---|
| `Opponent.ts` | 對手法師實體：整合物理移動（OpponentMover）、狀態機 AI（OpponentAI）、 KayKit 紫藍兜帽模型、受擊閃白／擊退／減速與死亡演出。 |
| `OpponentAI.ts` | 施法站定前搖進度（0..1，供對手雙手／符文明顯蓄力預告） |
| `OpponentGroundRing.ts` | 對手腳下地面軟光環（參照 00GameDevs `effects/area/spell-indicator-circle.js` 寫法）： - 純 ShaderMaterial 繪製（零貼圖），以 `fwidth` 做反鋸齒與緩慢流光； - 具備四段生命週期（starting → active → ending → f |
| `OpponentMover.ts` | 對手移動控制器：使用與主角完全相同的 Rapier 角色控制器與 MoveTuning 參數 （跑、二段跳、地面／空中衝刺、懸浮滑翔、擊退與冰凍減速），不允許作弊瞬移。 |
| `OpponentTuning.ts` | 對手節奏、速度與閃避限制參數（來源：src/data/opponentAi.json） |

## `src/gameplay/player/`

| 檔案 | 說明 |
|---|---|
| `ClipTestRunner.ts` | 計算角色膠囊（直立線段）與旋轉靜態方盒碰撞體的穿透深度（m，0 = 無穿透） |
| `MageAvatar.ts` | 主角紅袍兜帽法師（00GameDevs 標準重製：細節材質著色器、多零件肩披／腰包／兜帽金邊／魔晶法杖、 頂點著色器次要動態披風與腰帶飄尾、單 DC 施法符文與蓄力粒子、雙腳貼地 IK）。 |
| `PlayerController.ts` | 離地寬容時間（秒） |

## `src/objects/`

| 檔案 | 說明 |
|---|---|
| `BannerPostProp.ts` | 呼應主視覺的紅底金徽風飄旗柱（2 draw calls：木石旗桿＋飄動紋章布旗） |
| `IslandPropLayout.ts` | 依固定種子產生全島道具佈局（避開排除區、石板主路與北向古堡視線） |
| `IslandRockMaterial.ts` | 岩面顆粒與水彩紙紋（參考 00GameDevs stone-arch.js / angular-rock.js createWatercolorMaterial） |
| `ObjectLibrary.ts` | 已複製入 src/objects/lib/ 的 00GameDevs 物件（原檔不改，保留 MIT 授權檔頭） |
| `StoneLanternProp.ts` | 依 00GameDevs `assembleObject` 概念將多零件合併為單一帶頂點色之非索引幾何體 |
| `WindBushProp.ts` | 依 00GameDevs `assembleVegetation` 技法建立風吹灌木（1 draw call）： 彎曲木枝＋分層三葉缺口筆觸葉片＋少量飄落葉，全數於 vertex shader 隨風擺動。 |

## `src/objects/lib/`

00GameDevs 第三方原始碼（MIT），唔好改。

## `src/physics/`

| 檔案 | 說明 |
|---|---|
| `Groups.ts` | Rapier 碰撞群組：高 16 位 = 所屬群組，低 16 位 = 會與哪些群組碰撞。 |
| `PhysicsWorld.ts` | 一個剛體與其顯示物件的綁定，渲染時在前後兩個物理狀態之間插值 |

## `src/render/`

| 檔案 | 說明 |
|---|---|
| `Atmosphere.ts` | 依仰角與方位角（度；0° = +Z、90° = +X、180° = -Z、270° = -X）計算單位方向向量 |
| `AtmosphericEffects.ts` | 屏幕空間夕陽大光暈與輕量體積光束（合併進既有 EffectPass，零額外 RT 切換） |
| `ColorGrade.ts` | 程序化 3D LUT 調色（修正色彩空間後對照目標圖結構）： - 暗部推向清澈冷藍紫並微提底色，確保陰影面 B >= R、不偏暗紅亦不死黑 - 中間調帶柔和粉紫灰氣韻，貼合石板走道中調目標 - 高光推向暖金橙米並壓抑藍通道，保留夕陽暖意且不令天空過曝  重要：postprocessing 的 LUT3DEffect 已 |
| `DynamicResolution.ts` | 動態解析度：對抗 MacBook Air 無風扇降頻與激戰期過載。  規則： - 嚴重掉幀（EMA fps < 45）連續 0.8 秒 → 渲染比例快速降 0.10（最低 0.65） - 輕微掉幀（EMA fps < 54）連續 1.4 秒 → 渲染比例降 0.05 - 連續 3.5 秒平均 fps > 57.5 且比 |
| `HeightFog.ts` | 距離霧密度（FogExp2 density），負責遠景的大氣透視 |
| `Layers.ts` | 渲染圖層（Object3D.layers）。 同一棟屋同時有「近景精細版」與「低模版」：主相機只看精細版， 水面反射相機與陰影相機只看低模版——反射貼圖是半解析度又被波紋扭曲， 陰影只需要輪廓，兩者都看不出瓦楞、倒角這類細節，卻要付出同樣的三角形成本。 |
| `Loaders.ts` | 全遊戲共用一個 KTX2Loader（每個實例各自開一組 Basis 轉碼 worker， 開多個會出現 "Multiple active KTX2 loaders" 警告並浪費記憶體）。 載入完成後由 Game.init 呼叫 disposeLoaders 關掉 worker。 |
| `Quality.ts` | min(devicePixelRatio, 上限)：低 1.0、中 1.25、高 1.75 |
| `RenderPipeline.ts` | 實際使用的像素比（含動態解析度） |
| `ShaderPatches.ts` | 材質的額外 shader 修補（例如竹林風動）。 CSM 的 setupMaterial 會覆寫 onBeforeCompile，因此修補統一登記在這裡， 由 Atmosphere 在套用 CSM 後再串接，畫質切換重建 CSM 時也不會遺失。 |
| `SkyDome.ts` | 背景天空：把烘焙好的 HDRI（Reinhard 壓縮 + gamma 存成 JPG）還原成線性 HDR 顯示。  影像編碼（tools/assets/build-textures.mjs）：t = (s / (1 + s))^(1/γ)，s = c · exposure 還原：y = t^γ，c = y / (1 − |

## `src/skills/`

| 檔案 | 說明 |
|---|---|
| `AimRaycaster.ts` | 準星最大瞄準距離（m）；未命中任何物體時取此處為目標點 |
| `BasicAttackSystem.ts` | 普攻數值常數 |
| `CastJuice.ts` | 技能共用打擊感控制器： - 出招瞬間 60–80 ms 停頓（hit-stop） - 鏡頭震動（整合現有 trauma 系統） - 強光閃：短暫拉高 Bloom 強度後指數衰減 - 大型命中時 0.25 秒慢動作（受 tuning.slowMoEnabled 控制，不覆蓋除錯手動時間倍率） |
| `ChargeTuning.ts` | 玩家法術蓄力與前搖調參（來源：src/data/skillCharge.json，可於 lil-gui「技能與打擊感」即時修改） |
| `FireTornadoSkill.ts` | 火龍捲循環音效 token（0 = 冇） |
| `GlacierSpikeSkill.ts` | 冰元素技能：冰川突刺（00GameDevs） - 連射 3 發 presets/ice-shard（56 m/s、最遠 400 m）； - 命中時呼叫冰矢 hit()，並沿表面法線生成 standalone/ice-pillar-skill ＋ presets/ice-shatter， 保留原建築破壞、冰傷害與緩速邏輯 |
| `HandLightningArcs.ts` | 掛載於主角座標空間的 3D 體積紫色閃電帶（單一 Mesh = 1 draw call，零每幀 GC）： - 長度 2.2–4.0 m、4 主弧＋多級分支，粗度由手心漸細至電尖，additive HDR 觸發 Bloom - 每 50–80 ms 重新生成鋸齒路徑，成為施法畫面主角級視覺元素 |
| `LightningDragonSkill.ts` | 雷元素技能：金刃雷矢＋天降落雷（00GameDevs） - 飛行段：presets/electric-magic-arrow-strike 由手掌直衝準星命中點； - 命中段：呼叫箭矢 hit() 並生成 presets/thunder-strike ＋ presets/energy-burst， 保留原天空壓暗、落點 |
| `MeteorFallSkill.ts` | standalone/meteor-strike 於 speed=1 時在視覺第 1.0 秒撞地，傷害與破拆對齊此時刻 |
| `SkillManager.ts` | 施法階段回呼簽名（供角色動畫任務依 kind / phase / progress 擺動肢體） |
| `types.ts` | 五大元素（T3 先開放火與冰，其餘保留作 T5 擴充） |
| `UltimatePillarSkill.ts` | 大招「星劍焚界」專屬上下文（延伸共用上下文，附加施法者浮空、鏡頭拉遠與全畫面微暗回呼） |
| `WindCycloneSkill.ts` | 旋風循環音效 token（0 = 冇） |

## `src/types/`

| 檔案 | 說明 |
|---|---|
| `n8ao.d.ts` | n8ao（ISC）未附型別定義：只宣告本專案用到的部分。 欄位與預設值對照 node_modules/n8ao/dist/N8AO.js 的 configuration。 |

## `src/ui/`

| 檔案 | 說明 |
|---|---|
| `DamageNumbers.ts` | 頭頂浮動傷害數字層（純 DOM 投影，零額外 WebGL draw call）。 |
| `DebugPanel.ts` | 各畫質效能預算（超過即標紅：低 <150/30萬、中 <400/150萬、高 <800/300萬） |
| `dom.ts` | 極簡 DOM 建構工具，避免引入 UI 框架 |
| `EnemyMarker.ts` | 敵人位置指示器（純 DOM 投影，零額外 WebGL draw call，永遠顯示於最上層）： 1) 頭頂標記：名稱＋血條＋向下倒三角 chevron，依距離縮放保持遠距可讀，極近（< 5.5 m）時平滑淡出； 2) 離屏箭頭：敵人離開視野或在背後時，貼螢幕邊緣指向敵人方向並顯示距離（m）。 |
| `HelpOverlay.ts` | 按鍵表 Overlay（H 鍵切換）與開局前 6 秒自動顯示嘅細版操作提示。 純 CSS opacity／transform 切換，不觸發 layout 重算。 |
| `hud.css` |  |
| `Hud.ts` | 戰鬥 HUD（對照 docs/concept/magic-duel-keyart.png，全部讀 ReadonlyUiState）： - 畫面正中：細十字準星（1px 暗邊、元素色、指敵變紅收縮、普攻擴散、四斜線命中標記） - 頂部左：玩家血條；頂部中：古岩守衛大血條（橙金漸變＋白色受傷延遲條＋狂暴紅框脈動＋左右手臂耐 |
| `hudIcons.ts` | 紅／紫兜帽法師頭像 SVG（對照目標圖左上紅兜帽、右上紫兜帽） |
| `MatchOverlay.ts` | 開局倒數橫幅（「3、2、1、開戰！」）與勝負結算畫面（「勝利」／「敗北」＋「再來一局」）。 |
| `PauseMenu.ts` | 0..1 → 百分比文字（0 顯示「關」） |
| `SpeedLines.ts` | 飛行 Shift 加速時嘅螢幕邊緣速度線（screen-space，純 SVG + CSS opacity／transform，唔擋中間準星）。 |
| `styles.css` |  |
| `TitleScreen.ts` | 開始畫面（里程碑 1 暫用）。 里程碑 8 會換成完整簡介頁（立繪、三張資訊卡、毛筆載入條、水墨轉場）， 但「點擊開始 → 解鎖音訊 → 請求 Pointer Lock」的流程沿用這裡的介面。 |
| `Toast.ts` | 頂部輕提示（例如 Safari 建議），可手動關閉或自動消失 |
| `UiState.ts` | 準星指向目標類型 |

## `src/vfx/`

| 檔案 | 說明 |
|---|---|
| `BossVfx.ts` | 全部 Boss 專用特效 ID（預警＋攻擊＋狂暴＋登場＋死亡） |
| `CastCharge.ts` | 玩家全法術蓄力／前搖視覺系統（依 00GameDevs 視覺標準打造，Boss 絕不可共用）： - 由歸一化進度 p（0→1）與決定性時間軸驅動，支援 seek(t) 重現任何瞬間； - 全層預先配置並支援 prewarm() 零首次卡頓、dispose() 徹底釋放； - 效能：快速元素蓄力 ≤ 10 draw ca |
| `CastChargeConfig.ts` | 玩家施法蓄力種類（普攻與五大元素＋星劍大招；Boss 絕不可共用） |
| `CastChargeCoreLayers.ts` | 共用蓄力 Uniform 介面（由 CastCharge 統一每幀同步，零額外配置） |
| `CastChargeElementsA.ts` | 火元素：捲曲升騰火舌（14 股，3 階熱度色＋侵蝕邊緣，1 draw call） |
| `CastChargeElementsB.ts` | 風元素：螺旋升騰風帶（12 股彎月截面氣流，wind-vortex / energy-vortex 技法，1 draw call） |
| `CastChargeSigilShader.ts` | 蓄力法陣、升騰垂直符環、目標鎖定法陣與釋放衝擊波 GLSL 著色器。 技法參考 00GameDevs： - darkchain-detonation：fwidth 反鋸齒雙輸出 line(ink, corona)、雙向旋轉銘文符環、節拍脈衝 - sacred-relic-descent：多層結構（外框刻度、48/32  |
| `FlameBoltAdapter.ts` | 將 standalone/flame-magic-bolt 的 HyperdimensionalSoulFireballVFX 封裝為標準 VfxHandle， 支援 setDirection(dir, speed) 直飛與 hit(worldPoint) 原地觸發星爆、火雲與焦痕。 |
| `ImpactFramePass.ts` | 專供主體遮罩離屏繪製使用的獨立圖層（專案主圖層僅用到 0..4，第 31 層固定保留） |
| `index.ts` |  |
| `types.ts` | 特效生命週期四階段（依 VISUAL_STANDARD §1） |
| `vendor.d.ts` | 00GameDevs vendor 模組型別宣告（不改動 src/vfx/lib/** 原碼，集中於此提供嚴格型別）。 TypeScript 對相對路徑 JS 檔僅支援含萬用字元 (*) 的 pattern ambient module 宣告。 |
| `VfxLibrary.ts` | 屬於玩家、Boss 或場景（兩邊絕不共用同一 ID） |
| `VfxManager.ts` | 代理燈專用隔離圖層：主鏡頭與陰影鏡頭不啟用此層，three.js 收集燈光時會跳過，但 matrixWorld 照常更新 |

## `src/vfx/lib/`

00GameDevs 第三方原始碼（MIT），唔好改。
