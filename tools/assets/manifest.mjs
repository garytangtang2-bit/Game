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
