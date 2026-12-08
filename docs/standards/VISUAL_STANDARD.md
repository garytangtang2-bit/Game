# 視覺製作標準（以 00GameDevs 寫法為準）

Gary 2026-12-08 定：「佢呢個網站整出嚟嘅嘢完全符合我希望得到嘅結果」。
所以之後**所有**組件（特效、建築、人物、雲、遠景、地面、UI 動畫）都要跟呢份標準寫，舊嘢都要按呢個標準重做。

## 0. 參考原始碼喺邊

- `assets-src/vfx-ref/`：全部 141 個原始檔（MIT），SHA-256 已核對。**唔會 commit**，只係俾 AI 同人參考。
  - `effects/<類別>/`：projectile、beam、burst、area、vortex、smoke、shield、portal、screen、environment
  - `objects/<類別>/`：building、nature、plants、furniture、pickups、weapons、sci-fi、turrets
  - `shaders/material/`：pixel-outline
  - 每個 `.js` 旁邊有 `.meta.json`：參數範圍、生命週期、整合說明、效能量度
  - `INDEX.md`：全部項目一覽（類別、中英名、負載、播放方式、大小、說明）
- 寫新組件**之前**，先喺 `INDEX.md` 揾最接近嘅一個，打開讀佢點做，再照住寫。唔好憑空寫。
- 要直接喺遊戲用嘅檔案，複製去 `src/vfx/lib/`（保留檔頭授權文字），記入 `CREDITS.md`。

### 最值得讀嘅範本

| 想學 | 讀呢個 |
|---|---|
| 完整一招：預告 → 蓄力 → 撞擊 → 煙 → 餘燼，分階段時間線 | `effects/area/meteor-strike.js`（`_evaluate()`、`getStageInfo()`） |
| 3D 實體煙（唔係貼圖煙）：InstancedMesh 球 + ridge noise 頂點位移 + 色階 | `meteor-strike.js` 嘅 `toonCloudVert/Frag` |
| 爆炸體積：多個變形球、熱度由白→橙→黑煙、侵蝕穿洞 | `effects/burst/billowing-airburst.js`（`buildBillowingAirburstEffect`） |
| 火球飛行 + 命中：彈體、尾焰、撞擊閃光、火星、碎片、牆面餘熱 | `effects/projectile/fireball.js`（`upgradeFireball`） |
| 閃電：分形折線、分叉、每幀換形但有種子 | `effects/projectile/electric-magic-arrow-strike.js`（`fracture()`、`syncPool()`） |
| 地面裂紋、碎石、裂紋發光 | `effects/area/golden-chain-rain.js`（`gcCrackGeometry`、`crackGlow`） |
| 魔法陣（全部用 shader 畫，唔用貼圖） | `effects/area/sacred-relic-descent.js`、`darkchain-detonation.js` 嘅 `sigilFragment` |
| 招式預警圈 | `effects/area/spell-indicator-*.js` |
| 物件（石、拱門、樹）：多零件合併、每種材質一個 draw call、水彩細節 shader | `objects/building/stone-arch.js`（`assembleObject`、`createWatercolorMaterial`） |
| 植物會隨風郁 | `effects/environment/painterly-grass.js`、`objects/plants/*` |
| 空間扭曲（背景折射） | `effects/area/spatial-sweep.js`、`black-hole.js` |
| 全畫面衝擊幀 | `effects/screen/impact-frame.js` |

## 1. 組件介面（全部一樣）

每個組件都係一個 factory，回傳：

```ts
interface VfxHandle {
  group: Group;                 // 加入場景，位置／旋轉由使用者控制
  update(dt: number): void;     // 喺遊戲迴圈呼叫
  seek?(t: number): void;       // 直接取樣時間線（除錯、截圖用）
  reset(): void; stop(): void; dispose(): void;
  hit?(point?: Vector3, normal?: Vector3): void;   // 彈體命中
  setOptions(o: Partial<Options>): void;          // color/size/speed/detail/density
  prewarm?(renderer, camera, scene?): void;       // 載入時預先編譯 shader
  readonly phase: 'starting' | 'active' | 'ending' | 'finished';
  readonly finished: boolean;
}
```

- **生命週期分四段**：starting（成形）→ active（持續）→ ending（收尾）→ finished。
  `stop()` 唔係即刻消失，而係播收尾；`hit()` 係撞擊式收尾。
- 時間由 `update(dt)` 推，**一切外觀都由時間決定**（可以 `seek` 任何一刻），唔可以靠「每幀累積狀態」。
- 一定要 `dispose()` 晒 geometry、material、texture。

## 2. 動態全部喺 shader 計

- CPU 每幀只改幾個 uniform（`uTime`、`uLifeStart`、`uLifeEnd`、`uImpactProgress`）。
- 幾何體一次過生成：參數化曲面（u,v）、條帶、管、InstancedBufferGeometry。
  頂點位置由 vertex shader 按時間計（例如火焰捲曲、閃電路徑、碎片拋物線）。
- 粒子：`InstancedBufferGeometry` + 每個 instance 一個 `seed: vec4`。
  數量由 `density` 改 `instanceCount`，**唔重建**。
- 隨機數用固定種子（LCG／mulberry32），每次播都一樣；要變化就換 `variationSeed`。
- 鏡頭朝向嘅卡片：喺 view space 加偏移；沿速度方向拉長做「streak」。

## 3. 分層組成（細緻感嘅來源）

