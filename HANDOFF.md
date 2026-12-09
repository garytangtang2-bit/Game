# 交接文件：雲端工作階段 → 本機（E:\CV\展示\Game）

> **最新文件入口：[docs/README.md](docs/README.md)**（規則、分工、進度、架構、除錯工具、組件參考庫）。本檔係較早期嘅交接資料。


寫於 2026-12-07。對象：喺本機接手嘅人或 AI 代理（Claude Code、Antigravity 等）。
開工前請由頭讀到尾；第 6 節「硬性規則」同第 7 節「主角現況」最重要。

---

## 0. 現況一覽

- **專案**：《暮鐘劍影》古風武俠 3D ARPG 網頁垂直切片，用作遊戲公司面試展示。
  - 現場要喺 MacBook Air M1 8GB 以中畫質流暢運行（最高優先）。
  - 技術：TypeScript strict + Vite + Three.js r187 + Rapier + postprocessing + Howler。
- **已完成**：
  - 引擎骨架（主迴圈、輸入、物理、渲染管線、動態解析度、鏡頭）。
  - 黃昏江南水鄉場景：程序化建築、運河、石橋、柳樹、烏篷船、水面反射、CC0 道具、招牌。
  - 素材管線：Poly Haven 下載、KTX2 轉檔、Blender 無頭烘焙。
- **主角（M2）未合格，係最逼切嘅工作**：
  - 用戶評價：「極度醜樣」「冇頭髮」「衣服醜」「成個大肚婆咁」。
  - 遊戲入面嘅 `public/assets/models/hero.glb` 仍然係舊版（commit 5fa2790）：光頭、大肚、面形錯。
  - 詳情見第 7 節。
- **分支**：`claude/eager-galileo-qkrm81`。本機做完推返同一條分支。

---

## 1. 下載到本機（Windows PowerShell）

```powershell
cd E:\CV\展示
git clone https://github.com/garytangtang2-bit/Game.git Game
cd Game
git checkout claude/eager-galileo-qkrm81
npm install          # Node ≥ 22；postinstall 會複製 KTX2 轉碼器到 public/basis
npm run dev          # 開 http://localhost:5173
```

- 如果 `E:\CV\展示\Game` 已經存在而且唔係空資料夾，`git clone` 會失敗；請先改名或者清空。
- 遊戲用嘅成品素材（`public/assets/`，約 88MB）已經喺 repo 入面，clone 完就可以直接玩。
- **路徑有中文字（「展示」）嘅風險**：Node 同 Python 3 通常冇問題，但 Blender 內部某啲原生程式庫遇到非 ASCII 路徑可能出錯（推測，未喺 Windows 驗證）。
  - 如果 Blender 腳本出現讀寫檔怪錯誤，先試將專案搬去純英文路徑，例如 `E:\dev\Game`。

---

## 2. repo 入面冇嘅嘢（`assets-src/` 已 gitignore）

原始素材按規定唔可以公開散布，所以唔喺 repo。需要重建素材時，按下表取得：

| 路徑 | 內容 | 點樣取得 |
| --- | --- | --- |
| `assets-src/polyhaven/` | Poly Haven CC0 貼圖、HDRI、道具原檔 | `npm run assets:fetch` |
| `assets-src/fonts/` | OFL 字型（霞鶩文楷 TC、馬善政） | `npm run assets:fetch` |
| `assets-src/generated/` | 石板路、招牌圖集嘅 PNG 中間檔 | `node tools/assets/build-paving.mjs --png`、`node tools/assets/build-signs.mjs --png` |
| `assets-src/ual/UAL1_Standard.glb` | Quaternius Universal Animation Library（CC0），主角動畫來源 | 去 https://quaternius.com 下載 Universal Animation Library，將 **Standard**（冇 root motion，唔係 `_RM`）版本嘅 `UAL1_Standard.glb` 放入呢個資料夾 |
| MakeHuman 資料（唔喺 assets-src） | MPFB2 嘅 CC0 資料檔：base.obj、targets、rigs、UV 遮罩 | `git clone https://github.com/makehumancommunity/mpfb2`（雲端用嘅版本係 commit 3dd4b20），然後設定環境變數 `MPFB_DATA=<clone 位置>\src\mpfb\data` |
| `assets-src/blender/` | Blender 腳本輸出：hero.glb 原檔、貼圖、布料模擬快取 | 由腳本重新產生，見第 3 節 |
| `assets-src/dev/` | 開發用測試圖（臉形對比圖等） | `tools/blender/dev/*.py` 產生 |

