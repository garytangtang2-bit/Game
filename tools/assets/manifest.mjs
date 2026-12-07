// 素材清單：全部來自 Poly Haven（CC0），由 fetch-polyhaven.mjs 下載、build-textures.mjs 轉成 KTX2。
// name：遊戲內使用的名稱；id：Poly Haven 素材 ID；res：下載解析度。
// 每項貼圖輸出三張：albedo（sRGB）、normal（OpenGL 綠色向上）、arm（R=AO、G=粗糙度、B=金屬度）。

/** @typedef {{ name: string, id: string, res: '1k' | '2k', use: string }} TextureEntry */

/** @type {TextureEntry[]} */
export const TEXTURES = [
  { name: 'plaster', id: 'white_plaster_02', res: '2k', use: '粉牆（上半）' },
  { name: 'plasterWorn', id: 'worn_mossy_plasterwall', res: '2k', use: '粉牆（牆腳雨痕苔漬）' },
  { name: 'bluestone', id: 'granite_tile', res: '2k', use: '青石板街、台階、壓頂石、門框' },
  { name: 'stoneWall', id: 'granite_wall', res: '2k', use: '條石駁岸、牆腳勒腳、石橋' },
  { name: 'woodDark', id: 'dark_wooden_planks', res: '2k', use: '柱、樑、門板' },
  { name: 'woodWeathered', id: 'weathered_planks', res: '2k', use: '舊木板、船身' },
  { name: 'bark', id: 'bark_willow', res: '1k', use: '柳樹樹幹' },
];

/** 天空 HDRI：4k 原檔烘焙成背景天空（同一張圖於執行期再生成 PMREM 環境光） */
export const SKY = { id: 'belfast_sunset_puresky', backgroundRes: '4k' };

/**
 * 道具模型（Poly Haven，CC0）：由 fetch-polyhaven.mjs 下載 glTF，build-models.mjs 轉成
 * KTX2 貼圖 + meshopt 壓縮的 GLB（public/assets/models/）。
 * maxTris：超過就用 meshopt 簡化到此三角形數（廣場上會重複擺放，原始掃描面數太高）。
 * keep：只保留這些節點（原檔是一組多件時取其中一件，並重新置中到原點）；scale：整體縮放（原檔比例不對時）。
 * @typedef {{ name: string, id: string, res: '1k' | '2k', maxTris: number, use: string, keep?: string[], scale?: number }} ModelEntry
 */
