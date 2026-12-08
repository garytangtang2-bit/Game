# 全遊戲物件重做清單

Gary 2026-12-08：「遊戲裏面每一個物件全部都要重新整過，要整得非常有細節。」
每一件都要跟 `docs/standards/VISUAL_STANDARD.md` 做，完成後由 Claude 截圖驗收先剔。

| 物件 | 檔案 | 負責任務 | 狀態 |
|---|---|---|---|
| 天空、夕陽、光暈、高空卷雲 | `src/arena/SunsetSky.ts`、`src/render/SkyDome.ts` | T9b1r、T9b1r2 | 已完成（999de6e） |
| 積雲、雲海 | `src/arena/CloudSea.ts`、`src/arena/sky/**` | T9b1r、T9b1r2 | 已完成（999de6e） |
| 遠景浮島、古堡、遠景樹 | `src/arena/DistantIslands.ts`、`src/arena/distant/**` | T9b1r | 已完成（e219912） |
| 競技場建築（牆、塔、鐘樓、拱窗、門、屋頂、旗） | `src/arena/destruction/**` | T9b2r | 已完成（999de6e） |
| 破壞碎片、塵煙、地裂 | `src/arena/destruction/**` | T9b2r | 已完成（999de6e） |
| 廣場地磚 | `src/arena/ground/**`（取代 `PlazaSlabs.ts`） | T9b2r | 已完成（999de6e） |
| 草地（painterly-grass） | `src/arena/ground/**`（取代 `GrassField.ts`） | T9b2r | 已完成（999de6e） |
| 主浮島本體（岩壁、懸崖、底部垂岩、島邊） | `src/arena/ArenaTerrain.ts`、`src/arena/islandGeo.ts` | T9f | 已完成（999de6e） |
| 島上道具（石、樹叢、花、樹、木箱、桶、圍欄、燈、旗） | `src/arena/IslandProps.ts` | T9f | 已完成（999de6e） |
| 主角 | `src/gameplay/player/**`、`src/gameplay/character/**` | T9e | 已完成（999de6e） |
| 對手 | `src/gameplay/opponent/Opponent.ts` | T9e | 已完成（999de6e） |
| 法杖、手光、施法符文 | `src/gameplay/character/**` | T9e | 已完成（999de6e） |
| 全部魔法特效（普攻、5 招、大招） | `src/skills/**`、`src/vfx/**` | T9d | 已完成（999de6e） |
| 大招前搖儲能（魔法陣、內吸粒子、元素蓄力、環境變暗、目標鎖定陣） | `src/vfx/CastCharge.ts`、`src/skills/**` | T9d2 | 等 T9d |
| 地形真實受破壞（隕石大窿、焦痕、溝、熔岩裂縫；地磚跌落、碰撞跟住變） | `src/arena/terrain/**`、`islandGeo.ts` | T9h | 等 T9f、T9b2r |
| Boss（古岩守衛）同 Boss 招式 | `src/gameplay/boss/**`（新） | T9c | 等 T9d |
| 敵人標記、頭頂血條、畫面外箭頭、準星變色 | `src/ui/**` | T9g | 進行中 |
| HUD、技能欄、準星、命中標記、傷害數字、選單、標題 | `src/ui/**` | T9a2 | 等 T9e |
| 飛行、披風、衣擺、施法動作細節 | 角色動畫 | T9a2 | 等 T9e |
| Boss 動作、Boss UI | Boss 動畫、UI | T9c2 | 等 T9c |
| 效能（遠處 LOD、草密度、陰影、特效上限） | 全部 | T9p | 進行中 |