**重要**：MPFB2 嘅程式碼係 GPL-3.0，絕對唔可以 import 或者抄入本專案。只可以用我哋自己嘅 `tools/blender/mhdata.py` 讀佢嘅 CC0 資料檔。

---

## 3. Blender 無頭環境（Windows）

雲端用嘅係 PyPI 套件 `bpy==5.3.0`，需要 Python 3.13，唔使另外裝 Blender 程式：

```powershell
py -3.13 -m venv $env:USERPROFILE\venvs\blender
& $env:USERPROFILE\venvs\blender\Scripts\pip install -r tools\blender\requirements.txt
$env:MPFB_DATA = "E:\路徑\mpfb2\src\mpfb\data"
& $env:USERPROFILE\venvs\blender\Scripts\python tools\blender\hero.py      # 產生主角
node tools\assets\build-models.mjs                                           # 打包成 public/assets/models/hero.glb
```

- `npm run assets:blender` 用咗 bash 語法（`${BLENDER_PY:-...}`），喺 Windows 用唔到，請直接用上面嘅 python 指令。
- bpy 5.3.0 有冇 Windows 版輪子，雲端冇驗證。
  - 如果裝唔到，後備方案係裝 Blender 5.x 桌面版，用 `blender -b --python tools\blender\hero.py` 執行。
  - 用後備方案時，要將 numpy、scipy、shapely、pillow 裝入 Blender 自帶嘅 Python。
- **hero.py 嘅耗時**（雲端 4 核 CPU，實測大概數）：
  - 布料模擬約 4–5 分鐘。
  - 外袍貼圖連烘焙約數分鐘。
  - 臉部貼圖繪製約 1 分鐘，烘焙另計。
  - 結果按原始碼雜湊快取喺 `assets-src/blender/hero/cache/` 同 `.../tex/`；改咗相關程式碼就會自動重跑。
- **座標慣例**：
  - Z 向上，單位公尺。
  - +x = 角色左邊，−y = 角色前面。
  - Blender 影像要先設 colorspace 再 `pixels.foreach_set`，否則像素會冇咗。
- **Lint**：`python -m pyflakes tools\blender\*.py`

---

## 4. 指令速查

| 做乜 | 指令 |
| --- | --- |
| 開發伺服器 | `npm run dev` |
| 型別檢查 | `npm run typecheck` |
| 正式建置 | `npm run build`，然後 `npm run preview` |
| 效能基準 | 網址加 `?bench` |
| 重建貼圖、模型 | `npm run assets:build`（加 `--force` 強制重做） |
| 主角 | `python tools\blender\hero.py`，然後 `node tools\assets\build-models.mjs` |
| 外袍剪影檢查 | `python tools\blender\dev\robe_view.py assets-src\dev\shots\robe.png`（正／側／3/4／背四格） |
| 外袍前後輪廓量度 | `python tools\blender\dev\bulge.py`、`python tools\blender\dev\ring.py` |
| 臉形多款對比 | `python tools\blender\dev\face_sheet.py`，然後 `python tools\blender\dev\face_compose.py`（輸出 `assets-src\dev\shots\face_sheet.png`） |

`tools/blender/dev/` 嘅腳本係由雲端暫存區搬入嚟，已經改成相對路徑，pyflakes 通過。
**但 `face_sheet.py`、`face_compose.py`、`robe_view.py` 從未完整跑過一次**，第一次用時要預咗修錯。

---

## 5. 架構地圖

