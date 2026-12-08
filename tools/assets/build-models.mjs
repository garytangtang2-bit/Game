// 把 assets-src/polyhaven/models 的 glTF 與 assets-src/blender 的自製模型轉成遊戲用 GLB（public/assets/models/）：
//  0. 自製模型：Blender 匯出的 glb 只有幾何（含切線），這裡讀入三張烘焙貼圖組成 PBR 材質
//  1. dedup / weld / prune：合併重複資料
//  2. 三角形數超過 maxTris 時用 meshoptimizer 簡化（廣場上會重複擺放，掃描原檔面數偏高）
//  3. 貼圖轉 KTX2（Basis Universal）：顏色貼圖 ETC1S、法線 UASTC，與場景貼圖同一套設定
//  4. meshopt 幾何壓縮（EXT_meshopt_compression + 量化）
// 用法：node tools/assets/build-models.mjs [--force]
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBounds, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
import { BLENDER_MODELS, MODELS } from './manifest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(ROOT, 'assets-src', 'polyhaven', 'models');
const BLENDER = join(ROOT, 'assets-src', 'blender');
const OUT = join(ROOT, 'public', 'assets', 'models');
const FORCE = process.argv.includes('--force');

async function mtime(p) {
  try {
    return (await stat(p)).mtimeMs;
  } catch {
    return -1;
  }
}

const makeImageDecoder = (maxSize = 0) => async (b) => {
  let img = sharp(Buffer.from(b));
  if (maxSize > 0) img = img.resize(maxSize, maxSize, { fit: 'inside', withoutEnlargement: true });
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
};
const imageDecoder = makeImageDecoder(0);

const PROFILES = {
  albedo: { isUASTC: false, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, qualityLevel: 200, compressionLevel: 2 },
  // 臉與眼是視線焦點：ETC1S 的色塊在膚色漸層上很明顯，改用 UASTC（較大但幾乎無損）
  albedoHQ: { isUASTC: true, isPerceptual: true, isSetKTX2SRGBTransferFunc: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1.0 },
  arm: { isUASTC: false, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, qualityLevel: 200, compressionLevel: 2 },
  normal: { isUASTC: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, isNormalMap: true, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1.0 },
};

function countTriangles(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      n += (idx ? idx.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0)) / 3;
    }
  }
  return n;
}

// 臉、眼、頭髮、外紗與配飾（HeroTrim）是視線焦點：細絲、4–5mm 幼金邊、金雲紋與透明通道在 ETC1S 下容易糊化或出現 4×4 色塊，改用 UASTC
const HQ_MATERIALS = new Set(['Skin', 'Eye', 'Hair', 'Gauze', 'HeroTrim']);
/** 需縮放至指定最大邊長的材質貼圖（省 M1 統一記憶體與 GLB 體積，同時 2048→1024 兼作 2× 超取樣抗鋸齒） */
const MAX_TEX_SIZE = new Map([['Hair', 1024], ['HairScalp', 1024]]);

/** 依材質插槽判斷每張貼圖的用途（共用貼圖時 albedoHQ 優先於 albedo） */
function textureRoles(doc) {
  const roles = new Map();
  for (const m of doc.getRoot().listMaterials()) {
    const set = (tex, role) => {
      if (!tex) return;
      if (!roles.has(tex) || (role === 'albedoHQ' && roles.get(tex) === 'albedo')) roles.set(tex, role);
    };
    set(m.getBaseColorTexture(), HQ_MATERIALS.has(m.getName()) ? 'albedoHQ' : 'albedo');
    set(m.getNormalTexture(), 'normal');
    set(m.getMetallicRoughnessTexture(), 'arm');
    set(m.getOcclusionTexture(), 'arm');
    set(m.getEmissiveTexture(), 'albedo');
  }
  return roles;
}