/** @type {ModelEntry[]} */
export const MODELS = [
  // 茶館
  { name: 'teaTable', id: 'chinese_tea_table', res: '1k', maxTris: 3000, use: '茶館門外茶桌' },
  { name: 'stool', id: 'chinese_stool', res: '1k', maxTris: 1500, use: '茶館矮凳' },
  { name: 'teaSet', id: 'tea_set_01', res: '1k', maxTris: 4000, use: '茶具' },
  { name: 'armchair', id: 'chinese_armchair', res: '1k', maxTris: 3000, use: '店內太師椅' },
  { name: 'cabinet', id: 'chinese_cabinet', res: '1k', maxTris: 6000, use: '店內櫃' },
  // 原檔寬 4.49m（約為真實尺寸的 2.2 倍），縮成 2m 寬、0.9m 高的斗櫃
  { name: 'commode', id: 'chinese_commode', res: '1k', maxTris: 4000, scale: 0.45, use: '店內斗櫃' },
  { name: 'consoleTable', id: 'chinese_console_table', res: '1k', maxTris: 5000, use: '店內條案' },
  { name: 'screen', id: 'chinese_screen_panels', res: '1k', maxTris: 1500, use: '屏風' },
  // 陶器舖
  { name: 'vase1', id: 'ceramic_vase_01', res: '1k', maxTris: 2000, use: '陶瓶' },
  { name: 'vase2', id: 'ceramic_vase_02', res: '1k', maxTris: 2000, use: '陶瓶' },
  { name: 'vase3', id: 'ceramic_vase_03', res: '1k', maxTris: 2000, use: '陶瓶' },
  { name: 'vase4', id: 'ceramic_vase_04', res: '1k', maxTris: 2000, use: '陶瓶' },
  { name: 'vaseAntique', id: 'antique_ceramic_vase_01', res: '1k', maxTris: 3000, use: '古瓷瓶' },
  { name: 'pot', id: 'ceramic_pot', res: '1k', maxTris: 2500, use: '陶罐（酒罈）' },
  { name: 'clayPot', id: 'planter_pot_clay', res: '1k', maxTris: 2000, use: '瓦盆' },
  { name: 'displayShelf', id: 'wooden_display_shelves_01', res: '1k', maxTris: 3200, use: '貨架' },
  // 菜檔、果檔
  { name: 'stallTable', id: 'small_wooden_table_01', res: '1k', maxTris: 3400, use: '攤檔木桌' },
  { name: 'basket1', id: 'wicker_basket_01', res: '1k', maxTris: 3000, use: '竹籃' },
  { name: 'basket2', id: 'wicker_basket_02', res: '1k', maxTris: 3000, use: '竹籃' },
  { name: 'crate1', id: 'wooden_crate_01', res: '1k', maxTris: 2000, use: '木箱' },
  { name: 'crate2', id: 'wooden_crate_02', res: '1k', maxTris: 2000, use: '木箱' },
  { name: 'pear', id: 'food_pears_asian_01', res: '1k', maxTris: 900, use: '雪梨' },
  { name: 'lychee', id: 'food_lychee_01', res: '1k', maxTris: 600, use: '荔枝' },
  { name: 'pomegranate', id: 'food_pomegranate_01', res: '1k', maxTris: 900, use: '石榴' },
  { name: 'sweetPotato', id: 'sweet_potato', res: '1k', maxTris: 800, use: '番薯' },
  { name: 'onion', id: 'yellow_onion', res: '1k', maxTris: 800, use: '洋蔥（菜檔）' },
  { name: 'bowl', id: 'wooden_bowl_02', res: '1k', maxTris: 1500, use: '木碗' },
  // 河邊、門口雜物
  { name: 'bucket1', id: 'wooden_bucket_01', res: '1k', maxTris: 2500, use: '木桶' },
  { name: 'bucket2', id: 'wooden_bucket_02', res: '1k', maxTris: 2500, use: '木桶' },
  { name: 'broom', id: 'wooden_broom', res: '1k', maxTris: 2500, use: '掃帚' },
  { name: 'ladder', id: 'wooden_ladder', res: '1k', maxTris: 3000, use: '木梯' },
  { name: 'stoolWood', id: 'wooden_stool_02', res: '1k', maxTris: 2500, use: '木凳' },
  // 植物
  // 原檔是四叢蕨排成 2×2：各取一叢
  { name: 'fern', id: 'fern_02', res: '1k', maxTris: 2000, keep: ['fern_02_b'], use: '牆腳蕨叢' },
  { name: 'fernSmall', id: 'fern_02', res: '1k', maxTris: 1200, keep: ['fern_02_a'], use: '盆栽蕨' },
];

/**
 * 自製模型（Blender 無頭烘焙，tools/blender/）：高模雕刻細節烘焙成低模的法線、AO、底色、粗糙度。
 * 來源：assets-src/blender/<name>/<name>.glb（只有幾何）+ <name>_albedo/normal/arm.png；
 * build-models.mjs 組成材質並轉 KTX2。script：產生它的 Blender 腳本。
 * @typedef {{ name: string, script: string, use: string }} BlenderModelEntry
 */
/** @type {BlenderModelEntry[]} */
export const BLENDER_MODELS = [
  { name: 'corbel', script: 'tools/blender/ornaments.py', use: '腰簷挑簷檁下的雕花牛腿' },
  { name: 'queti', script: 'tools/blender/ornaments.py', use: '店面額枋下、柱兩側的雕花雀替' },
];