**遊戲端（`src/`）**

- `Game.ts`：組裝全部系統。
- `core/`：時間（固定步長 1/60 + 插值）、輸入、設定、事件、物件池。
- `render/`：
  - `RenderPipeline`：postprocessing、Bloom、ACES、LUT。
  - `Atmosphere`：CSM 陰影；**所有受光材質都要經 `atmosphere.registerMaterial`**。
  - `ShaderPatches`：自訂 shader 一律經 `addShaderPatch(material, patch, cacheKey)`，會串喺 CSM 之後。
  - 另有 `HeightFog`、`Water`（平面反射）、`SkyDome`、`Quality`、`DynamicResolution`。
- `world/`：
  - `JiangnanLevel.ts` 係場景。
  - `kit/` 係程序化建築組件（屋、瓦頂、橋、運河、船、燈籠、柳樹、招牌）。
  - `props/` 係道具擺設。
- `gameplay/player/`：
  - `PlayerController`：Rapier 角色控制器。
  - `HeroAvatar`：載入 hero.glb、動畫混合、材質調校（皮膚散射近似、睫毛透明、眼球）。
  - `SpringBones`：Verlet 彈簧骨＋膠囊碰撞。
- `data/*.json`：
  - 可調參數：畫質、大氣、鏡頭、場景、招牌。
  - `heroRig.json` 由 hero.py 自動產生（彈簧鏈、碰撞體、步速），唔好手改。

**素材工具（`tools/`）**

- `assets/fetch-*.mjs`：下載素材。
- `assets/build-*.mjs`：轉 KTX2、簡化、meshopt 壓縮。
  - `build-models.mjs` 嘅 `SPRING_BONE` 正則現時係 `^(skirt|sleeve)_`。**加頭髮鏈時要加 `hair`**，否則骨頭會被清走。
- `blender/` 各檔：

| 檔案 | 內容 |
| --- | --- |
| `kit.py` | 共用（場景、烘焙、存圖） |
| `mhdata.py` | MakeHuman CC0 資料讀取器 |
| `hero.py` | 主角總流程：身體 → 外袍布料模擬 → 衣飾 → 臉部貼圖 → 骨架 → 動畫轉接 → 匯出 |
| `garment.py` | 紙樣式布料模擬：縫合、焊接、放低手臂、收腰 |
| `attire.py` | 衣領、腰封、褲、靴 |
| `fabric.py` | 外袍水墨貼圖 |
| `trims.py` | 刺繡、織錦平鋪貼圖 |
| `skin.py` | 膚色、妝容、高模烘焙法線／AO |
| `eyes.py` | 眼球、睫毛 |
| `rigging.py` | 骨架、權重 |
| `ornaments.py`、`carving.py` | 建築雕花構件 |

---

## 6. 硬性規則（用戶原話，全部仍然生效，交畀任何 AI 代理時都要一併提供）

- 「所有素材必須可合法商用（CC0、CC-BY，或明確允許商用）」
- 「在根目錄建立 CREDITS.md，列出每項素材的來源、作者、授權」（新增素材必須同步更新）
- 「所有 API key 只放在 .env，並加入 .gitignore，絕不可寫進程式碼或提交到版本庫」
- 「不可模仿任何真實人物或現有作品角色的可辨識外貌」
- 「任何提示詞中不可出現真人姓名」
- 「禁止以「示意」「簡化版」「TODO」交差。做不到的事要直說原因並提出替代方案，不可假裝完成。」
- 「禁用任何 Cmd 組合鍵；不依賴滑鼠中鍵」
- 「禁止使用 any」（TypeScript）
- 「要完全免費」（整條流程唔可以要付費服務）
- 關鍵邏輯加中文註解。
- 原始素材（`assets-src/`）唔可以提交；店號、對聯要虛構。
- 用戶偏好：要真、要細節、唔好 cheap；誠實講限制；改外觀前先對住設定圖逐項量度，出多款畀用戶揀，唔好自己睇 render 就話「得」。

