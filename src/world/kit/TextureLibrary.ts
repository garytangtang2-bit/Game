import { ClampToEdgeWrapping, RepeatWrapping, type Texture, type WebGLRenderer, type Wrapping } from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

/** 與 tools/assets/manifest.mjs 的 name 對應；paving 由 tools/assets/build-paving.mjs 生成 */
export const TEXTURE_SET_NAMES = ['plaster', 'plasterWorn', 'bluestone', 'stoneWall', 'woodDark', 'woodWeathered', 'bark', 'paving'] as const;
export type TexSetName = (typeof TEXTURE_SET_NAMES)[number];

export interface TexSet {
  /** 顏色（sRGB，KTX2 內已標示傳遞函數） */
  albedo: Texture;
  /** 法線（Poly Haven 為 OpenGL 慣例：綠色朝圖的上方；自製的 paving 為綠色朝 +v） */
  normal: Texture;
  /** R = AO、G = 粗糙度、B = 金屬度 */
  arm: Texture;
}

export type TextureLibrary = Record<TexSetName, TexSet>;

/** 自製招牌與布料圖集（tools/assets/build-signs.mjs 烘焙），不重複平鋪 */
export interface SignageTextures {
  sign: TexSet;
  /** 布料顏色 + alpha 輪廓（衣物、酒旗、對聯） */
  cloth: Texture;
}

/**
 * 載入全部 KTX2 PBR 貼圖。Basis 轉碼器會依 GPU 選擇最佳壓縮格式
 * （M1／Safari：ASTC；其餘：BC7／ETC2），GPU 記憶體約為未壓縮的 1/4–1/8。
 */
export async function loadTextureLibrary(
  renderer: WebGLRenderer,
  anisotropy: number,
  onProgress: (done: number, total: number) => void,
): Promise<{ sets: TextureLibrary; signage: SignageTextures }> {
  const loader = new KTX2Loader().setTranscoderPath('./basis/').detectSupport(renderer);
  const total = TEXTURE_SET_NAMES.length * 3 + 4;
  let done = 0;
  const load = async (file: string, wrap: Wrapping = RepeatWrapping): Promise<Texture> => {
    const t = await loader.loadAsync(`./assets/tex/${file}.ktx2`);
    // 圖集不可平鋪：邊緣夾住，避免取樣到圖的另一邊
    t.wrapS = wrap;
    t.wrapT = wrap;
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
  const [signAlbedo, signNormal, signArm, cloth] = await Promise.all(
    ['signs_albedo', 'signs_normal', 'signs_arm', 'cloth_albedo'].map((f) => load(f, ClampToEdgeWrapping)),
  );
  loader.dispose();
  if (!signAlbedo || !signNormal || !signArm || !cloth) throw new Error('招牌圖集載入失敗');
  const sets = Object.fromEntries(entries) as TextureLibrary;
  return { sets, signage: { sign: { albedo: signAlbedo, normal: signNormal, arm: signArm }, cloth } };
}
