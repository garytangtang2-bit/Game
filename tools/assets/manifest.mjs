// 素材清單：全部來自 Poly Haven（CC0），由 fetch-polyhaven.mjs 下載、build-textures.mjs 轉成 KTX2。
// name：遊戲內使用的名稱；id：Poly Haven 素材 ID；res：下載解析度。
// 每項貼圖輸出三張：albedo（sRGB）、normal（OpenGL 綠色向上）、arm（R=AO、G=粗糙度、B=金屬度）。

/** @typedef {{ name: string, id: string, res: '1k' | '2k', use: string }} TextureEntry */

/** @type {TextureEntry[]} */
export const TEXTURES = [
  { name: 'plaster', id: 'white_plaster_02', res: '1k', use: '粉牆（上半）' },
  { name: 'plasterWorn', id: 'worn_mossy_plasterwall', res: '1k', use: '粉牆（牆腳雨痕苔漬）' },
  { name: 'bluestone', id: 'large_grey_tiles', res: '1k', use: '青石板街' },
  { name: 'stoneWall', id: 'japanese_stone_wall', res: '1k', use: '河岸駁岸、石橋' },
  { name: 'woodDark', id: 'dark_wooden_planks', res: '1k', use: '柱、樑、門板' },
  { name: 'woodWeathered', id: 'weathered_planks', res: '1k', use: '舊木板、船身' },
  { name: 'bark', id: 'bark_willow', res: '1k', use: '柳樹樹幹' },
];

/** 天空 HDRI：1k 供環境光（PMREM），4k 供烘焙背景天空 */
export const SKY = { id: 'belfast_sunset_puresky', lightRes: '1k', backgroundRes: '4k' };
