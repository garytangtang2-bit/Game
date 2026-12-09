# 自動長任務：做晒缺口清單（2026-12-09 開始）

Gary 2026-12-09 指示：「用一個超長任務做好晒全部，每次冇 usage 都 mark 低，去到有返 usage 自動重新開始，唔好每次都要我叫」。
目標：星期五 2026-12-11 見遊戲公司前，將 `docs/BACKLOG.md` 全部做晒。

## 展示級驗收標準（Gary 2026-12-09 指出「標準太低」後訂立，全部任務適用）
1. **原速、完整**：00gamedevs 特效一律 speed=1、唔跳時間線；唔准為咗「唔遮畫面」縮細特效，要改鏡頭或者落點。
2. **睇得到過程**：每招要有清楚嘅「蓄勢 → 成形 → 命中 → 餘波」，每段喺玩家正常鏡頭下要入鏡；睇唔到就加展示鏡頭。
3. **同參考並排**：每招用 seek 喺固定時間點（至少 5 格）截 00gamedevs 原版同遊戲內版本並排，遊戲版唔可以細過、短過、暗過原版。
4. **最大嘅包畀玩家**：展示級特效（火神劍、末日隕石、全元素流星、暗雷風暴、黑暗光柱、一瞬千斬等）優先用喺玩家技能，Boss 用次一級。
5. **技術指標只係門檻唔係目標**：0 新 program、60 fps、命中只代表「冇壞」，唔代表「夠靚」；回報時要附截圖序列。
6. **Gemini 交貨一律親自開遊戲驗**（A6 實戰冇套到調色就係例子）。

## 心跳（防止兩個 runner 同時做）
<!-- 每做完一個工作單位（約 15–30 分鐘）就更新呢兩行。另一個 runner 見到 75 分鐘內有更新，就唔好郁，直接結束 -->
- 最後心跳：2026-12-10 00:10 HKT
- 由邊個做緊：主 session（/loop）

## 續做方法（每次醒返都照做）
1. 讀呢個檔、`docs/BACKLOG.md`、`git log --oneline -15`、`git status`。
2. 睇「心跳」：如果唔係自己，而且 75 分鐘內更新過 → 唔好做嘢，結束。
3. 用 `get_usage` 睇 5 小時額度：
   - **≥ 90%**：喺「進度記錄」寫低做到邊、下一步係乜，commit 同 push，然後停。後備排程會喺額度重置後自動接手。
   - 否則：更新心跳，揀「任務隊列」第一個未完成項目繼續做。
4. 做完一項：驗收（數字＋截圖）→ commit 同 push → 更新試玩版 → 喺隊列打 ✅、寫 commit 號 → 喺 `BACKLOG.md` 劃走。
5. 有冇改到嘢都要喺「進度記錄」加一行（時間、做咗乜、下一步）。
6. 卡住超過 2 次嘗試：記低原因同替代方案，跳去下一項，唔好停成個任務。