---

## 7. 主角現況（坦白版）

### 7.1 規格：設定圖

規格來源係 `docs/concept/turnaround.png`（正／側／背三視圖）同 `docs/concept/key-art.png`（江南黃昏持劍主視覺）。

- **頭髮**：
  - 高髻，配白玉髮簪；紅色髮帶長長咁垂落。
  - 黑色長直髮及腰；空氣瀏海；兩側鬢髮。
- **衣服**：
  - 內層：白色長裙。
  - 外層：半透明白紗寬袖長袍，多層紗擺。
  - 金色細滾邊；米白梅花刺繡配金色枝。
  - 下擺有青綠水墨遠山。
  - 白色交領，金邊。
- **腰間**：
  - 紅腰封繡金雲紋，打結；前中有長長嘅紅帶垂落。
  - 白玉環佩配流蘇。
- **披帛**：淡青綠色，搭喺手臂上再繞過背。
- **鞋**：白色繡花靴。
- **面**：小 V 面、大雙眼皮眼、細鼻、細嘴。**只描述特徵，唔好複製設定圖嗰張臉。**

### 7.2 R1 外袍大肚（進行中）

**量度出嚟嘅成因**（舊版快取，`dev/bulge.py`、`dev/ring.py`）：

1. 腰封前緣離肚皮 14.5cm，所以完全冇收到腰。
2. 裙前片係一塊向前斜出嘅硬板：z=0.4 時離身 47cm；後片就垂直。
   - 原因：前片下襬闊 1.04m，要塞入約 0.5m 嘅圈。抗壓剛度 18 令布唔肯起摺，所以撐成錐形。
3. 成件袍被拉高 15–20cm：紙樣 Z=1.0 落喺世界座標 1.135；下襬只到小腿中間。

**commit 3066554 做咗嘅修改**（`garment.py`）：

- 新增 `cinch_waist()` 第三段模擬：
  - 腰帶範圍嘅布用形狀鍵逐格拉到「身體表面 + 7mm」再釘住。
  - 嗰一段嘅抗壓調到 1.0、抗彎調到 0.06（絲綢級）。
- `hem_z` 由 0 改成 −0.17。

**修改後實測**：

- 向前錐形消失咗：前片 z 0.3–0.9 嘅前緣由 −0.26～−0.47 變成 −0.20～−0.23。
- **仲有兩個問題，未解決**：
  - (a) 下襬最低點只到 z≈0.17–0.20，未到腳踝（約 0.06）。
  - (b) 腰帶選點用世界座標 z，結果捉咗紙樣 0.6–0.8 共 20cm 嘅布，塞入 4.5cm 高度，腰封下面會擠成一團。
- 修改後未出過渲染圖。用戶睇到嘅仍然係舊 hero.glb。

**建議下一步**：

- 腰帶改用紙樣座標選點（例如每片 pz 0.74–0.88），目標高度線性重映射到腰封高度 0.95–1.08。
- 下襬再加長，或者減少整體上提。
- 跑 `dev/robe_view.py` 睇四個角度，確認冇大肚先至重新打包。
- 不過 R4 會重做成件衣服；如果決定直接做 R4，R1 嘅布料參數經驗可以沿用。

### 7.3 R2 臉形（未開始改）

- **自我診斷嘅問題**：
  - `hero.py` 嘅 FACE 用咗 `head-round` 加 `cheek-volume-incr`，變成闊大扁面。
  - 嘟嘴，唇色太飽和（`skin.py` 嘅 `LIP_*`）。
  - 眼冇眼神光；眉頭太硬。
- **已準備**：`dev/face_sheet.py`。
  - 4 種臉形（鵝蛋、瓜子、小V、尖V）× 3 種眼形 = 12 款，加「現狀」作對比。
  - 全部共用細鼻、細嘴、淡豆沙唇色預覽。
  - 每款有量度數字：下顎/顴、臉寬/臉長、眼寬/顴寬、嘴寬/瞳距等。
  - **從未跑過**。
