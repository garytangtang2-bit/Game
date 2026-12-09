# T14a 技能圖示對應真實招式

先讀 [_T10_common.md](_T10_common.md)。今次例外：**准改 HUD 圖示**。

## Gary 要求（2026-12-09）
> 「我希望畫面下面嘅技能圖示符合返真實會施展嘅技能」

## 現狀
`src/ui/hudIcons.ts` 嘅 `ELEMENT_SVG` 只係通用元素符號，例如火焰、冰晶、閃電、旋渦，唔係真正會放嘅招式。

## 要做
每個圖示要一眼睇得出係邊一招，顏色同遊戲入面嘅特效一致。開工前請喺遊戲入面逐招睇清楚特效（用 `?debug`，或者讀 `src/skills/*Skill.ts` 同佢用嘅 00GameDevs 特效）。

| 格 | 招式 | 圖示內容 |
|---|---|---|
| 1 火 | 火龍捲（`FireTornadoSkill`） | 螺旋上升嘅火焰龍捲，底部有火圈 |
| 2 冰 | 冰川突刺（`GlacierSpikeSkill`） | 一排由地面斜斜刺出嘅冰錐，有碎冰 |
| 3 雷 | 雷龍（`LightningDragonSkill`） | 雷電組成嘅龍頭同身，向下咬落 |
| 4 風 | 風刃旋風（`WindCycloneSkill`） | 幾道月牙風刃圍住一個旋風 |
| 5 土 | 隕石墜落（`MeteorFallSkill`） | 拖住火尾斜斜落下嘅隕石，落點有裂地 |
| 大招 | 星劍焚界（`UltimatePillarSkill`） | 天降巨型光劍或者光柱，加魔法陣 |
| 普攻 | 按而家揀咗嘅元素 | 杖頭射出細法彈（每個元素顏色唔同）；長按蓄力版本有能量環（`basicCharged`，蓄力功能稍後由 Claude 加） |

- 風格要跟 00GameDevs：分層填色（暗底、中間色、高光）、細描邊、內發光，唔好得單色剪影。
- 圖示要喺 40–56 px 都睇得清。
- 冷卻遮罩、能量唔夠變灰、揀中發光呢啲現有功能要保留，唔可以弄壞。
- 普攻圖示（左下角滑鼠按鈕旁邊）要跟住而家揀咗嘅元素改。

## 檔案分工
- 可以改：`src/ui/hudIcons.ts`、`src/ui/hud.css`（只改圖示相關樣式），可以新增 `src/ui/icons/`。
- 唔准改：`src/ui/Hud.ts` 嘅邏輯（只准改匯入同對應表）、`src/skills/**`、`src/gameplay/**`、`src/audio/**`。

## 驗收
- `npm.cmd run typecheck`、`npm.cmd run build` 通過。
- 報告寫喺 `assets-src/dev/agy/T14a_report.md`，附上每個圖示同遊戲特效嘅對照描述；最後一行寫 `T14A-DONE`。