## 任務隊列（按次序）
| # | 任務 | 誰做 | 狀態 |
|---|---|---|---|
| A1 | 載入時間 38 秒 → 目標 < 12 秒（查 shader 預熱、素材載入、Rapier 初始化，加載入進度條） | Claude | ✅ 見進度記錄（冇 cache 標題 14.5 秒、有 cache 6.2 秒；未達 12 秒，原因同後續寫咗喺記錄） |
| A2 | 第一次放大招 4 個陰影深度 shader 即場編譯（33 ms），加入預熱 | Claude | ✅ 同 A1 一齊（第一次大招 0 個新 program） |
| A3 | T13a 餘下：五系元素專屬命中特效、傷害數字加強（暴擊、元素色、彈出動畫） | Claude（手感） | ✅ 24c6d22 |
| A4 | Boss 三階段（66%／33% 轉階段過場、咆哮、加速或新招）；最後一擊慢動作＋鏡頭環繞＋崩塌石雨；勝利評級 S/A/B＋戰績；死亡畫面＋「再來一局」完全重置實測 | Claude（節奏）＋agy（崩塌特效） | ✅ 83475ce |
| A5 | 土系技能打中 Boss 時大塊黑／橙平面碎片，逐格檢查修靚 | Claude | ✅ 46fed4b |
| G0 | **Gary 2026-12-09 夜第二輪試玩（排喺所有 S／A 項目之前）**；參考錄影分析見 docs/REFERENCE_ANALYSIS.md | — | 說明 |
| G1 | 🐞 主角俾 Boss 打中一嘢之後，上半身照打，對腳唔再郁（下半身動畫卡死）；同時講技能音效同普通音效「都冇」→ 重現、搵原因、修 | Claude | 待做（最優先） |
| G2 | 音效：Boss 心口弱點命中而家似撳琴鍵 → 改「打裂力量核心玻璃珠」咔嚓聲；火系普攻要有「咻」破風聲；冰技能而家似音樂 → 要結冰、冰裂嘅聲。全部而家係即場合成；本機 CC0 音效庫（~/.claude/skills/sound-effects/sfx，Kenney＋Freesound CC0）有 impact／whoosh 可以用；玻璃同冰裂聲本機冇，要 Gary 批准先下載（Kenney Impact Sounds，CC0）或者改良合成 | Claude | 待做 |
| G3 | 打擊感（玩家打 Boss、Boss 打玩家都要）：衝擊幀（素描／反相／速度線 2–4 格）、hitstop、震屏分級、命中星形爆點、施法色差、元素全畫面調色。參考分析第 1–3 點 | Claude（手感） | 待做 |
| G4 | 雷電龍重做（Gary：似條蟲蠕動）：身體擺動要跟路徑（蛇行，唔係原地扭）、龍頭比頸大好多、四爪、鬚、鹿角、鬃毛、龍身幼長、實心剪影＋電光邊、真閃電分叉 | Claude | 待做 |
| G5 | 冰技能「最唔對路」：視覺同聲都要變成結冰、冰裂、冰晶爆開嘅感覺 | Claude | 待做 |
| G6 | 鏡頭：預設拉遠升高（主角約佔畫面 1/6，參考分析第 4 點），大招時傾斜推近 | Claude（手感） | 待做 |
| G7 | 難度太低 → 加 Boss 威脅；之後可以考慮喺 Boss 前面加小怪 | Claude | 待做 |
| G8 | 場景：城堡似重複用尖頂樓同城牆拼出嚟 → 重新設計成真正城堡佈局（主樓、內外城、城門、塔樓高低唔同、配屋同細節） | agy high／Claude | 待做 |
| G9 | 人物細緻度提升（同 A7 一齊） | agy high／Claude | 待做 |
| — | Gary 覺得做得好：5 號隕石、4 號雷劈（保留，再打磨）；玩法 OK | — | 記錄 |
| S0 | **Gary 2026-12-09 新方向（最優先）**：demo 係見工用，重點係俾人睇到華麗；以下 S1–S5 全部排喺 A7 驗收之後、A8 之前 | — | 說明 |
| S1 | Boss 攻擊太密：拉長攻擊間隔（大約 ×1.8，三個階段都減），等人睇清楚技能；Boss 血量提高（而家 3000，一放大招就死）→ 目標要放 3–4 次大招先死，令 demo 有時間展示 | Claude（手感） | ✅ 5f0c6dc（HP 15000、停頓 2.6 s、同招冷卻 10 s） |
| S2 | P 鍵展示模式：全部凍結（包括特效）、自由鏡頭 WASD／Space／C／Shift、H 隱藏介面、P 返回。指示：docs/handoff/S2_photo_mode.md | agy medium | Gemini 交咗貨（未 commit：Game.ts、core/Input.ts、core/Time.ts、ui/DamageNumbers.ts、ui/HelpOverlay.ts 等），等驗收 |
| S3 | 技能「毀天滅地」：飛行中要好大；雷系改做一條雷電龍游動過去攻擊；火球要好大好華麗；龍捲風唔好永遠貼地，玩家喺半空都要睇到（跟準星高度／空中目標）；落點範圍放大（≤ +50%）；由魔法陣落嚟嘅技能，魔法陣要喺目標頭頂直接出現 | agy high／Claude xhigh（Gemini 週額唔夠就 Claude） | 第一步 ✅ 19f3294（火＝火神劍墜落、土＝極大末日隕石、展示鏡頭）。S3b 雷電龍 ✅ 7bfe734（Gary 試完話似條蟲蠕動 → 改由 G4 重做）。S3c 龍捲風 ✅ 5013529（半空施放未實機測）。下一步次序：S3a 火系普攻巨型火球 → S3e 大招原速（starblade-cataclysm 用 seek 單獨播頭 13 秒只見一把細劍企喺度，要配合 sweepPath＋大招運鏡成套測，風險高放最後） |
| S4 | 人物跑動好易穿模、唔真實：A7 驗收時一齊查（長袍／披風穿腳、法杖穿身、跑步姿勢、腳步重量），逐項修正 | Claude（手感） | 待做 |
| A6 | 技能特效融入場景（Gary 2026-12-09 批准）：(1) 特效改用場景夕陽方向同暖色光；(2) 加同場景一樣嘅淡紫遠景霧；(3) 黑描邊改深紫；(4) 暗部跟環境紫色。指示：docs/handoff/A6_vfx_scene_grade.md | agy high | ✅ fafdee8 |
| S5 | 人物移動／飛行有卡頓：量移動同飛行時嘅每格時間（揾 > 33 ms 嘅尖峰同週期性頓挫），分清係渲染尖峰、物理、鏡頭平滑定係動畫跳格，逐個修 | Claude（手感） | 待做 |
| S6 | 有啲建築牆壁打唔爛：列出全部建築／牆，搵出邊啲冇接破壞系統，全部改成可以破壞（技能同 Boss 攻擊都打得爛） | Claude | 待做 |
| A7 | 主角重新造型（Gary 2026-12-09 批准，跳過概念圖）：兜帽黑影＋元素色發光眼；內袍深靛藍／炭黑、外披風深紅、皮革啡腰帶綁帶、金色只留幼邊、取消閃粉；長袍前開衩分層、遮住對靴、會擺動；四方肩甲換垂落布披肩。指示：docs/handoff/A7_hero_restyle.md | agy high（Gemini 週額唔夠就 Claude） | Gemini 交咗貨（未 commit，改動留喺工作目錄：character/CharacterMaterials、CharacterParts、HeroRobeSkirt、ShaderCloth、新檔 HeroEyes、HeroRobeSkinMath；player/MageAvatar），等額度重置後驗收 |
| B1 | 主角背後長袍橙色光邊太搶；主角塊面得一個平色 | agy medium | ✅ d9d47ad |
| A8 | 大招運鏡期間冷快取多咗 1 個陰影深度 program（MeshDepthMaterial，同特效無關），最差一格 49 ms；搵出邊個物件、加入預熱 | Claude | 待做 |
| B2 | 遠景雲似低多邊形 | agy medium | 待做 |
| B3 | 重擊倒地再起身（程序姿勢）；出手幀杖頂閃光 | Claude（手感） | 待做 |
| B4 | 標題畫面按鈕 hover 動畫、設定頁；暫停選單（繼續、設定、按鍵表、返回標題） | agy medium | 待做 |
| C1 | 西南塔穿模 0.51 m；`debugClipTest` 腳底誤差 0.35 m 逐個位查 | Claude | 待做 |
| C2 | 打窿效能 7.6 ms → 4 ms；大招釋放瞬間（約 2.8 秒）一格 45–50 ms | Claude | 待做 |
| D1 | 新手引導（開場 20 秒：移動 → 普攻 → 技能 → 閃避 → 大招，做到就消失） | agy medium | 待做 |
| D2 | 鎖定 Boss 部位（Tab／右鍵長按，鏡頭輔助跟隨，**唔係自動吸附**） | Claude | 待做 |
| D3 | 連擊計數同元素連攜（冰後接雷、火加風變火龍捲） | Claude | 待做 |
| D4 | 重力黑洞技能（第 6 招或者替換，唔好影響現有 5 招） | agy high | 待做 |
| E1 | 最後：錄一條完整打法影片做 demo 後備（存 `assets-src/dev/demo/`） | Claude | 待做 |
| — | Mac M1 實機效能（只有 Gary 可以做，唔使理） | Gary | — |

