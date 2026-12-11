# 劇情立繪：Nano Banana 生成指引

劇情對白（開場／結局）用 3 張立繪，放喺 `public/story/`。檔名唔好改，生成後直接覆蓋就得：

| 檔名 | 角色 | 企位 | 而家狀態 |
|---|---|---|---|
| `hero.jpg` | 紅袍魔法師（主角） | 左 | Gary 12-11 用 Nano Banana 生成 |
| `golem.jpg` | 古岩守衛（Boss） | 右 | Gary 12-11 用 Nano Banana 生成 |
| `mystery.jpg` | ？？？（神秘人） | 右 | Gary 12-11 用 Nano Banana 生成 |

## 生成步驟（Gemini App，Google AI Pro）

1. 開 Gemini，揀圖像生成（Nano Banana）。
2. 主角同石像：先上載參考圖 `docs/story-ref/hero-ingame.png`／`golem-ingame.png`（遊戲內截圖），等外形同遊戲模型對得上；然後貼下面嘅提示詞。
3. 神秘人：唔使參考圖，直接貼提示詞。
4. 下載後縮到 1400 px 高、轉 JPG（約 130–240 KB），覆蓋 `public/story/` 同名檔。
5. 揀圖要求：
   - **背景要純黑**：程式會將邊緣淡入黑幕，背景唔黑就會見到方框。
   - 角色由頭到腰或大腿，置中，頭頂留少少空位。
   - 正方形或直身（1:1 或 3:4），最少 1024 px。

所有提示詞都係原創角色描述，冇真人姓名、冇現有作品角色；生成結果由 Gary 自己帳戶產生，用途係自己嘅作品集 demo。

---

## 1. hero.jpg — 紅袍魔法師

> Use the attached image as the character design reference. Create a dramatic 2.5D game cutscene character portrait of this hooded mage: deep crimson velvet hooded cape with a soft velvet sheen and a tone-on-tone embroidered magic circle on the back, worn over a deep indigo inner robe, brown leather belt with a brass buckle, gold used only as thin trim along the hood and cape edges (no shiny gold ornaments), face completely hidden in the shadow of the hood with only two glowing warm-white eyes visible, holding a wooden staff with a burning orange crystal tip. Stylized 3D render with painterly toon shading, like a high-end stylized action game splash art. Three-quarter view facing right, confident pose, fiery orange rim light from the right side, embers and faint magic sparks floating around, subtle motion in the robe. Upper body to mid-thigh, centered. Pure solid black background, no ground, no scenery, no text, no logo, no watermark. Square format, high detail.

## 2. golem.jpg — 古岩守衛

> Use the attached image as the character design reference. Create a dramatic 2.5D game cutscene character portrait of this ancient stone golem guardian: massive body built from purple-grey carved stone blocks, thin glowing gold cracks and gold metal bands around the arms, a round golden rune seal glowing on its chest, moss and small green plants growing on its shoulders, two narrow glowing yellow eyes on a small blocky head. Stylized 3D render with painterly toon shading, like a high-end stylized action game boss splash art. Three-quarter view facing left, looming low-angle shot, menacing stance with one huge fist raised, small stone fragments and dust floating around it, warm golden rim light from the left side. Head to waist, centered, head near the top with a little headroom. Pure solid black background, no ground, no scenery, no text, no logo, no watermark. Square format, high detail.

## 3. mystery.jpg — 神秘人

> Create a dramatic 2.5D game cutscene character portrait of an original mysterious sorcerer: tall slender figure in a long black-and-deep-violet hooded cloak with silver embroidered runes along the edges, the face hidden in darkness except for two glowing violet eyes and a faint smirk, one gloved hand raised holding a small floating shard of cracked glowing crystal, wisps of purple smoke and tiny violet particles swirling around. Stylized 3D render with painterly toon shading, like a high-end stylized action game villain splash art. Three-quarter view facing left, calm and confident pose, cold violet rim light from the left side. Upper body to waist, centered. Pure solid black background, no ground, no scenery, no text, no logo, no watermark. Square format, high detail.

---

## 換圖之後

- 本機：`npm run dev` 開遊戲，撳「開始遊戲」就會見到開場劇情。
- 網址加 `?nostory` 可略過劇情（除錯用）。
- 對白內容喺 `src/story/storyScripts.ts`，想改句子直接改嗰度。