/** 計算每張貼圖的最大邊長上限（0 = 維持原解析度） */
function textureMaxSizes(doc) {
  const sizes = new Map();
  for (const m of doc.getRoot().listMaterials()) {
    const cap = MAX_TEX_SIZE.get(m.getName()) ?? 0;
    if (!cap) continue;
    for (const tex of [m.getBaseColorTexture(), m.getNormalTexture(), m.getMetallicRoughnessTexture(), m.getOcclusionTexture()]) {
      if (!tex) continue;
      const cur = sizes.get(tex) ?? 0;
      sizes.set(tex, cur ? Math.min(cur, cap) : cap);
    }
  }
  return sizes;
}

async function buildModel(mdl, io) {
  const src = join(SRC, mdl.id, `${mdl.id}.gltf`);
  const dst = join(OUT, `${mdl.name}.glb`);
  if (!FORCE && (await mtime(dst)) > (await mtime(src))) return null;
  const t0 = Date.now();
  const doc = await io.read(src);
  // 多件組合只取指定節點；比例不對的原檔整體縮放
  if (mdl.keep) {
    for (const n of doc.getRoot().listNodes()) if (n.getMesh() && !mdl.keep.includes(n.getName())) n.dispose();
  }
  if (mdl.keep || mdl.scale) {
    const scene = doc.getRoot().listScenes()[0];
    const s = mdl.scale ?? 1;
    const b = getBounds(scene);
    // 取單件時重新置中（底部中心 = 原點）；只縮放時保留原點
    const t = mdl.keep ? [-(b.min[0] + b.max[0]) / 2 * s, -b.min[1] * s, -(b.min[2] + b.max[2]) / 2 * s] : [0, 0, 0];
    const root = doc.createNode('root').setScale([s, s, s]).setTranslation(t);
    for (const child of scene.listChildren()) {
      scene.removeChild(child);
      root.addChild(child);
    }
    scene.addChild(root);
  }
  await doc.transform(dedup(), weld());
  const before = countTriangles(doc);
  // 簡化：逐步放寬誤差上限，直到低於目標或誤差已達物件尺寸的 2%
  for (const error of [0.002, 0.005, 0.01, 0.02]) {
    const tris = countTriangles(doc);
    if (tris <= mdl.maxTris) break;
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: mdl.maxTris / tris, error, lockBorder: false }));
  }
  const after = countTriangles(doc);

  // 貼圖 → KTX2
  const basisu = doc.createExtension(KHRTextureBasisu).setRequired(true);
  void basisu;
  let texBytes = 0;
  for (const [tex, role] of textureRoles(doc)) {
    const img = tex.getImage();
    if (!img) continue;
    const ktx = await encodeToKTX2(img, { imageDecoder, generateMipmap: true, ...PROFILES[role] });
    tex.setImage(ktx).setMimeType('image/ktx2').setURI(tex.getURI().replace(/\.(jpe?g|png)$/i, '.ktx2'));
    texBytes += ktx.length;
  }
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const glb = await io.writeBinary(doc);
  await writeFile(dst, glb);
  const kb = (n) => `${(n / 1024).toFixed(0)}KB`;
  console.log(`${mdl.name.padEnd(13)} 三角形 ${String(before).padStart(6)} → ${String(after).padStart(5)}  GLB ${kb(glb.length).padStart(6)}（貼圖 ${kb(texBytes)}）  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return { name: mdl.name, triangles: after };
}

/**
 * 自製模型：幾何 + 烘焙貼圖 → 材質。arm 貼圖同時當遮蔽（R）與粗糙度／金屬度（G、B）。
 * 匯出時已帶切線（MikkTSpace，與 Blender 烘焙法線時用的一致），three.js 會直接使用，法線綠色通道不需翻轉。
 */
async function buildBlenderModel(mdl, io) {
  const dir = join(BLENDER, mdl.name);
  const src = join(dir, `${mdl.name}.glb`);
  const dst = join(OUT, `${mdl.name}.glb`);
  const srcTime = Math.max(...(await Promise.all(['.glb', '_albedo.png', '_normal.png', '_arm.png'].map((e) => mtime(join(dir, `${mdl.name}${e}`))))));
  if (!FORCE && (await mtime(dst)) > srcTime) return null;
  const t0 = Date.now();
  const doc = await io.read(src);
  const basisu = doc.createExtension(KHRTextureBasisu).setRequired(true);
  void basisu;
  const tex = async (role) => {
    const png = await readFile(join(dir, `${mdl.name}_${role}.png`));
    const ktx = await encodeToKTX2(new Uint8Array(png), { imageDecoder, generateMipmap: true, ...PROFILES[role] });
    return doc.createTexture(`${mdl.name}_${role}`).setImage(ktx).setMimeType('image/ktx2').setURI(`${mdl.name}_${role}.ktx2`);
  };
  const [albedo, normal, arm] = [await tex('albedo'), await tex('normal'), await tex('arm')];
  const mat = doc.createMaterial(mdl.name).setBaseColorTexture(albedo).setNormalTexture(normal)
    .setMetallicRoughnessTexture(arm).setOcclusionTexture(arm).setMetallicFactor(1).setRoughnessFactor(1);
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) prim.setMaterial(mat);
  const tris = countTriangles(doc);
  await doc.transform(prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const glb = await io.writeBinary(doc);
  await writeFile(dst, glb);
  const kb = (n) => `${(n / 1024).toFixed(0)}KB`;
  console.log(`${mdl.name.padEnd(13)} 三角形 ${String(tris).padStart(6)}（自製）  GLB ${kb(glb.length).padStart(6)}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return { name: mdl.name, triangles: tris };
}