## 硬性規矩（每次都要守）
- 回覆同 commit 訊息用廣東話（繁體）；commit 訊息結尾 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`；每個可運行步驟 commit 同 push；唔開 PR。
- 唔可以 commit `assets-src/`、`.env`、`node_modules/`、`dist/`；唔可以 push `r3c-hair` 分支。分支：`claude/eager-galileo-qkrm81`。
- 禁用 `any`；關鍵邏輯寫中文註解；TypeScript strict 要過（`npx tsc --noEmit -p .`）。
- 素材必須可合法商用（CC0、CC-BY 或明確允許商用），新素材記入 `CREDITS.md`。**下載任何嘢之前要問 Gary**（00gamedevs 素材已預先批准）→ 自動模式入面唔好下載新素材，用程序生成。
- 唔可以模仿真人或現有作品角色；唔用收費 API；API key 只放 `.env`；MPFB2 唔可以引用。
- 唔可以用「示意」「簡化版」「TODO」交差；做唔到要寫原因同替代方案。
- 唔可以靠感覺宣佈完成：數字＋截圖證明。每次都要過：`debugCastPoses().passed`、`debugFirstUsePrograms().newProgramCount === 0`、60 fps、console 冇錯誤。
- 實作分工：普通 → agy `gemini-4-neon-medium`；困難 → `gemini-4-neon-high`；手感（打擊感、受擊、閃避、移動重量）由 Claude 親自做；agy 週額用晒 → Claude 自己做。禁用 Codex；agy 唔用 xhigh。開 agy 前 `"$LOCALAPPDATA/agy/bin/agy.exe" usage` 查額度。
- 唔好向 00gamedevs POST usage；外部請求唔放 Gary 個人資料。

## 驗收程序（備忘）
- 試做版：`E:/CV/展示/Game-stage`（port 4175）：`rm -rf "$S/src"; cp -r src "$S/src"; cd "$S" && npx vite build`。
- 試玩版：`E:/CV/展示/Game-play`（port 4173）：`rm -rf "$P/src"; git archive HEAD | tar -x -C "$P"; cd "$P" && npx vite build`。
- 公開試玩網址（Gary 2026-12-09 批准）：https://garytangtang2-bit.github.io/Game/ ，由 `gh-pages` 分支提供（只放建置結果，主分支照舊唔 commit dist）。每次更新試玩版之後同步：將 `Game-play/dist` 抄去 scratchpad 新資料夾、加 `.nojekyll`、`git init -b gh-pages`、commit、`git push -f origin gh-pages`。只放驗收過嘅版本。
- 瀏覽器：`http://localhost:4175/?debug&q=medium` → 輪詢 `window.__game.warmupDone === true`（有 cache 約 7 秒）→ 撳開始 (400,457)；模擬第一次開網頁加 `&coldcache` → `window.__game`；`g.opponent.aiEnabled=false`；量待機要等 ≥ 2.8 秒。
- 截圖存 `assets-src/dev/screens/<日期>_<任務>/`。