- **流程**：出對比圖 → 用戶揀 → 將揀中嘅參數寫入 `hero.py` 嘅 FACE、EYE_SHAPE → 改 `skin.py` 唇色、加眼神光 → 重跑。

### 7.4 R3 頭髮（未開始）

- **計劃**：
  - 髮片（hair cards），配程序化髮絲圖集。
  - 兩段透明：不透明 alphaTest 0.5 + 半透明混合。
  - 各向異性高光材質。
- **組件**：
  - 頭皮底層。
  - 上半頭髮梳上去成高髻；髻本身。
  - 下半頭髮垂到腰。
  - 空氣瀏海；兩側鬢髮。
  - 白玉簪；紅髮帶連兩條長尾。
- **彈簧鏈**：
  - 後髮幾條、鬢髮兩條、髮帶尾兩條。
  - 碰撞體：胸、背、頭、肩。
  - 記得改 `build-models.mjs` 嘅正則（見第 5 節）。

### 7.5 R4 衣服（未開始）

按 7.1 重做：

- 內層白長裙，加外層半透明紗袍（多層紗擺、寬袖）。
- 刺繡、水墨遠山、交領金邊。
- 紅腰封（結＋長帶）、玉佩流蘇。
- 披帛（布料或彈簧鏈）、白靴。

### 7.6 R5 截圖對照

做完之後，喺遊戲入面影正／側／背三個角度，同設定圖並排畀用戶睇。

---

## 8. 其他未完成

- **#7 場景去重複感**：每間屋嘅新舊差異、牆身雨痕與青苔分佈、柳樹重做。
- **#4**：向用戶報告場景截圖同效能數據，請用戶確認風格。
- **CREDITS.md**：MakeHuman、UAL 兩項已喺今次補上。
- **M3–M9 後續里程碑**：
  - 已知方向：戰鬥手感、3–5 分鐘 Boss 戰（Boss 用方案 B：程序化骨架＋IK 步態）、UI 打磨。
  - 每個里程碑完成都要報告做咗乜、已知問題、效能數字。
  - **里程碑原文唔喺 repo 入面，請向用戶確認細節。**
- **效能參考值**（用戶已放寬為參考，真正門檻係 M1 中畫質流暢）：
  - draw call < 200、三角形 < 80 萬、貼圖 < 400MB、首次載入 < 15 秒。
  - 一盞方向光（CSM 2×2048），點光源 ≤ 4。
  - 要支援 Chrome 同 Safari。
- **硬限制**：
  - GitHub 單檔 100MiB。
  - Pages 發佈站 1GB。
  - M1 8GB 統一記憶體。

---

## 9. 用 Antigravity（agy）嘅建議

- 命令列：`agy -p "任務" --output-format json`。
  - 第一次要先開互動式 `agy` 登入。
  - 模型參數以 `agy --help` 為準（Gemini 4 Neon 只開放畀付費 Google AI Pro / Ultra）。
- 每次只畀一個範圍清楚嘅任務，例如「頭髮髮片圖集產生器」或「腰帶選點改用紙樣座標」。
- 交畀佢嘅時候要附上第 6 節規則。
- 完成後用 `git diff` 逐行審，再對照設定圖。
- 任何 AI 生成嘅圖或模型，都要先確認該服務條款准許商用，再記入 CREDITS.md。
- 坦白講：主角質素嘅瓶頸係「純程式生成、冇人手建模同雕刻」，換模型未必突破到。如果要大幅提升，選擇有：
  - 准許商用嘅高質素人物底模；
  - VRoid（動漫風）；
  - 搵美術師。

---

## 10. Git 流程

- 繼續用分支 `claude/eager-galileo-qkrm81`，做完推返同一條：`git push -u origin claude/eager-galileo-qkrm81`。
- 每完成一個可運行嘅步驟就 commit 同 push。
- 唔好提交 `assets-src/`、`.env`、`node_modules/`、`dist/`。
- 推送之後，雲端工作階段 `git pull` 就可以接返。
