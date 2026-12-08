// 處理 KayKit Rogue_Hooded.glb 成為主角（紅＋金）與對手（紫藍＋銀）兩個遊戲用 GLB：
//  1. 刪走非必要動畫，只保留 22 段戰鬥／移動動畫
//  2. 移除匕首、弓、箭筒等武器節點
//  3. 用 sharp 將 rogue_texture.png 改色並縮放至 256×256（保留像素清晰感）
//  4. dedup / resample / prune + meshopt 壓縮，輸出至 public/assets/models/
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBounds, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC_GLB = join(ROOT, 'assets-src', 'kaykit', 'Rogue_Hooded.glb');
const SRC_TEX = join(ROOT, 'assets-src', 'kaykit', 'rogue_texture.png');
const OUT_DIR = join(ROOT, 'public', 'assets', 'models');

const KEEP_ANIMS = new Set([
  'Idle', 'Running_A', 'Running_Strafe_Left', 'Running_Strafe_Right', 'Walking_Backwards',
  'Jump_Start', 'Jump_Idle', 'Jump_Land',
  'Dodge_Forward', 'Dodge_Backward', 'Dodge_Left', 'Dodge_Right',
  'Spellcast_Raise', 'Spellcast_Long', 'Spellcast_Shoot', 'Spellcasting',
  'Block', 'Blocking', 'Hit_A', 'Hit_B', 'Death_A', 'Cheer',
]);

const WEAPON_RE = /(dagger|knife|bow|crossbow|arrow|quiver|sword|blade|axe|staff|wand|shield|weapon|mug|throw)/i;

/** 以 8×4 色塊座標進行精準重上色（保留每格原始漸層與右側邊條明暗），絕不誤染皮帶／靴／膚色 */
const CELL_PALETTE = {
  player: {
    // 袍身暗酒紅主調＋受光面鮮紅層次（拉低基礎明度，令背面有深淺立體感而非一嚿平紅）
    '0,1': { top: [130, 18, 28], bot: [40, 6, 14] },
    '1,1': { top: [208, 34, 40], bot: [74, 10, 18] },
    // 胸口領邊、袖口滾邊（5,0）與金屬皮帶扣（3,0）→ 更亮更顯眼的暖金邊
    '5,0': { top: [255, 224, 118], bot: [168, 114, 34] },
    '3,0': { top: [255, 236, 142], bot: [164, 110, 32] },
    // 皮帶、小袋、靴、手套：保留清晰暖啡皮革並拉高明暗層次，不染紅
    '6,0': { top: [176, 118, 76], bot: [78, 44, 24] },
    '7,1': { top: [138, 86, 56], bot: [54, 30, 20] },
    '3,2': { top: [184, 128, 82], bot: [88, 52, 30] },
    '5,2': { top: [122, 78, 52], bot: [50, 30, 20] },
  },
  opponent: {
    // 紫藍長袍與兜帽
    '0,1': { top: [64, 52, 146], bot: [28, 20, 74] },
    '1,1': { top: [110, 86, 226], bot: [48, 34, 128] },
    // 領口、袖口滾邊與金屬扣 → 冷銀白
    '5,0': { top: [228, 238, 255], bot: [122, 140, 178] },
    '3,0': { top: [242, 248, 255], bot: [132, 148, 186] },
    // 皮帶、靴與手套 → 暗靛灰皮革
    '6,0': { top: [92, 86, 124], bot: [44, 40, 68] },
    '7,1': { top: [72, 68, 102], bot: [34, 30, 56] },
    '3,2': { top: [106, 98, 138], bot: [52, 48, 76] },
    '5,2': { top: [68, 64, 94], bot: [32, 30, 52] },
  },
};

function lerpCh(a, b, t) {
  return Math.round(Math.max(0, Math.min(255, a + (b - a) * t)));
}