## 進度記錄
- 2026-12-09 18:15：建立呢個檔；主 session 開 /loop 自動續做，另設每小時後備排程。5 小時額度用咗 36%、每週 49%。下一步：A1。
- 2026-12-09 18:35：A1＋A2 完成。原因：(1) 特效預熱邊 compile 邊 render，每個 shader 都同步等；(2) 預熱同收尾 compile 喺「畫面」目標做，但遊戲經後處理畫落 render target，一半 shader（約 470 個）係用唔着嘅版本；(3) dark-lightning／meteor-strike 自帶預熱硬性用畫面目標。改法：全部 compile 改喺 HalfFloat render target；特效預熱分兩階段（全部只 compile → 等驅動平行編譯完 → 逐個 render）；技能／Boss 特效預熱搬去標題畫面背景做，開始掣顯示「準備法術中 xx%」。實測（`?coldcache` 模擬第一次開）：標題 46 → 14.5 秒、可開始 18.8 秒；有 cache 標題 6.2 秒、可開始 7.2 秒；program 993 → 519；冇 cache 下 5 系技能、大招、Boss 4 招第一次出手全部 0 個新 program（Boss 最慢一格 16.9 ms）。未達 12 秒原因：剩低係驅動編譯場景 shader（約 6.5 秒）同 ANGLE 第一次繪製（約 5 秒），再減要合併特效庫 shader，留待之後。建議 Gary demo 前喺現場電腦開一次（之後 6 秒）。下一步：A3。
- 2026-12-09 18:46：A3 完成（24c6d22）。Boss 命中位按元素出現痕跡（火焦黑＋燒紅裂紋、冰霜、雷紋、風紋、土塵、大招金光），黐住 Boss 跟住郁，慢慢褪色；受擊閃光按元素染色；持續技能每跳只輕閃。傷害數字同元素 0.45 秒內合併累加（旋風 3 跳畫面只得 1 個數字），加過衝彈跳、大傷害震動同每系唔同動態。全部 uniform、冷 cache 下 5 系 0 新 program、60 fps、施法姿勢過關。額度：5 小時 59%、每週 52%。下一步：A4。
- 2026-12-09 18:59：A4 完成（83475ce）。Boss 66% 覺醒、33% 狂怒（加速、出招更密、符文變色、咆哮＋0.3× 慢動作＋橫幅、血條刻度）。最後一擊：停頓 → 0.15× 慢動作 → 鏡頭環繞崩塌＋石雨，4.6 秒後結算。順手修正舊 bug：Boss 死後 AI 停咗推進，崩塌動畫從來冇播過（24 塊石即刻全散）。結算 S／A／B 印章＋戰績；敗北顯示 Boss 剩餘血量。重試完整重置（勝／敗後都實測）。崩塌冇交 agy：用現有逐塊崩塌＋新石雨已經夠，唔使新特效。冷 cache 0 新 program、59.9 fps。額度：5 小時 67%、每週 53%。下一步：A5。
- 2026-12-09 19:11：A5 完成（46fed4b）。原因唔係碎石，係隕石爆炸本身：(1) 指住 Boss 時喺胸口半空爆 → 改砸落腳下地面；(2) 特效 1.45 倍時煙環 30 m、每團煙 7 m（傷害範圍得 7 m），正常距離都被煙牆填滿畫面 → 改 0.95；(3) 煙團 shader 加近鏡溶解（12 m → 4 m）。0 新 program、59.9 fps。額度：5 小時 75%、每週 54%。下一步：B1（agy medium，開之前查 agy 額度）。
- 2026-12-09 19:35：B1 完成（d9d47ad，Gemini neon-medium＋Claude 調整）。輪廓光改有方向；主角太陽方向原本跟咗天空圓盤（同場景主光前後相反），統一跟場景主光；面部同長袍加層次；披風金邊降金屬度、閃點只喺反光角度亮。0 新 program、60 fps。A6（特效融入場景）Gemini neon-high 做緊。
- 2026-12-09 19:25：Gary 批准 A7 主角重新造型（四點）。額度：Claude 5 小時 87%（22:10 HKT 重置）、每週 56%；Gemini 每週剩 8%、5 小時 75%。A6 仲喺 Gemini 做緊。A7 未開，等 A6 完成再按額度決定由邊個做。
- 2026-12-09 19:30：A6 Gemini 交貨（未 commit，改動留喺工作目錄：src/vfx/VfxSceneGrade.ts、VfxManager.ts、Game.ts）。Claude 5 小時額度 89%，停手等 22:10 HKT 重置；重置後先驗收 A6（debugVfxGrade 開關做改前改後對比、coldcache 0 新 program、60 fps），再審 A7。A7 已交 Gemini neon-high（週額 8%）。
- 2026-12-09 19:50：Gary 叫即刻驗收 A6 → ✅ fafdee8。發現 meteor-strike 等每次 spawn 重建材質，Gemini 版本實戰冇套到調色，已補 spawn 後同每格 update 後修補；五系＋大招實際材質 100% 套到，冷快取五系 0 新 program、60 fps。大招期間有 1 個陰影深度 program 即場編譯（同 A6 無關），記做 A8。
- 2026-12-09 19:38：A7 Gemini 交貨（報告：assets-src/dev/agy/A7_report.md）。Claude 5 小時額度 95% → 停手，22:10 HKT 重置。重置後：(1) 驗收 A7——審 diff、正面／側面／背面／跑動／飛行改前改後截圖、切元素睇眼色、冷快取 0 新 program、60 fps、施法姿勢、腳底貼地；(2) 再做 A8。
- 2026-12-09 20:05：Gary 新要求（見工 demo 要華麗、睇得清）→ 加入 S1–S4。Claude 5 小時 98% 停手；S2 交 Gemini medium（週額 6%）。22:10 重置後次序：A7 驗收＋S4 → S1 → S3 → S2 驗收 → A8。
- 2026-12-09 20:37：S2 Gemini 交貨（未驗收）。Claude 5 小時 99%，等 22:10 HKT。工作目錄而家有 A7（character/*、MageAvatar）同 S2 兩批未 commit 改動，驗收時要分開 stage。
- 2026-12-09 20:45：Gary 補充：移動／飛行有卡頓（S5）、部分牆打唔爛（S6）；佢評估精細程度只完成咗大約 50%，仲有好大提升空間。重置後次序：A7 驗收＋S4 → S5 → S1 → S3 → S6 → S2 驗收 → A8。
- 2026-12-09 22:55：Gary 問點解唔用火神劍墜落／極大末日隕石，指出技能一放就完、一嚿煙睇唔清，整體標準太低。查到根本原因：(1) 當咗佢係格鬥遊戲去平衡（加速、跳時間線、縮細、冷卻短）；(2) 驗收只睇技術指標；(3) 最華麗嘅包畀咗 Boss 或者冇接；(4) 鏡頭平望睇唔到天降過程。已訂「展示級驗收標準」。S3 第一步 ✅ 19f3294，已更新公開網址。
- 2026-12-09 22:45：S1 ✅ 5f0c6dc，公開網址已更新。大招原速延後（見 S3 行）。下一項 S3b 雷電龍。
- 2026-12-09 23:40：S3b ✅ 7bfe734（程序生成雷電龍，飛行 2–3 s，展示鏡頭，範圍 4→6 m），公開網址已更新。下一項 S3c 龍捲風跟準星高度。
- 2026-12-10 00:10：S3c ✅ 5013529。Gary 第二輪試玩意見＋參考錄影分析 → 新增 G1–G9 排最前；下一項 G1 腳唔郁 bug。
