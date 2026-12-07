import { Box3, Matrix4, Mesh, MeshStandardMaterial, type BufferGeometry, type Material, type WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/** 與 tools/assets/manifest.mjs 的 MODELS[].name、BLENDER_MODELS[].name 對應 */
export const PROP_NAMES = [
  'teaTable', 'stool', 'teaSet', 'armchair', 'cabinet', 'commode', 'consoleTable', 'screen',
  'vase1', 'vase2', 'vase3', 'vase4', 'vaseAntique', 'pot', 'clayPot', 'displayShelf',
  'stallTable', 'basket1', 'basket2', 'crate1', 'crate2', 'pear', 'lychee', 'pomegranate', 'sweetPotato', 'onion', 'bowl',
  'bucket1', 'bucket2', 'broom', 'ladder', 'stoolWood',
  'fern', 'fernSmall',
  // 自製（Blender 烘焙）：雕花木構件
  'corbel', 'queti',
] as const;
export type PropName = (typeof PROP_NAMES)[number];

/** 道具的一個子網格：幾何保持 meshopt 量化格式，節點矩陣另存（實例化時乘上） */
export interface PropPart {
  geometry: BufferGeometry;
  material: Material;
  /** 子網格在道具座標內的矩陣（glTF 節點階層 + 量化還原） */
  matrix: Matrix4;
}

export interface PropDef {
  parts: PropPart[];
  /** 道具座標的外框（公尺；Poly Haven 模型原點在底部中心） */
  bounds: Box3;
}

export type PropLibrary = Record<PropName, PropDef>;

/**
 * 載入道具：Poly Haven（CC0）與自製的 Blender 烘焙模型。
 * GLB 已由 tools/assets/build-models.mjs 簡化、貼圖轉 KTX2、幾何以 meshopt 壓縮量化；
 * 幾何維持量化屬性（GPU 記憶體約為 float 的一半），反量化的縮放位移留在節點矩陣裡，
 * 所以這裡不把矩陣烘進頂點，而是存成 part.matrix，由實例矩陣相乘。
 */
export async function loadPropLibrary(
  renderer: WebGLRenderer,
  anisotropy: number,
  onProgress: (done: number, total: number) => void,
): Promise<PropLibrary> {
  const ktx2 = new KTX2Loader().setTranscoderPath('./basis/').detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  let done = 0;
  const entries = await Promise.all(
    PROP_NAMES.map(async (name): Promise<[PropName, PropDef]> => {
      const gltf = await loader.loadAsync(`./assets/models/${name}.glb`);
      gltf.scene.updateMatrixWorld(true);
      const parts: PropPart[] = [];
      const bounds = new Box3();
      gltf.scene.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const material: unknown = o.material;
        if (!(material instanceof MeshStandardMaterial)) throw new Error(`道具 ${name}：預期 MeshStandardMaterial`);
        for (const t of [material.map, material.normalMap, material.roughnessMap, material.aoMap]) {
          if (t) t.anisotropy = anisotropy;
        }
        // 葉片類（蕨、灌木）用 alpha 裁切；雙面以免從背面看不見
        if (material.alphaTest > 0 || material.transparent) {
          material.transparent = false;
          material.alphaTest = Math.max(material.alphaTest, 0.5);
        }
        const geometry: BufferGeometry = o.geometry;
        geometry.computeBoundingBox();
        const box = geometry.boundingBox;
        if (box) bounds.union(box.clone().applyMatrix4(o.matrixWorld));
        parts.push({ geometry, material, matrix: o.matrixWorld.clone() });
      });
      done++;
      onProgress(done, PROP_NAMES.length);
      return [name, { parts, bounds }];
    }),
  );
  ktx2.dispose();
  return Object.fromEntries(entries) as PropLibrary;
}
