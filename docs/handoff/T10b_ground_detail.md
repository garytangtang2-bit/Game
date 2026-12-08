你係資深遊戲美術技術員（three.js r187、TypeScript strict）。專案喺 E:\CV\展示\Game（Vite）。關鍵邏輯寫繁體中文註解，禁用 `any`。

## 標準（開工前必讀）
- docs/standards/VISUAL_STANDARD.md 全文、assets-src/vfx-ref/INDEX.md；寫任何視覺部件之前，打開參考庫入面最接近嘅檔案，跟佢嘅寫法（assembleObject 多部件、onBeforeCompile 細節材質、shader 驅動動態、cel 分層、不透明 discard 煙）。報告要寫明參考咗邊個檔、邊種技巧。
- 目標圖：docs/concept/magic-duel-keyart.png。項目主人要求：「每一個物件都要整得非常有細節，而家望落去依然太粗糙」「繼續執細緻啲」。
- 星期五（2026-12-11）要拎去見遊戲公司，所以要穩定、唔好整爛其他嘢。

## 共同規則
- 只可以改「檔案分工」列明嘅檔案；src/Game.ts 同 src/arena/ArenaLevel.ts 只可以加最少嘅接駁（改之前重新讀，因為同時有另一個 agent 喺度改其他部分）。
- 唔准改：src/vfx/lib/**、src/objects/lib/**（第三方原始碼）、玩法、技能、Boss、UI。
- 效能：中畫質（?q=medium）draw calls < 400、高畫質 < 800；新增嘅嘢要按 Quality 分級（低畫質可以關）。唔可以每幀 new 物件。新材質要喺開局預熱（跟 VfxManager／DestructionSystem 嘅 prewarm 做法），唔可以喺遊戲中途先編譯。
- 唔可以新增或移除場景入面嘅燈（會令全部材質重新編譯）；要打光效果用材質或者現有燈。
- `npm.cmd run typecheck`、`npm.cmd run build` 必須通過。唔准 git commit、git push、唔准下載任何嘢。每次寫入或修改唔好超過 120 行。
- 量度工具：`?debug` 下 `window.__game.debugSampleColor(x, y, w, h)` 取畫面區域平均色；`window.__game.debugPerf()`。

## 任務 T10b：地面細節（草、花、碎石、石路）
### 驗收時量到嘅問題
- 近景地面平均色 #6b4816（泥啡），草唔夠密，近處見到大片平地；遠睇成個島係一塊平綠色。
- 石路由中間放射出去成星形，好人工。目標圖：石路邊緣不規則、有草從石縫長出、石板有缺角同高低。
- 冇花叢、碎石、落葉等細節。

### 要做
1. painterly-grass 覆蓋：主島可行走草地範圍都有草（石路、建築底除外），近密遠疏；邊緣同石路交界有一圈較高嘅草；顏色要有變化（黃綠、深綠、帶少少暖色）。
2. 地面底色：泥啡改成有變化嘅綠草地底色（草叢之間唔好露出大片泥色），石路兩旁有泥土過渡。
3. 石路：唔好放射星形；改成幾條自然彎曲、寬窄不一嘅路連接建築同中心廣場；石板邊緣不規則、有缺角、草從縫長出、部分石板高低錯落（只係視覺，碰撞照舊平）。
4. 細節散佈（用 InstancedMesh，同 painterly-grass 一樣跟地形高度同打窿變形）：細花叢（3–4 種顏色，粉、白、黃、淡紫）、碎石、落葉、細蘑菇；風吹會輕微擺動（shader）。
5. 打窿（TerrainDeformer）之後，窿入面同周圍嘅草、花、碎石要消失或者倒伏，唔可以浮喺半空（跟現有草嘅做法）。
6. 加 `window.__game.debugGroundReport()`：固定鏡頭位置影近景同俯瞰，回傳地面區域平均色、草實例數、花實例數、draw calls。

## 檔案分工
- 可以改：src/arena/ground/**、src/arena/PlazaSlabs.ts（如果仲有用）、src/Game.ts（只加 debug 函數）。
- 唔好改：src/arena/terrain/**（只可以讀同訂閱佢嘅事件）、src/arena/destruction/**、src/arena/setpieces/**、材質檔。

## 完成條件
- 報告寫喺 assets-src/dev/agy/T10b_report.md（繁體中文）。最後一行寫 T10B-DONE