一招唔係一個物件，而係 6–15 層，每層有自己嘅出現時間窗：

1. 預告：魔法陣／預警圈（shader 畫線，`fwidth` 反鋸齒，符文逐格出現）
2. 蓄力：內吸粒子、光環收縮、環境變暗（`envDarkness`）
3. 主體：彈體核心（不透明、寫深度）+ 光暈（additive）+ 尾跡
4. 撞擊：0.05–0.1 秒白熱閃光 → 衝擊波環 → 放射亮焰
5. 二次：火星（帶尾、受重力）、碎石（旋轉、拋物線、落地停）、碎片
6. 殘留：3D 煙團上升擴散、地面裂紋（由中心向外按距離出現）、裂紋發光、熱浪、餘燼
7. 收尾：侵蝕溶解（noise 門檻），唔係淡出成透明卡片

**時間節奏**：預告長、撞擊極短極亮、殘留慢慢收。每層用 `smoothstep` 開關，唔好硬切。

## 4. 著色技法（照抄）

- **不透明實體煙**：`transparent:false, depthWrite:true`，用 noise 門檻 `discard` 做破洞，
  比半透明排序平、冇閃爍。用喺爆炸煙、雲。
- **假體積光照**：由 noise 梯度推法線（`smokeOptics`），厚度 → 穿透，邊緣 rim。
- **3 級色階**：`styleStep` 用 `fwidth` 做軟邊；暗部、中間、亮部三色，亮部偏白偏暖。
- **熱度色**：白熱 → 橙 → 紅 → 黑煙，按年齡同 noise 決定，唔係單一顏色漸變。
- **防過曝**：`1.0 - exp(-x)` 壓縮發光，唔好直接爆白。
- **墨線輪廓**：喺 material 內用 `fwidth` 畫邊（唔用全畫面描邊 pass）。
- **抖色溶解**：`if (hash(gl_FragCoord.xy) > alpha) discard;`，不透明物件都可以淡入淡出。
- **地面接觸**：低過地面嘅部分 `discard`；撞擊位置畫裂紋同焦痕。
- **空間扭曲**：`MeshPhysicalMaterial({transmission:1})` + `onBeforeCompile` 換 shader 取 `transmissionSamplerMap`。
- **物件細節**：`MeshStandardMaterial` + `onBeforeCompile` 加 noise 色斑、紋理顆粒、邊緣磨損
  （見 `createWatercolorMaterial`），唔使貼圖都有細節。
- 混合模式：發光層 additive 或 `CustomBlending(One, OneMinusSrcAlpha)`；煙、墨用 Normal。

## 5. 效能規矩（M1 8GB 要順）

- 每層一個 draw call；物件多零件按材質合併（`assembleObject`）。
- 透明層 `depthWrite:false`、`forceSinglePass:true`；可以不透明就不透明。
- 載入時 `prewarm`：喺 16×16 render target 用幾個關鍵時間點各畫一次，避免第一次出招卡頓。
- 共用貼圖用引用計數（`acquireMeteorTextures`）。
- 唔用全畫面 pass，除非係衝擊幀呢類一閃而過。
- 每個組件喺 meta 量度負載；`load.level` 係 high 嘅唔用（`impact-frame` 例外，只閃一下）。

## 6. 各類組件點應用

### 特效（全部魔法都用呢個庫）
直接用 `src/vfx/lib/` 嘅庫檔；要自己寫就跟第 1–5 節。
**玩家同 Boss 嘅招式要用唔同嘅特效**（Gary 2026-12-08 講明）：同一個庫、同一種風格，但同一個特效唔可以兩邊都用。玩家：元素魔法（火冰雷風土＋星劍大招）；Boss：岩石、熔岩、暗紫重力、暗紅光束一系。

### 建築
- 多零件拼砌（牆石、拱、窗框、尖頂、城垛、門），每零件有 `tone` 寫入頂點色，按材質合併。
- 材質用 `onBeforeCompile` 加石紋、苔、污漬、邊緣磨損。
- 破壞：碎塊有內部斷面材質；碎石、塵煙、裂紋跟第 3 節分層。

### 雲同天空
- 雲用 3D 實體煙寫法（InstancedMesh 變形球 + ridge noise 位移 + 色階 + 不透明 discard），
  **唔好再用半透明貼圖卡片**（會閃）。
- 遠景島、城堡用物件寫法（多零件 + 細節 shader），加大氣透視。

### 人物
- 材質加細節 shader（布紋、邊緣光、袍邊金線），披風、衣擺、頭髮用程序化次要動作。
- **唔可以穿模**：人物網格要完全包喺碰撞體內；行路時腳要貼地；同建築、對手、Boss 都要有碰撞。
- 施法時手部、身體要有特效層（手光、符文、蓄力粒子），跟第 3 節。

### 地面、草
- 用 `painterly-grass` 寫法：InstancedMesh 草葉 + 風場 shader；花點綴。

## 7. 交貨前自查

- [ ] 喺 `INDEX.md` 揾過最接近嘅範本，並喺 commit 訊息寫明參考咗邊個檔
- [ ] 有完整四段生命週期，`stop()` 會正常收尾
- [ ] 至少 6 層，有預告、撞擊閃光、二次碎片、殘留
- [ ] 外觀由時間決定，`seek(t)` 可以重現
- [ ] dispose 乾淨；`prewarm` 有做
- [ ] 截圖同 `docs/concept/magic-duel-keyart.png` 並排比較
