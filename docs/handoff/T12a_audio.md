# T12a 程序化音效同背景音樂

先讀 [docs/PROJECT_RULES.md](../PROJECT_RULES.md)、[docs/ARCHITECTURE.md](../ARCHITECTURE.md)。

## 問題
遊戲而家完全冇聲。星期五 demo 要畀遊戲公司睇，冇聲會令所有特效打折扣。

## 要做
全部用 Web Audio API 即時合成（Oscillator、噪聲 AudioBuffer、BiquadFilter、增益包絡、程序化殘響 ConvolverNode、WaveShaper 失真）。**唔下載任何音效檔。**

1. `src/audio/`：
   - `AudioEngine`：AudioContext、主音量 → DynamicsCompressor 限幅 → 輸出；SFX 匯流排、音樂匯流排、殘響送出匯流排。
   - 聲音池：同時最多 24 個聲音，超出就停最舊嗰個；節點播完要 disconnect，冇洩漏；唔好每幀 new 物件。
   - 3D 定位：技能聲用 PannerNode（HRTF 或 equalpower）跟住世界位置，listener 跟鏡頭。
   - 預先生成噪聲 buffer 同殘響 impulse（開局一次），唔好每次播放先生成。
   - 瀏覽器政策：第一次撳「開始遊戲」先 `resume()`。
2. 音效（要有份量、有層次：起音瞬態 + 主體 + 尾音殘響，唔好單一 beep）：
   - 玩家 5 招（`src/skills/`）：火龍捲（低頻轟鳴 + 火焰噼啪，持續到技能完）、冰刺（清脆碎裂 + 結晶 shimmer）、雷龍（電流嗡嗡 + 落點雷聲）、隕石（下落呼嘯音高漸降 + sub boom + 碎石）、風刃／旋風（帶通噪聲掃頻）、大招光柱（蓄力上升音 + 大三和弦 pad + 最後大爆）。
   - 普攻、施法前搖儲能（`CastCharge`）、能量不足提示。
   - Boss（`src/gameplay/boss/`）：四招各自一個音色（同玩家唔共用），腳步重擊、受擊石頭碎裂、死亡崩塌。
   - 命中／受擊、建築破壞同碎片碰撞（每 50 ms 最多一個，限流）、地形打窿。
   - 飛行風聲（速度越快越大聲）。
   - UI：按鈕 hover、click、勝利 jingle、失敗 jingle。
3. 背景音樂：程序化 ambient 循環，夕陽史詩感（低音 drone、和弦 pad、慢鼓）；對戰中加強節奏；音量低，唔可以蓋過音效。
4. 設定：設定選單（`src/core/Settings.ts` 同現有設定 UI）加主音量、音效、音樂三條滑桿同靜音，用 localStorage 記住。
5. `?debug` 加 `window.__game.debugAudio()`：回傳 context 狀態、而家播緊幾多個聲、峰值電平。

## 接駁方法
- 盡量經現有事件（`src/core/Events.ts` EventBus）或者喺技能／Boss 現有嘅出招、命中位置加一行呼叫。`src/Game.ts` 只加最少接駁。
- 唔好改 `src/vfx/lib/**`、`src/objects/lib/**`。

## 驗收
- `npm.cmd run typecheck`、`npm.cmd run build` 通過。
- 中畫質仍然 60 fps；音效唔可以令 Boss 首次出招多咗卡頓。
- 冇 console error。

## 規則
- 禁 `any`，關鍵邏輯寫中文註解。
- 唔 commit、唔 push、唔下載。每次寫入唔超過約 120 行。
