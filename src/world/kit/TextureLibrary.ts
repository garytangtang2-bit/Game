import { RepeatWrapping, type Texture, type WebGLRenderer } from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

/** 與 tools/assets/manifest.mjs 的 name 對應 */
export const TEXTURE_SET_NAMES = ['plaster', 'plasterWorn', 'bluestone', 'stoneWall', 'woodDark', 'woodWeathered', 'bark'] as const;
export type TexSetName = (typeof TEXTURE_SET_NAMES)[number];

export interface TexSet {
  /** 顏色（sRGB，KTX2 內已標示傳遞函數） */
  albedo: Texture;
  /** 法線（OpenGL 綠色向上） */
  normal: Texture;
  /** R = AO、G = 粗糙度、B = 金屬度 */
  arm: Texture;
}

export type TextureLibrary = Record<TexSetName, TexSet>;

/**
 * 載入全部 KTX2 PBR 貼圖。Basis 轉碼器會依 GPU 選擇最佳壓縮格式
 * （M1／Safari：ASTC；其餘：BC7／ETC2），GPU 記憶體約為未壓縮的 1/4–1/8。
 */
export async function loadTextureLibrary(
  renderer: WebGLRenderer,
  anisotropy: number,
  onProgress: (done: number, total: number) => void,
): Promise<TextureLibrary> {
  const loader = new KTX2Loader().setTranscoderPath('./basis/').detectSupport(renderer);
  const total = TEXTURE_SET_NAMES.length * 3;
  let done = 0;
  const load = async (file: string): Promise<Texture> => {
    const t = await loader.loadAsync(`./assets/tex/${file}.ktx2`);
    t.wrapS = RepeatWrapping;
    t.wrapT = RepeatWrapping;
    t.anisotropy = anisotropy;
    done++;
    onProgress(done, total);
    return t;
  };
  const entries = await Promise.all(
    TEXTURE_SET_NAMES.map(async (name): Promise<[TexSetName, TexSet]> => {
      const [albedo, normal, arm] = await Promise.all([load(`${name}_albedo`), load(`${name}_normal`), load(`${name}_arm`)]);
      return [name, { albedo, normal, arm }];
    }),
  );
  loader.dispose();
  const lib = Object.fromEntries(entries) as TextureLibrary;
  return lib;
}