/**
 * 骨架角色（tools/blender/hero.py 匯出）：網格 + 骨架 + 動畫 + 材質（嵌入 PNG）。
 * 貼圖依材質插槽轉 KTX2；動畫 resample 去掉多餘關鍵格；meshopt 壓縮量化
 * （gltf-transform 對蒙皮網格會把量化縮放寫進反綁定矩陣，蒙皮結果不變）。
 */
/** 由執行期彈簧骨驅動的骨頭名稱 */
const SPRING_BONE = /^(skirt|gauze|sleeve|hair|pibo)_/;

async function buildCharacter(name, io) {
  const dir = join(BLENDER, name);
  const src = join(dir, `${name}.glb`);
  const dst = join(OUT, `${name}.glb`);
  if (!FORCE && (await mtime(dst)) > (await mtime(src))) return null;
  const t0 = Date.now();
  const doc = await io.read(src);
  const roles = textureRoles(doc);
  const maxSizes = textureMaxSizes(doc);
  if (roles.size) doc.createExtension(KHRTextureBasisu).setRequired(true);
  for (const [tex, role] of roles) {
    const cap = maxSizes.get(tex) ?? 0;
    const decoder = cap > 0 ? makeImageDecoder(cap) : imageDecoder;
    const ktx = await encodeToKTX2(tex.getImage(), { imageDecoder: decoder, generateMipmap: true, ...PROFILES[role] });
    tex.setImage(ktx).setMimeType('image/ktx2').setURI(`${tex.getName() || role}.ktx2`);
  }
  const tris = countTriangles(doc);
  const anims = doc.getRoot().listAnimations().length;
  // 彈簧骨（裙擺、袖）由遊戲端模擬：動畫裡它們只是靜止的綁定姿勢，留著既浪費又會蓋掉模擬結果
  for (const anim of doc.getRoot().listAnimations()) {
    for (const ch of anim.listChannels()) {
      if (SPRING_BONE.test(ch.getTargetNode()?.getName() ?? '')) ch.dispose();
    }
  }
  await doc.transform(dedup(), resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const glb = await io.writeBinary(doc);
  await writeFile(dst, glb);
  const kb = (n) => `${(n / 1024).toFixed(0)}KB`;
  console.log(`${name.padEnd(13)} 三角形 ${String(tris).padStart(6)}（角色，動畫 ${anims}）  GLB ${kb(glb.length).padStart(6)}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return { name, triangles: tris };
}

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
await mkdir(OUT, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
for (const mdl of MODELS) await buildModel(mdl, io);
for (const mdl of BLENDER_MODELS) await buildBlenderModel(mdl, io);
await buildCharacter('hero', io);
console.log('完成');