/** 依 8×4 Atlas 色塊格逐格指定新顏色，保留原圖上下漸層與側邊飾條亮度變化 */
async function recolorTexture(texBuf, variant) {
  const { data, info } = await sharp(texBuf)
    .resize(256, 256, { kernel: sharp.kernel.nearest })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const W = info.width;
  const H = info.height;
  const cellW = W / 8;
  const cellH = H / 4;
  const palette = CELL_PALETTE[variant];

  // 先統計每個色塊格內的亮度 min/max，讓替換顏色精準保留原圖明暗漸層與高光邊條
  const cellRange = new Map();
  for (let cy = 0; cy < 4; cy++) {
    for (let cx = 0; cx < 8; cx++) {
      let minL = 1;
      let maxL = 0;
      const x0 = Math.floor(cx * cellW);
      const y0 = Math.floor(cy * cellH);
      for (let y = y0; y < Math.floor((cy + 1) * cellH); y++) {
        for (let x = x0; x < Math.floor((cx + 1) * cellW); x++) {
          const idx = (y * W + x) * 4;
          const l = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
          if (l < minL) minL = l;
          if (l > maxL) maxL = l;
        }
      }
      cellRange.set(`${cx},${cy}`, [minL, Math.max(minL + 0.04, maxL)]);
    }
  }

  const out = Buffer.from(data);
  for (let y = 0; y < H; y++) {
    const cy = Math.min(3, Math.floor(y / cellH));
    for (let x = 0; x < W; x++) {
      const cx = Math.min(7, Math.floor(x / cellW));
      const key = `${cx},${cy}`;
      const rule = palette[key];
      if (!rule) continue;
      const idx = (y * W + x) * 4;
      const lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) / 255;
      const [minL, maxL] = cellRange.get(key);
      const t = Math.max(0, Math.min(1, (lum - minL) / (maxL - minL)));
      out[idx] = lerpCh(rule.bot[0], rule.top[0], t);
      out[idx + 1] = lerpCh(rule.bot[1], rule.top[1], t);
      out[idx + 2] = lerpCh(rule.bot[2], rule.top[2], t);
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function buildVariant(io, texBuf, variant, outName, inspect) {
  const doc = await io.read(SRC_GLB);
  const root = doc.getRoot();
  if (inspect) {
    const meshes = root.listNodes().filter((n) => n.getMesh()).map((n) => n.getName());
    const bounds = getBounds(root.listScenes()[0]);
    console.log('Mesh nodes:', meshes.join(', '));
    console.log('Bounds min/max:', bounds.min.map((v) => v.toFixed(3)), bounds.max.map((v) => v.toFixed(3)));
    for (const node of root.listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const cells = new Set();
      for (const prim of mesh.listPrimitives()) {
        const uv = prim.getAttribute('TEXCOORD_0');
        if (!uv) continue;
        for (let i = 0; i < uv.getCount(); i++) {
          const u = uv.getElement(i, [0, 0]);
          const cx = Math.min(7, Math.max(0, Math.floor(u[0] * 8)));
          const cy = Math.min(3, Math.max(0, Math.floor(u[1] * 4)));
          cells.add(`${cx},${cy}`);
        }
      }
      console.log(`  UV cells [${node.getName()}]:`, [...cells].sort().join(' '));
    }
  }

  let removedWeapons = 0;
  for (const node of root.listNodes()) {
    if (node.getMesh() && WEAPON_RE.test(node.getName())) {
      node.dispose();
      removedWeapons++;
    }
  }
  const kept = [];
  for (const anim of root.listAnimations()) {
    if (KEEP_ANIMS.has(anim.getName())) kept.push(anim.getName());
    else anim.dispose();
  }
  const png = await recolorTexture(texBuf, variant);
  for (const tex of root.listTextures()) {
    tex.setImage(new Uint8Array(png)).setMimeType('image/png').setName(`${variant}_tex`);
  }
  await doc.transform(dedup(), resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const glb = await io.writeBinary(doc);
  const dst = join(OUT_DIR, outName);
  await writeFile(dst, glb);
  console.log(`${outName}: ${(glb.length / 1024).toFixed(1)} KB | anims ${kept.length}/${KEEP_ANIMS.size} | weapons removed ${removedWeapons}`);
}

await MeshoptEncoder.ready;
await mkdir(OUT_DIR, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const srcSize = (await stat(SRC_GLB)).size;
console.log(`Source Rogue_Hooded.glb: ${(srcSize / 1024).toFixed(1)} KB`);
const texBuf = await readFile(SRC_TEX);
await buildVariant(io, texBuf, 'player', 'mage_player.glb', true);
await buildVariant(io, texBuf, 'opponent', 'mage_opponent.glb', false);
